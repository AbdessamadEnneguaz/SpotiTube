import { isSafeUpstreamAudioUrl, safeFetchWithValidatedRedirects } from './requestGuard.ts';

export interface TrackLookupHints {
  title: string;
  artist: string;
  durationSeconds: number;
}

export interface FallbackResolvedStream {
  url: string;
  mimeType: string;
  contentLength: number | null;
  kind: 'direct' | 'hls';
  source: 'soundcloud' | 'audius';
  expiresAt: number;
}

const FALLBACK_CACHE_TTL_MS = 10 * 60 * 1000;
const SOUNDCLOUD_CLIENT_ID_TTL_MS = 6 * 60 * 60 * 1000;
const UNWANTED_VARIANT_TOKENS = [
  'slowed',
  'reverb',
  'nightcore',
  'karaoke',
  'instrumental',
  '8d',
  'sped up',
  'mashup',
  'cover',
  'remix',
  'live',
];

let cachedScClientId: { id: string; expiresAt: number } | null = null;

function normalizeHintString(raw: unknown, maxLen: number): string {
  const s = String(raw ?? '')
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/(?:https?|ftp|file|javascript|data):/gi, '')
    .replace(/[<>{}\\"'`]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return s.slice(0, maxLen).trim();
}

export function sanitizeTrackHints(
  rawTitle?: unknown,
  rawArtist?: unknown,
  rawDuration?: unknown
): TrackLookupHints | null {
  const title = normalizeHintString(rawTitle, 120);
  const artist = normalizeHintString(rawArtist, 80);
  if (!title || title.length < 2) return null;
  const parsedDur = Number.parseInt(String(rawDuration ?? '0'), 10);
  const durationSeconds =
    Number.isFinite(parsedDur) && parsedDur > 0 && parsedDur <= 7200 ? parsedDur : 0;
  return { title, artist, durationSeconds };
}

const NOISE_TOKENS = new Set([
  'ft',
  'feat',
  'featuring',
  'official',
  'officiel',
  'officielle',
  'exclusive',
  'video',
  'audio',
  'clip',
  'music',
  'lyrics',
  'lyric',
  'visualizer',
  'visualiser',
  'hd',
  '4k',
  'hq',
  'mv',
  'prod',
  'by',
  'topic',
  'vevo',
  'فيديو',
  'كليب',
  'حصري',
  'حصريا',
  'رسمي',
  'كلمات',
]);

function normalizeTextForTokens(input: string): string {
  return input
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/گ/g, 'ك');
}

function tokenizeWords(input: string): string[] {
  return normalizeTextForTokens(input)
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 2 && !NOISE_TOKENS.has(w));
}

function extractStandaloneNumbers(input: string): string[] {
  const tokens = normalizeTextForTokens(input)
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/);
  return tokens.filter((w) => /^\d{1,3}$/.test(w));
}

function stripBalancedBrackets(input: string): string {
  let out = input;
  for (let i = 0; i < 2; i += 1) {
    out = out
      .replace(/\([^()]*\)/g, ' ')
      .replace(/\[[^\[\]]*\]/g, ' ')
      .replace(/【[^【】]*】/g, ' ');
  }
  return out.replace(/[()\[\]【】]/g, ' ').replace(/\s+/g, ' ').trim();
}

