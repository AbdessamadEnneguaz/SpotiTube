import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDailyChartQuery,
  computeDailySeed,
  filterDailyChartCandidates,
  formatDailyChartDateLabel,
  getCalendarDateKey,
  getDailyFallbackRotation,
  isSingleMusicTrackCandidate,
  mergeDailyTopTracks,
} from './dailyTopTracks';
import { Track } from '../types/music';

function makeTrack(youtubeId: string, title: string, durationSeconds = 210): Track {
  return {
    id: `yt_${youtubeId}`,
    youtubeId,
    title,
    artist: 'Test Artist',
    thumbnail: `https://i.ytimg.com/vi/${youtubeId}/mqdefault.jpg`,
    durationSeconds,
    durationFormatted: '3:30',
    genre: 'pop',
  };
}

test('getCalendarDateKey and formatDailyChartDateLabel produce readable date keys', () => {
  const key = getCalendarDateKey(new Date(2026, 11, 7, 14, 30));
  assert.equal(key, '2026-12-07');
  assert.equal(formatDailyChartDateLabel(key), 'Dec 7');
  assert.equal(formatDailyChartDateLabel('invalid'), 'Today');
});

test('computeDailySeed and buildDailyChartQuery change across different days cleanly', () => {
  const s1 = computeDailySeed('2026-12-07');
  const s2 = computeDailySeed('2026-12-08');
  assert.notEqual(s1, s2);
  const q = buildDailyChartQuery('2026-12-07');
  assert.ok(q.length > 10);
});

test('isSingleMusicTrackCandidate rejects long mixes, playlists, and top compilations', () => {
  assert.equal(isSingleMusicTrackCandidate({ title: 'Bruno Mars - I Just Might [Official Music Video]', durationSeconds: 213 }), true);
  assert.equal(isSingleMusicTrackCandidate({ title: 'Top Hits 2026 ~ Trending Songs 2026 ~ Top Songs', durationSeconds: 8982 }), false);
  assert.equal(isSingleMusicTrackCandidate({ title: 'Top 50 Most Streamed Songs of November 2026', durationSeconds: 320 }), false);
  assert.equal(isSingleMusicTrackCandidate({ title: 'Chill Pop Playlist Compilation', durationSeconds: 240 }), false);
  assert.equal(isSingleMusicTrackCandidate({ title: 'Short Clip', durationSeconds: 25 }), false);
});

test('filterDailyChartCandidates deduplicates and excludes non-singles', () => {
  const list = [
    makeTrack('aaaaaaaaaaa', 'Top 50 Most Streamed Songs of Today', 400),
    makeTrack('bbbbbbbbbbb', 'Artist One - Hit Single (Official Audio)', 205),
    makeTrack('bbbbbbbbbbb', 'Artist One - Hit Single Duplicate', 205),
    makeTrack('ccccccccccc', 'Artist Two - Anthem (Official Video)', 195),
  ];
  const filtered = filterDailyChartCandidates(list, 10);
  assert.deepEqual(filtered.map((t) => t.youtubeId), ['bbbbbbbbbbb', 'ccccccccccc']);
});

test('getDailyFallbackRotation stays deterministic within a day and rotates across days', () => {
  const catalog = Array.from({ length: 12 }, (_, idx) =>
    makeTrack(`track0000${String(idx).padStart(2, '0')}`, `Track ${idx}`, 200)
  );
  const day1A = getDailyFallbackRotation(catalog, '2026-12-07', 8);
  const day1B = getDailyFallbackRotation(catalog, '2026-12-07', 8);
  const day2 = getDailyFallbackRotation(catalog, '2026-12-08', 8);

  assert.deepEqual(
    day1A.map((t) => t.youtubeId),
    day1B.map((t) => t.youtubeId)
  );
  assert.notDeepEqual(
    day1A.map((t) => t.youtubeId),
    day2.map((t) => t.youtubeId)
  );
});

test('mergeDailyTopTracks prioritizes live tracks and pads up to minCount without duplicates', () => {
  const live = [
    makeTrack('11111111111', 'Live Hit 1'),
    makeTrack('22222222222', 'Live Hit 2'),
  ];
  const fallback = [
    makeTrack('22222222222', 'Duplicate Live Hit 2'),
    makeTrack('33333333333', 'Fallback 1'),
    makeTrack('44444444444', 'Fallback 2'),
  ];
  const merged = mergeDailyTopTracks(live, fallback, 4, 6);
  assert.deepEqual(
    merged.map((t) => t.youtubeId),
    ['11111111111', '22222222222', '33333333333', '44444444444']
  );
});
