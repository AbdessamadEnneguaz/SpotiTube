import { isValidYouTubeId } from './security';

export interface ResolvedAudioCandidate {
  url: string;
  mimeType: string;
  bitrate: number;
}

export type CanPlayAudioFn = (mimeType: string) => boolean;

const MIRROR_CACHE_TTL_MS = 10 * 60 * 1000;
const NEGATIVE_CACHE_TTL_MS = 45 * 1000;
const MIRROR_FAILURE_COOLDOWN_MS = 5 * 60 * 1000;
const MIRROR_REQUEST_TIMEOUT_MS = 1600;
const mirrorAudioCache = new Map<string, { candidates: ResolvedAudioCandidate[]; expiresAt: number }>();
const failedMirrorCache = new Map<string, number>();
const mirrorCooldowns = new Map<string, number>();
const inFlightMirrorLookups = new Map<string, Promise<ResolvedAudioCandidate[]>>();

export function isMirrorHealthy(base: string, now = Date.now()): boolean {
  const blockedUntil = mirrorCooldowns.get(base);
  if (!blockedUntil) return true;
  if (now >= blockedUntil) {
    mirrorCooldowns.delete(base);
    return true;
  }
  return false;
}

export function recordMirrorFailure(base: string, now = Date.now()): void {
  mirrorCooldowns.set(base, now + MIRROR_FAILURE_COOLDOWN_MS);
}

export function recordMirrorSuccess(base: string): void {
  mirrorCooldowns.delete(base);
}

export type ClientMediaFormat = 'audio' | 'mp4';

const PIPED_MIRRORS = [
  'https://api.piped.private.coffee',
  'https://pipedapi.kavin.rocks',
  'https://pipedapi.adminforge.de',
  'https://pipedapi.ducks.party',
];

const INVIDIOUS_MIRRORS = [
  'https://inv.nadeko.net',
  'https://invidious.nerdvpn.de',
  'https://yewtu.be',
  'https://invidious.fdn.fr',
  'https://iv.melmac.space',
  'https://inv.tux.pizza',
];

export function isSafeHttpsStreamUrl(raw: unknown): raw is string {
  if (typeof raw !== 'string' || !raw.startsWith('https://')) return false;
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'https:' && Boolean(parsed.hostname);
  } catch {
    return false;
  }
}

function isProxyHostUrl(rawUrl: string): boolean {
  try {
    const host = new URL(rawUrl).hostname.toLowerCase();
    return !host.endsWith('.googlevideo.com');
  } catch {
    return false;
  }
}

export function rankAudioCandidates(
  candidates: ResolvedAudioCandidate[],
  canPlay?: CanPlayAudioFn,
  preferProxy = false,
  targetFormat: ClientMediaFormat = 'audio'
): ResolvedAudioCandidate[] {
  const seen = new Set<string>();
  const playable = candidates.filter((c) => {
    if (!isSafeHttpsStreamUrl(c.url) || seen.has(c.url)) return false;
    const lowerMime = c.mimeType.toLowerCase();
    if (!lowerMime.startsWith('audio/') && !lowerMime.startsWith('video/mp4')) return false;
    if (canPlay && !canPlay(c.mimeType)) return false;
    seen.add(c.url);
    return true;
  });

  if (playable.length === 0) return [];

  return [...playable].sort((a, b) => {
    if (preferProxy) {
      const aProxy = isProxyHostUrl(a.url) ? 1 : 0;
      const bProxy = isProxyHostUrl(b.url) ? 1 : 0;
      if (aProxy !== bProxy) return bProxy - aProxy;
    }
    if (targetFormat === 'mp4') {
      const aVideoMp4 = a.mimeType.toLowerCase().includes('video/mp4') ? 1 : 0;
      const bVideoMp4 = b.mimeType.toLowerCase().includes('video/mp4') ? 1 : 0;
      if (aVideoMp4 !== bVideoMp4) return bVideoMp4 - aVideoMp4;
      return b.bitrate - a.bitrate;
    }
    const aAudioMp4 = a.mimeType.toLowerCase().includes('audio/mp4') ? 2 : a.mimeType.toLowerCase().startsWith('audio/') ? 1 : 0;
    const bAudioMp4 = b.mimeType.toLowerCase().includes('audio/mp4') ? 2 : b.mimeType.toLowerCase().startsWith('audio/') ? 1 : 0;
    if (aAudioMp4 !== bAudioMp4) return bAudioMp4 - aAudioMp4;
    return b.bitrate - a.bitrate;
  });
}

