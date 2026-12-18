from concurrent.futures import ThreadPoolExecutor, as_completed
from http.server import BaseHTTPRequestHandler
from urllib.parse import urlparse, parse_qs, quote, urljoin
import threading
import time
import unicodedata
import urllib.error
import urllib.request
import json
import re

try:
    import yt_dlp
except ImportError:
    yt_dlp = None

from api._security import (
    EXTRACTION_SEMAPHORE,
    SafeTTLCache,
    UpstreamRateLimitError,
    evaluate_cors,
    extract_client_ip,
    is_blocked_user_agent,
    is_rate_limited,
    is_safe_upstream_audio_url,
    is_upstream_rate_limit_error,
    is_valid_video_id,
    is_youtube_cooled_down,
    mark_youtube_cooldown,
    safe_urlopen,
    sanitize_download_filename,
    validate_audio_video_id,
    verify_request_signature,
)

# 15-minute bounded TTL cache for resolved audio/video stream metadata
_AUDIO_CACHE = SafeTTLCache(maxsize=128, ttl=900)
_HLS_BUFFER_CACHE = SafeTTLCache(maxsize=6, ttl=300)
_CHUNK_BYTES = 524288
_MAX_DOWNLOAD_BYTES = 24 * 1024 * 1024

_sc_client_lock = threading.Lock()
_sc_client_cache = {"id": None, "expires_at": 0.0}

_UNWANTED_VARIANT_TOKENS = (
    "slowed",
    "reverb",
    "nightcore",
    "karaoke",
    "instrumental",
    "8d",
    "sped up",
    "mashup",
    "cover",
    "remix",
    "live",
    "bootleg",
    "dj set",
    "type beat",
    "bass boosted",
    "acoustic",
    "lofi",
    "lo-fi",
    "tribute",
    "parody",
)

PIPED_MIRRORS = (
    "https://pipedapi.kavin.rocks",
    "https://pipedapi.adminforge.de",
    "https://api.piped.private.coffee",
    "https://pipedapi.ducks.party",
)

INVIDIOUS_MIRRORS = (
    "https://inv.nadeko.net",
    "https://invidious.nerdvpn.de",
    "https://yewtu.be",
    "https://invidious.fdn.fr",
    "https://iv.melmac.space",
    "https://inv.tux.pizza",
)

_INNERTUBE_CLIENTS = (
    (
        "ANDROID_VR",
        "1.62.27",
        "com.google.android.apps.youtube.vr.oculus/1.62.27 (Linux; U; Android 12L; eureka-user Build/SQ3A.220605.009.A1) gzip",
        False,
    ),
    (
        "IOS",
        "20.10.4",
        "com.google.ios.youtube/20.10.4 (iPhone16,2; U; CPU iOS 18_3_2 like Mac OS X;)",
        False,
    ),
    (
        "TVHTML5",
        "7.20250101.19.00",
        "Mozilla/5.0 (SMART-TV; Linux; Tizen 6.0) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/4.0 Chrome/76.0.3809.146 TV Safari/537.36",
        False,
    ),
    (
        "ANDROID_MUSIC",
        "8.12.53",
        "com.google.android.apps.youtube.music/8.12.53 (Linux; U; Android 14; Pixel 8) gzip",
        False,
    ),
)


def _normalize_hint_string(raw, max_len: int) -> str:
    text = str(raw or "")
    text = re.sub(r"[\x00-\x1f\x7f]", " ", text)
    text = re.sub(r"(?:https?|ftp|file|javascript|data):", "", text, flags=re.I)
    text = re.sub(r'[<>{}\\"\'\`]', "", text)
    text = re.sub(r"\s+", " ", text).strip()
    return text[:max_len].strip()


def sanitize_track_hints(raw_title=None, raw_artist=None, raw_duration=None):
    title = _normalize_hint_string(raw_title, 120)
    artist = _normalize_hint_string(raw_artist, 80)
    if len(title) < 2:
        return None
    try:
        parsed_dur = int(str(raw_duration or "0").strip())
    except Exception:
        parsed_dur = 0
    dur = parsed_dur if 0 < parsed_dur <= 7200 else 0
    return {"title": title, "artist": artist, "duration_seconds": dur}


def _tokenize_words(text: str) -> list[str]:
    norm = unicodedata.normalize("NFD", (text or "").lower())
    norm = re.sub(r"[\u0300-\u036f]", "", norm)
    norm = re.sub(r"[^a-z0-9\s]", " ", norm)
    skip = {"ft", "feat", "official", "video", "audio", "lyrics", "hd", "4k"}
    return [w for w in norm.split() if len(w) >= 2 and w not in skip]


