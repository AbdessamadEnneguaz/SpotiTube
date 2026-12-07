import { Track } from '../types/music';
import { safeParseJson, sanitizeClientText, sanitizeMediaUrl, isValidYouTubeId } from './security';

export const DAILY_TOP_STORAGE_KEY = 'kiddwave_daily_top_v1';

export interface DailyTopSnapshot {
  dateKey: string;
  updatedAt: number;
  source: 'live' | 'daily_rotation';
  tracks: Track[];
}

const DAILY_CHART_QUERIES = [
  'Billboard Hot 100 Official Music Video Hits',
  'Global Top Hits Official Music Video Pop Hip Hop',
  'Today Top Songs Official Audio Trending Music',
  'Spotify Global Viral Hits Official Music Video',
  'Pop R&B Rap New Music Official Video Hits',
  'Afrobeats Latin Pop Top Hits Official Music Video',
  'Top Streaming Singles Official Music Video',
];

const COMPILATION_TITLE_PATTERN =
  /\b(playlist|compilation|mixtape|megamix|non[- ]?stop|full\s+album|top\s+\d+\s+(?:most\s+streamed|songs?|hits?|tracks?)|trending\s+songs\s+\d{4})\b/i;

const MULTI_HOUR_MIX_PATTERN = /\b(?:\d+\s*(?:hours?|hrs?)|1h|2h|3h)\b/i;

export function getCalendarDateKey(date: Date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function formatDailyChartDateLabel(dateKey: string = getCalendarDateKey()): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey);
  if (!match) return 'Today';
  const year = Number(match[1]);
  const monthIdx = Number(match[2]) - 1;
  const day = Number(match[3]);
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  if (monthIdx < 0 || monthIdx > 11 || day < 1 || day > 31 || !Number.isFinite(year)) {
    return 'Today';
  }
  return `${months[monthIdx]} ${day}`;
}

export function computeDailySeed(dateKey: string): number {
  let hash = 2166136261;
  for (let i = 0; i < dateKey.length; i += 1) {
    hash ^= dateKey.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

export function buildDailyChartQuery(dateKey: string): string {
  const seed = computeDailySeed(dateKey);
  const idx = seed % DAILY_CHART_QUERIES.length;
  return DAILY_CHART_QUERIES[idx];
}

export function isSingleMusicTrackCandidate(
  track: Pick<Track, 'title' | 'durationSeconds'>
): boolean {
  const title = (track.title || '').trim();
  if (!title) return false;
  if (COMPILATION_TITLE_PATTERN.test(title) || MULTI_HOUR_MIX_PATTERN.test(title)) {
    return false;
  }
  const dur = Number(track.durationSeconds);
  if (Number.isFinite(dur) && dur > 0) {
    if (dur < 60 || dur > 460) return false;
  }
  return true;
}

export function filterDailyChartCandidates(tracks: Track[], maxCount = 12): Track[] {
  const seenIds = new Set<string>();
  const filtered: Track[] = [];
  for (const track of tracks) {
    if (!track || !isValidYouTubeId(track.youtubeId)) continue;
    if (seenIds.has(track.youtubeId)) continue;
    if (!isSingleMusicTrackCandidate(track)) continue;
    seenIds.add(track.youtubeId);
    filtered.push(track);
    if (filtered.length >= maxCount) break;
  }
  return filtered;
}

export function getDailyFallbackRotation(
  curatedTracks: Track[],
  dateKey: string,
  maxCount = 12
): Track[] {
  const copy = [...curatedTracks];
  let state = computeDailySeed(dateKey) || 1;
  // Seeded Fisher-Yates shuffle (deterministic per calendar date)
  for (let i = copy.length - 1; i > 0; i -= 1) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    const j = state % (i + 1);
    const tmp = copy[i];
    copy[i] = copy[j];
    copy[j] = tmp;
  }
  return copy.slice(0, maxCount);
}

export function mergeDailyTopTracks(
  liveTracks: Track[],
  fallbackTracks: Track[],
  minCount = 8,
  maxCount = 12
): Track[] {
  const result: Track[] = [];
  const seen = new Set<string>();

  for (const track of liveTracks) {
    if (!track || !isValidYouTubeId(track.youtubeId) || seen.has(track.youtubeId)) continue;
    seen.add(track.youtubeId);
    result.push(track);
    if (result.length >= maxCount) return result;
  }

  if (result.length < minCount) {
    for (const track of fallbackTracks) {
      if (!track || !isValidYouTubeId(track.youtubeId) || seen.has(track.youtubeId)) continue;
      seen.add(track.youtubeId);
      result.push(track);
      if (result.length >= maxCount) break;
    }
  }

  return result;
}

export function loadCachedDailyTop(todayKey: string = getCalendarDateKey()): DailyTopSnapshot | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(DAILY_TOP_STORAGE_KEY);
    if (!raw) return null;
    const parsed = safeParseJson<Partial<DailyTopSnapshot> | null>(raw, null);
    if (!parsed || parsed.dateKey !== todayKey || !Array.isArray(parsed.tracks)) {
      return null;
    }
    const cleanTracks: Track[] = [];
    for (const item of parsed.tracks) {
      if (!item || !isValidYouTubeId(item.youtubeId)) continue;
      const fallbackThumb = `https://i.ytimg.com/vi/${item.youtubeId}/mqdefault.jpg`;
      cleanTracks.push({
        id: sanitizeClientText(String(item.id || `yt_${item.youtubeId}`), 48) || `yt_${item.youtubeId}`,
        youtubeId: item.youtubeId,
        title: sanitizeClientText(String(item.title || 'Unknown Title'), 160) || 'Unknown Title',
        artist: sanitizeClientText(String(item.artist || 'Artist'), 100) || 'Artist',
        album: sanitizeClientText(String(item.album || "Today's Top Hits"), 100) || "Today's Top Hits",
        country: item.country ? sanitizeClientText(String(item.country), 60) : undefined,
        region: item.region,
        thumbnail: sanitizeMediaUrl(item.thumbnail, fallbackThumb),
        durationSeconds:
          typeof item.durationSeconds === 'number' && item.durationSeconds > 0
            ? item.durationSeconds
            : 210,
        durationFormatted: sanitizeClientText(String(item.durationFormatted || '3:30'), 16) || '3:30',
        genre: item.genre || 'pop',
        views: item.views ? sanitizeClientText(String(item.views), 24) : 'Daily Top',
      });
    }
    if (cleanTracks.length === 0) return null;
    return {
      dateKey: todayKey,
      updatedAt: typeof parsed.updatedAt === 'number' ? parsed.updatedAt : Date.now(),
      source: parsed.source === 'live' ? 'live' : 'daily_rotation',
      tracks: cleanTracks,
    };
  } catch {
    return null;
  }
}

export function saveCachedDailyTop(snapshot: DailyTopSnapshot): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(DAILY_TOP_STORAGE_KEY, JSON.stringify(snapshot));
  } catch {
    // Ignore storage quota errors
  }
}
