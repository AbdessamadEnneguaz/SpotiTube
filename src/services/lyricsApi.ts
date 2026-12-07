import { LyricsCandidate, LyricsData, Track } from '../types/music';
import {
  cleanArtistForLyrics,
  cleanTrackTitleForLyrics,
  parseLrcLyrics,
} from '../utils/lrcParser';
import {
  scoreLyricsCandidate,
  selectBestLyricsCandidate,
} from '../utils/lyricsSync';
import { safeParseJson } from '../utils/security';

const LYRICS_CACHE_STORAGE_KEY = 'kiddwave_lyrics_cache_v2';
const MAX_CACHED_LYRICS = 30;
const MAX_STORED_CANDIDATES = 6;

interface LrcLibRecord {
  id?: number;
  trackName?: string;
  artistName?: string;
  albumName?: string;
  duration?: number;
  instrumental?: boolean;
  plainLyrics?: string | null;
  syncedLyrics?: string | null;
}

const memoryLyricsCache = new Map<string, LyricsData>();

function readPersistedCache(): Record<string, LyricsData> {
  try {
    if (typeof localStorage === 'undefined') return {};
    const raw = localStorage.getItem(LYRICS_CACHE_STORAGE_KEY);
    if (!raw) return {};
    return safeParseJson<Record<string, LyricsData>>(raw, {});
  } catch {
    return {};
  }
}

function writePersistedCache(youtubeId: string, data: LyricsData): void {
  try {
    if (typeof localStorage === 'undefined') return;
    const current = readPersistedCache();
    const entries = Object.entries(current).filter(([k]) => k !== youtubeId);
    entries.unshift([youtubeId, data]);
    const trimmed = Object.fromEntries(entries.slice(0, MAX_CACHED_LYRICS));
    localStorage.setItem(LYRICS_CACHE_STORAGE_KEY, JSON.stringify(trimmed));
  } catch {
    // ignore storage quota errors
  }
}

function recordToCandidate(record: LrcLibRecord | null | undefined): LyricsCandidate | null {
  if (!record || record.instrumental) return null;
  const syncedLines = parseLrcLyrics(record.syncedLyrics);
  const plainText =
    typeof record.plainLyrics === 'string' && record.plainLyrics.trim().length > 0
      ? record.plainLyrics.trim()
      : null;

  if (syncedLines.length > 0) {
    return {
      id: record.id,
      syncedLines,
      plainText,
      source: 'lrclib_synced',
      matchedTitle: record.trackName,
      matchedArtist: record.artistName,
      matchedDuration: typeof record.duration === 'number' ? record.duration : undefined,
    };
  }
  if (plainText) {
    return {
      id: record.id,
      syncedLines: [],
      plainText,
      source: 'lrclib_plain',
      matchedTitle: record.trackName,
      matchedArtist: record.artistName,
      matchedDuration: typeof record.duration === 'number' ? record.duration : undefined,
    };
  }
  return null;
}

function deriveCleanQueryParts(track: Track): { cleanTitle: string; cleanArtist: string } {
  let cleanTitle = cleanTrackTitleForLyrics(track.title) || track.title;
  let cleanArtist = cleanArtistForLyrics(track.artist) || track.artist;

  const artistLower = cleanArtist.toLowerCase();
  const isGenericChannel =
    !cleanArtist ||
    artistLower.includes('youtube') ||
    artistLower.includes('various') ||
    artistLower === 'topic' ||
    artistLower === 'official';

  // Handle "Artist - Song Title" formatting when artist metadata is generic
  if (isGenericChannel && cleanTitle.includes(' - ')) {
    const [maybeArtist, ...rest] = cleanTitle.split(' - ');
    const joinedTitle = rest.join(' - ').trim();
    if (maybeArtist.trim() && joinedTitle) {
      cleanArtist = cleanArtistForLyrics(maybeArtist.trim()) || maybeArtist.trim();
      cleanTitle = cleanTrackTitleForLyrics(joinedTitle) || joinedTitle;
    }
  }

  return { cleanTitle, cleanArtist };
}

function buildLyricsDataFromRecords(
  records: LrcLibRecord[],
  cleanTitle: string,
  cleanArtist: string,
  targetDuration: number,
  rawTrackTitle: string
): LyricsData | null {
  if (!Array.isArray(records) || records.length === 0) return null;

  const deduped: LrcLibRecord[] = [];
  const seenKeys = new Set<string>();
  for (const r of records) {
    if (!r || (!r.syncedLyrics && !r.plainLyrics) || r.instrumental) continue;
    const key = r.id
      ? `id:${r.id}`
      : `${(r.trackName || '').toLowerCase()}|${Math.round(r.duration || 0)}|${Boolean(r.syncedLyrics)}`;
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);
    deduped.push(r);
  }

  const ranked = deduped
    .map((r) => ({
      record: r,
      score: scoreLyricsCandidate(r, cleanTitle, cleanArtist, targetDuration, rawTrackTitle),
    }))
    .filter((entry) => entry.score > -200)
    .sort((a, b) => b.score - a.score);

  const candidates: LyricsCandidate[] = [];
  for (const entry of ranked) {
    const cand = recordToCandidate(entry.record);
    if (cand) {
      candidates.push(cand);
      if (candidates.length >= MAX_STORED_CANDIDATES) break;
    }
  }

  const primary = candidates[0];
  if (!primary) return null;

  return {
    syncedLines: primary.syncedLines,
    plainText: primary.plainText,
    source: primary.source,
    matchedTitle: primary.matchedTitle,
    matchedArtist: primary.matchedArtist,
    matchedDuration: primary.matchedDuration,
    candidates,
  };
}