def score_fallback_candidate(
    candidate_title: str,
    candidate_artist: str,
    candidate_duration_sec: int,
    target_title: str,
    target_artist: str,
    target_duration_sec: int,
    is_progressive: bool,
) -> int:
    if candidate_duration_sec < 45 or candidate_duration_sec > 900:
        return -10000

    target_title_tokens = _tokenize_words(target_title)
    target_artist_tokens = _tokenize_words(target_artist)
    cand_text_lower = f"{candidate_title} {candidate_artist}".lower()
    cand_tokens = set(_tokenize_words(cand_text_lower))

    title_matches = sum(1 for tok in target_title_tokens if tok in cand_tokens)
    if target_title_tokens and (
        title_matches == 0 or (title_matches / len(target_title_tokens)) < 0.6
    ):
        return -10000

    artist_matches = 0
    if target_artist_tokens:
        artist_matches = sum(1 for tok in target_artist_tokens if tok in cand_tokens)
        if artist_matches == 0:
            return -10000

    score = 0
    if target_title_tokens:
        score += round((title_matches / len(target_title_tokens)) * 120)
    if target_artist_tokens:
        score += round((artist_matches / len(target_artist_tokens)) * 70)

    target_lower = target_title.lower()
    for bad in _UNWANTED_VARIANT_TOKENS:
        if bad in cand_text_lower and bad not in target_lower:
            return -10000

    if target_duration_sec > 0:
        diff = abs(candidate_duration_sec - target_duration_sec)
        if diff > 25:
            return -10000
        if diff <= 6:
            score += 60
        elif diff <= 14:
            score += 35
        else:
            score += 10

    if is_progressive:
        score += 25
    return score


def _fetch_soundcloud_client_id():
    now = time.monotonic()
    with _sc_client_lock:
        if _sc_client_cache["id"] and now < _sc_client_cache["expires_at"]:
            return _sc_client_cache["id"]
    try:
        req = urllib.request.Request(
            "https://soundcloud.com/search/sounds?q=music",
            headers={
                "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
            },
        )
        with urllib.request.urlopen(req, timeout=4.0) as resp:
            if getattr(resp, "status", 200) != 200:
                return None
            html = resp.read().decode("utf-8", errors="ignore")
        bundles = list(dict.fromkeys(re.findall(r"https://a-v2\.sndcdn\.com/assets/[0-9a-f-]+\.js", html)))
        for js_url in reversed(bundles[-5:]):
            try:
                js_req = urllib.request.Request(js_url, headers={"User-Agent": "Mozilla/5.0"})
                with urllib.request.urlopen(js_req, timeout=3.0) as js_resp:
                    if getattr(js_resp, "status", 200) != 200:
                        continue
                    js_txt = js_resp.read().decode("utf-8", errors="ignore")
                m = re.search(r'client_id:"([a-zA-Z0-9]{20,40})"', js_txt) or re.search(
                    r"client_id=([a-zA-Z0-9]{20,40})", js_txt
                )
                if m:
                    cid = m.group(1)
                    with _sc_client_lock:
                        _sc_client_cache["id"] = cid
                        _sc_client_cache["expires_at"] = time.monotonic() + 21600.0
                    return cid
            except Exception:
                continue
    except Exception:
        return None
    return None


def _resolve_via_soundcloud(hints: dict):
    client_id = _fetch_soundcloud_client_id()
    if not client_id:
        return None
    query = f"{hints['title']} {hints['artist']}".strip()
    search_url = f"https://api-v2.soundcloud.com/search/tracks?q={quote(query)}&client_id={quote(client_id)}&limit=20"
    if not is_safe_upstream_audio_url(search_url):
        return None
    try:
        req = urllib.request.Request(
            search_url,
            headers={"Accept": "application/json", "User-Agent": "Mozilla/5.0"},
        )
        with safe_urlopen(req, timeout=4.5) as resp:
            if getattr(resp, "status", 200) != 200:
                return None
            data = json.loads(resp.read().decode("utf-8"))
        collection = data.get("collection") or []
        ranked = []
        for item in collection:
            if not isinstance(item, dict) or item.get("snipped"):
                continue
            transcodings = (item.get("media") or {}).get("transcodings") or []
            usable = [
                t
                for t in transcodings
                if isinstance(t, dict)
                and not t.get("snipped")
                and isinstance(t.get("url"), str)
                and t["url"].startswith("https://api-v2.soundcloud.com/")
                and (t.get("format") or {}).get("protocol") in ("progressive", "hls")
            ]
            if not usable:
                continue
            prog = next((t for t in usable if (t.get("format") or {}).get("protocol") == "progressive"), None)
            hls = next(
                (
                    t
                    for t in usable
                    if (t.get("format") or {}).get("protocol") == "hls"
                    and "audio/mp4" in str((t.get("format") or {}).get("mime_type") or "")
                ),
                None,
            ) or next((t for t in usable if (t.get("format") or {}).get("protocol") == "hls"), None)
            picked = prog or hls
            if not picked:
                continue
            dur_sec = round((int(item.get("duration") or 0)) / 1000)
            score = score_fallback_candidate(
                str(item.get("title") or ""),
                str((item.get("user") or {}).get("username") or ""),
                dur_sec,
                hints["title"],
                hints["artist"],
                hints["duration_seconds"],
                (picked.get("format") or {}).get("protocol") == "progressive",
            )
            if score >= 120:
                ranked.append((score, picked))
        ranked.sort(key=lambda x: x[0], reverse=True)
        for _, picked in ranked[:3]:
            tr_url = f"{picked['url']}?client_id={quote(client_id)}"
            if not is_safe_upstream_audio_url(tr_url):
                continue
            try:
                tr_req = urllib.request.Request(
                    tr_url, headers={"Accept": "application/json", "User-Agent": "Mozilla/5.0"}
                )
                with safe_urlopen(tr_req, timeout=4.0) as tr_resp:
                    if getattr(tr_resp, "status", 200) != 200:
                        continue
                    tr_json = json.loads(tr_resp.read().decode("utf-8"))
                stream_url = str(tr_json.get("url") or "")
                if not is_safe_upstream_audio_url(stream_url):
                    continue
                is_prog = (picked.get("format") or {}).get("protocol") == "progressive"
                raw_mime = str((picked.get("format") or {}).get("mime_type") or "")
                mime_base = raw_mime.split(";")[0].strip() or ("audio/mpeg" if is_prog else "audio/mp4")
                return {
                    "url": stream_url,
                    "mime_type": "audio/mpeg" if (is_prog and "mpeg" in mime_base) else mime_base,
                    "content_length": None,
                    "kind": "direct" if is_prog else "hls",
                    "source": "soundcloud",
                }
            except Exception:
                continue
    except Exception:
        return None
    return None


