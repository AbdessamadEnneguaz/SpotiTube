import {
  resolveFallbackAudioStream,
  type TrackLookupHints,
} from './fallbackAudio.ts';

const YOUTUBE_ID_RE = /^[0-9A-Za-z_-]{11}$/;
const AUDIO_CACHE_TTL_MS = 15 * 60 * 1000;
const MAX_AUDIO_CACHE = 100;
export const AUDIO_CHUNK_BYTES = 524_288; // 512KB per Range chunk (safe for Express & Vercel limits)

export interface CachedAudioStream {
  url: string;
  mimeType: string;
  contentLength: number | null;
  expiresAt: number;
  kind?: 'direct' | 'hls';
  source?: 'youtube' | 'soundcloud' | 'audius';
}

const audioUrlCache = new Map<string, CachedAudioStream>();

export function isValidAudioVideoId(id: unknown): id is string {
  return typeof id === 'string' && YOUTUBE_ID_RE.test(id);
}

/**
 * SSRF Guard: ensures extracted audio stream URL strictly points to HTTPS *.googlevideo.com
 */
export function isSafeGoogleVideoUrl(rawUrl: unknown): boolean {
  if (typeof rawUrl !== 'string' || !rawUrl.startsWith('https://')) return false;
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === 'https:' && parsed.hostname.endsWith('.googlevideo.com');
  } catch {
    return false;
  }
}

export function clampByteRange(
  rangeHeader: string | undefined,
  totalLength: number | null,
  maxChunkBytes: number = AUDIO_CHUNK_BYTES
): { start: number; end: number } {
  let start = 0;
  let requestedEnd: number | null = null;

  if (rangeHeader) {
    const match = /^bytes=(\d+)-(\d*)$/i.exec(rangeHeader.trim());
    if (match) {
      start = Math.max(0, Number.parseInt(match[1], 10) || 0);
      if (match[2]) {
        const parsedEnd = Number.parseInt(match[2], 10);
        if (!Number.isNaN(parsedEnd) && parsedEnd >= start) {
          requestedEnd = parsedEnd;
        }
      }
    }
  }

  let end = start + maxChunkBytes - 1;
  if (requestedEnd !== null) {
    end = Math.min(end, requestedEnd);
  }
  if (totalLength !== null && totalLength > 0) {
    if (start >= totalLength) {
      start = Math.max(0, totalLength - 1);
    }
    end = Math.min(end, totalLength - 1);
  }
  return { start, end: Math.max(start, end) };
}

export type AudioStreamFormat = 'audio' | 'mp4';

const PIPED_AUDIO_MIRRORS = [
  'https://pipedapi.kavin.rocks',
  'https://pipedapi.adminforge.de',
  'https://api.piped.private.coffee',
  'https://pipedapi.ducks.party',
];

const INVIDIOUS_AUDIO_MIRRORS = [
  'https://inv.nadeko.net',
  'https://invidious.nerdvpn.de',
  'https://yewtu.be',
  'https://invidious.fdn.fr',
  'https://iv.melmac.space',
  'https://inv.tux.pizza',
];

let youtubeAudioCooldownUntil = 0;

function isYoutubeAudioCooledDown(): boolean {
  return Date.now() < youtubeAudioCooldownUntil;
}

export function markYoutubeAudioCooldown(ms = 60_000): void {
  youtubeAudioCooldownUntil = Math.max(youtubeAudioCooldownUntil, Date.now() + ms);
}

class AudioRateLimitError extends Error {}

function isAllowedStreamHost(rawUrl: unknown): boolean {
  if (isSafeGoogleVideoUrl(rawUrl)) return true;
  if (typeof rawUrl !== 'string' || !rawUrl.startsWith('https://') || rawUrl.length > 2048) {
    return false;
  }
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) {
      return false;
    }
    if (parsed.port && parsed.port !== '443') {
      return false;
    }
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'inv.nadeko.net' ||
      host === 'invidious.nerdvpn.de' ||
      host === 'yewtu.be' ||
      host === 'invidious.fdn.fr' ||
      host === 'iv.melmac.space' ||
      host === 'inv.tux.pizza' ||
      host === 'pipedapi.kavin.rocks' ||
      host === 'pipedapi.adminforge.de' ||
      host === 'api.piped.private.coffee' ||
      host === 'pipedapi.ducks.party'
    ) {
      return true;
    }
    return (
      /^[a-z0-9-]+proxy[a-z0-9-]*\.[a-z0-9.-]+$/.test(host) &&
      (host.endsWith('.kavin.rocks') ||
        host.endsWith('.adminforge.de') ||
        host.endsWith('.private.coffee') ||
        host.endsWith('.ducks.party') ||
        host.endsWith('.nadeko.net') ||
        host.endsWith('.nerdvpn.de') ||
        host.endsWith('.yewtu.be') ||
        host.endsWith('.fdn.fr') ||
        host.endsWith('.melmac.space') ||
        host.endsWith('.tux.pizza'))
    );
  } catch {
    return false;
  }
}

