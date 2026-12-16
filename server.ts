import express, { type Request, type Response, type NextFunction } from 'express';
import { spawn } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import http from 'http';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { resolveApkDownloadConfig } from './src/utils/apkDownload.ts';
import {
  isBlockedUserAgent,
  isSafeUpstreamAudioUrl,
  safeFetchWithValidatedRedirects,
  sanitizeDownloadFilename,
  verifyServerRequestSignature,
} from './lib/requestGuard.ts';
import {
  fetchHlsFmp4Buffer,
  resolveAudiusStream,
  resolveFallbackAudioStream,
  sanitizeTrackHints,
} from './lib/fallbackAudio.ts';
import {
  isAudioRateLimited,
  isSearchRateLimited,
  sanitizeSearchQuery,
  searchYouTubeTracksWithStatus
} from './lib/youtubeSearch.ts';
import {
  AUDIO_CHUNK_BYTES,
  type AudioStreamFormat,
  isSafeGoogleVideoUrl,
  isValidAudioVideoId,
  markYoutubeAudioCooldown,
  resolveAudioStreamWithStatus,
  clampByteRange,
  invalidateAudioStreamCache
} from './lib/youtubeAudio.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const httpServer = http.createServer(app);
const PORT = Number(process.env.PORT) || 3000;

// Trust first proxy hop (Vercel / Cloud Run) for accurate req.ip without spoofing
app.set('trust proxy', 1);

// Security: Disable X-Powered-By to prevent technology fingerprinting
app.disable('x-powered-by');

// Security: Slowloris / slow-HTTP protection timeouts
httpServer.requestTimeout = 75000;
httpServer.headersTimeout = 10000;
httpServer.keepAliveTimeout = 5000;

// Security: Reject excessively long URLs, traversal, null bytes, or CRLF injection early
app.use((req: Request, res: Response, next: NextFunction) => {
  if (req.url.length > 4096) {
    return res.status(414).json({ error: 'Request URI too long.' });
  }
  let decodedPath = req.path;
  try {
    decodedPath = decodeURIComponent(req.path);
  } catch {
    return res.status(400).json({ error: 'Malformed request path.' });
  }
  if (
    req.url.includes('\0') ||
    /[\r\n]/.test(req.url) ||
    decodedPath.includes('..')
  ) {
    return res.status(400).json({ error: 'Invalid request.' });
  }
  next();
});

// Security: Enforce hardened HTTP response headers
app.use((_req: Request, res: Response, next: NextFunction) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-XSS-Protection', '1; mode=block');
  res.setHeader('X-DNS-Prefetch-Control', 'off');
  res.setHeader('X-Permitted-Cross-Domain-Policies', 'none');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-site');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=()');
  res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  res.setHeader(
    'Content-Security-Policy',
    [
      "default-src 'self'",
      "script-src 'self' 'unsafe-inline' https://www.youtube.com https://s.ytimg.com",
      "worker-src 'self'",
      "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
      "font-src 'self' https://fonts.gstatic.com data:",
      "img-src 'self' data: blob: https://i.ytimg.com https://img.youtube.com https://images.unsplash.com https://upload.wikimedia.org https://thumb.wikimedia.org",
      "frame-src https://www.youtube.com https://www.youtube-nocookie.com",
      "media-src 'self' data: blob: https:",
      "connect-src 'self' blob: ws: wss: https://lrclib.net https://pipedapi.kavin.rocks https://pipedapi.adminforge.de https://api.piped.private.coffee https://pipedapi.ducks.party https://inv.nadeko.net https://invidious.nerdvpn.de https://yewtu.be https://invidious.fdn.fr https://iv.melmac.space https://inv.tux.pizza https://*.googlevideo.com https://i.ytimg.com https://images.unsplash.com",
      "object-src 'none'",
      "base-uri 'self'",
      "form-action 'self'"
    ].join('; ')
  );
  next();
});

// JSON body parser with strict size limit to prevent payload flooding
app.use(express.json({ limit: '64kb' }));

// Strict CORS & method lockdown for /api/* routes
const ALLOWED_API_ORIGINS = new Set([
  'https://kiddwave.vercel.app',
  'http://localhost:5173',
  'http://localhost:3000',
  'http://127.0.0.1:3000'
]);