export async function fetchTrackLyrics(
  track: Track,
  actualDurationSec?: number
): Promise<LyricsData> {
  if (!track || !track.youtubeId) {
    return { syncedLines: [], plainText: null, source: 'none' };
  }

  const targetDuration =
    actualDurationSec && actualDurationSec > 15
      ? actualDurationSec
      : track.durationSeconds || 0;

  // Inline track lyrics always take instant priority if present
  if (Array.isArray(track.lyrics) && track.lyrics.length > 0) {
    return {
      syncedLines: track.lyrics,
      plainText: track.lyrics.map((l) => l.text).join('\n'),
      source: 'lrclib_synced',
      matchedTitle: track.title,
      matchedArtist: track.artist,
      matchedDuration: targetDuration > 15 ? targetDuration : undefined,
    };
  }

  const cachedMem = memoryLyricsCache.get(track.youtubeId);
  if (cachedMem && cachedMem.source !== 'none') {
    const refined = selectBestLyricsCandidate(cachedMem, targetDuration);
    const currentDiff =
      refined.matchedDuration && targetDuration > 15
        ? Math.abs(refined.matchedDuration - targetDuration)
        : 0;
    if (currentDiff <= 12 || !cachedMem.candidates?.length) {
      return refined;
    }
  }

  const persisted = readPersistedCache()[track.youtubeId];
  if (persisted && persisted.source !== 'none') {
    const refined = selectBestLyricsCandidate(persisted, targetDuration);
    memoryLyricsCache.set(track.youtubeId, refined);
    const currentDiff =
      refined.matchedDuration && targetDuration > 15
        ? Math.abs(refined.matchedDuration - targetDuration)
        : 0;
    if (currentDiff <= 12 || !persisted.candidates?.length) {
      return refined;
    }
  }

  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return { syncedLines: [], plainText: null, source: 'none' };
  }

  const { cleanTitle, cleanArtist } = deriveCleanQueryParts(track);
  const collectedRecords: LrcLibRecord[] = [];
  let hasTightSyncedMatch = false;

  try {
    // 1. Exact /api/get lookup against LRCLIB
    const getParams = new URLSearchParams({
      track_name: cleanTitle,
      artist_name: cleanArtist,
    });
    if (track.album && track.album !== 'Studio Single') {
      getParams.set('album_name', track.album);
    }
    if (targetDuration > 15) {
      getParams.set('duration', String(Math.round(targetDuration)));
    }

    const getRes = await fetch(`https://lrclib.net/api/get?${getParams.toString()}`, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(4500),
    });

    if (getRes.ok) {
      const record = (await getRes.json()) as LrcLibRecord;
      if (record && (record.syncedLyrics || record.plainLyrics) && !record.instrumental) {
        collectedRecords.push(record);
        if (
          record.syncedLyrics &&
          targetDuration > 15 &&
          typeof record.duration === 'number' &&
          Math.abs(record.duration - targetDuration) <= 2.0
        ) {
          hasTightSyncedMatch = true;
        }
      }
    }
  } catch {
    // Proceed cleanly to structured/fuzzy search
  }

  // 2. Fetch structured candidate pool whenever /api/get wasn't a tight <=2s synced match
  if (!hasTightSyncedMatch) {
    try {
      const structuredParams = new URLSearchParams({
        track_name: cleanTitle,
        artist_name: cleanArtist,
      });
      const structuredRes = await fetch(
        `https://lrclib.net/api/search?${structuredParams.toString()}`,
        {
          headers: { Accept: 'application/json' },
          signal: AbortSignal.timeout(4500),
        }
      );
      if (structuredRes.ok) {
        const list = (await structuredRes.json()) as LrcLibRecord[];
        if (Array.isArray(list)) collectedRecords.push(...list);
      }
    } catch {
      // Fallback to free-text q query
    }
  }

  // 3. Free-text /api/search?q= fallback if structured lookup yielded no synced candidates
  const hasAnySynced = collectedRecords.some(
    (r) => typeof r?.syncedLyrics === 'string' && r.syncedLyrics.trim().length > 0 && !r.instrumental
  );
  if (!hasAnySynced) {
    try {
      const searchParams = new URLSearchParams({
        q: `${cleanArtist} ${cleanTitle}`.trim(),
      });
      const searchRes = await fetch(`https://lrclib.net/api/search?${searchParams.toString()}`, {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(4500),
      });

      if (searchRes.ok) {
        const list = (await searchRes.json()) as LrcLibRecord[];
        if (Array.isArray(list)) collectedRecords.push(...list);
      }
    } catch {
      // Network or timeout failure
    }
  }

  const mapped = buildLyricsDataFromRecords(
    collectedRecords,
    cleanTitle,
    cleanArtist,
    targetDuration,
    track.title
  );
  if (mapped) {
    const refined = selectBestLyricsCandidate(mapped, targetDuration);
    memoryLyricsCache.set(track.youtubeId, refined);
    writePersistedCache(track.youtubeId, refined);
    return refined;
  }

  return { syncedLines: [], plainText: null, source: 'none' };
}