interface InnerTubeClientConfig {
  clientName: string;
  clientVersion: string;
  userAgent: string;
  thirdPartyEmbed?: boolean;
}

const INNERTUBE_AUDIO_CLIENTS: InnerTubeClientConfig[] = [
  {
    clientName: 'ANDROID_VR',
    clientVersion: '1.62.27',
    userAgent:
      'com.google.android.apps.youtube.vr.oculus/1.62.27 (Linux; U; Android 12L; eureka-user Build/SQ3A.220605.009.A1) gzip',
  },
  {
    clientName: 'IOS',
    clientVersion: '20.10.4',
    userAgent:
      'com.google.ios.youtube/20.10.4 (iPhone16,2; U; CPU iOS 18_3_2 like Mac OS X;)',
  },
  {
    clientName: 'TVHTML5',
    clientVersion: '7.20250101.19.00',
    userAgent:
      'Mozilla/5.0 (SMART-TV; Linux; Tizen 6.0) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/4.0 Chrome/76.0.3809.146 TV Safari/537.36',
  },
  {
    clientName: 'ANDROID_MUSIC',
    clientVersion: '8.12.53',
    userAgent:
      'com.google.android.apps.youtube.music/8.12.53 (Linux; U; Android 14; Pixel 8) gzip',
  },
];

function selectBestFromInnerTubeData(
  data: any,
  format: AudioStreamFormat
): CachedAudioStream | null {
  const adaptiveFormats = Array.isArray(data?.streamingData?.adaptiveFormats)
    ? data.streamingData.adaptiveFormats
    : [];
  const progressiveFormats = Array.isArray(data?.streamingData?.formats)
    ? data.streamingData.formats
    : [];

  if (format === 'mp4') {
    const muxedMp4 = progressiveFormats.filter(
      (f: any) =>
        typeof f?.mimeType === 'string' &&
        f.mimeType.includes('video/mp4') &&
        isAllowedStreamHost(f?.url)
    );
    const anyMuxed = progressiveFormats.filter(
      (f: any) => typeof f?.mimeType === 'string' && isAllowedStreamHost(f?.url)
    );
    const adaptiveMp4 = adaptiveFormats.filter(
      (f: any) =>
        typeof f?.mimeType === 'string' &&
        f.mimeType.includes('video/mp4') &&
        isAllowedStreamHost(f?.url)
    );
    const pool = muxedMp4.length > 0 ? muxedMp4 : anyMuxed.length > 0 ? anyMuxed : adaptiveMp4;
    if (pool.length === 0) return null;
    pool.sort((a: any, b: any) => (Number(b.bitrate) || 0) - (Number(a.bitrate) || 0));
    const best = pool[0];
    const parsedLen = Number.parseInt(String(best.contentLength || ''), 10);
    return {
      url: String(best.url),
      mimeType: String(best.mimeType || 'video/mp4').split(';')[0] || 'video/mp4',
      contentLength: Number.isFinite(parsedLen) && parsedLen > 0 ? parsedLen : null,
      expiresAt: Date.now() + AUDIO_CACHE_TTL_MS,
    };
  }

  const mp4Audios = adaptiveFormats.filter(
    (f: any) =>
      typeof f?.mimeType === 'string' &&
      f.mimeType.includes('audio/mp4') &&
      isAllowedStreamHost(f?.url)
  );
  const anyAudios = adaptiveFormats.filter(
    (f: any) =>
      typeof f?.mimeType === 'string' &&
      f.mimeType.startsWith('audio/') &&
      isAllowedStreamHost(f?.url)
  );
  const muxedFallback = progressiveFormats.filter(
    (f: any) =>
      typeof f?.mimeType === 'string' &&
      f.mimeType.includes('video/mp4') &&
      isAllowedStreamHost(f?.url)
  );

  const pool =
    mp4Audios.length > 0 ? mp4Audios : anyAudios.length > 0 ? anyAudios : muxedFallback;
  if (pool.length === 0) return null;

  pool.sort((a: any, b: any) => (Number(b.bitrate) || 0) - (Number(a.bitrate) || 0));
  const best = pool[0];
  const parsedLen = Number.parseInt(String(best.contentLength || ''), 10);

  return {
    url: String(best.url),
    mimeType: String(best.mimeType).split(';')[0] || 'audio/mp4',
    contentLength: Number.isFinite(parsedLen) && parsedLen > 0 ? parsedLen : null,
    expiresAt: Date.now() + AUDIO_CACHE_TTL_MS,
  };
}