def _resolve_via_audius(hints: dict):
    query = f"{hints['title']} {hints['artist']}".strip()
    search_url = f"https://api.audius.co/v1/tracks/search?query={quote(query)}&app_name=Kiddwave"
    if not is_safe_upstream_audio_url(search_url):
        return None
    try:
        req = urllib.request.Request(
            search_url, headers={"Accept": "application/json", "User-Agent": "Kiddwave/2.0"}
        )
        with safe_urlopen(req, timeout=4.0) as resp:
            if getattr(resp, "status", 200) != 200:
                return None
            data = json.loads(resp.read().decode("utf-8"))
        ranked = []
        for item in data.get("data") or []:
            if not isinstance(item, dict) or not item.get("id"):
                continue
            score = score_fallback_candidate(
                str(item.get("title") or ""),
                str((item.get("user") or {}).get("name") or ""),
                int(item.get("duration") or 0),
                hints["title"],
                hints["artist"],
                hints["duration_seconds"],
                True,
            )
            if score >= 130:
                ranked.append((score, str(item["id"])))
        if not ranked:
            return None
        ranked.sort(key=lambda x: x[0], reverse=True)
        stream_url = f"https://api.audius.co/v1/tracks/{quote(ranked[0][1])}/stream?app_name=Kiddwave"
        if not is_safe_upstream_audio_url(stream_url):
            return None
        return {
            "url": stream_url,
            "mime_type": "audio/mpeg",
            "content_length": None,
            "kind": "direct",
            "source": "audius",
        }
    except Exception:
        return None


def _resolve_via_fallback(hints: dict | None):
    if not hints:
        return None
    return _resolve_via_soundcloud(hints) or _resolve_via_audius(hints)


def parse_hls_segment_urls(m3u8_text: str, base_url: str) -> list[str]:
    urls = []
    for raw_line in m3u8_text.splitlines():
        line = raw_line.strip()
        if not line:
            continue
        if line.startswith("#EXT-X-MAP:"):
            m = re.search(r'URI="([^"]+)"', line, flags=re.I)
            if m:
                abs_url = urljoin(base_url, m.group(1))
                if is_safe_upstream_audio_url(abs_url):
                    urls.append(abs_url)
            continue
        if line.startswith("#"):
            continue
        abs_url = urljoin(base_url, line)
        if is_safe_upstream_audio_url(abs_url):
            urls.append(abs_url)
    return urls


def _fetch_hls_fmp4_buffer(video_id: str, target_format: str, m3u8_url: str):
    cache_key = f"{video_id}:{target_format}:hls"
    cached = _HLS_BUFFER_CACHE.get(cache_key)
    if cached is not None:
        return cached
    if not is_safe_upstream_audio_url(m3u8_url):
        return None
    req = urllib.request.Request(m3u8_url, headers={"User-Agent": "Kiddwave/2.0"})
    with safe_urlopen(req, timeout=5.0) as resp:
        if getattr(resp, "status", 200) != 200:
            return None
        playlist_text = resp.read(512 * 1024).decode("utf-8", errors="ignore")
    if re.search(r"#EXT-X-KEY:", playlist_text, re.I) and not re.search(r"METHOD=NONE", playlist_text, re.I):
        return None
    seg_urls = parse_hls_segment_urls(playlist_text, m3u8_url)
    if not seg_urls or len(seg_urls) > 240:
        return None

    parts = [None] * len(seg_urls)

    def _download_seg(idx_url):
        idx, seg_url = idx_url
        s_req = urllib.request.Request(seg_url, headers={"User-Agent": "Kiddwave/2.0"})
        with safe_urlopen(s_req, timeout=6.0) as s_resp:
            if getattr(s_resp, "status", 200) not in (200, 206):
                raise RuntimeError("Segment failed")
            return idx, s_resp.read(_MAX_DOWNLOAD_BYTES + 1)

    total_len = 0
    with ThreadPoolExecutor(max_workers=min(6, len(seg_urls))) as pool:
        for idx, chunk in pool.map(_download_seg, enumerate(seg_urls)):
            total_len += len(chunk)
            if total_len > _MAX_DOWNLOAD_BYTES:
                return None
            parts[idx] = chunk

    combined = b"".join(p for p in parts if p)
    if len(combined) < 1024:
        return None
    first_seg_lower = seg_urls[0].lower()
    mime = "video/mp2t" if ".ts" in first_seg_lower else "audio/mp4"
    result = {"buffer": combined, "mime_type": mime}
    _HLS_BUFFER_CACHE.set(cache_key, result)
    return result


