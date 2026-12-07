import { OfflineTrackMetadata, Track } from '../types/music';
import { resolveClientMirrorCandidates } from './clientAudioResolver';
import { base64ToBytes, saveAudioBlobToDevice } from './deviceDownload';
import { buildSignedAudioUrl, createSignedHeaders } from './requestSignature';

export const OFFLINE_DB_NAME = 'kiddwave_offline_db';
export const OFFLINE_DB_VERSION = 1;
export const OFFLINE_STORE_NAME = 'tracks';
export const DOWNLOAD_CHUNK_BYTES = 524_288; // Matches backend 512KB /api/audio chunk limit
export const MAX_OFFLINE_CHUNKS = 80; // Caps single track download at ~40MB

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

interface AndroidNativeFetchBridge {
  fetchAudioBytesStart?: (videoId: string) => string;
  readAudioBytesChunk?: (transferId: string, chunkIndex: number) => string;
  releaseAudioTransfer?: (transferId: string) => void;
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

async function probeBackendAudioWithRetry(
  youtubeId: string
): Promise<{ available: boolean; mimeType?: string | null; rateLimited?: boolean } | null> {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const sigHeaders = await createSignedHeaders('/api/audio', youtubeId);
      const probeRes = await fetch(`/api/audio?v=${encodeURIComponent(youtubeId)}&probe=1`, {
        headers: sigHeaders,
        signal: AbortSignal.timeout(14000),
      });
      if (probeRes.ok) {
        const json = (await probeRes.json()) as {
          available?: boolean;
          mimeType?: string | null;
          rateLimited?: boolean;
        };
        if (json?.available) return { available: true, mimeType: json.mimeType };
        if (!json?.rateLimited) return { available: false };
      } else if (probeRes.status !== 503 && probeRes.status !== 502) {
        return null;
      }
    } catch {
      // retry once if cold extraction timed out or transiently failed
    }
    if (attempt === 0) {
      await new Promise((r) => setTimeout(r, 700));
    }
  }
  return null;
}

async function fetchBackendCompleteAudioBlob(
  youtubeId: string,
  onProgress?: (percent: number) => void
): Promise<{ blob: Blob; mimeType: string } | null> {
  try {
    const probeJson = await probeBackendAudioWithRetry(youtubeId);
    if (!probeJson?.available) return null;

    const mimeType = probeJson.mimeType || 'audio/mp4';
    const chunks: Blob[] = [];
    let offset = 0;
    let totalBytes: number | null = null;

    for (let iter = 0; iter < MAX_OFFLINE_CHUNKS; iter += 1) {
      let res: Response | null = null;
      for (let retry = 0; retry < 2; retry += 1) {
        // Freshly sign every chunk so long downloads never fail the ±120s window
        const signedUrl = await buildSignedAudioUrl(youtubeId);
        try {
          const attemptRes = await fetch(signedUrl, {
            headers: {
              Range: buildChunkByteRange(offset, DOWNLOAD_CHUNK_BYTES),
            },
            signal: AbortSignal.timeout(18000),
          });
          if (attemptRes.ok || attemptRes.status === 206) {
            res = attemptRes;
            break;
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
  onProgress?: (percent: number) => void
): Promise<{ blob: Blob; mimeType: string } | null> {
  try {
    const candidates = await resolveClientMirrorCandidates(youtubeId);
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
          mimeType: blob.type || candidate.mimeType || 'audio/mp4',
        };
      } catch {
        // Try next candidate URL (e.g. if one googlevideo URL blocks CORS fetch)
      }
    }
    return null;
  } catch {
    return null;
  }
}

async function fetchAndroidNativeAudioBlob(
  youtubeId: string,
  onProgress?: (percent: number) => void
): Promise<{ blob: Blob; mimeType: string } | null> {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    KiddwaveAndroid?: AndroidNativeFetchBridge;
    SpotiTubeAndroid?: AndroidNativeFetchBridge;
  };
  const bridge = w.KiddwaveAndroid || w.SpotiTubeAndroid;
  if (
    !bridge ||
    typeof bridge.fetchAudioBytesStart !== 'function' ||
    typeof bridge.readAudioBytesChunk !== 'function'
  ) {
    return null;
  }

  let transferId = '';
  try {
    onProgress?.(20);
    const metaRaw = bridge.fetchAudioBytesStart(youtubeId);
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
    const mimeType = meta.mimeType || 'audio/mp4';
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

export async function obtainTrackAudioBlob(
  track: Track,
  onProgress?: (percent: number) => void
): Promise<{ blob: Blob; mimeType: string }> {
  if (!track || !track.youtubeId) {
    throw new Error('Track has no valid media ID.');
  }

  // Reuse already-cached IndexedDB audio blob immediately when present
  const existing = await getOfflineTrackRecord(track.youtubeId);
  if (existing && existing.audioBlob && existing.audioBlob.size > 1024) {
    onProgress?.(90);
    return {
      blob: existing.audioBlob,
      mimeType: existing.mimeType || existing.audioBlob.type || 'audio/mp4',
    };
  }

  onProgress?.(5);
  const downloaded =
    (await fetchBackendCompleteAudioBlob(track.youtubeId, onProgress)) ||
    (await fetchMirrorCompleteAudioBlob(track.youtubeId, onProgress)) ||
    (await fetchAndroidNativeAudioBlob(track.youtubeId, onProgress));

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

  // Return existing record immediately if already saved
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

  const downloaded = await obtainTrackAudioBlob(track, onProgress);

  const coverBlob = await fetchCoverBlobSafe(track);
  onProgress?.(98);

  const record: OfflineTrackRecord = {
    youtubeId: track.youtubeId,
    track,
    audioBlob: downloaded.blob,
    mimeType: downloaded.mimeType,
    coverBlob,
    sizeBytes: downloaded.blob.size,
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

  onProgress?.(100);
  return {
    youtubeId: record.youtubeId,
    track: record.track,
    mimeType: record.mimeType,
    sizeBytes: record.sizeBytes,
    coverSizeBytes: record.coverSizeBytes,
    savedAt: record.savedAt,
  };
}

export async function downloadTrackToDevice(
  track: Track,
  onProgress?: (percent: number) => void
): Promise<{ filename: string; target: 'android_downloads' | 'browser_download'; sizeBytes: number }> {
  const downloaded = await obtainTrackAudioBlob(track, onProgress);
  const saved = await saveAudioBlobToDevice(
    downloaded.blob,
    track,
    downloaded.mimeType,
    onProgress
  );
  return {
    ...saved,
    sizeBytes: downloaded.blob.size,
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