export function selectBestAudioCandidate(
  candidates: ResolvedAudioCandidate[],
  canPlay?: CanPlayAudioFn
): ResolvedAudioCandidate | null {
  return rankAudioCandidates(candidates, canPlay, false, 'audio')[0] || null;
}

export function extractAudioCandidatesFromPipedPayload(
  data: unknown,
  canPlay?: CanPlayAudioFn,
  targetFormat: ClientMediaFormat = 'audio'
): ResolvedAudioCandidate[] {
  if (!data || typeof data !== 'object') return [];
  const payload = data as { audioStreams?: unknown; videoStreams?: unknown };
  const streams = Array.isArray(payload.audioStreams) ? payload.audioStreams : [];
  const videoStreams = Array.isArray(payload.videoStreams) ? payload.videoStreams : [];

  const candidates: ResolvedAudioCandidate[] = [];

  if (targetFormat === 'mp4') {
    for (const v of videoStreams) {
      if (!v || typeof v !== 'object') continue;
      const item = v as Record<string, unknown>;
      const url = item.url;
      const videoOnly = Boolean(item.videoOnly);
      const rawMime = typeof item.mimeType === 'string' ? item.mimeType : '';
      const mimeBase = rawMime.split(';')[0].trim().toLowerCase();
      const bitrate = typeof item.bitrate === 'number' && Number.isFinite(item.bitrate) ? item.bitrate : 0;

      if (!videoOnly && isSafeHttpsStreamUrl(url) && mimeBase === 'video/mp4') {
        candidates.push({ url, mimeType: rawMime || mimeBase, bitrate });
      }
    }
    return rankAudioCandidates(candidates, canPlay, false, 'mp4');
  }

  for (const s of streams) {
    if (!s || typeof s !== 'object') continue;
    const item = s as Record<string, unknown>;
    const url = item.url;
    const rawMime = typeof item.mimeType === 'string' ? item.mimeType : '';
    const mimeBase = rawMime.split(';')[0].trim().toLowerCase();
    const bitrate = typeof item.bitrate === 'number' && Number.isFinite(item.bitrate) ? item.bitrate : 0;

    if (isSafeHttpsStreamUrl(url) && mimeBase.startsWith('audio/')) {
      candidates.push({ url, mimeType: rawMime || mimeBase, bitrate });
    }
  }

  // Fallback to muxed (videoOnly === false) MP4 streams if audioStreams is empty
  if (candidates.length === 0) {
    for (const v of videoStreams) {
      if (!v || typeof v !== 'object') continue;
      const item = v as Record<string, unknown>;
      const url = item.url;
      const videoOnly = Boolean(item.videoOnly);
      const rawMime = typeof item.mimeType === 'string' ? item.mimeType : '';
      const mimeBase = rawMime.split(';')[0].trim().toLowerCase();
      const bitrate = typeof item.bitrate === 'number' && Number.isFinite(item.bitrate) ? item.bitrate : 0;

      if (!videoOnly && isSafeHttpsStreamUrl(url) && mimeBase === 'video/mp4') {
        candidates.push({ url, mimeType: rawMime || mimeBase, bitrate });
      }
    }
  }

  return rankAudioCandidates(candidates, canPlay, false, 'audio');
}

export function extractAudioFromPipedPayload(
  data: unknown,
  canPlay?: CanPlayAudioFn
): ResolvedAudioCandidate | null {
  return extractAudioCandidatesFromPipedPayload(data, canPlay, 'audio')[0] || null;
}

