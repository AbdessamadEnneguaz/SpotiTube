import { OfflineTrackMetadata, Track } from '../types/music';
import { ClientMediaFormat, resolveClientMirrorCandidates } from './clientAudioResolver';
import {
  base64ToBytes,
  buildSafeAudioFilename,
  saveAudioBlobToDevice,
  triggerSignedBackendDownload,
} from './deviceDownload';
import { buildSignedAudioUrl, createSignedHeaders } from './requestSignature';

export const OFFLINE_DB_NAME = 'kiddwave_offline_db';
export const OFFLINE_DB_VERSION = 1;
export const OFFLINE_STORE_NAME = 'tracks';
export const DOWNLOAD_CHUNK_BYTES = 524_288; // Matches backend 512KB /api/audio chunk limit
export const MAX_OFFLINE_CHUNKS = 96; // Caps single track download at ~48MB

export interface OfflineTrackRecord extends OfflineTrackMetadata {
  audioBlob: Blob;
  coverBlob: Blob | null;
}

export interface OfflineStorageStats {
  trackCount: number;
  totalBytes: number;
  quotaBytes: number | null;
  usageBytes: number | null;
}

export type DeviceDownloadChoiceFormat = 'audio' | 'mp3' | 'mp4';

interface AndroidNativeFetchBridge {
  fetchMediaBytesStart?: (videoId: string, format: string) => string;
  fetchAudioBytesStart?: (videoId: string, format?: string) => string;
  readAudioBytesChunk?: (transferId: string, chunkIndex: number) => string;
  releaseAudioTransfer?: (transferId: string) => void;
}

export function buildTrackHintParams(
  track?: Partial<Pick<Track, 'title' | 'artist' | 'durationSeconds'>> | null
): Record<string, string> {
  const params: Record<string, string> = {};
  if (!track) return params;
  const title = typeof track.title === 'string' ? track.title.trim().slice(0, 120) : '';
  const artist = typeof track.artist === 'string' ? track.artist.trim().slice(0, 80) : '';
  if (title) params.title = title;
  if (artist) params.artist = artist;
  if (
    typeof track.durationSeconds === 'number' &&
    Number.isFinite(track.durationSeconds) &&
    track.durationSeconds > 0
  ) {
    params.dur = String(Math.round(track.durationSeconds));
  }
  return params;
}

/**
 * Pure helper: parses total byte count from an HTTP Content-Range header,
 * e.g. "bytes 0-524287/3456789" -> 3456789. Returns null for unknown ("/*").
 */
export function parseContentRangeTotal(contentRange: string | null | undefined): number | null {
  if (!contentRange || typeof contentRange !== 'string') return null;
  const match = /bytes\s+\d+-\d+\/(\d+)/i.exec(contentRange.trim());
  if (!match) return null;
  const total = Number(match[1]);
  return Number.isFinite(total) && total > 0 ? total : null;
}

export function buildChunkByteRange(start: number, chunkBytes = DOWNLOAD_CHUNK_BYTES): string {
  const safeStart = Math.max(0, Math.floor(start));
  const safeEnd = safeStart + Math.max(1024, chunkBytes) - 1;
  return `bytes=${safeStart}-${safeEnd}`;
}

export function formatStorageBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 MB';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function computeOfflineStorageSummary(records: Pick<OfflineTrackMetadata, 'sizeBytes' | 'coverSizeBytes'>[]): {
  trackCount: number;
  totalBytes: number;
} {
  let totalBytes = 0;
  for (const r of records) {
    totalBytes += Math.max(0, Number(r.sizeBytes) || 0) + Math.max(0, Number(r.coverSizeBytes) || 0);
  }
  return {
    trackCount: records.length,
    totalBytes,
  };
}

function openOfflineDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(OFFLINE_DB_NAME, OFFLINE_DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(OFFLINE_STORE_NAME)) {
        db.createObjectStore(OFFLINE_STORE_NAME, { keyPath: 'youtubeId' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Failed to open offline DB'));
  });
}