def _ext_for_mime(mime_type: str, target_format: str = "audio") -> str:
    lower = (mime_type or "").lower()
    if "video/mp4" in lower:
        return "mp4"
    if "mpeg" in lower or "mp3" in lower:
        return "mp3"
    if "webm" in lower:
        return "webm"
    if "ogg" in lower or "opus" in lower:
        return "ogg"
    return "m4a"


def _pick_best_stream(candidates: list[dict], target_format: str = "audio"):
    safe_candidates = [c for c in candidates if is_safe_upstream_audio_url(c.get("url"))]
    if not safe_candidates:
        return None
    if target_format == "mp4":
        mp4s = [c for c in safe_candidates if "video/mp4" in str(c.get("mime_type", ""))]
        pool = mp4s if mp4s else safe_candidates
    else:
        mp4s = [c for c in safe_candidates if "audio/mp4" in str(c.get("mime_type", ""))]
        any_audio = [c for c in safe_candidates if str(c.get("mime_type", "")).startswith("audio/")]
        pool = mp4s if mp4s else (any_audio if any_audio else safe_candidates)
    pool.sort(key=lambda c: int(c.get("bitrate") or 0), reverse=True)
    best = pool[0]
    default_mime = "video/mp4" if target_format == "mp4" else "audio/mp4"
    return {
        "url": best["url"],
        "mime_type": best.get("mime_type") or default_mime,
        "content_length": best.get("content_length"),
    }


def _resolve_via_innertube(video_id: str, target_format: str = "audio"):
    saw_rate_limit = False
    for client_name, client_version, user_agent, third_party_embed in _INNERTUBE_CLIENTS:
        context = {
            "client": {
                "clientName": client_name,
                "clientVersion": client_version,
                "hl": "en",
                "gl": "US",
            }
        }
        if third_party_embed:
            context["thirdParty"] = {"embedUrl": "https://www.youtube.com/"}
        payload = json.dumps({"videoId": video_id, "context": context}).encode("utf-8")
        req = urllib.request.Request(
            "https://www.youtube.com/youtubei/v1/player?prettyPrint=false",
            data=payload,
            headers={
                "Content-Type": "application/json",
                "User-Agent": user_agent,
            },
            method="POST",
        )
        try:
            with safe_urlopen(req, timeout=4.5) as resp:
                status_code = getattr(resp, "status", 200)
                if status_code in (403, 429):
                    saw_rate_limit = True
                    continue
                data = json.loads(resp.read().decode("utf-8"))
        except urllib.error.HTTPError as exc:
            if exc.code in (403, 429):
                saw_rate_limit = True
            continue
        except Exception as exc:
            if is_upstream_rate_limit_error(exc):
                saw_rate_limit = True
            continue

        status = data.get("playabilityStatus", {}).get("status")
        if status != "OK":
            reason = str(data.get("playabilityStatus", {}).get("reason") or "").lower()
            if "sign in" in reason or "rate" in reason or "429" in reason:
                saw_rate_limit = True
            continue

        streaming = data.get("streamingData", {}) or {}
        adaptive = streaming.get("adaptiveFormats", []) or []
        progressive = streaming.get("formats", []) or []

        candidates = []
        if target_format == "mp4":
            for f in progressive:
                mime = str(f.get("mimeType", ""))
                clen = f.get("contentLength")
                candidates.append(
                    {
                        "url": f.get("url", ""),
                        "mime_type": mime.split(";")[0] or "video/mp4",
                        "bitrate": int(f.get("bitrate") or 0),
                        "content_length": int(clen) if clen and str(clen).isdigit() else None,
                    }
                )
        else:
            for f in adaptive:
                mime = str(f.get("mimeType", ""))
                if not mime.startswith("audio/"):
                    continue
                clen = f.get("contentLength")
                candidates.append(
                    {
                        "url": f.get("url", ""),
                        "mime_type": mime.split(";")[0] or "audio/mp4",
                        "bitrate": int(f.get("bitrate") or 0),
                        "content_length": int(clen) if clen and str(clen).isdigit() else None,
                    }
                )
            if not any(is_safe_upstream_audio_url(c.get("url")) for c in candidates):
                for f in progressive:
                    mime = str(f.get("mimeType", ""))
                    if "video/mp4" not in mime:
                        continue
                    clen = f.get("contentLength")
                    candidates.append(
                        {
                            "url": f.get("url", ""),
                            "mime_type": mime.split(";")[0] or "video/mp4",
                            "bitrate": int(f.get("bitrate") or 0),
                            "content_length": int(clen) if clen and str(clen).isdigit() else None,
                        }
                    )
        best = _pick_best_stream(candidates, target_format)
        if best:
            return best
    if saw_rate_limit:
        raise UpstreamRateLimitError("InnerTube audio verification/rate-limit triggered")
    return None