app.use('/api', (req: Request, res: Response, next: NextFunction) => {
  const origin = typeof req.headers.origin === 'string' ? req.headers.origin.trim() : '';
  const host = typeof req.headers.host === 'string' ? req.headers.host.trim() : '';
  const forwardedHost =
    typeof req.headers['x-forwarded-host'] === 'string'
      ? req.headers['x-forwarded-host'].split(',')[0].trim()
      : '';
  if (origin) {
    const isSameHostOrigin = [host, forwardedHost].some((candidate) =>
      Boolean(candidate && (origin === `https://${candidate}` || origin === `http://${candidate}`))
    );
    if (!ALLOWED_API_ORIGINS.has(origin) && !isSameHostOrigin) {
      res.setHeader('Vary', 'Origin');
      return res.status(403).json({ error: 'Origin not allowed.' });
    }
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Range, X-KW-Timestamp, X-KW-Signature');
    res.setHeader('Vary', 'Origin');
  }
  if (req.method === 'OPTIONS') {
    return res.status(204).end();
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    return res.status(405).json({ error: 'Method not allowed.' });
  }
  next();
});

// Live YouTube Search API endpoint (Keyless multi-layer extraction, compliant playback via IFrame API)
app.get('/api/search', async (req: Request, res: Response) => {
  if (isBlockedUserAgent(req.headers['user-agent'])) {
    return res.status(403).json({ error: 'Automated requests are not permitted.' });
  }

  const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
  if (isSearchRateLimited(clientIp)) {
    res.setHeader('Retry-After', '60');
    return res.status(429).json({
      error: 'Too many search requests. Please wait a moment and try again.'
    });
  }

  if (req.query.url !== undefined) {
    return res.status(400).json({ error: 'Arbitrary URL parameters are not permitted.' });
  }
  if (Array.isArray(req.query.q)) {
    return res.status(400).json({ error: 'Invalid query parameter.' });
  }
  const rawQuery = typeof req.query.q === 'string' ? req.query.q : '';
  if (rawQuery.length > 200) {
    return res.status(400).json({ error: 'Query exceeds maximum length.' });
  }

  if (
    !verifyServerRequestSignature({
      headers: req.headers,
      query: req.query as Record<string, unknown>,
      path: '/api/search',
      paramValue: rawQuery.trim(),
      allowQueryParams: false,
    })
  ) {
    return res.status(403).json({ error: 'Invalid or expired request signature.' });
  }

  const query = sanitizeSearchQuery(rawQuery);
  if (!query) {
    return res.json([]);
  }

  try {
    const { items: results, rateLimited } = await searchYouTubeTracksWithStatus(query);
    if (results.length === 0 && rateLimited) {
      res.setHeader('Retry-After', '15');
      res.setHeader('Cache-Control', 'no-store');
      return res.status(503).json({
        error: 'Search providers are temporarily busy. Please try again in a few moments.',
        rateLimited: true,
      });
    }
    res.setHeader(
      'Cache-Control',
      results.length > 0 ? 'public, s-maxage=900, stale-while-revalidate=300' : 'no-store'
    );
    return res.json(results);
  } catch {
    res.setHeader('Cache-Control', 'no-store');
    return res.status(500).json({ error: 'Internal server error.' });
  }
});

const artistBioCache = new Map<string, { extract: string; description: string; thumbnail?: string; expiresAt: number }>();

app.get('/api/artist', async (req: Request, res: Response) => {
  const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
  if (isSearchRateLimited(clientIp)) {
    res.setHeader('Retry-After', '60');
    return res.status(429).json({ error: 'Too many requests.' });
  }

  if (Array.isArray(req.query.name)) {
    return res.status(400).json({ error: 'Invalid artist parameter.' });
  }
  const rawName = typeof req.query.name === 'string' ? req.query.name : '';
  const cleanName = sanitizeSearchQuery(rawName).slice(0, 80);
  if (!cleanName || cleanName.length < 2) {
    return res.json({ found: false });
  }

  const cacheKey = cleanName.toLowerCase();
  const cached = artistBioCache.get(cacheKey);
  if (cached && Date.now() < cached.expiresAt) {
    res.setHeader('Cache-Control', 'public, max-age=3600');
    return res.json({ found: true, ...cached });
  }

  try {
    const slug = encodeURIComponent(cleanName.replace(/\s+/g, '_'));
    const wikiRes = await fetch(`https://en.wikipedia.org/api/rest_v1/page/summary/${slug}`, {
      headers: {
        Accept: 'application/json',
        'User-Agent': 'KiddwaveMusicDirectory/1.0'
      },
      redirect: 'error',
      signal: AbortSignal.timeout(2500)
    });

    if (!wikiRes.ok) {
      return res.json({ found: false });
    }

    const data = await wikiRes.json() as {
      type?: string;
      extract?: string;
      description?: string;
      thumbnail?: { source?: string };
    };

    if (!data || data.type === 'disambiguation' || !data.extract) {
      return res.json({ found: false });
    }

    const payload = {
      extract: String(data.extract).slice(0, 600),
      description: String(data.description || '').slice(0, 140),
      thumbnail:
        typeof data.thumbnail?.source === 'string' && data.thumbnail.source.startsWith('https://')
          ? data.thumbnail.source
          : undefined,
      expiresAt: Date.now() + 1000 * 60 * 60 * 12
    };

    if (artistBioCache.size >= 250) {
      const oldestKey = artistBioCache.keys().next().value;
      if (oldestKey !== undefined) artistBioCache.delete(oldestKey);
    }
    artistBioCache.set(cacheKey, payload);
    res.setHeader('Cache-Control', 'public, max-age=3600');
    return res.json({ found: true, ...payload });
  } catch {
    return res.json({ found: false });
  }
});