type ProbeTarget = string | (Pick<Track, 'youtubeId'> & Partial<Pick<Track, 'title' | 'artist' | 'durationSeconds'>>);

async function probeBackendAudioWithRetry(
  target: ProbeTarget,
  format: ClientMediaFormat = 'audio'
): Promise<{ available: boolean; mimeType?: string | null; rateLimited?: boolean } | null> {
  const youtubeId = typeof target === 'string' ? target : target.youtubeId;
  const hintParams = typeof target === 'string' ? {} : buildTrackHintParams(target);
  const query = new URLSearchParams({
    v: youtubeId,
    probe: '1',
    ...(format === 'mp4' ? { format: 'mp4' } : {}),
    ...hintParams,
  });

  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const sigHeaders = await createSignedHeaders('/api/audio', youtubeId);
      const probeRes = await fetch(`/api/audio?${query.toString()}`, {
        headers: sigHeaders,
        signal: AbortSignal.timeout(20000),
      });
      if (probeRes.ok) {
        const json = (await probeRes.json()) as {
          available?: boolean;
          mimeType?: string | null;
          rateLimited?: boolean;
        };
        if (json?.available) return { available: true, mimeType: json.mimeType };
        if (!json?.rateLimited) return { available: false };
      } else if (probeRes.status === 429 && attempt === 0) {
        const retrySec = Number.parseInt(probeRes.headers.get('retry-after') || '2', 10);
        const waitMs = Number.isFinite(retrySec) && retrySec > 0 ? Math.min(5000, retrySec * 1000) : 2000;
        await new Promise((r) => setTimeout(r, waitMs));
        continue;
      } else if (probeRes.status !== 503 && probeRes.status !== 502) {
        return null;
      }
    } catch {
      // retry once if cold extraction timed out or transiently failed
    }
    if (attempt === 0) {
      await new Promise((r) => setTimeout(r, 500));
    }
  }
  return null;
}

async function fetchBackendAttachmentBlob(
  track: Track,
  format: 'audio' | 'mp3' | 'mp4' = 'mp3',
  onProgress?: (percent: number) => void
): Promise<{ blob: Blob; mimeType: string } | null> {
  try {
    const defaultMime =
      format === 'mp4' ? 'video/mp4' : format === 'mp3' ? 'audio/mpeg' : 'audio/mp4';
    const rawFilename = buildSafeAudioFilename(track.title, track.artist, defaultMime);
    const compactFilename = rawFilename.replace(/[^\x20-\x7e]/g, '').trim().slice(0, 64);
    const url = await buildSignedAudioUrl(track.youtubeId, Date.now(), {
      download: '1',
      format,
      ...(compactFilename ? { filename: compactFilename } : {}),
      ...buildTrackHintParams(track),
    });
    onProgress?.(20);
    const res = await fetch(url, { signal: AbortSignal.timeout(55000) });
    if (!res.ok) return null;
    const blob = await res.blob();
    if (!blob || blob.size < 1024) return null;
    onProgress?.(88);
    return {
      blob,
      mimeType: res.headers.get('content-type') || blob.type || defaultMime,
    };
  } catch {
    return null;
  }
}

