import { LyricLine, LyricsCandidate, LyricsData } from '../types/music';

/**
 * Subtle perceptual + render-pipeline lead (160ms) so the active lyric
 * illuminates right as the vocal syllable lands rather than 200ms late.
 */
export const DEFAULT_VOCAL_LEAD_SEC = 0.16;
export const MAX_INTERPOLATION_LOOKAHEAD_SEC = 0.35;

const VERSION_PENALTY_TAGS = [
  'sped up',
  'speed up',
  'slowed',
  'reverb',
  'nightcore',
  '8d',
  'instrumental',
  'karaoke',
  'acoustic',
  'live',
  'remix',
  'cover',
  'parody',
  'demo',
  'clean version',
  'radio edit',
];

export interface RawLrcCandidateInput {
  id?: number;
  trackName?: string;
  artistName?: string;
  albumName?: string;
  duration?: number;
  instrumental?: boolean;
  plainLyrics?: string | null;
  syncedLyrics?: string | null;
}

export function normalizeLyricsMatchText(raw: string | null | undefined): string {
  if (!raw || typeof raw !== 'string') return '';
  return raw
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\u0600-\u06ff\s]/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function tokenizeNormalized(text: string): string[] {
  return normalizeLyricsMatchText(text).split(' ').filter(Boolean);
}

export function computeTextTokenSimilarity(a: string, b: string): number {
  const normA = normalizeLyricsMatchText(a);
  const normB = normalizeLyricsMatchText(b);
  if (!normA || !normB) return 0;
  if (normA === normB) return 1;

  const tokensA = new Set(tokenizeNormalized(normA));
  const tokensB = new Set(tokenizeNormalized(normB));
  if (tokensA.size === 0 || tokensB.size === 0) return 0;

  let overlap = 0;
  for (const tok of tokensA) {
    if (tokensB.has(tok)) overlap += 1;
  }

  const union = new Set([...tokensA, ...tokensB]).size;
  const jaccard = union > 0 ? overlap / union : 0;
  const containment = overlap / Math.min(tokensA.size, tokensB.size);
  return Math.min(1, jaccard * 0.55 + containment * 0.45);
}

/**
 * Scores an LRCLIB record against the playing track's title, artist, and duration.
 * Strongly rewards accurate title/artist matches, synced timestamps, and matching
 * recording duration while rejecting instrumental/mismatched edits.
 */
export function scoreLyricsCandidate(
  record: RawLrcCandidateInput,
  cleanTitle: string,
  cleanArtist: string,
  targetDurationSec: number,
  rawTrackTitle = ''
): number {
  if (!record || record.instrumental) return -1000;
  const hasSynced = typeof record.syncedLyrics === 'string' && record.syncedLyrics.trim().length > 0;
  const hasPlain = typeof record.plainLyrics === 'string' && record.plainLyrics.trim().length > 0;
  if (!hasSynced && !hasPlain) return -1000;

  const recTitle = record.trackName || '';
  const recArtist = record.artistName || '';

  const titleSim = computeTextTokenSimilarity(cleanTitle, recTitle);
  const artistSim = computeTextTokenSimilarity(cleanArtist, recArtist);

  // Reject clear mismatches when both strings exist
  if (cleanTitle && recTitle && titleSim < 0.25) {
    return -500;
  }

  let score = hasSynced ? 120 : 20;
  score += titleSim * 70;
  score += artistSim * 50;

  // Penalize mismatched version tags (sped up, slowed, remix, karaoke, etc.)
  const rawLower = `${rawTrackTitle} ${cleanTitle}`.toLowerCase();
  const recLower = `${recTitle} ${record.albumName || ''}`.toLowerCase();
  for (const tag of VERSION_PENALTY_TAGS) {
    const recHasTag = recLower.includes(tag);
    const trackHasTag = rawLower.includes(tag);
    if (recHasTag && !trackHasTag) {
      score -= 85;
    } else if (recHasTag && trackHasTag) {
      score += 25;
    }
  }

  // Reward duration closeness sharply so Studio vs Music Video vs Extended cuts match cleanly
  if (targetDurationSec > 10 && typeof record.duration === 'number' && record.duration > 10) {
    const diff = Math.abs(record.duration - targetDurationSec);
    if (diff <= 1.5) score += 65;
    else if (diff <= 3) score += 50;
    else if (diff <= 6) score += 30;
    else if (diff <= 12) score += 10;
    else score -= Math.min(75, diff * 1.4);
  }

  return score;
}

/**
 * Automatically selects the best-aligned lyric candidate for the actual playing duration.
 * Avoids any user calibration by switching to whichever synced cut matches the active audio.
 */
