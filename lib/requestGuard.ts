import crypto from 'node:crypto';
import { isSafeGoogleVideoUrl } from './youtubeAudio.ts';

const CLIENT_TAG_BYTES = Buffer.from('kw-v1-a8f4c291e5b07d33', 'utf-8');
export const REQUEST_SIGNATURE_WINDOW_SECONDS = 120;

const BLOCKED_UA_TOKENS = [
  'curl/',
  'python-requests',
  'scrapy',
  'wget',
  'httpie',
  'go-http-client',
  'libwww-perl',
  'python-urllib',
  'aiohttp/',
];

const DIGITS_RE = /^\d{9,12}$/;
const HEX64_RE = /^[0-9a-f]{64}$/i;

const ALLOWED_AUDIO_EXACT_HOSTS = new Set([
  'pipedapi.kavin.rocks',
  'pipedapi.adminforge.de',
  'api.piped.private.coffee',
  'pipedapi.ducks.party',
  'inv.nadeko.net',
  'invidious.nerdvpn.de',
  'yewtu.be',
  'invidious.fdn.fr',
  'iv.melmac.space',
  'inv.tux.pizza',
  'api-v2.soundcloud.com',
  'api.audius.co',
  'aac.saavncdn.com',
]);
const ALLOWED_MIRROR_PROXY_SUFFIXES = [
  '.kavin.rocks',
  '.adminforge.de',
  '.private.coffee',
  '.ducks.party',
  '.nadeko.net',
  '.nerdvpn.de',
  '.yewtu.be',
  '.fdn.fr',
  '.melmac.space',
  '.tux.pizza',
];
const ALLOWED_DIRECT_CDN_SUFFIXES = [
  '.sndcdn.com',
  '.soundcloud.cloud',
  '.saavncdn.com',
  '.audius.co',
];
const PIPED_PROXY_HOST_RE = /^[a-z0-9-]+proxy[a-z0-9-]*\.[a-z0-9.-]+$/;

export function isBlockedUserAgent(rawUa: string | string[] | undefined | null): boolean {
  const ua = Array.isArray(rawUa) ? rawUa[0] : rawUa;
  if (typeof ua !== 'string' || !ua.trim()) {
    return true;
  }
  const lower = ua.trim().toLowerCase();
  return BLOCKED_UA_TOKENS.some((token) => lower.includes(token));
}

export function computeServerSignature(
  timestampStr: string | number,
  path: string,
  paramValue: string
): string {
  const canonical = `${String(timestampStr).trim()}:${path.trim()}:${paramValue.trim()}`;
  return crypto.createHmac('sha256', CLIENT_TAG_BYTES).update(canonical).digest('hex');
}

export function verifyServerRequestSignature(options: {
  headers: Record<string, string | string[] | undefined>;
  query?: Record<string, unknown>;
  path: string;
  paramValue: string;
  allowQueryParams?: boolean;
  nowUnixSeconds?: number;
}): boolean {
  const { headers, query, path, paramValue, allowQueryParams = false, nowUnixSeconds } = options;

  let tsRaw = headers['x-kw-timestamp'];
  let sigRaw = headers['x-kw-signature'];
  let ts = Array.isArray(tsRaw) ? tsRaw[0] : tsRaw;
  let sig = Array.isArray(sigRaw) ? sigRaw[0] : sigRaw;

  if ((!ts || !sig) && allowQueryParams && query) {
    if (typeof query.ts === 'string') ts = query.ts;
    if (typeof query.sig === 'string') sig = query.sig;
  }

  if (typeof ts !== 'string' || typeof sig !== 'string') {
    return false;
  }
  const cleanTs = ts.trim();
  const cleanSig = sig.trim().toLowerCase();
  if (!DIGITS_RE.test(cleanTs) || !HEX64_RE.test(cleanSig)) {
    return false;
  }

  const nowSec = nowUnixSeconds ?? Math.floor(Date.now() / 1000);
  if (Math.abs(nowSec - Number.parseInt(cleanTs, 10)) > REQUEST_SIGNATURE_WINDOW_SECONDS) {
    return false;
  }

  const expected = computeServerSignature(cleanTs, path, paramValue);
  const expectedBuf = Buffer.from(expected, 'hex');
  const actualBuf = Buffer.from(cleanSig, 'hex');
  if (expectedBuf.length !== actualBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(expectedBuf, actualBuf);
}

export function isSafeUpstreamAudioUrl(rawUrl: unknown): boolean {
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
    if (ALLOWED_AUDIO_EXACT_HOSTS.has(host)) return true;
    if (ALLOWED_DIRECT_CDN_SUFFIXES.some((suffix) => host.endsWith(suffix))) return true;
    return (
      PIPED_PROXY_HOST_RE.test(host) &&
      ALLOWED_MIRROR_PROXY_SUFFIXES.some((suffix) => host.endsWith(suffix))
    );
  } catch {
    return false;
  }
}

export async function safeFetchWithValidatedRedirects(
  initialUrl: string,
  init: RequestInit = {},
  maxHops = 3
): Promise<Response> {
  let currentUrl = initialUrl;
  for (let hop = 0; hop <= maxHops; hop++) {
    if (!isSafeUpstreamAudioUrl(currentUrl)) {
      throw new Error('Blocked unsafe upstream audio URL.');
    }
    const headers = new Headers(init.headers);
    if (!headers.has('User-Agent')) {
      headers.set(
        'User-Agent',
        'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36'
      );
    }
    const res = await fetch(currentUrl, {
      ...init,
      headers,
      redirect: 'manual',
    });
    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location');
      if (!location || hop >= maxHops) {
        throw new Error('Upstream redirect rejected.');
      }
      const nextUrl = new URL(location, currentUrl).toString();
      if (!isSafeUpstreamAudioUrl(nextUrl)) {
        throw new Error('Unsafe redirect target rejected.');
      }
      currentUrl = nextUrl;
      continue;
    }
    return res;
  }
  throw new Error('Exceeded upstream redirect limit.');
}

export function sanitizeDownloadFilename(rawName: unknown, ext: string): string {
  const safeExt = /^(mp3|m4a|mp4|webm|ogg|aac)$/.test(ext) ? ext : 'm4a';
  const base = String(rawName ?? 'kiddwave-track')
    .replace(/[\r\n\0"\\/<>:|?*]/g, ' ')
    .replace(/\.(mp3|m4a|mp4|webm|ogg|aac)$/i, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 72);
  const cleaned = base || 'kiddwave-track';
  const asciiFallback = cleaned.replace(/[^\x20-\x7e]/g, '').trim() || 'kiddwave-track';
  return `${asciiFallback}.${safeExt}`;
}