async function fetchBackendCompleteAudioBlob(
  track: ProbeTarget,
  onProgress?: (percent: number) => void,
  format: ClientMediaFormat = 'audio'
): Promise<{ blob: Blob; mimeType: string } | null> {
  const youtubeId = typeof track === 'string' ? track : track.youtubeId;
  const hintParams = typeof track === 'string' ? {} : buildTrackHintParams(track);
  try {
    const probeJson = await probeBackendAudioWithRetry(track, format);
    if (!probeJson?.available) return null;

    const mimeType = probeJson.mimeType || (format === 'mp4' ? 'video/mp4' : 'audio/mp4');
    const chunks: Blob[] = [];
    let offset = 0;
    let totalBytes: number | null = null;
    const extraParams: Record<string, string> = {
      ...hintParams,
      ...(format === 'mp4' ? { format: 'mp4' } : {}),
    };

    for (let iter = 0; iter < MAX_OFFLINE_CHUNKS; iter += 1) {
      let res: Response | null = null;
      for (let retry = 0; retry < 2; retry += 1) {
        // Freshly sign every chunk so long downloads never fail the ±120s window
        const signedUrl = await buildSignedAudioUrl(youtubeId, Date.now(), extraParams);
        try {
          const attemptRes = await fetch(signedUrl, {
            headers: {
              Range: buildChunkByteRange(offset, DOWNLOAD_CHUNK_BYTES),
            },
            signal: AbortSignal.timeout(24000),
          });
          if (attemptRes.ok || attemptRes.status === 206) {
            res = attemptRes;
            break;
          }
          if (attemptRes.status === 429 && retry === 0) {
            const retrySec = Number.parseInt(attemptRes.headers.get('retry-after') || '2', 10);
            const waitMs = Number.isFinite(retrySec) && retrySec > 0 ? Math.min(5000, retrySec * 1000) : 2000;
            await new Promise((r) => setTimeout(r, waitMs));
            continue;
          }
          if (attemptRes.status !== 502 && attemptRes.status !== 503) {
            break;
          }
        } catch {
          // retry chunk once
        }
      }

      if (!res) {
        if (chunks.length === 0) return null;
        break;
      }

      const contentRange = res.headers.get('content-range');
      const parsedTotal = parseContentRangeTotal(contentRange);
      if (parsedTotal !== null) {
        totalBytes = parsedTotal;
      }

      const chunkBlob = await res.blob();
      if (!chunkBlob || chunkBlob.size === 0) break;

      chunks.push(chunkBlob);
      offset += chunkBlob.size;

      if (totalBytes && totalBytes > 0) {
        onProgress?.(Math.min(92, Math.round((offset / totalBytes) * 92)));
        if (offset >= totalBytes) break;
      } else {
        onProgress?.(Math.min(85, 15 + iter * 10));
        if (res.status === 200 || chunkBlob.size < DOWNLOAD_CHUNK_BYTES) {
          break;
        }
      }
    }

    if (chunks.length === 0) return null;
    const completeBlob = new Blob(chunks, { type: mimeType });
    if (completeBlob.size < 1024) return null;
    return { blob: completeBlob, mimeType };
  } catch {
    return null;
  }
}

async function fetchMirrorCompleteAudioBlob(
  youtubeId: string,
  onProgress?: (percent: number) => void,
  format: ClientMediaFormat = 'audio'
): Promise<{ blob: Blob; mimeType: string } | null> {
  try {
    const candidates = await resolveClientMirrorCandidates(youtubeId, undefined, format);
    if (!candidates.length) return null;

    for (let i = 0; i < candidates.length; i += 1) {
      const candidate = candidates[i];
      onProgress?.(Math.min(35, 12 + i * 6));
      try {
        const res = await fetch(candidate.url, {
          signal: AbortSignal.timeout(28000),
        });
        if (!res.ok) continue;
        const blob = await res.blob();
        if (!blob || blob.size < 1024) continue;
        onProgress?.(90);
        return {
          blob,
          mimeType:
            blob.type ||
            candidate.mimeType ||
            (format === 'mp4' ? 'video/mp4' : 'audio/mp4'),
        };
      } catch {
        // Try next candidate URL
      }
    }
    return null;
  } catch {
    return null;
  }
}

function hasAndroidNativeFetchBridge(): boolean {
  if (typeof window === 'undefined') return false;
  const w = window as unknown as {
    KiddwaveAndroid?: AndroidNativeFetchBridge;
    SpotiTubeAndroid?: AndroidNativeFetchBridge;
  };
  const bridge = w.KiddwaveAndroid || w.SpotiTubeAndroid;
  return Boolean(
    bridge &&
      typeof bridge.readAudioBytesChunk === 'function' &&
      (typeof bridge.fetchMediaBytesStart === 'function' ||
        typeof bridge.fetchAudioBytesStart === 'function')
  );
}