export function selectBestLyricsCandidate(
  lyricsData: LyricsData,
  actualDurationSec: number
): LyricsData {
  if (!lyricsData || !Array.isArray(lyricsData.candidates) || lyricsData.candidates.length === 0) {
    return lyricsData;
  }
  if (!Number.isFinite(actualDurationSec) || actualDurationSec <= 15) {
    return lyricsData;
  }

  const syncedCandidates = lyricsData.candidates.filter(
    (c): c is LyricsCandidate => Array.isArray(c.syncedLines) && c.syncedLines.length > 0
  );
  if (syncedCandidates.length <= 1) {
    return lyricsData;
  }

  let best = syncedCandidates[0];
  let bestDiff =
    typeof best.matchedDuration === 'number' && best.matchedDuration > 10
      ? Math.abs(best.matchedDuration - actualDurationSec)
      : Number.POSITIVE_INFINITY;

  for (let i = 1; i < syncedCandidates.length; i += 1) {
    const cand = syncedCandidates[i];
    if (typeof cand.matchedDuration !== 'number' || cand.matchedDuration <= 10) continue;
    const diff = Math.abs(cand.matchedDuration - actualDurationSec);
    // Prefer closer duration match when improvement is meaningful (> 1.2s)
    if (diff + 1.2 < bestDiff) {
      best = cand;
      bestDiff = diff;
    }
  }

  if (
    best.matchedTitle === lyricsData.matchedTitle &&
    best.matchedArtist === lyricsData.matchedArtist &&
    best.matchedDuration === lyricsData.matchedDuration &&
    best.syncedLines.length === lyricsData.syncedLines.length
  ) {
    return lyricsData;
  }

  return {
    ...lyricsData,
    syncedLines: best.syncedLines,
    plainText: best.plainText || lyricsData.plainText,
    source: best.source,
    matchedTitle: best.matchedTitle,
    matchedArtist: best.matchedArtist,
    matchedDuration: best.matchedDuration,
  };
}

export interface AutoSyncOffsetInput {
  actualDurationSec: number;
  matchedDurationSec?: number;
  lines: LyricLine[];
  detectedLeadingSilenceSec?: number | null;
}

/**
 * Computes an automatic, error-safe playback offset (in seconds) added to `currentTime`
 * when looking up the active lyric line:
 *   effectiveTime = Math.max(0, currentTime + autoSyncOffset)
 *
 * 1. Includes perceptual/render lead (+0.16s) so active lines switch right on the beat.
 * 2. When real audio onset analysis detects leading dead silence (e.g. a 2.5s padded MP3
 *    or intro chime/gap before the song starts), shifts lyrics later (`-silence`) so they
 *    never jump ahead of the vocals — without falsely shifting outro-only duration diffs.
 */
export function computeAutoSyncOffset(input: AutoSyncOffsetInput): number {
  const {
    actualDurationSec,
    matchedDurationSec = 0,
    lines,
    detectedLeadingSilenceSec = null,
  } = input;

  if (!Array.isArray(lines) || lines.length === 0) {
    return 0;
  }

  let offset = DEFAULT_VOCAL_LEAD_SEC;
  const firstLineTime = lines[0]?.time ?? 0;

  // Apply real measured leading silence compensation when audio has an unmistakable silent lead-in
  if (
    typeof detectedLeadingSilenceSec === 'number' &&
    Number.isFinite(detectedLeadingSilenceSec) &&
    detectedLeadingSilenceSec >= 0.45 &&
    detectedLeadingSilenceSec <= 25
  ) {
    const durExtra =
      actualDurationSec > 0 && matchedDurationSec > 0
        ? Math.max(0, actualDurationSec - matchedDurationSec)
        : 0;

    let appliedSilence = 0;
    if (durExtra >= 0.45) {
      // Audio file is genuinely longer than studio LRC AND has measured silence at t=0
      appliedSilence = Math.min(detectedLeadingSilenceSec, durExtra + 0.35);
    } else if (firstLineTime < detectedLeadingSilenceSec) {
      // LRC expects vocals to start before the physical audio even begins
      appliedSilence = detectedLeadingSilenceSec - Math.max(0, firstLineTime * 0.5);
    }

    if (appliedSilence > 0.3) {
      offset -= appliedSilence;
    }
  }

  return Math.round(offset * 100) / 100;
}

/**
 * Computes smoothly interpolated playback time between engine polling ticks while playing,
 * bounded to MAX_INTERPOLATION_LOOKAHEAD_SEC so buffering stalls never drift ahead.
 */
export function computeInterpolatedPlaybackTime(params: {
  anchorTrackTimeSec: number;
  anchorPerfMs: number;
  nowPerfMs: number;
  isPlaying: boolean;
  isSeeking: boolean;
}): number {
  const { anchorTrackTimeSec, anchorPerfMs, nowPerfMs, isPlaying, isSeeking } = params;
  const base = Number.isFinite(anchorTrackTimeSec) ? Math.max(0, anchorTrackTimeSec) : 0;
  if (!isPlaying || isSeeking) {
    return base;
  }
  const elapsedSec = Math.max(0, (nowPerfMs - anchorPerfMs) / 1000);
  const clampedDelta = Math.min(MAX_INTERPOLATION_LOOKAHEAD_SEC, elapsedSec);
  return base + clampedDelta;
}