const MAX_DOWNLOAD_BYTES = 48 * 1024 * 1024;
const HLS_BUFFER_CACHE_TTL_MS = 5 * 60 * 1000;
const MAX_HLS_BUFFER_ENTRIES = 6;
const hlsBufferCache = new Map<
  string,
  { buffer: Buffer; mimeType: string; expiresAt: number }
>();
const inFlightHlsBuffers = new Map<
  string,
  Promise<{ buffer: Buffer; mimeType: string } | null>
>();

async function resolveHlsBufferWithCache(
  videoId: string,
  format: AudioStreamFormat,
  m3u8Url: string
): Promise<{ buffer: Buffer; mimeType: string } | null> {
  const key = `${videoId}:${format}`;
  const now = Date.now();
  const cached = hlsBufferCache.get(key);
  if (cached && now < cached.expiresAt) {
    return { buffer: cached.buffer, mimeType: cached.mimeType };
  }

  const inflight = inFlightHlsBuffers.get(key);
  if (inflight) return inflight;

  const job = (async () => {
    const assembled = await fetchHlsFmp4Buffer(m3u8Url, MAX_DOWNLOAD_BYTES);
    if (!assembled) return null;
    if (hlsBufferCache.size >= MAX_HLS_BUFFER_ENTRIES) {
      const oldest = hlsBufferCache.keys().next().value;
      if (oldest !== undefined) hlsBufferCache.delete(oldest);
    }
    hlsBufferCache.set(key, {
      buffer: assembled.buffer,
      mimeType: assembled.mimeType,
      expiresAt: Date.now() + HLS_BUFFER_CACHE_TTL_MS,
    });
    return assembled;
  })().finally(() => {
    inFlightHlsBuffers.delete(key);
  });

  inFlightHlsBuffers.set(key, job);
  return job;
}

function extFromAudioMime(mimeType: string, requestedFormat: string): string {
  const lower = (mimeType || '').toLowerCase();
  if (lower.includes('video/mp4') || requestedFormat === 'mp4') return 'mp4';
  if (lower.includes('mpeg') || lower.includes('mp3')) return 'mp3';
  if (lower.includes('webm')) return 'webm';
  if (lower.includes('ogg') || lower.includes('opus')) return 'ogg';
  return 'm4a';
}

function runFfmpegFileCommand(args: string[], timeoutMs = 25000): Promise<void> {
  return new Promise((resolve, reject) => {
    const ff = spawn('ffmpeg', args, { stdio: ['ignore', 'ignore', 'pipe'], shell: false });
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        try {
          ff.kill('SIGKILL');
        } catch {
          // ignore
        }
        reject(new Error('ffmpeg timeout'));
      }
    }, timeoutMs);

    ff.on('error', (err) => {
      clearTimeout(timer);
      if (!settled) {
        settled = true;
        reject(err);
      }
    });
    ff.on('close', (code) => {
      clearTimeout(timer);
      if (settled) return;
      settled = true;
      if (code === 0) {
        resolve();
      } else {
        reject(new Error(`ffmpeg exited with code ${code}`));
      }
    });
  });
}

const DIRECT_RANGE_CHUNK_BYTES = 4 * 1024 * 1024;

async function readResponseBufferCapped(res: globalThis.Response, maxBytes: number): Promise<Buffer> {
  if (!res.body) {
    const buf = Buffer.from(await res.arrayBuffer());
    return buf.length > maxBytes ? buf.subarray(0, maxBytes) : buf;
  }
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done || !value) break;
      const remaining = maxBytes - total;
      if (value.byteLength >= remaining) {
        chunks.push(value.subarray(0, remaining));
        total = maxBytes;
        await reader.cancel().catch(() => {});
        break;
      }
      chunks.push(value);
      total += value.byteLength;
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks, total);
}