async function fetchAndroidNativeAudioBlob(
  youtubeId: string,
  onProgress?: (percent: number) => void,
  format: ClientMediaFormat = 'audio'
): Promise<{ blob: Blob; mimeType: string } | null> {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    KiddwaveAndroid?: AndroidNativeFetchBridge;
    SpotiTubeAndroid?: AndroidNativeFetchBridge;
  };
  const bridge = w.KiddwaveAndroid || w.SpotiTubeAndroid;
  if (
    !bridge ||
    typeof bridge.readAudioBytesChunk !== 'function' ||
    (typeof bridge.fetchMediaBytesStart !== 'function' &&
      typeof bridge.fetchAudioBytesStart !== 'function')
  ) {
    return null;
  }

  let transferId = '';
  try {
    onProgress?.(20);
    const metaRaw =
      typeof bridge.fetchMediaBytesStart === 'function'
        ? bridge.fetchMediaBytesStart(youtubeId, format)
        : bridge.fetchAudioBytesStart!(youtubeId, format);
    if (!metaRaw) return null;
    const meta = JSON.parse(metaRaw) as {
      ok?: boolean;
      transferId?: string;
      chunkCount?: number;
      mimeType?: string;
    };
    if (!meta?.ok || !meta.transferId || !meta.chunkCount || meta.chunkCount <= 0) {
      return null;
    }

    transferId = meta.transferId;
    const mimeType = meta.mimeType || (format === 'mp4' ? 'video/mp4' : 'audio/mp4');
    const parts: BlobPart[] = [];
    for (let i = 0; i < meta.chunkCount; i += 1) {
      const b64 = bridge.readAudioBytesChunk(transferId, i);
      if (!b64) return null;
      const chunkBytes = base64ToBytes(b64);
      parts.push(chunkBytes.buffer as ArrayBuffer);
      onProgress?.(Math.min(92, 25 + Math.round(((i + 1) / meta.chunkCount) * 67)));
    }

    const blob = new Blob(parts, { type: mimeType });
    if (blob.size < 1024) return null;
    return { blob, mimeType };
  } catch {
    return null;
  } finally {
    if (transferId) {
      try {
        bridge.releaseAudioTransfer?.(transferId);
      } catch {
        // ignore cleanup failure
      }
    }
  }
}

async function fetchCoverBlobSafe(track: Track): Promise<Blob | null> {
  const candidates = [
    track.thumbnail,
    `https://i.ytimg.com/vi/${track.youtubeId}/mqdefault.jpg`,
  ].filter(Boolean);

  for (const url of candidates) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(5000) });
      if (res.ok) {
        const b = await res.blob();
        if (b && b.size > 0) return b;
      }
    } catch {
      // Ignore CORS-blocked cover fetches cleanly
    }
  }
  return null;
}

async function persistOfflineRecord(
  track: Track,
  audioBlob: Blob,
  mimeType: string
): Promise<OfflineTrackMetadata> {
  const coverBlob = await fetchCoverBlobSafe(track);
  const record: OfflineTrackRecord = {
    youtubeId: track.youtubeId,
    track,
    audioBlob,
    mimeType,
    coverBlob,
    sizeBytes: audioBlob.size,
    coverSizeBytes: coverBlob ? coverBlob.size : 0,
    savedAt: Date.now(),
  };

  const db = await openOfflineDatabase();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(OFFLINE_STORE_NAME, 'readwrite');
    tx.objectStore(OFFLINE_STORE_NAME).put(record);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('Failed to write offline track'));
  });
  db.close();

  return {
    youtubeId: record.youtubeId,
    track: record.track,
    mimeType: record.mimeType,
    sizeBytes: record.sizeBytes,
    coverSizeBytes: record.coverSizeBytes,
    savedAt: record.savedAt,
  };
}