def _resolve_via_ytdlp(video_id: str, target_format: str = "audio"):
    if yt_dlp is None:
        return None
    fmt_selector = (
        "best[ext=mp4]/best" if target_format == "mp4" else "bestaudio[ext=m4a]/bestaudio/best"
    )
    ydl_opts = {
        "format": fmt_selector,
        "quiet": True,
        "no_warnings": True,
        "noplaylist": True,
        "socket_timeout": 5,
        "allowed_extractors": ["youtube"],
    }
    try:
        with yt_dlp.YoutubeDL(ydl_opts) as ydl:
            info = ydl.extract_info(f"https://www.youtube.com/watch?v={video_id}", download=False)
            url = info.get("url") if info else ""
            if is_safe_upstream_audio_url(url):
                ext = info.get("ext")
                mime = (
                    "video/mp4"
                    if ext == "mp4"
                    else ("audio/mp4" if ext == "m4a" else "audio/webm")
                )
                return {
                    "url": url,
                    "mime_type": mime,
                    "content_length": info.get("filesize") or info.get("filesize_approx"),
                }
    except Exception as exc:
        if is_upstream_rate_limit_error(exc):
            raise UpstreamRateLimitError("yt-dlp audio rate-limited") from exc
    return None


def _query_single_piped_mirror(base: str, video_id: str, target_format: str):
    req = urllib.request.Request(
        f"{base}/streams/{video_id}",
        headers={"Accept": "application/json", "User-Agent": "Kiddwave/2.0"},
    )
    with safe_urlopen(req, timeout=2.2) as resp:
        status = getattr(resp, "status", 200)
        if status in (403, 429):
            raise UpstreamRateLimitError("Piped mirror rate-limited")
        if status != 200:
            return None
        data = json.loads(resp.read().decode("utf-8"))
        raw_audio = data.get("audioStreams") or []
        raw_video = data.get("videoStreams") or []
        candidates = []
        if target_format == "mp4":
            for s in raw_video:
                if not isinstance(s, dict) or s.get("videoOnly"):
                    continue
                mime = str(s.get("mimeType") or "video/mp4").split(";")[0]
                clen = s.get("contentLength")
                candidates.append(
                    {
                        "url": s.get("url", ""),
                        "mime_type": mime,
                        "bitrate": int(s.get("bitrate") or 0),
                        "content_length": int(clen) if clen and str(clen).isdigit() else None,
                    }
                )
        else:
            for s in raw_audio:
                if not isinstance(s, dict):
                    continue
                mime = str(s.get("mimeType") or "audio/mp4").split(";")[0]
                clen = s.get("contentLength")
                candidates.append(
                    {
                        "url": s.get("url", ""),
                        "mime_type": mime if mime.startswith("audio/") else "audio/mp4",
                        "bitrate": int(s.get("bitrate") or 0),
                        "content_length": int(clen) if clen and str(clen).isdigit() else None,
                    }
                )
            if not any(is_safe_upstream_audio_url(c.get("url")) for c in candidates):
                for s in raw_video:
                    if not isinstance(s, dict) or s.get("videoOnly"):
                        continue
                    mime = str(s.get("mimeType") or "video/mp4").split(";")[0]
                    clen = s.get("contentLength")
                    candidates.append(
                        {
                            "url": s.get("url", ""),
                            "mime_type": mime,
                            "bitrate": int(s.get("bitrate") or 0),
                            "content_length": int(clen) if clen and str(clen).isdigit() else None,
                        }
                    )
        best = _pick_best_stream(candidates, target_format)
        if best:
            best["kind"] = "direct"
            best["source"] = "youtube"
        return best


def _resolve_via_piped(video_id: str, target_format: str = "audio"):
    saw_rate_limit = False
    with ThreadPoolExecutor(max_workers=len(PIPED_MIRRORS)) as pool:
        futures = [
            pool.submit(_query_single_piped_mirror, base, video_id, target_format)
            for base in PIPED_MIRRORS
        ]
        for fut in as_completed(futures, timeout=2.8):
            try:
                res = fut.result()
                if res:
                    return res
            except UpstreamRateLimitError:
                saw_rate_limit = True
            except Exception:
                continue
    if saw_rate_limit:
        raise UpstreamRateLimitError("Piped audio mirrors rate-limited")
    return None


