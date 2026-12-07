import assert from 'node:assert/strict';
import test from 'node:test';
import {
  computeAutoSyncOffset,
  computeInterpolatedPlaybackTime,
  computeTextTokenSimilarity,
  DEFAULT_VOCAL_LEAD_SEC,
  MAX_INTERPOLATION_LOOKAHEAD_SEC,
  scoreLyricsCandidate,
  selectBestLyricsCandidate,
} from './lyricsSync';
import { LyricsData } from '../types/music';

test('computeTextTokenSimilarity scores identical and partial strings accurately', () => {
  assert.equal(computeTextTokenSimilarity('Blinding Lights', 'Blinding Lights'), 1);
  assert.ok(computeTextTokenSimilarity('Blinding Lights', 'Blinding Lights (Radio Edit)') > 0.6);
  assert.equal(computeTextTokenSimilarity('Blinding Lights', 'Shape of You'), 0);
});

test('scoreLyricsCandidate prefers exact synced match over sped-up/instrumental/wrong duration', () => {
  const studio = {
    trackName: 'Blinding Lights',
    artistName: 'The Weeknd',
    duration: 200,
    syncedLyrics: '[00:27.00] I been tryna call',
  };
  const spedUp = {
    trackName: 'Blinding Lights (Sped Up)',
    artistName: 'The Weeknd',
    duration: 165,
    syncedLyrics: '[00:21.00] I been tryna call',
  };
  const instrumental = {
    trackName: 'Blinding Lights',
    artistName: 'The Weeknd',
    duration: 200,
    instrumental: true,
    syncedLyrics: '[00:27.00] ...',
  };
  const wrongSong = {
    trackName: 'Completely Different Song',
    artistName: 'Other Artist',
    duration: 200,
    syncedLyrics: '[00:10.00] Wrong words',
  };

  const sStudio = scoreLyricsCandidate(studio, 'Blinding Lights', 'The Weeknd', 201);
  const sSpedUp = scoreLyricsCandidate(spedUp, 'Blinding Lights', 'The Weeknd', 201);
  const sInstr = scoreLyricsCandidate(instrumental, 'Blinding Lights', 'The Weeknd', 201);
  const sWrong = scoreLyricsCandidate(wrongSong, 'Blinding Lights', 'The Weeknd', 201);

  assert.ok(sStudio > sSpedUp);
  assert.ok(sInstr < 0);
  assert.ok(sWrong < 0);
});

test('selectBestLyricsCandidate automatically picks the cut matching actual playback duration', () => {
  const studioLines = [{ time: 27, text: 'Studio verse' }];
  const mvLines = [{ time: 89, text: 'Music video verse after intro' }];

  const data: LyricsData = {
    syncedLines: studioLines,
    plainText: 'Studio verse',
    source: 'lrclib_synced',
    matchedTitle: 'Blinding Lights',
    matchedArtist: 'The Weeknd',
    matchedDuration: 200,
    candidates: [
      {
        id: 1,
        syncedLines: studioLines,
        plainText: 'Studio verse',
        source: 'lrclib_synced',
        matchedTitle: 'Blinding Lights',
        matchedArtist: 'The Weeknd',
        matchedDuration: 200,
      },
      {
        id: 2,
        syncedLines: mvLines,
        plainText: 'Music video verse after intro',
        source: 'lrclib_synced',
        matchedTitle: 'Blinding Lights (Video)',
        matchedArtist: 'The Weeknd',
        matchedDuration: 263,
      },
    ],
  };

  // When actual audio duration turns out to be 263s, auto-switch to MV lyrics cut
  const matched = selectBestLyricsCandidate(data, 263);
  assert.equal(matched.matchedDuration, 263);
  assert.deepEqual(matched.syncedLines, mvLines);

  // When actual duration is 200s, stay on studio cut
  const matchedStudio = selectBestLyricsCandidate(data, 200);
  assert.equal(matchedStudio.matchedDuration, 200);
});

test('computeAutoSyncOffset compensates perceptual lead and measured leading silence without breaking outro diffs', () => {
  const lines = [
    { time: 1.5, text: 'First lyric line' },
    { time: 185, text: 'Last lyric line' },
  ];

  // Normal aligned track -> perceptual lead (+0.16s)
  assert.equal(
    computeAutoSyncOffset({
      actualDurationSec: 200,
      matchedDurationSec: 200,
      lines,
      detectedLeadingSilenceSec: 0.1,
    }),
    DEFAULT_VOCAL_LEAD_SEC
  );

  // Audio has extra 5s OUTRO (silence at start is 0.05s) -> MUST NOT subtract 5s!
  assert.equal(
    computeAutoSyncOffset({
      actualDurationSec: 205,
      matchedDurationSec: 200,
      lines,
      detectedLeadingSilenceSec: 0.05,
    }),
    DEFAULT_VOCAL_LEAD_SEC
  );

  // Audio has 3.2s dead silence at intro AND actualDuration is 3.5s longer than LRC -> shifts -3.2s + 0.16s = -3.04s
  const shifted = computeAutoSyncOffset({
    actualDurationSec: 203.5,
    matchedDurationSec: 200,
    lines,
    detectedLeadingSilenceSec: 3.2,
  });
  assert.equal(shifted, -3.04);
});

test('computeInterpolatedPlaybackTime interpolates smoothly when playing and clamps lookahead', () => {
  assert.equal(
    computeInterpolatedPlaybackTime({
      anchorTrackTimeSec: 42.5,
      anchorPerfMs: 1000,
      nowPerfMs: 1120,
      isPlaying: true,
      isSeeking: false,
    }),
    42.62
  );

  // Clamped if playback stalls / buffering delays next tick
  assert.equal(
    computeInterpolatedPlaybackTime({
      anchorTrackTimeSec: 42.5,
      anchorPerfMs: 1000,
      nowPerfMs: 3000,
      isPlaying: true,
      isSeeking: false,
    }),
    42.5 + MAX_INTERPOLATION_LOOKAHEAD_SEC
  );

  // Paused or seeking returns exact anchor
  assert.equal(
    computeInterpolatedPlaybackTime({
      anchorTrackTimeSec: 42.5,
      anchorPerfMs: 1000,
      nowPerfMs: 1200,
      isPlaying: false,
      isSeeking: false,
    }),
    42.5
  );
});