async function fetchAudioStreamFromInnerTube(
  videoId: string,
  format: AudioStreamFormat = 'audio'
): Promise<CachedAudioStream | null> {
  let sawRateLimit = false;
  for (const cfg of INNERTUBE_AUDIO_CLIENTS) {
    try {
      const context: Record<string, unknown> = {
        client: {
          clientName: cfg.clientName,
          clientVersion: cfg.clientVersion,
          hl: 'en',
          gl: 'US',
        },
      };
      if (cfg.thirdPartyEmbed) {
        context.thirdParty = { embedUrl: 'https://www.youtube.com/' };
      }

      const res = await fetch('https://www.youtube.com/youtubei/v1/player?prettyPrint=false', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Accept-Language': 'en-US,en;q=0.9',
          'User-Agent': cfg.userAgent,
        },
        body: JSON.stringify({
          videoId,
          context,
        }),
        signal: AbortSignal.timeout(4500),
      });

      if (res.status === 429 || res.status === 403) {
        sawRateLimit = true;
        continue;
      }
      if (!res.ok) continue;
      const data = await res.json();
      if (data?.playabilityStatus?.status !== 'OK') {
        const reason = String(data?.playabilityStatus?.reason || '').toLowerCase();
        if (reason.includes('sign in') || reason.includes('429') || reason.includes('rate')) {
          sawRateLimit = true;
        }
        continue;
      }

      const picked = selectBestFromInnerTubeData(data, format);
      if (picked) return picked;
    } catch {
      // try next client
    }
  }
  if (sawRateLimit) throw new AudioRateLimitError('InnerTube verification triggered');
  return null;
}

async function fetchAudioStreamFromPiped(
  videoId: string,
  format: AudioStreamFormat = 'audio'
): Promise<CachedAudioStream | null> {
  let sawRateLimit = false;
  try {
    return await Promise.any(
      PIPED_AUDIO_MIRRORS.map(async (base) => {
        const res = await fetch(`${base}/streams/${encodeURIComponent(videoId)}`, {
          headers: { Accept: 'application/json', 'User-Agent': 'Kiddwave/2.0' },
          signal: AbortSignal.timeout(2500),
        });
        if (res.status === 429 || res.status === 403) {
          sawRateLimit = true;
          throw new Error(`Piped rate-limited (${res.status})`);
        }
        if (!res.ok) throw new Error(`Piped ${res.status}`);
        const data = await res.json();

        const audioStreams = Array.isArray(data?.audioStreams) ? data.audioStreams : [];
        const videoStreams = Array.isArray(data?.videoStreams) ? data.videoStreams : [];

        if (format === 'mp4') {
          const muxedMp4 = videoStreams.filter(
            (s: any) =>
              !s?.videoOnly &&
              String(s?.mimeType || '').includes('video/mp4') &&
              isAllowedStreamHost(s?.url)
          );
          const anyMuxed = videoStreams.filter(
            (s: any) => !s?.videoOnly && isAllowedStreamHost(s?.url)
          );
          const pool = muxedMp4.length > 0 ? muxedMp4 : anyMuxed;
          if (pool.length === 0) throw new Error('No Piped mp4');
          pool.sort((a: any, b: any) => (Number(b.bitrate) || 0) - (Number(a.bitrate) || 0));
          const best = pool[0];
          const parsedLen = Number.parseInt(String(best.contentLength || ''), 10);
          return {
            url: String(best.url),
            mimeType: String(best.mimeType || 'video/mp4').split(';')[0] || 'video/mp4',
            contentLength: Number.isFinite(parsedLen) && parsedLen > 0 ? parsedLen : null,
            expiresAt: Date.now() + AUDIO_CACHE_TTL_MS,
            kind: 'direct' as const,
            source: 'youtube' as const,
          };
        }

        const validAudio = audioStreams.filter((s: any) => isAllowedStreamHost(s?.url));
        const muxedFallback = videoStreams.filter(
          (s: any) => !s?.videoOnly && isAllowedStreamHost(s?.url)
        );
        const candidates = validAudio.length > 0 ? validAudio : muxedFallback;
        if (candidates.length === 0) throw new Error('No Piped audio');
        const mp4s = candidates.filter((s: any) => String(s?.mimeType || '').includes('audio/mp4'));
        const pool = mp4s.length > 0 ? mp4s : candidates;
        pool.sort((a: any, b: any) => (Number(b.bitrate) || 0) - (Number(a.bitrate) || 0));
        const best = pool[0];
        const parsedLen = Number.parseInt(String(best.contentLength || ''), 10);
        return {
          url: String(best.url),
          mimeType: String(best.mimeType || 'audio/mp4').split(';')[0] || 'audio/mp4',
          contentLength: Number.isFinite(parsedLen) && parsedLen > 0 ? parsedLen : null,
          expiresAt: Date.now() + AUDIO_CACHE_TTL_MS,
          kind: 'direct' as const,
          source: 'youtube' as const,
        };
      })
    );
  } catch {
    if (sawRateLimit) throw new AudioRateLimitError('Piped audio rate-limited');
    return null;
  }
}