export async function obtainTrackAudioBlob(
  track: Track,
  onProgress?: (percent: number) => void,
  format: ClientMediaFormat = 'audio'
): Promise<{ blob: Blob; mimeType: string }> {
  if (!track || !track.youtubeId) {
    throw new Error('Track has no valid media ID.');
  }

  // Reuse already-cached IndexedDB audio blob immediately for audio requests
  if (format === 'audio') {
    const existing = await getOfflineTrackRecord(track.youtubeId);
    if (existing && existing.audioBlob && existing.audioBlob.size > 1024) {
      onProgress?.(90);
      return {
        blob: existing.audioBlob,
        mimeType: existing.mimeType || existing.audioBlob.type || 'audio/mp4',
      };
    }
  }

  onProgress?.(5);
  let downloaded: { blob: Blob; mimeType: string } | null = null;
  if (hasAndroidNativeFetchBridge()) {
    downloaded = await fetchAndroidNativeAudioBlob(track.youtubeId, onProgress, format);
  }
  if (!downloaded) {
    downloaded =
      (format === 'audio' ? await fetchBackendAttachmentBlob(track, 'audio', onProgress) : null) ||
      (await fetchBackendCompleteAudioBlob(track, onProgress, format)) ||
      (await fetchMirrorCompleteAudioBlob(track.youtubeId, onProgress, format)) ||
      (hasAndroidNativeFetchBridge()
        ? null
        : await fetchAndroidNativeAudioBlob(track.youtubeId, onProgress, format));
  }

  if (!downloaded) {
    throw new Error(
      'Stream providers are temporarily busy or protected for this track. Please retry in a moment.'
    );
  }
  return downloaded;
}

export async function saveTrackOffline(
  track: Track,
  onProgress?: (percent: number) => void
): Promise<OfflineTrackMetadata> {
  if (!track || !track.youtubeId) {
    throw new Error('Track has no valid media ID.');
  }

  const existing = await getOfflineTrackRecord(track.youtubeId);
  if (existing && existing.audioBlob && existing.audioBlob.size > 1024) {
    onProgress?.(100);
    return {
      youtubeId: existing.youtubeId,
      track: existing.track,
      mimeType: existing.mimeType,
      sizeBytes: existing.sizeBytes,
      coverSizeBytes: existing.coverSizeBytes,
      savedAt: existing.savedAt,
    };
  }

  const downloaded = await obtainTrackAudioBlob(track, onProgress, 'audio');
  onProgress?.(95);
  const meta = await persistOfflineRecord(track, downloaded.blob, downloaded.mimeType);
  onProgress?.(100);
  return meta;
}

export async function downloadTrackToDevice(
  track: Track,
  onProgress?: (percent: number) => void,
  format: DeviceDownloadChoiceFormat = 'mp3'
): Promise<{
  filename: string;
  target: 'android_downloads' | 'browser_download';
  sizeBytes: number;
  savedOffline: boolean;
}> {
  if (!track || !track.youtubeId) {
    throw new Error('Track has no valid media ID.');
  }

  const streamFormat: ClientMediaFormat = format === 'mp4' ? 'mp4' : 'audio';

  let downloaded: { blob: Blob; mimeType: string } | null = null;
  if (hasAndroidNativeFetchBridge()) {
    downloaded = await fetchAndroidNativeAudioBlob(track.youtubeId, onProgress, streamFormat);
  }

  if (!downloaded && (format === 'mp3' || format === 'mp4')) {
    downloaded = await fetchBackendAttachmentBlob(track, format, onProgress);
  }

  if (!downloaded) {
    try {
      downloaded = await obtainTrackAudioBlob(track, onProgress, streamFormat);
    } catch (blobErr) {
      // Final fallback in standard browser: signed /api/audio?download=1 attachment trigger
      const directFormat = format === 'mp4' ? 'mp4' : format === 'mp3' ? 'mp3' : 'm4a';
      const probe = await probeBackendAudioWithRetry(track, streamFormat);
      if (probe?.available) {
        const direct = await triggerSignedBackendDownload(track, directFormat);
        onProgress?.(100);
        return {
          ...direct,
          sizeBytes: 0,
          savedOffline: false,
        };
      }
      throw blobErr;
    }
  }

  // Whenever the user downloads Audio to their device, also store it in the Offline Vault automatically
  let savedOffline = false;
  if (streamFormat === 'audio') {
    try {
      const existing = await getOfflineTrackRecord(track.youtubeId);
      if (!existing) {
        await persistOfflineRecord(track, downloaded.blob, downloaded.mimeType);
      }
      savedOffline = true;
    } catch {
      savedOffline = false;
    }
  }

  const saved = await saveAudioBlobToDevice(
    downloaded.blob,
    track,
    downloaded.mimeType,
    onProgress
  );
  return {
    ...saved,
    sizeBytes: downloaded.blob.size,
    savedOffline,
  };
}