export function extractAudioCandidatesFromInvidiousPayload(
  data: unknown,
  canPlay?: CanPlayAudioFn,
  mirrorBase?: string,
  videoId?: string,
  targetFormat: ClientMediaFormat = 'audio'
): ResolvedAudioCandidate[] {
  if (!data || typeof data !== 'object') return [];
  const adaptive = (data as { adaptiveFormats?: unknown }).adaptiveFormats;
  const formatStreams = (data as { formatStreams?: unknown }).formatStreams;
  const candidates: ResolvedAudioCandidate[] = [];

  if (targetFormat === 'mp4') {
    if (Array.isArray(formatStreams)) {
      for (const f of formatStreams) {
        if (!f || typeof f !== 'object') continue;
        const item = f as Record<string, unknown>;
        const url = item.url;
        const rawType = typeof item.type === 'string' ? item.type : 'video/mp4';
        const mimeBase = rawType.split(';')[0].trim().toLowerCase();
        const bitrate = Number.parseInt(String(item.bitrate || '0'), 10) || 0;
        if (isSafeHttpsStreamUrl(url) && mimeBase.includes('video/mp4')) {
          candidates.push({ url, mimeType: rawType || 'video/mp4', bitrate });
        }
      }
    }
    if (mirrorBase && videoId && isSafeHttpsStreamUrl(mirrorBase) && isValidYouTubeId(videoId)) {
      candidates.push({
        url: `${mirrorBase}/latest_version?id=${encodeURIComponent(videoId)}&itag=18&local=true`,
        mimeType: 'video/mp4',
        bitrate: 500000,
      });
    }
    return rankAudioCandidates(candidates, canPlay, true, 'mp4');
  }

  if (Array.isArray(adaptive)) {
    for (const f of adaptive) {
      if (!f || typeof f !== 'object') continue;
      const item = f as Record<string, unknown>;
      const url = item.url;
      const rawType = typeof item.type === 'string' ? item.type : '';
      const mimeBase = rawType.split(';')[0].trim().toLowerCase();
      const bitrate = Number.parseInt(String(item.bitrate || '0'), 10) || 0;

      if (isSafeHttpsStreamUrl(url) && mimeBase.startsWith('audio/')) {
        candidates.push({ url, mimeType: rawType || mimeBase, bitrate });
      }
    }
  }

  if (candidates.length === 0 && Array.isArray(formatStreams)) {
    for (const f of formatStreams) {
      if (!f || typeof f !== 'object') continue;
      const item = f as Record<string, unknown>;
      const url = item.url;
      const rawType = typeof item.type === 'string' ? item.type : 'video/mp4';
      const mimeBase = rawType.split(';')[0].trim().toLowerCase();
      const bitrate = Number.parseInt(String(item.bitrate || '0'), 10) || 0;
      if (isSafeHttpsStreamUrl(url) && mimeBase.includes('video/mp4')) {
        candidates.push({ url, mimeType: rawType || 'video/mp4', bitrate });
      }
    }
  }

  // Invidious local=true proxied endpoint avoids googlevideo CORS blocks on Blob downloads
  if (mirrorBase && videoId && isSafeHttpsStreamUrl(mirrorBase) && isValidYouTubeId(videoId)) {
    candidates.push({
      url: `${mirrorBase}/latest_version?id=${encodeURIComponent(videoId)}&itag=140&local=true`,
      mimeType: 'audio/mp4',
      bitrate: 128000,
    });
  }

  return rankAudioCandidates(candidates, canPlay, true, 'audio');
}

export function extractAudioFromInvidiousPayload(
  data: unknown,
  canPlay?: CanPlayAudioFn
): ResolvedAudioCandidate | null {
  return extractAudioCandidatesFromInvidiousPayload(data, canPlay)[0] || null;
}

async function queryPipedMirror(
  base: string,
  videoId: string,
  canPlay?: CanPlayAudioFn,
  targetFormat: ClientMediaFormat = 'audio'
): Promise<ResolvedAudioCandidate[]> {
  try {
    const res = await fetch(`${base}/streams/${encodeURIComponent(videoId)}`, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(MIRROR_REQUEST_TIMEOUT_MS),
    });
    if (!res.ok) {
      recordMirrorFailure(base);
      return [];
    }
    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) {
      recordMirrorFailure(base);
      return [];
    }
    const data = await res.json();
    recordMirrorSuccess(base);
    return extractAudioCandidatesFromPipedPayload(data, canPlay, targetFormat);
  } catch {
    recordMirrorFailure(base);
    return [];
  }
}