async function fetchAudioStreamFromInvidious(
  videoId: string,
  format: AudioStreamFormat = 'audio'
): Promise<CachedAudioStream | null> {
  let sawRateLimit = false;
  try {
    return await Promise.any(
      INVIDIOUS_AUDIO_MIRRORS.map(async (base) => {
        const res = await fetch(`${base}/api/v1/videos/${encodeURIComponent(videoId)}`, {
          headers: { Accept: 'application/json', 'User-Agent': 'Kiddwave/2.0' },
          signal: AbortSignal.timeout(2500),
        });
        if (res.status === 429 || res.status === 403) {
          sawRateLimit = true;
          throw new Error(`Invidious rate-limited (${res.status})`);
        }
        if (!res.ok) throw new Error(`Invidious ${res.status}`);
        const data = await res.json();
        const adaptiveFormats = Array.isArray(data?.adaptiveFormats) ? data.adaptiveFormats : [];
        const formatStreams = Array.isArray(data?.formatStreams) ? data.formatStreams : [];

        if (format === 'mp4') {
          const muxedMp4 = formatStreams.filter(
            (f: any) =>
              (String(f?.type || '').includes('video/mp4') ||
                String(f?.container || '').toLowerCase() === 'mp4') &&
              isAllowedStreamHost(f?.url)
          );
          const anyMuxed = formatStreams.filter((f: any) => isAllowedStreamHost(f?.url));
          const pool = muxedMp4.length > 0 ? muxedMp4 : anyMuxed;
          if (pool.length === 0) throw new Error('No Invidious mp4');
          pool.sort((a: any, b: any) => (Number(b.bitrate) || 0) - (Number(a.bitrate) || 0));
          const best = pool[0];
          const parsedLen = Number.parseInt(String(best.clen || ''), 10);
          return {
            url: String(best.url),
            mimeType: String(best.type || 'video/mp4').split(';')[0] || 'video/mp4',
            contentLength: Number.isFinite(parsedLen) && parsedLen > 0 ? parsedLen : null,
            expiresAt: Date.now() + AUDIO_CACHE_TTL_MS,
            kind: 'direct' as const,
            source: 'youtube' as const,
          };
        }

        const validAudio = adaptiveFormats.filter(
          (f: any) =>
            typeof f?.type === 'string' && f.type.startsWith('audio/') && isAllowedStreamHost(f?.url)
        );
        const validMuxed = formatStreams.filter((f: any) => isAllowedStreamHost(f?.url));
        const candidates = validAudio.length > 0 ? validAudio : validMuxed;
        if (candidates.length === 0) throw new Error('No Invidious audio');
        const mp4s = candidates.filter((f: any) => String(f?.type || '').includes('audio/mp4'));
        const pool = mp4s.length > 0 ? mp4s : candidates;
        pool.sort((a: any, b: any) => (Number(b.bitrate) || 0) - (Number(a.bitrate) || 0));
        const best = pool[0];
        const parsedLen = Number.parseInt(String(best.clen || ''), 10);
        return {
          url: String(best.url),
          mimeType: String(best.type || 'audio/mp4').split(';')[0] || 'audio/mp4',
          contentLength: Number.isFinite(parsedLen) && parsedLen > 0 ? parsedLen : null,
          expiresAt: Date.now() + AUDIO_CACHE_TTL_MS,
          kind: 'direct' as const,
          source: 'youtube' as const,
        };
      })
    );
  } catch {
    if (sawRateLimit) throw new AudioRateLimitError('Invidious audio rate-limited');
    return null;
  }
}