export async function getOfflineTrackRecord(
  youtubeId: string
): Promise<OfflineTrackRecord | null> {
  if (!youtubeId || typeof indexedDB === 'undefined') return null;
  try {
    const db = await openOfflineDatabase();
    const record = await new Promise<OfflineTrackRecord | null>((resolve, reject) => {
      const tx = db.transaction(OFFLINE_STORE_NAME, 'readonly');
      const req = tx.objectStore(OFFLINE_STORE_NAME).get(youtubeId);
      req.onsuccess = () => resolve((req.result as OfflineTrackRecord | undefined) || null);
      req.onerror = () => reject(req.error);
    });
    db.close();
    if (!record || !record.track || typeof record.track !== 'object') {
      return null;
    }
    return record;
  } catch {
    return null;
  }
}

export async function listOfflineTracks(): Promise<OfflineTrackMetadata[]> {
  if (typeof indexedDB === 'undefined') return [];
  try {
    const db = await openOfflineDatabase();
    const records = await new Promise<OfflineTrackRecord[]>((resolve, reject) => {
      const tx = db.transaction(OFFLINE_STORE_NAME, 'readonly');
      const req = tx.objectStore(OFFLINE_STORE_NAME).getAll();
      req.onsuccess = () => resolve((req.result as OfflineTrackRecord[]) || []);
      req.onerror = () => reject(req.error);
    });
    db.close();

    return records
      .filter((r) => Boolean(r && r.youtubeId && r.track && typeof r.track === 'object' && r.track.id))
      .map((r) => ({
        youtubeId: r.youtubeId,
        track: r.track,
        mimeType: r.mimeType || 'audio/mp4',
        sizeBytes: Number(r.sizeBytes) || 0,
        coverSizeBytes: Number(r.coverSizeBytes) || 0,
        savedAt: Number(r.savedAt) || 0,
      }))
      .sort((a, b) => b.savedAt - a.savedAt);
  } catch {
    return [];
  }
}

export async function deleteOfflineTrack(youtubeId: string): Promise<void> {
  if (!youtubeId || typeof indexedDB === 'undefined') return;
  try {
    const db = await openOfflineDatabase();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(OFFLINE_STORE_NAME, 'readwrite');
      tx.objectStore(OFFLINE_STORE_NAME).delete(youtubeId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // ignore DB errors
  }
}

export async function clearAllOfflineTracks(): Promise<void> {
  if (typeof indexedDB === 'undefined') return;
  try {
    const db = await openOfflineDatabase();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(OFFLINE_STORE_NAME, 'readwrite');
      tx.objectStore(OFFLINE_STORE_NAME).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // ignore DB errors
  }
}

export async function getOfflineStorageStats(
  knownMetadata?: OfflineTrackMetadata[]
): Promise<OfflineStorageStats> {
  const list = knownMetadata || (await listOfflineTracks());
  const summary = computeOfflineStorageSummary(list);

  let quotaBytes: number | null = null;
  let usageBytes: number | null = null;
  try {
    if (typeof navigator !== 'undefined' && navigator.storage?.estimate) {
      const estimate = await navigator.storage.estimate();
      if (typeof estimate.quota === 'number') quotaBytes = estimate.quota;
      if (typeof estimate.usage === 'number') usageBytes = estimate.usage;
    }
  } catch {
    // ignore unsupported estimate()
  }

  return {
    trackCount: summary.trackCount,
    totalBytes: summary.totalBytes,
    quotaBytes,
    usageBytes,
  };
}