async function queryInvidiousMirror(
  base: string,
  videoId: string,
  canPlay?: CanPlayAudioFn,
  targetFormat: ClientMediaFormat = 'audio'
): Promise<ResolvedAudioCandidate[]> {
  try {
    const res = await fetch(`${base}/api/v1/videos/${encodeURIComponent(videoId)}`, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(MIRROR_REQUEST_TIMEOUT_MS),
    });
    if (!res.ok) {
      recordMirrorFailure(base);
      return [];
    }
    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) {
      recordMirrorFailure(base);
      return [];
    }
    const data = await res.json();
    recordMirrorSuccess(base);
    return extractAudioCandidatesFromInvidiousPayload(data, canPlay, base, videoId, targetFormat);
  } catch {
    recordMirrorFailure(base);
    return [];
  }
}

export function clearClientMirrorCache(): void {
  mirrorAudioCache.clear();
  failedMirrorCache.clear();
  mirrorCooldowns.clear();
  inFlightMirrorLookups.clear();
}

async function raceMirrorGroup(
  mirrors: string[],
  fetcher: (base: string) => Promise<ResolvedAudioCandidate[]>
): Promise<ResolvedAudioCandidate[]> {
  const healthy = mirrors.filter((base) => isMirrorHealthy(base));
  if (healthy.length === 0) return [];
  try {
    return await Promise.any(
      healthy.map(async (base) => {
        const candidates = await fetcher(base);
        if (candidates.length === 0) {
          throw new Error('No candidates');
        }
        return candidates;
      })
    );
  } catch {
    return [];
  }
}

/**
 * Resolves multiple direct/proxied HTTPS audio or MP4 stream candidates from the user's
 * browser IP across Piped & Invidious mirrors.
 */
export async function resolveClientMirrorCandidates(
  videoId: string,
  canPlay?: CanPlayAudioFn,
  targetFormat: ClientMediaFormat = 'audio'
): Promise<ResolvedAudioCandidate[]> {
  if (!isValidYouTubeId(videoId)) return [];
  if (typeof navigator !== 'undefined' && !navigator.onLine) return [];

  const cacheKey = `${videoId}:${targetFormat}`;
  const now = Date.now();
  const cached = mirrorAudioCache.get(cacheKey);
  if (cached && now < cached.expiresAt) {
    return cached.candidates;
  }
  const failedUntil = failedMirrorCache.get(cacheKey);
  if (failedUntil && now < failedUntil) {
    return [];
  }

  const existing = inFlightMirrorLookups.get(cacheKey);
  if (existing) return existing;

  const lookup = (async (): Promise<ResolvedAudioCandidate[]> => {
    const [pipedList, invList] = await Promise.all([
      raceMirrorGroup(PIPED_MIRRORS, (base) => queryPipedMirror(base, videoId, canPlay, targetFormat)),
      raceMirrorGroup(INVIDIOUS_MIRRORS, (base) => queryInvidiousMirror(base, videoId, canPlay, targetFormat)),
    ]);
    const collected: ResolvedAudioCandidate[] =
      pipedList.length > 0 ? pipedList : invList;

    const ranked = rankAudioCandidates(collected, canPlay, true, targetFormat);
    if (ranked.length > 0) {
      mirrorAudioCache.set(cacheKey, {
        candidates: ranked,
        expiresAt: Date.now() + MIRROR_CACHE_TTL_MS,
      });
      return ranked;
    }

    failedMirrorCache.set(cacheKey, Date.now() + NEGATIVE_CACHE_TTL_MS);
    return [];
  })().finally(() => {
    inFlightMirrorLookups.delete(cacheKey);
  });

  inFlightMirrorLookups.set(cacheKey, lookup);
  return lookup;
}

/**
 * Resolves a direct HTTPS HTML5 audio stream from the user's own browser IP via
 * CORS-enabled Piped & Invidious mirror endpoints.
 */
export async function resolveClientMirrorAudio(
  videoId: string,
  canPlay?: CanPlayAudioFn,
  targetFormat: ClientMediaFormat = 'audio'
): Promise<ResolvedAudioCandidate | null> {
  const candidates = await resolveClientMirrorCandidates(videoId, canPlay, targetFormat);
  return candidates[0] || null;
}