def _query_single_invidious_mirror(base: str, video_id: str, target_format: str):
    req = urllib.request.Request(
        f"{base}/api/v1/videos/{video_id}",
        headers={"Accept": "application/json", "User-Agent": "Kiddwave/2.0"},
    )
    with safe_urlopen(req, timeout=2.2) as resp:
        status = getattr(resp, "status", 200)
        if status in (403, 429):
            raise UpstreamRateLimitError("Invidious mirror rate-limited")
        if status != 200:
            return None
        data = json.loads(resp.read().decode("utf-8"))
        adaptive = data.get("adaptiveFormats") or []
        muxed = data.get("formatStreams") or []
        candidates = []
        if target_format == "mp4":
            for f in muxed:
                if not isinstance(f, dict):
                    continue
                mime_raw = str(f.get("type") or "video/mp4")
                clen = f.get("clen")
                candidates.append(
                    {
                        "url": f.get("url", ""),
                        "mime_type": mime_raw.split(";")[0] or "video/mp4",
                        "bitrate": int(f.get("bitrate") or 0),
                        "content_length": int(clen) if clen and str(clen).isdigit() else None,
                    }
                )
        else:
            for f in adaptive:
                if not isinstance(f, dict):
                    continue
                mime_raw = str(f.get("type") or "")
                if not mime_raw.startswith("audio/"):
                    continue
                clen = f.get("clen")
                candidates.append(
                    {
                        "url": f.get("url", ""),
                        "mime_type": mime_raw.split(";")[0] or "audio/mp4",
                        "bitrate": int(f.get("bitrate") or 0),
                        "content_length": int(clen) if clen and str(clen).isdigit() else None,
                    }
                )
            if not any(is_safe_upstream_audio_url(c.get("url")) for c in candidates):
                for f in muxed:
                    if not isinstance(f, dict):
                        continue
                    mime_raw = str(f.get("type") or "video/mp4")
                    clen = f.get("clen")
                    candidates.append(
                        {
                            "url": f.get("url", ""),
                            "mime_type": mime_raw.split(";")[0] or "video/mp4",
                            "bitrate": int(f.get("bitrate") or 0),
                            "content_length": int(clen) if clen and str(clen).isdigit() else None,
                        }
                    )
        best = _pick_best_stream(candidates, target_format)
        if best:
            best["kind"] = "direct"
            best["source"] = "youtube"
        return best


def _resolve_via_invidious(video_id: str, target_format: str = "audio"):
    saw_rate_limit = False
    with ThreadPoolExecutor(max_workers=len(INVIDIOUS_MIRRORS)) as pool:
        futures = [
            pool.submit(_query_single_invidious_mirror, base, video_id, target_format)
            for base in INVIDIOUS_MIRRORS
        ]
        for fut in as_completed(futures, timeout=2.8):
            try:
                res = fut.result()
                if res:
                    return res
            except UpstreamRateLimitError:
                saw_rate_limit = True
            except Exception:
                continue
    if saw_rate_limit:
        raise UpstreamRateLimitError("Invidious audio mirrors rate-limited")
    return None


def resolve_audio_stream_with_status(
    video_id: str, target_format: str = "audio", hints: dict | None = None
) -> tuple[dict | None, bool]:
    """
    Resolves an audio/video stream URL with anti-ban cooldown, Piped/Invidious fallback,
    and verified SoundCloud/Audius fallback when YouTube datacenter IPs are blocked.
    Returns (stream_dict_or_none, rate_limited).
    """
    if not is_valid_video_id(video_id):
        return None, False
    fmt = "mp4" if target_format == "mp4" else "audio"
    cache_key = f"{video_id}:{fmt}"
    cached = _AUDIO_CACHE.get(cache_key)
    if cached is not None:
        return cached, False

    acquired = EXTRACTION_SEMAPHORE.acquire(timeout=2.0)
    if not acquired:
        return None, True
    try:
        stream = None
        saw_rate_limit = False

        if not is_youtube_cooled_down():
            try:
                stream = _resolve_via_innertube(video_id, fmt)
                if stream:
                    stream["kind"] = "direct"
                    stream["source"] = "youtube"
            except UpstreamRateLimitError:
                saw_rate_limit = True
                mark_youtube_cooldown(60.0)
                stream = None

            if not stream and not is_youtube_cooled_down() and yt_dlp is not None:
                try:
                    stream = _resolve_via_ytdlp(video_id, fmt)
                    if stream:
                        stream["kind"] = "direct"
                        stream["source"] = "youtube"
                except UpstreamRateLimitError:
                    saw_rate_limit = True
                    mark_youtube_cooldown(60.0)
                    stream = None
        else:
            saw_rate_limit = True

        if not stream:
            try:
                stream = _resolve_via_piped(video_id, fmt)
            except UpstreamRateLimitError:
                saw_rate_limit = True
                stream = None
            except Exception:
                stream = None

        if not stream:
            try:
                stream = _resolve_via_invidious(video_id, fmt)
            except UpstreamRateLimitError:
                saw_rate_limit = True
                stream = None
            except Exception:
                stream = None

        if not stream and hints:
            stream = _resolve_via_fallback(hints)

        if stream and is_safe_upstream_audio_url(stream.get("url")):
            _AUDIO_CACHE.set(cache_key, stream)
            return stream, False
        return None, saw_rate_limit
    finally:
        EXTRACTION_SEMAPHORE.release()


def resolve_audio_stream(video_id: str, target_format: str = "audio", hints: dict | None = None):
    stream, _ = resolve_audio_stream_with_status(video_id, target_format, hints)
    return stream