export interface AudioResolutionResult {
  stream: CachedAudioStream | null;
  rateLimited: boolean;
}

const inFlightAudioWithStatus = new Map<string, Promise<AudioResolutionResult>>();

export async function resolveAudioStreamWithStatus(
  videoId: string,
  format: AudioStreamFormat = 'audio',
  hints: TrackLookupHints | null = null
): Promise<AudioResolutionResult> {
  if (!isValidAudioVideoId(videoId)) return { stream: null, rateLimited: false };

  const cacheKey = `${videoId}:${format}`;
  const now = Date.now();
  const cached = audioUrlCache.get(cacheKey);
  if (cached && now < cached.expiresAt) {
    return { stream: cached, rateLimited: false };
  }

  const inflightKey = hints ? `${cacheKey}:h` : cacheKey;
  const existing = inFlightAudioWithStatus.get(inflightKey);
  if (existing) return existing;

  const lookup = (async (): Promise<AudioResolutionResult> => {
    let sawRateLimit = false;
    let stream: CachedAudioStream | null = null;

    if (!isYoutubeAudioCooledDown()) {
      try {
        stream = await fetchAudioStreamFromInnerTube(videoId, format);
        if (stream) {
          stream.kind = 'direct';
          stream.source = 'youtube';
        }
      } catch (err) {
        if (err instanceof AudioRateLimitError) {
          sawRateLimit = true;
          markYoutubeAudioCooldown();
        }
      }
    } else {
      sawRateLimit = true;
    }

    if (!stream) {
      const [pipedRes, invRes] = await Promise.allSettled([
        fetchAudioStreamFromPiped(videoId, format),
        fetchAudioStreamFromInvidious(videoId, format),
      ]);
      if (pipedRes.status === 'fulfilled' && pipedRes.value) {
        stream = pipedRes.value;
      } else if (invRes.status === 'fulfilled' && invRes.value) {
        stream = invRes.value;
      } else {
        if (pipedRes.status === 'rejected' && pipedRes.reason instanceof AudioRateLimitError) {
          sawRateLimit = true;
        }
        if (invRes.status === 'rejected' && invRes.reason instanceof AudioRateLimitError) {
          sawRateLimit = true;
        }
      }
    }

    if (!stream && hints) {
      const fallback = await resolveFallbackAudioStream(hints);
      if (fallback) {
        stream = {
          url: fallback.url,
          mimeType: fallback.mimeType,
          contentLength: fallback.contentLength,
          expiresAt: fallback.expiresAt,
          kind: fallback.kind,
          source: fallback.source,
        };
      }
    }

    if (stream) {
      if (audioUrlCache.size >= MAX_AUDIO_CACHE) {
        const oldest = audioUrlCache.keys().next().value;
        if (oldest !== undefined) audioUrlCache.delete(oldest);
      }
      audioUrlCache.set(cacheKey, stream);
      return { stream, rateLimited: false };
    }

    return { stream: null, rateLimited: sawRateLimit };
  })().finally(() => {
    inFlightAudioWithStatus.delete(inflightKey);
  });

  inFlightAudioWithStatus.set(inflightKey, lookup);
  return lookup;
}

export async function resolveAudioStream(
  videoId: string,
  format: AudioStreamFormat = 'audio',
  hints: TrackLookupHints | null = null
): Promise<CachedAudioStream | null> {
  const res = await resolveAudioStreamWithStatus(videoId, format, hints);
  return res.stream;
}

export function invalidateAudioStreamCache(videoId: string): void {
  audioUrlCache.delete(videoId);
  audioUrlCache.delete(`${videoId}:audio`);
  audioUrlCache.delete(`${videoId}:mp4`);
}