type DirectFetchResult =
  | { ok: true; buffer: Buffer }
  | { ok: false; status: number; rateLimited: boolean };

async function fetchDirectStreamBuffer(
  url: string,
  contentLength: number | null,
  maxBytes: number
): Promise<DirectFetchResult> {
  if (!isSafeUpstreamAudioUrl(url)) {
    return { ok: false, status: 400, rateLimited: false };
  }

  const useRanged = isSafeGoogleVideoUrl(url);
  if (!useRanged) {
    try {
      const upstream = await safeFetchWithValidatedRedirects(url, {
        signal: AbortSignal.timeout(25000),
      });
      if (upstream.status === 429 || upstream.status === 403) {
        return { ok: false, status: upstream.status, rateLimited: true };
      }
      if (!upstream.ok && upstream.status !== 206) {
        return { ok: false, status: upstream.status, rateLimited: false };
      }
      const buffer = await readResponseBufferCapped(upstream, maxBytes);
      return buffer.length > 0
        ? { ok: true, buffer }
        : { ok: false, status: 502, rateLimited: false };
    } catch {
      return { ok: false, status: 504, rateLimited: false };
    }
  }

  const parts: Buffer[] = [];
  let offset = 0;
  let targetTotal =
    contentLength !== null && contentLength > 0 ? Math.min(contentLength, maxBytes) : null;
  const maxChunks = Math.ceil(maxBytes / DIRECT_RANGE_CHUNK_BYTES) + 1;

  for (let i = 0; i < maxChunks && offset < maxBytes; i += 1) {
    const end =
      targetTotal !== null
        ? Math.min(offset + DIRECT_RANGE_CHUNK_BYTES - 1, targetTotal - 1)
        : Math.min(offset + DIRECT_RANGE_CHUNK_BYTES - 1, maxBytes - 1);
    if (end < offset) break;

    let upstream: globalThis.Response;
    try {
      upstream = await safeFetchWithValidatedRedirects(url, {
        headers: { Range: `bytes=${offset}-${end}` },
        signal: AbortSignal.timeout(15000),
      });
    } catch {
      return { ok: false, status: 504, rateLimited: false };
    }

    if (upstream.status === 416 && parts.length > 0) {
      break;
    }
    if (upstream.status === 429 || upstream.status === 403) {
      return { ok: false, status: upstream.status, rateLimited: true };
    }
    if (!upstream.ok && upstream.status !== 206) {
      return { ok: false, status: upstream.status, rateLimited: false };
    }

    const chunkBuf = await readResponseBufferCapped(upstream, maxBytes - offset);
    if (chunkBuf.length === 0) break;
    parts.push(chunkBuf);
    offset += chunkBuf.length;

    if (upstream.status === 200) {
      break;
    }

    const contentRange = upstream.headers.get('content-range');
    if (contentRange) {
      const match = /bytes\s+\d+-\d+\/(\d+)/i.exec(contentRange);
      if (match) {
        const parsed = Number.parseInt(match[1], 10);
        if (Number.isFinite(parsed) && parsed > 0) {
          targetTotal = Math.min(parsed, maxBytes);
        }
      }
    }

    if (targetTotal !== null && offset >= targetTotal) break;
    if (targetTotal === null && chunkBuf.length < DIRECT_RANGE_CHUNK_BYTES) break;
  }

  if (parts.length === 0) {
    return { ok: false, status: 502, rateLimited: false };
  }
  return { ok: true, buffer: Buffer.concat(parts, offset) };
}

async function transcodeBufferToMp3(inputBuffer: Buffer): Promise<Buffer> {
  const token = crypto.randomUUID();
  const tmpDir = os.tmpdir();
  const inPath = path.join(tmpDir, `kw-in-${token}.bin`);
  const outPath = path.join(tmpDir, `kw-mp3-${token}.mp3`);

  try {
    await fs.promises.writeFile(inPath, inputBuffer);
    await runFfmpegFileCommand(
      [
        '-loglevel', 'error',
        '-i', inPath,
        '-vn',
        '-c:a', 'libmp3lame', '-b:a', '192k',
        '-f', 'mp3', '-y', outPath,
      ],
      35000
    );
    const stat = await fs.promises.stat(outPath);
    if (stat.size < 512 || stat.size > MAX_DOWNLOAD_BYTES) {
      throw new Error('Invalid generated MP3 size');
    }
    return await fs.promises.readFile(outPath);
  } finally {
    await Promise.allSettled([fs.promises.unlink(inPath), fs.promises.unlink(outPath)]);
  }
}