export function cleanFallbackTitle(rawTitle: string): string {
  const withoutBrackets = stripBalancedBrackets(rawTitle);
  const candidate = withoutBrackets.length >= 3 ? withoutBrackets : rawTitle;
  const cleaned = candidate
    .replace(/\bm\s*\/\s*v\b/gi, ' ')
    .replace(
      /\b(?:official\s+(?:music\s+|lyric\s+|audio\s+)?video|official\s+audio|clip\s+officiel|audio\s+officiel|exclusive\s+music\s+video|lyric\s+video|music\s+video|visualizer|visualiser|full\s+song|prod\.?\s+by\b.*)$/gi,
      ' '
    )
    .replace(/\b(?:prod\.?\s*by)\s+[^-|/]+/gi, ' ')
    .replace(/(?:فيديو\s*كليب\s*حصري|فيديو\s*كليب|حصريا|حصري|كلمات\s*الأغنية)/g, ' ')
    .replace(/\s*[-–—/|]+\s*$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned.length >= 2 ? cleaned : rawTitle.trim();
}

function cleanFallbackArtist(rawArtist: string): string {
  const primary = rawArtist.split('|')[0]?.trim() || rawArtist.trim();
  return primary
    .replace(/\s*-\s*topic$/i, '')
    .replace(/vevo$/i, '')
    .replace(/\bofficial\b/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function buildFallbackSearchQueries(hints: TrackLookupHints): string[] {
  const seen = new Set<string>();
  const queries: string[] = [];
  const pushQuery = (q: string) => {
    const trimmed = q.replace(/\s+/g, ' ').trim().slice(0, 120);
    if (trimmed.length < 2) return;
    const key = normalizeTextForTokens(trimmed);
    if (!key || seen.has(key)) return;
    seen.add(key);
    queries.push(trimmed);
  };

  const pipeParts = hints.title
    .split('|')
    .map((p) => cleanFallbackTitle(p))
    .filter((p) => p.length >= 2);
  const primaryTitle = pipeParts[0] || cleanFallbackTitle(hints.title);
  const cleanArtist = cleanFallbackArtist(hints.artist);
  const primaryNorm = normalizeTextForTokens(primaryTitle);
  const artistNorm = normalizeTextForTokens(cleanArtist);
  const titleHasArtist = Boolean(artistNorm.length >= 3 && primaryNorm.includes(artistNorm));

  if (cleanArtist && !titleHasArtist) {
    pushQuery(`${primaryTitle} ${cleanArtist}`);
  }
  pushQuery(primaryTitle);

  const dashSplit = primaryTitle.split(/\s+[-–—]\s+/);
  if (dashSplit.length >= 2) {
    const songPart = dashSplit[dashSplit.length - 1]?.trim();
    if (songPart && songPart.length >= 2 && cleanArtist) {
      pushQuery(`${songPart} ${cleanArtist}`);
    }
  }

  if (pipeParts.length >= 2) {
    pushQuery(pipeParts[1]);
  }

  if (queries.length < 3) {
    pushQuery(`${hints.title} ${hints.artist}`);
  }

  return queries.slice(0, 3);
}

function tokenMatchesCandidate(tok: string, candTokens: Set<string>, candCompact: string): boolean {
  if (candTokens.has(tok)) return true;
  if (tok.length >= 6 && candCompact.includes(tok)) return true;
  return false;
}

export function scoreFallbackCandidate(params: {
  candidateTitle: string;
  candidateArtist: string;
  candidateDurationSec: number;
  targetTitle: string;
  targetArtist: string;
  targetDurationSec: number;
  isProgressive: boolean;
}): number {
  const {
    candidateTitle,
    candidateArtist,
    candidateDurationSec,
    targetTitle,
    targetArtist,
    targetDurationSec,
    isProgressive,
  } = params;

  if (candidateDurationSec < 45 || candidateDurationSec > 900) return -10_000;

  const targetTitleTokens = tokenizeWords(targetTitle);
  const primaryCleanTitle = cleanFallbackTitle(targetTitle.split('|')[0] || targetTitle);
  const cleanTitleTokens = tokenizeWords(primaryCleanTitle);
  const targetArtistTokens = tokenizeWords(cleanFallbackArtist(targetArtist) || targetArtist);
  const candTextLower = `${candidateTitle} ${candidateArtist}`.toLowerCase();
  const candTokenList = tokenizeWords(`${candidateTitle} ${candidateArtist}`);
  const candTokens = new Set(candTokenList);
  const candCompact = candTokenList.join('');

  if (targetTitleTokens.length === 0 && cleanTitleTokens.length === 0 && targetArtistTokens.length === 0) {
    return -10_000;
  }

  const countMatches = (tokens: string[]) =>
    tokens.reduce((acc, tok) => acc + (tokenMatchesCandidate(tok, candTokens, candCompact) ? 1 : 0), 0);

  const fullMatches = countMatches(targetTitleTokens);
  const cleanMatches = countMatches(cleanTitleTokens);
  const bestRatio = Math.max(
    targetTitleTokens.length > 0 ? fullMatches / targetTitleTokens.length : 0,
    cleanTitleTokens.length > 0 ? cleanMatches / cleanTitleTokens.length : 0
  );

  if ((targetTitleTokens.length > 0 || cleanTitleTokens.length > 0) && bestRatio === 0) {
    return -10_000;
  }

  let score = Math.round(bestRatio * 120);

  if (targetArtistTokens.length > 0) {
    const artistMatches = countMatches(targetArtistTokens);
    score += Math.round((artistMatches / targetArtistTokens.length) * 70);
  }

  // Prevent matching the wrong numbered part/sequel (e.g. "Track 7" vs "Track 4")
  const targetNums = extractStandaloneNumbers(primaryCleanTitle);
  if (targetNums.length > 0) {
    const candNums = new Set(extractStandaloneNumbers(candidateTitle));
    const missingAny = targetNums.some((n) => !candNums.has(n));
    if (missingAny) {
      const hasConflictingNum = [...candNums].some((n) => !targetNums.includes(n));
      score -= hasConflictingNum ? 180 : 60;
    }
  }

  // Penalize unwanted edits/covers/remixes unless explicitly in the target title
  const targetLower = targetTitle.toLowerCase();
  for (const bad of UNWANTED_VARIANT_TOKENS) {
    if (candTextLower.includes(bad) && !targetLower.includes(bad)) {
      score -= bad === 'remix' || bad === 'cover' || bad === 'live' ? 45 : 140;
    }
  }

  // Reward duration closeness when target duration is known
  if (targetDurationSec > 0) {
    const diff = Math.abs(candidateDurationSec - targetDurationSec);
    if (diff <= 8) score += 60;
    else if (diff <= 20) score += 35;
    else if (diff <= 45) score += 10;
    else score -= Math.min(120, Math.round(diff / 2));
  }

  if (isProgressive) {
    score += 25;
  }

  return score;
}

export async function fetchSoundCloudClientId(): Promise<string | null> {
  if (cachedScClientId && Date.now() < cachedScClientId.expiresAt) {
    return cachedScClientId.id;
  }

  try {
    const pageRes = await fetch('https://soundcloud.com/search/sounds?q=music', {
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      },
      signal: AbortSignal.timeout(4500),
    });
    if (!pageRes.ok) return null;
    const html = await pageRes.text();
    const assetMatches = [
      ...new Set(html.match(/https:\/\/a-v2\.sndcdn\.com\/assets\/[0-9a-f-]+\.js/g) || []),
    ];
    for (const jsUrl of assetMatches.slice(-5).reverse()) {
      try {
        const jsRes = await fetch(jsUrl, { signal: AbortSignal.timeout(3500) });
        if (!jsRes.ok) continue;
        const js = await jsRes.text();
        const match =
          js.match(/client_id:"([a-zA-Z0-9]{20,40})"/) ||
          js.match(/client_id=([a-zA-Z0-9]{20,40})/);
        if (match?.[1]) {
          cachedScClientId = {
            id: match[1],
            expiresAt: Date.now() + SOUNDCLOUD_CLIENT_ID_TTL_MS,
          };
          return match[1];
        }
      } catch {
        // try next bundle
      }
    }
  } catch {
    // SoundCloud lookup failed
  }
  return null;
}

export async function resolveSoundCloudStream(
  hints: TrackLookupHints
): Promise<FallbackResolvedStream | null> {
  let clientId = await fetchSoundCloudClientId();
  if (!clientId) return null;

  const queries = buildFallbackSearchQueries(hints);
  const triedTrUrls = new Set<string>();
  let refreshedClientId = false;

  for (const query of queries) {
    try {
      let searchRes = await fetch(
        `https://api-v2.soundcloud.com/search/tracks?q=${encodeURIComponent(query)}&client_id=${encodeURIComponent(clientId)}&limit=20`,
        {
          headers: {
            Accept: 'application/json',
            'User-Agent': 'Mozilla/5.0',
          },
          signal: AbortSignal.timeout(4500),
        }
      );
      if (searchRes.status === 401 && !refreshedClientId) {
        refreshedClientId = true;
        cachedScClientId = null;
        const freshId = await fetchSoundCloudClientId();
        if (!freshId) return null;
        clientId = freshId;
        searchRes = await fetch(
          `https://api-v2.soundcloud.com/search/tracks?q=${encodeURIComponent(query)}&client_id=${encodeURIComponent(clientId)}&limit=20`,
          {
            headers: {
              Accept: 'application/json',
              'User-Agent': 'Mozilla/5.0',
            },
            signal: AbortSignal.timeout(4500),
          }
        );
      }
      if (!searchRes.ok) continue;
      const data = (await searchRes.json()) as { collection?: any[] };
      const collection = Array.isArray(data?.collection) ? data.collection : [];

      const ranked = collection
        .map((item) => {
          if (!item || item.snipped) return null;
          const transcodings: any[] = Array.isArray(item?.media?.transcodings)
            ? item.media.transcodings
            : [];
          const usable = transcodings.filter(
            (t) =>
              t &&
              !t.snipped &&
              typeof t.url === 'string' &&
              t.url.startsWith('https://api-v2.soundcloud.com/') &&
              (t.format?.protocol === 'progressive' || t.format?.protocol === 'hls')
          );
          if (usable.length === 0) return null;

          const prog = usable.find((t) => t.format?.protocol === 'progressive');
          const hls =
            usable.find(
              (t) =>
                t.format?.protocol === 'hls' &&
                String(t.format?.mime_type || '').includes('audio/mp4')
            ) || usable.find((t) => t.format?.protocol === 'hls');
          const pickedTr = prog || hls;
          if (!pickedTr) return null;

          const durSec = Math.round((Number(item.duration) || 0) / 1000);
          const score = scoreFallbackCandidate({
            candidateTitle: String(item.title || ''),
            candidateArtist: String(item.user?.username || ''),
            candidateDurationSec: durSec,
            targetTitle: hints.title,
            targetArtist: hints.artist,
            targetDurationSec: hints.durationSeconds,
            isProgressive: pickedTr.format?.protocol === 'progressive',
          });
          if (score < 40) return null;
          return { item, pickedTr, score };
        })
        .filter((x): x is NonNullable<typeof x> => Boolean(x))
        .sort((a, b) => b.score - a.score);

      for (const candidate of ranked.slice(0, 5)) {
        const baseTrUrl = String(candidate.pickedTr.url);
        if (triedTrUrls.has(baseTrUrl)) continue;
        triedTrUrls.add(baseTrUrl);
        try {
          const sep = baseTrUrl.includes('?') ? '&' : '?';
          const trUrl = `${baseTrUrl}${sep}client_id=${encodeURIComponent(clientId)}`;
          if (!isSafeUpstreamAudioUrl(trUrl)) continue;
          const trRes = await safeFetchWithValidatedRedirects(trUrl, {
            headers: { Accept: 'application/json' },
            signal: AbortSignal.timeout(4500),
          });
          if (!trRes.ok) continue;
          const trJson = (await trRes.json()) as { url?: string };
          const streamUrl = typeof trJson?.url === 'string' ? trJson.url : '';
          if (!isSafeUpstreamAudioUrl(streamUrl)) continue;

          const isProg = candidate.pickedTr.format?.protocol === 'progressive';
          const rawMime = String(candidate.pickedTr.format?.mime_type || '');
          const mimeBase =
            rawMime.split(';')[0].trim() || (isProg ? 'audio/mpeg' : 'audio/mp4');
          return {
            url: streamUrl,
            mimeType: isProg && mimeBase.includes('mpeg') ? 'audio/mpeg' : mimeBase,
            contentLength: null,
            kind: isProg ? 'direct' : 'hls',
            source: 'soundcloud',
            expiresAt: Date.now() + FALLBACK_CACHE_TTL_MS,
          };
        } catch {
          // try next candidate
        }
      }
    } catch {
      // try next query
    }
  }
  return null;
}

export async function resolveAudiusStream(
  hints: TrackLookupHints
): Promise<FallbackResolvedStream | null> {
  const queries = buildFallbackSearchQueries(hints).slice(0, 2);
  for (const query of queries) {
    try {
      const res = await fetch(
        `https://api.audius.co/v1/tracks/search?query=${encodeURIComponent(query)}&app_name=Kiddwave`,
        {
          headers: { Accept: 'application/json' },
          signal: AbortSignal.timeout(4000),
        }
      );
      if (!res.ok) continue;
      const data = (await res.json()) as { data?: any[] };
      const list = Array.isArray(data?.data) ? data.data : [];

      const ranked = list
        .map((item) => {
          if (!item?.id) return null;
          const score = scoreFallbackCandidate({
            candidateTitle: String(item.title || ''),
            candidateArtist: String(item.user?.name || ''),
            candidateDurationSec: Number(item.duration) || 0,
            targetTitle: hints.title,
            targetArtist: hints.artist,
            targetDurationSec: hints.durationSeconds,
            isProgressive: true,
          });
          if (score < 70) return null;
          return { item, score };
        })
        .filter((x): x is NonNullable<typeof x> => Boolean(x))
        .sort((a, b) => b.score - a.score);

      const best = ranked[0];
      if (!best) continue;

      const streamUrl = `https://api.audius.co/v1/tracks/${encodeURIComponent(String(best.item.id))}/stream?app_name=Kiddwave`;
      if (!isSafeUpstreamAudioUrl(streamUrl)) continue;
      return {
        url: streamUrl,
        mimeType: 'audio/mpeg',
        contentLength: null,
        kind: 'direct',
        source: 'audius',
        expiresAt: Date.now() + FALLBACK_CACHE_TTL_MS,
      };
    } catch {
      // try next query
    }
  }
  return null;
}

export async function resolveFallbackAudioStream(
  hints: TrackLookupHints
): Promise<FallbackResolvedStream | null> {
  const sc = await resolveSoundCloudStream(hints);
  if (sc) return sc;
  return resolveAudiusStream(hints);
}

export function parseHlsSegmentUrls(m3u8Text: string, baseUrl: string): string[] {
  const urls: string[] = [];
  const lines = m3u8Text.split(/\r?\n/);

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    if (line.startsWith('#EXT-X-MAP:')) {
      const match = /URI="([^"]+)"/i.exec(line);
      if (match?.[1]) {
        try {
          const abs = new URL(match[1], baseUrl).toString();
          if (isSafeUpstreamAudioUrl(abs)) urls.push(abs);
        } catch {
          // ignore malformed URI
        }
      }
      continue;
    }
    if (line.startsWith('#')) continue;
    try {
      const abs = new URL(line, baseUrl).toString();
      if (isSafeUpstreamAudioUrl(abs)) urls.push(abs);
    } catch {
      // ignore malformed segment URI
    }
  }
  return urls;
}