class handler(BaseHTTPRequestHandler):
    def version_string(self):
        return "Kiddwave"

    def do_OPTIONS(self):
        cors_ok, cors_headers = evaluate_cors(
            self.headers.get("origin"), self.headers.get("host")
        )
        if not cors_ok:
            self._send_json(403, {"error": "Origin not allowed."}, extra_headers=cors_headers)
            return
        self.send_response(204)
        for k, v in cors_headers.items():
            self.send_header(k, v)
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()

    def do_GET(self):
        try:
            cors_ok, cors_headers = evaluate_cors(
                self.headers.get("origin"), self.headers.get("host")
            )
            if not cors_ok:
                self._send_json(403, {"error": "Origin not allowed."}, extra_headers=cors_headers)
                return

            if is_blocked_user_agent(self.headers.get("user-agent")):
                self._send_json(
                    403,
                    {"error": "Automated requests are not permitted."},
                    extra_headers=cors_headers,
                )
                return

            if len(self.path) > 2048 or "\x00" in self.path:
                self._send_json(400, {"error": "Invalid request."}, extra_headers=cors_headers)
                return

            client_ip = extract_client_ip(
                self.headers,
                self.client_address[0] if self.client_address else "unknown",
            )
            if is_rate_limited(client_ip, bucket="audio"):
                self._send_json(
                    429,
                    {"error": "Too many requests."},
                    extra_headers={**cors_headers, "Retry-After": "60"},
                )
                return

            parsed = urlparse(self.path)
            params = parse_qs(parsed.query, keep_blank_values=False)

            if "url" in params:
                self._send_json(
                    400,
                    {"error": "Arbitrary URL parameters are not permitted."},
                    extra_headers=cors_headers,
                )
                return

            raw_vid = params.get("v", params.get("id", [""]))[0]
            if not verify_request_signature(
                self.headers,
                params,
                "/api/audio",
                raw_vid.strip(),
                allow_query_params=True,
            ):
                self._send_json(
                    403,
                    {"error": "Invalid or expired request signature."},
                    extra_headers=cors_headers,
                )
                return

            video_id = validate_audio_video_id(raw_vid)
            probe = params.get("probe", ["0"])[0] == "1"
            is_download = params.get("download", ["0"])[0] == "1"
            req_format = str(params.get("format", ["audio"])[0] or "audio").lower()
            target_format = "mp4" if req_format == "mp4" else "audio"
            hints = sanitize_track_hints(
                params.get("title", [""])[0],
                params.get("artist", [""])[0],
                params.get("dur", ["0"])[0],
            )

            if not video_id:
                self._send_json(400, {"error": "Invalid video ID."}, extra_headers=cors_headers)
                return

            stream, rate_limited = resolve_audio_stream_with_status(video_id, target_format, hints)
            if probe:
                if not stream and rate_limited:
                    self._send_json(
                        503,
                        {
                            "available": False,
                            "mimeType": None,
                            "rateLimited": True,
                            "error": "Audio providers are temporarily busy. Please try again in a few moments.",
                        },
                        extra_headers={**cors_headers, "Retry-After": "15"},
                    )
                    return
                self._send_json(
                    200,
                    {
                        "available": bool(stream),
                        "mimeType": stream["mime_type"] if stream else None,
                        "fallbackSource": (
                            stream.get("source")
                            if (stream and stream.get("source") not in (None, "youtube"))
                            else None
                        ),
                    },
                    extra_headers=cors_headers,
                )
                return

            if not stream or not is_safe_upstream_audio_url(stream.get("url")):
                if rate_limited:
                    self._send_json(
                        503,
                        {
                            "error": "Audio providers are temporarily busy. Please try again in a few moments.",
                            "rateLimited": True,
                        },
                        extra_headers={**cors_headers, "Retry-After": "15"},
                    )
                    return
                self._send_json(404, {"error": "Audio stream unavailable."}, extra_headers=cors_headers)
                return

            if is_download:
                try:
                    if stream.get("kind") == "hls":
                        assembled = _fetch_hls_fmp4_buffer(video_id, target_format, stream["url"])
                        if not assembled:
                            _AUDIO_CACHE.delete(f"{video_id}:{target_format}")
                            self._send_json(502, {"error": "Download stream assembly unavailable."}, extra_headers=cors_headers)
                            return
                        data = assembled["buffer"]
                        out_mime = assembled["mime_type"]
                    else:
                        dl_req = urllib.request.Request(
                            stream["url"],
                            headers={
                                "User-Agent": "Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36",
                            },
                        )
                        with safe_urlopen(dl_req, timeout=8.5) as resp:
                            data = resp.read(_MAX_DOWNLOAD_BYTES + 1)
                            if len(data) > _MAX_DOWNLOAD_BYTES:
                                data = data[:_MAX_DOWNLOAD_BYTES]
                        out_mime = stream["mime_type"]

                    ext = _ext_for_mime(out_mime, target_format)
                    raw_filename = params.get("filename", [f"kiddwave-{video_id}"])[0]
                    safe_name = sanitize_download_filename(raw_filename, ext)
                    self.send_response(200)
                    self.send_header("Content-Type", out_mime)
                    self.send_header("Content-Length", str(len(data)))
                    self.send_header("Content-Disposition", f'attachment; filename="{safe_name}"')
                    self.send_header("Cache-Control", "no-store")
                    self.send_header("X-Content-Type-Options", "nosniff")
                    self.send_header("X-Frame-Options", "DENY")
                    for k, v in cors_headers.items():
                        self.send_header(k, v)
                    self.end_headers()
                    self.wfile.write(data)
                    return
                except urllib.error.HTTPError as exc:
                    _AUDIO_CACHE.delete(f"{video_id}:{target_format}")
                    if exc.code in (403, 429):
                        mark_youtube_cooldown(60.0)
                        self._send_json(
                            503,
                            {"error": "Audio providers are temporarily busy.", "rateLimited": True},
                            extra_headers={**cors_headers, "Retry-After": "15"},
                        )
                        return
                    self._send_json(502, {"error": "Download upstream unavailable."}, extra_headers=cors_headers)
                    return
                except Exception:
                    _AUDIO_CACHE.delete(f"{video_id}:{target_format}")
                    self._send_json(502, {"error": "Download upstream unavailable."}, extra_headers=cors_headers)
                    return

            range_hdr = self.headers.get("range", "")
            m = re.match(r"^bytes=(\d+)-(\d*)$", range_hdr.strip(), re.I)
            start = int(m.group(1)) if m else 0
            req_end = int(m.group(2)) if (m and m.group(2)) else None

            if stream.get("kind") == "hls":
                try:
                    assembled = _fetch_hls_fmp4_buffer(video_id, target_format, stream["url"])
                    if not assembled:
                        _AUDIO_CACHE.delete(f"{video_id}:{target_format}")
                        self._send_json(502, {"error": "Audio HLS assembly unavailable."}, extra_headers=cors_headers)
                        return
                    buf = assembled["buffer"]
                    total_len = len(buf)
                    if start >= total_len:
                        start = max(0, total_len - 1)
                    end = start + _CHUNK_BYTES - 1
                    if req_end is not None and req_end >= start:
                        end = min(end, req_end)
                    end = max(start, min(end, total_len - 1))
                    slice_bytes = buf[start : end + 1]
                    self.send_response(206)
                    self.send_header("Content-Type", assembled["mime_type"])
                    self.send_header("Accept-Ranges", "bytes")
                    self.send_header("Content-Length", str(len(slice_bytes)))
                    self.send_header("Content-Range", f"bytes {start}-{start + len(slice_bytes) - 1}/{total_len}")
                    self.send_header("Cache-Control", "no-store")
                    self.send_header("X-Content-Type-Options", "nosniff")
                    self.send_header("X-Frame-Options", "DENY")
                    for k, v in cors_headers.items():
                        self.send_header(k, v)
                    self.end_headers()
                    self.wfile.write(slice_bytes)
                    return
                except Exception:
                    _AUDIO_CACHE.delete(f"{video_id}:{target_format}")
                    self._send_json(502, {"error": "Audio upstream unavailable."}, extra_headers=cors_headers)
                    return

            total = stream.get("content_length")
            end = start + _CHUNK_BYTES - 1
            if req_end is not None and req_end >= start:
                end = min(end, req_end)
            if total:
                if start >= total:
                    start = max(0, total - 1)
                end = min(end, total - 1)
            end = max(start, end)

            try:
                upstream_req = urllib.request.Request(
                    stream["url"],
                    headers={
                        "Range": f"bytes={start}-{end}",
                        "User-Agent": "Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36",
                    },
                )
                with safe_urlopen(upstream_req, timeout=6) as resp:
                    data = resp.read(_CHUNK_BYTES + 1024)
                    if len(data) > _CHUNK_BYTES:
                        data = data[:_CHUNK_BYTES]
                    self.send_response(206 if resp.status in (200, 206) else resp.status)
                    self.send_header("Content-Type", stream["mime_type"])
                    self.send_header("Accept-Ranges", "bytes")
                    self.send_header("Content-Length", str(len(data)))
                    cr = resp.headers.get("Content-Range")
                    if cr:
                        self.send_header("Content-Range", cr)
                    elif total:
                        self.send_header("Content-Range", f"bytes {start}-{start + len(data) - 1}/{total}")
                    self.send_header("Cache-Control", "no-store")
                    self.send_header("X-Content-Type-Options", "nosniff")
                    self.send_header("X-Frame-Options", "DENY")
                    for k, v in cors_headers.items():
                        self.send_header(k, v)
                    self.end_headers()
                    self.wfile.write(data)
            except urllib.error.HTTPError as exc:
                _AUDIO_CACHE.delete(f"{video_id}:{target_format}")
                if exc.code in (403, 429):
                    mark_youtube_cooldown(60.0)
                    self._send_json(
                        503,
                        {
                            "error": "Audio providers are temporarily busy. Please try again in a few moments.",
                            "rateLimited": True,
                        },
                        extra_headers={**cors_headers, "Retry-After": "15"},
                    )
                    return
                self._send_json(502, {"error": "Audio upstream unavailable."}, extra_headers=cors_headers)
            except Exception:
                _AUDIO_CACHE.delete(f"{video_id}:{target_format}")
                self._send_json(502, {"error": "Audio upstream unavailable."}, extra_headers=cors_headers)
        except Exception:
            self._send_json(500, {"error": "Internal server error."})

    def do_POST(self):
        self._send_json(405, {"error": "Method not allowed."})

    def do_PUT(self):
        self._send_json(405, {"error": "Method not allowed."})

    def do_DELETE(self):
        self._send_json(405, {"error": "Method not allowed."})

    def _send_json(self, status_code: int, payload, extra_headers=None):
        body = json.dumps(payload).encode("utf-8")
        self.send_response(status_code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "DENY")
        self.send_header("Referrer-Policy", "strict-origin-when-cross-origin")
        self.send_header("Cache-Control", "no-store")
        if extra_headers:
            for k, v in extra_headers.items():
                self.send_header(k, v)
        self.end_headers()
        self.wfile.write(body)