async function muxCoverAudioToMp4(audioBuf: Buffer, videoId: string): Promise<Buffer> {
  const token = crypto.randomUUID();
  const tmpDir = os.tmpdir();
  const audioPath = path.join(tmpDir, `kw-aud-${token}.bin`);
  const coverPath = path.join(tmpDir, `kw-cov-${token}.jpg`);
  const outPath = path.join(tmpDir, `kw-out-${token}.mp4`);
  let hasCover = false;

  try {
    await fs.promises.writeFile(audioPath, audioBuf);
    try {
      const coverUrl = `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
      const covRes = await fetch(coverUrl, { signal: AbortSignal.timeout(3000) });
      if (covRes.ok) {
        const covBuf = Buffer.from(await covRes.arrayBuffer());
        if (covBuf.length > 256 && covBuf.length <= 2 * 1024 * 1024) {
          await fs.promises.writeFile(coverPath, covBuf);
          hasCover = true;
        }
      }
    } catch {
      // Fallback to solid dark gradient canvas if cover fetch fails
    }

    const args = hasCover
      ? [
          '-loglevel', 'error',
          '-loop', '1', '-framerate', '1', '-i', coverPath,
          '-i', audioPath,
          '-vf', 'scale=720:720:force_original_aspect_ratio=decrease,pad=720:720:(ow-iw)/2:(oh-ih)/2:color=#14090b',
          '-c:v', 'libx264', '-preset', 'ultrafast', '-tune', 'stillimage', '-pix_fmt', 'yuv420p',
          '-c:a', 'aac', '-b:a', '128k',
          '-shortest', '-movflags', '+faststart', '-y', outPath,
        ]
      : [
          '-loglevel', 'error',
          '-f', 'lavfi', '-i', 'color=c=#14090b:s=720x720:r=1',
          '-i', audioPath,
          '-c:v', 'libx264', '-preset', 'ultrafast', '-tune', 'stillimage', '-pix_fmt', 'yuv420p',
          '-c:a', 'aac', '-b:a', '128k',
          '-shortest', '-movflags', '+faststart', '-y', outPath,
        ];

    await runFfmpegFileCommand(args, 35000);
    const outStat = await fs.promises.stat(outPath);
    if (outStat.size < 1024 || outStat.size > MAX_DOWNLOAD_BYTES) {
      throw new Error('Invalid generated MP4 size');
    }
    const outBuf = await fs.promises.readFile(outPath);
    return outBuf;
  } finally {
    await Promise.allSettled([
      fs.promises.unlink(audioPath),
      fs.promises.unlink(coverPath),
      fs.promises.unlink(outPath),
    ]);
  }
}

// Background Audio Stream API (probe, bounded HTTP 206 Range chunks, & full MP3/M4A/MP4 downloads)
app.get('/api/audio', async (req: Request, res: Response) => {
  if (isBlockedUserAgent(req.headers['user-agent'])) {
    return res.status(403).json({ error: 'Automated requests are not permitted.' });
  }

  const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
  if (isAudioRateLimited(clientIp)) {
    res.setHeader('Retry-After', '10');
    return res.status(429).json({ error: 'Too many requests.' });
  }

  if (req.query.url !== undefined) {
    return res.status(400).json({ error: 'Arbitrary URL parameters are not permitted.' });
  }
  if (Array.isArray(req.query.v)) {
    return res.status(400).json({ error: 'Invalid video ID parameter.' });
  }
  const videoId = typeof req.query.v === 'string' ? req.query.v : (typeof req.query.id === 'string' ? req.query.id : '');
  if (
    !verifyServerRequestSignature({
      headers: req.headers,
      query: req.query as Record<string, unknown>,
      path: '/api/audio',
      paramValue: videoId.trim(),
      allowQueryParams: true,
    })
  ) {
    return res.status(403).json({ error: 'Invalid or expired request signature.' });
  }

  const isProbe = req.query.probe === '1';
  const isDownload = req.query.download === '1';
  const requestedFormat =
    typeof req.query.format === 'string' ? req.query.format.trim().toLowerCase() : 'audio';
  const streamFormat: AudioStreamFormat = requestedFormat === 'mp4' ? 'mp4' : 'audio';
  const hints = sanitizeTrackHints(req.query.title, req.query.artist, req.query.dur);

  if (!isValidAudioVideoId(videoId)) {
    return res.status(400).json({ error: 'Invalid video ID.' });
  }

  let { stream, rateLimited } = await resolveAudioStreamWithStatus(videoId, streamFormat, hints);
  if (isProbe) {
    res.setHeader('Cache-Control', 'no-store');
    if (!stream && rateLimited) {
      res.setHeader('Retry-After', '15');
      return res.status(503).json({
        available: false,
        mimeType: null,
        rateLimited: true,
        error: 'Audio providers are temporarily busy. Please try again in a few moments.',
      });
    }
    const probeMime = stream
      ? requestedFormat === 'mp3'
        ? 'audio/mpeg'
        : requestedFormat === 'mp4'
          ? 'video/mp4'
          : stream.mimeType
      : null;
    return res.json({
      available: Boolean(stream),
      mimeType: probeMime,
      fallbackSource: stream?.source && stream.source !== 'youtube' ? stream.source : null,
    });
  }

  if (!stream || !isSafeUpstreamAudioUrl(stream.url)) {
    if (rateLimited) {
      res.setHeader('Retry-After', '15');
      return res.status(503).json({
        error: 'Audio providers are temporarily busy. Please try again in a few moments.',
        rateLimited: true,
      });
    }
    return res.status(404).json({ error: 'Audio stream unavailable.' });
  }

  if (isDownload) {
    try {
      let outBuf: Buffer | null = null;
      let baseMime = stream.mimeType;

      if (stream.kind === 'hls') {
        const assembled = await resolveHlsBufferWithCache(videoId, streamFormat, stream.url);
        if (assembled) {
          outBuf = assembled.buffer;
          baseMime = assembled.mimeType;
        } else if (hints && stream.source === 'soundcloud') {
          invalidateAudioStreamCache(videoId);
          const audius = await resolveAudiusStream(hints);
          if (audius && isSafeUpstreamAudioUrl(audius.url)) {
            const direct = await fetchDirectStreamBuffer(audius.url, audius.contentLength, MAX_DOWNLOAD_BYTES);
            if (direct.ok) {
              outBuf = direct.buffer;
              baseMime = audius.mimeType;
            }
          }
        }
        if (!outBuf) {
          invalidateAudioStreamCache(videoId);
          return res.status(502).json({ error: 'Download stream assembly failed.' });
        }
      } else {
        let fetched = await fetchDirectStreamBuffer(stream.url, stream.contentLength, MAX_DOWNLOAD_BYTES);
        if (fetched.ok) {
          outBuf = fetched.buffer;
          baseMime = stream.mimeType;
        } else if (hints && stream.source === 'youtube') {
          invalidateAudioStreamCache(videoId);
          if (fetched.rateLimited) {
            markYoutubeAudioCooldown();
          }
          const fb = await resolveFallbackAudioStream(hints);
          if (fb && isSafeUpstreamAudioUrl(fb.url)) {
            if (fb.kind === 'hls') {
              const assembled = await resolveHlsBufferWithCache(videoId, streamFormat, fb.url);
              if (assembled) {
                outBuf = assembled.buffer;
                baseMime = assembled.mimeType;
              }
            } else {
              fetched = await fetchDirectStreamBuffer(fb.url, fb.contentLength, MAX_DOWNLOAD_BYTES);
              if (fetched.ok) {
                outBuf = fetched.buffer;
                baseMime = fb.mimeType;
              }
            }
          }
        }

        if (!outBuf) {
          if (!fetched.ok && fetched.rateLimited) {
            invalidateAudioStreamCache(videoId);
            markYoutubeAudioCooldown();
            res.setHeader('Retry-After', '15');
            return res.status(503).json({
              error: 'Audio providers are temporarily busy. Please try again in a few moments.',
              rateLimited: true,
            });
          }
          invalidateAudioStreamCache(videoId);
          return res.status(502).json({ error: 'Download upstream failed.' });
        }
      }

      if (!outBuf || outBuf.length === 0) {
        return res.status(502).json({ error: 'Empty download response.' });
      }
      if (outBuf.length > MAX_DOWNLOAD_BYTES) {
        outBuf = outBuf.subarray(0, MAX_DOWNLOAD_BYTES);
      }

      let outMime = baseMime;
      let outExt = extFromAudioMime(baseMime, requestedFormat);

      if (requestedFormat === 'mp3' && !outMime.includes('mpeg')) {
        try {
          const mp3Buf = await transcodeBufferToMp3(outBuf);
          outBuf = mp3Buf;
          outMime = 'audio/mpeg';
          outExt = 'mp3';
        } catch {
          // Keep native verified stream if ffmpeg transcoding is unavailable
        }
      } else if (requestedFormat === 'mp4' && !outMime.includes('video/mp4')) {
        try {
          const mp4Buf = await muxCoverAudioToMp4(outBuf, videoId);
          outBuf = mp4Buf;
          outMime = 'video/mp4';
          outExt = 'mp4';
        } catch {
          outExt = extFromAudioMime(baseMime, 'audio');
        }
      }

      const rawFilename =
        typeof req.query.filename === 'string' ? req.query.filename : `kiddwave-${videoId}`;
      const safeName = sanitizeDownloadFilename(rawFilename, outExt);

      res.status(200);
      res.setHeader('Content-Type', outMime);
      res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`);
      res.setHeader('Content-Length', String(outBuf.length));
      res.setHeader('Cache-Control', 'no-store');
      return res.send(outBuf);
    } catch {
      invalidateAudioStreamCache(videoId);
      return res.status(502).json({ error: 'Download stream error.' });
    }
  }

  if (stream.kind === 'hls') {
    try {
      const assembled = await resolveHlsBufferWithCache(videoId, streamFormat, stream.url);
      if (!assembled) {
        invalidateAudioStreamCache(videoId);
        return res.status(502).json({ error: 'Audio HLS assembly failed.' });
      }
      const rangeHdr = typeof req.headers.range === 'string' ? req.headers.range : undefined;
      const totalLen = assembled.buffer.length;
      const { start, end } = clampByteRange(rangeHdr, totalLen);
      const slice = assembled.buffer.subarray(start, end + 1);
      res.status(206);
      res.setHeader('Content-Type', assembled.mimeType);
      res.setHeader('Accept-Ranges', 'bytes');
      res.setHeader('Content-Range', `bytes ${start}-${start + slice.length - 1}/${totalLen}`);
      res.setHeader('Content-Length', String(slice.length));
      res.setHeader('Cache-Control', 'no-store');
      return res.send(slice);
    } catch {
      invalidateAudioStreamCache(videoId);
      return res.status(502).json({ error: 'Audio stream error.' });
    }
  }

  const rangeHdr = typeof req.headers.range === 'string' ? req.headers.range : undefined;
  const { start, end } = clampByteRange(rangeHdr, stream.contentLength);

  try {
    let upstream = await safeFetchWithValidatedRedirects(stream.url, {
      headers: { Range: `bytes=${start}-${end}` },
      signal: AbortSignal.timeout(10000)
    });

    if ((upstream.status === 429 || upstream.status === 403) && hints && stream.source === 'youtube') {
      invalidateAudioStreamCache(videoId);
      markYoutubeAudioCooldown();
      const fb = await resolveFallbackAudioStream(hints);
      if (fb && isSafeUpstreamAudioUrl(fb.url)) {
        if (fb.kind === 'hls') {
          const assembled = await resolveHlsBufferWithCache(videoId, streamFormat, fb.url);
          if (assembled) {
            const totalLen = assembled.buffer.length;
            const fbRange = clampByteRange(rangeHdr, totalLen);
            const slice = assembled.buffer.subarray(fbRange.start, fbRange.end + 1);
            res.status(206);
            res.setHeader('Content-Type', assembled.mimeType);
            res.setHeader('Accept-Ranges', 'bytes');
            res.setHeader('Content-Range', `bytes ${fbRange.start}-${fbRange.start + slice.length - 1}/${totalLen}`);
            res.setHeader('Content-Length', String(slice.length));
            res.setHeader('Cache-Control', 'no-store');
            return res.send(slice);
          }
        } else {
          stream = {
            url: fb.url,
            mimeType: fb.mimeType,
            contentLength: fb.contentLength,
            expiresAt: fb.expiresAt,
            kind: fb.kind,
            source: fb.source,
          };
          upstream = await safeFetchWithValidatedRedirects(fb.url, {
            headers: { Range: `bytes=${start}-${end}` },
            signal: AbortSignal.timeout(10000),
          });
        }
      }
    }

    if (upstream.status === 429 || upstream.status === 403) {
      invalidateAudioStreamCache(videoId);
      markYoutubeAudioCooldown();
      res.setHeader('Retry-After', '15');
      return res.status(503).json({
        error: 'Audio providers are temporarily busy. Please try again in a few moments.',
        rateLimited: true,
      });
    }

    if (!upstream.ok && upstream.status !== 206) {
      invalidateAudioStreamCache(videoId);
      return res.status(502).json({ error: 'Audio upstream failed.' });
    }

    const buf = Buffer.from(await upstream.arrayBuffer());
    if (buf.length > AUDIO_CHUNK_BYTES + 1024) {
      return res.status(502).json({ error: 'Upstream range exceeded bounds.' });
    }
    const contentRange =
      upstream.headers.get('content-range') ||
      (stream.contentLength
        ? `bytes ${start}-${start + buf.length - 1}/${stream.contentLength}`
        : `bytes ${start}-${start + buf.length - 1}/*`);

    res.status(206);
    res.setHeader('Content-Type', stream.mimeType);
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Content-Range', contentRange);
    res.setHeader('Content-Length', String(buf.length));
    res.setHeader('Cache-Control', 'no-store');
    return res.send(buf);
  } catch {
    invalidateAudioStreamCache(videoId);
    return res.status(502).json({ error: 'Audio stream error.' });
  }
});

