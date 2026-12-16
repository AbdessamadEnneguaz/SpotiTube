import { Track } from '../types/music';
import { buildSignedAudioUrl } from './requestSignature';

export interface AndroidDeviceDownloadBridge {
  beginDeviceDownload?: (
    transferId: string,
    fileName: string,
    mimeType: string,
    title: string,
    artist: string
  ) => boolean;
  appendDeviceDownloadChunk?: (transferId: string, base64Chunk: string) => boolean;
  finishDeviceDownload?: (transferId: string) => boolean;
  cancelDeviceDownload?: (transferId: string) => void;
  downloadAudioToApp?: (
    transferId: string,
    videoId: string
  ) => string;
}

const ANDROID_CHUNK_BYTES = 196_608; // 192KB binary -> ~262KB Base64, safe under Binder 1MB cap

export function getExtensionForMimeType(mimeType?: string | null): string {
  const clean = (mimeType || '').split(';')[0].trim().toLowerCase();
  if (clean === 'video/mp4' || clean === 'video/m4v') return 'mp4';
  if (clean === 'audio/mpeg' || clean === 'audio/mp3') return 'mp3';
  if (clean === 'audio/webm' || clean === 'video/webm') return 'webm';
  if (clean === 'audio/ogg' || clean === 'application/ogg') return 'ogg';
  if (clean === 'audio/aac') return 'aac';
  return 'm4a';
}

function sanitizeSegment(raw: string, fallback: string): string {
  const cleaned = raw
    .replace(/[\u0000-\u001F\u007F]/g, '')
    .replace(/[/\\:*?"<>|]/g, ' ')
    .replace(/\.\.+/g, '.')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+|\.+$/g, '');
  return cleaned || fallback;
}

export function buildSafeAudioFilename(
  title: string,
  artist: string,
  mimeType?: string | null
): string {
  const safeArtist = sanitizeSegment(artist || '', '');
  const safeTitle = sanitizeSegment(title || '', 'Kiddwave Track');
  const stemRaw = safeArtist ? `${safeArtist} - ${safeTitle}` : safeTitle;
  const stem = stemRaw.slice(0, 96).replace(/[. ]+$/g, '') || 'Kiddwave Track';
  const ext = getExtensionForMimeType(mimeType);
  return `${stem}.${ext}`;
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const sliceSize = 0x8000;
  for (let i = 0; i < bytes.length; i += sliceSize) {
    const sub = bytes.subarray(i, Math.min(i + sliceSize, bytes.length));
    binary += String.fromCharCode(...sub);
  }
  return btoa(binary);
}

export function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function getAndroidBridge(): AndroidDeviceDownloadBridge | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    KiddwaveAndroid?: AndroidDeviceDownloadBridge;
    SpotiTubeAndroid?: AndroidDeviceDownloadBridge;
  };
  return w.KiddwaveAndroid || w.SpotiTubeAndroid || null;
}

export function isAndroidDeviceDownloadAvailable(): boolean {
  const bridge = getAndroidBridge();
  return Boolean(
    bridge &&
      typeof bridge.beginDeviceDownload === 'function' &&
      typeof bridge.appendDeviceDownloadChunk === 'function' &&
      typeof bridge.finishDeviceDownload === 'function'
  );
}

export async function triggerSignedBackendDownload(
  track: Pick<Track, 'title' | 'artist' | 'youtubeId'> & { durationSeconds?: number },
  format: 'mp3' | 'm4a' | 'mp4' = 'mp3'
): Promise<{ filename: string; target: 'browser_download' }> {
  if (typeof document === 'undefined' || !track.youtubeId) {
    throw new Error('Direct download unavailable in this environment.');
  }
  const mime = format === 'mp4' ? 'video/mp4' : format === 'mp3' ? 'audio/mpeg' : 'audio/mp4';
  const filename = buildSafeAudioFilename(track.title, track.artist, mime);
  const extraParams: Record<string, string> = {
    download: '1',
    format,
    filename,
  };
  if (track.title) extraParams.title = track.title.slice(0, 120);
  if (track.artist) extraParams.artist = track.artist.slice(0, 80);
  if (track.durationSeconds && track.durationSeconds > 0) {
    extraParams.dur = String(Math.round(track.durationSeconds));
  }

  const signedUrl = await buildSignedAudioUrl(track.youtubeId, Date.now(), extraParams);

  const anchor = document.createElement('a');
  anchor.href = signedUrl;
  anchor.download = filename;
  anchor.rel = 'noopener';
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  return { filename, target: 'browser_download' };
}

export async function saveAudioBlobToDevice(
  blob: Blob,
  track: Pick<Track, 'title' | 'artist' | 'youtubeId'>,
  mimeType: string,
  onProgress?: (percent: number) => void
): Promise<{ filename: string; target: 'android_downloads' | 'browser_download' }> {
  const resolvedMime = mimeType || blob.type || 'audio/mp4';
  const filename = buildSafeAudioFilename(track.title, track.artist, resolvedMime);
  const bridge = getAndroidBridge();

  if (
    bridge &&
    typeof bridge.beginDeviceDownload === 'function' &&
    typeof bridge.appendDeviceDownloadChunk === 'function' &&
    typeof bridge.finishDeviceDownload === 'function'
  ) {
    const transferId = `kw_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const started = bridge.beginDeviceDownload(
      transferId,
      filename,
      resolvedMime,
      track.title,
      track.artist
    );
    if (started) {
      try {
        const buffer = await blob.arrayBuffer();
        const total = buffer.byteLength;
        for (let offset = 0; offset < total; offset += ANDROID_CHUNK_BYTES) {
          const end = Math.min(offset + ANDROID_CHUNK_BYTES, total);
          const chunkBytes = new Uint8Array(buffer, offset, end - offset);
          const ok = bridge.appendDeviceDownloadChunk(transferId, bytesToBase64(chunkBytes));
          if (!ok) {
            throw new Error('Failed writing audio chunk to phone storage.');
          }
          onProgress?.(90 + Math.round((end / Math.max(1, total)) * 9));
        }
        const finished = bridge.finishDeviceDownload(transferId);
        if (!finished) {
          throw new Error('Could not finalize saved audio file on phone.');
        }
        onProgress?.(100);
        return { filename, target: 'android_downloads' };
      } catch (err) {
        bridge.cancelDeviceDownload?.(transferId);
        throw err;
      }
    }
  }

  // Standard browser / desktop / mobile web file download
  if (typeof document === 'undefined' || typeof URL === 'undefined' || !URL.createObjectURL) {
    throw new Error('Device download is unavailable in this environment.');
  }

  const objectUrl = URL.createObjectURL(blob);
  try {
    const anchor = document.createElement('a');
    anchor.href = objectUrl;
    anchor.download = filename;
    anchor.rel = 'noopener';
    anchor.style.display = 'none';
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
    onProgress?.(100);
    return { filename, target: 'browser_download' };
  } finally {
    window.setTimeout(() => {
      try {
        URL.revokeObjectURL(objectUrl);
      } catch {
        // ignore revoke cleanup errors
      }
    }, 60_000);
  }
}