export async function fetchHlsFmp4Buffer(
  m3u8Url: string,
  maxBytes: number = 48 * 1024 * 1024
): Promise<{ buffer: Buffer; mimeType: string } | null> {
  if (!isSafeUpstreamAudioUrl(m3u8Url)) return null;
  const playlistRes = await safeFetchWithValidatedRedirects(m3u8Url, {
    signal: AbortSignal.timeout(6000),
  });
  if (!playlistRes.ok) return null;
  const playlistText = await playlistRes.text();
  if (/#EXT-X-KEY:/i.test(playlistText) && !/METHOD=NONE/i.test(playlistText)) {
    return null; // Reject encrypted HLS playlists cleanly
  }

  const segUrls = parseHlsSegmentUrls(playlistText, m3u8Url);
  if (segUrls.length === 0 || segUrls.length > 400) return null;

  const results: (Buffer | null)[] = new Array(segUrls.length).fill(null);
  let totalBytes = 0;
  let nextIdx = 0;
  const concurrency = Math.min(6, segUrls.length);

  async function worker() {
    while (true) {
      const idx = nextIdx;
      nextIdx += 1;
      if (idx >= segUrls.length) return;
      if (totalBytes > maxBytes) return;
      const segUrl = segUrls[idx];
      const segRes = await safeFetchWithValidatedRedirects(segUrl, {
        signal: AbortSignal.timeout(8000),
      });
      if (!segRes.ok) throw new Error(`Segment ${idx} failed (${segRes.status})`);
      const buf = Buffer.from(await segRes.arrayBuffer());
      totalBytes += buf.length;
      if (totalBytes > maxBytes) throw new Error('HLS stream exceeded size limit');
      results[idx] = buf;
    }
  }

  await Promise.all(Array.from({ length: concurrency }, () => worker()));
  const validParts = results.filter((b): b is Buffer => Boolean(b && b.length > 0));
  if (validParts.length === 0) return null;

  const combined = Buffer.concat(validParts);
  if (combined.length < 1024) return null;

  const firstSegLower = (segUrls[0] || '').toLowerCase();
  const isMp3 = firstSegLower.includes('.mp3');
  const isTs = firstSegLower.includes('.ts');
  return {
    buffer: combined,
    mimeType: isMp3 ? 'audio/mpeg' : isTs ? 'video/mp2t' : 'audio/mp4',
  };
}