// Android APK availability metadata & direct download MIME headers
const findLocalApkPath = (): string | undefined => {
  const candidates = [
    path.resolve(__dirname, 'public', 'Kiddwave.apk'),
    path.resolve(__dirname, 'dist', 'Kiddwave.apk'),
    path.resolve(__dirname, 'public', 'SpotiTube.apk'),
    path.resolve(__dirname, 'dist', 'SpotiTube.apk')
  ];
  return candidates.find((p) => {
    try {
      return fs.existsSync(p) && fs.statSync(p).size > 1024;
    } catch {
      return false;
    }
  });
};

let cachedApkHash: { path: string; mtimeMs: number; size: number; sha256: string } | null = null;
const getApkSha256 = (apkPath: string): string | undefined => {
  try {
    const st = fs.statSync(apkPath);
    if (
      cachedApkHash &&
      cachedApkHash.path === apkPath &&
      cachedApkHash.mtimeMs === st.mtimeMs &&
      cachedApkHash.size === st.size
    ) {
      return cachedApkHash.sha256;
    }
    const sha256 = crypto.createHash('sha256').update(fs.readFileSync(apkPath)).digest('hex');
    cachedApkHash = { path: apkPath, mtimeMs: st.mtimeMs, size: st.size, sha256 };
    return sha256;
  } catch {
    return undefined;
  }
};

app.get('/api/apk-info', (_req: Request, res: Response) => {
  const localPath = findLocalApkPath();
  const sha256 = localPath ? getApkSha256(localPath) : undefined;
  const config = resolveApkDownloadConfig({
    configuredUrl: process.env.ANDROID_APK_URL || process.env.VITE_ANDROID_APK_URL,
    localApkExists: Boolean(localPath),
    sha256
  });
  res.setHeader('Cache-Control', 'no-store');
  return res.json(config);
});

const handleApkDownload = (req: Request, res: Response) => {
  const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
  if (isSearchRateLimited(`apk:${clientIp}`)) {
    res.setHeader('Retry-After', '60');
    return res.status(429).json({ error: 'Too many download requests. Please try again shortly.' });
  }
  const found = findLocalApkPath();
  if (!found) {
    return res.status(404).json({ error: 'APK binary not yet built or uploaded.' });
  }
  res.setHeader('Content-Type', 'application/vnd.android.package-archive');
  res.setHeader('Content-Disposition', 'attachment; filename="Kiddwave.apk"');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'no-store, must-revalidate');
  return res.sendFile(found);
};

app.get('/Kiddwave.apk', handleApkDownload);
app.get('/SpotiTube.apk', handleApkDownload);

// Health check endpoint for monitoring & uptime checks
app.get('/api/health', (_req: Request, res: Response) => {
  res.status(200).json({
    status: 'healthy',
    timestamp: new Date().toISOString(),
    service: 'Kiddwave Media Engine'
  });
});

// Reject unknown /api/* routes cleanly with JSON 404 rather than HTML fallback
app.all('/api/*', (_req: Request, res: Response) => {
  return res.status(404).json({ error: 'API endpoint not found.' });
});

// Ensure OTA manifests and Service Worker are never aggressively cached
app.use(['/app-version.json', '/sw.js', '/index.html'], (_req: Request, res: Response, next: NextFunction) => {
  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
  next();
});

// Start server with Vite middleware in dev or static files in production
async function startServer() {
  if (process.env.NODE_ENV === 'production') {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(
      express.static(distPath, {
        setHeaders(res, filePath) {
          const base = path.basename(filePath);
          if (base === 'index.html' || base === 'sw.js' || base === 'app-version.json') {
            res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
          } else if (filePath.includes(`${path.sep}assets${path.sep}`)) {
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          }
        }
      })
    );
    app.get('*', (_req: Request, res: Response) => {
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      res.sendFile(path.join(distPath, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        allowedHosts: true,
        ws: { server: httpServer },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Kiddwave full-stack server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
