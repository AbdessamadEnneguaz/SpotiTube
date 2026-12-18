import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseHlsSegmentUrls,
  sanitizeTrackHints,
  scoreFallbackCandidate,
} from './fallbackAudio';
import { isSafeUpstreamAudioUrl } from './requestGuard';

test('sanitizeTrackHints cleans control chars, strips URL schemes, and bounds duration', () => {
  const clean = sanitizeTrackHints('  Blinding\nLights<script>  ', 'The Weeknd\r\n', '200');
  assert.deepEqual(clean, {
    title: 'Blinding Lightsscript',
    artist: 'The Weeknd',
    durationSeconds: 200,
  });

  assert.equal(sanitizeTrackHints('a', 'Artist', '120'), null);
  assert.equal(sanitizeTrackHints('', 'Artist', '120'), null);

  const clampedDur = sanitizeTrackHints('Valid Title', 'Artist', '999999');
  assert.equal(clampedDur?.durationSeconds, 0);
});

test('scoreFallbackCandidate rejects mismatched or altered tracks and prefers matching duration', () => {
  const originalScore = scoreFallbackCandidate({
    candidateTitle: 'Blinding Lights',
    candidateArtist: 'The Weeknd',
    candidateDurationSec: 201,
    targetTitle: 'Blinding Lights',
    targetArtist: 'The Weeknd',
    targetDurationSec: 200,
    isProgressive: true,
  });

  const slowedScore = scoreFallbackCandidate({
    candidateTitle: 'Blinding Lights (Slowed + Reverb)',
    candidateArtist: 'The Weeknd',
    candidateDurationSec: 205,
    targetTitle: 'Blinding Lights',
    targetArtist: 'The Weeknd',
    targetDurationSec: 200,
    isProgressive: true,
  });

  const wrongArtistScore = scoreFallbackCandidate({
    candidateTitle: 'Blinding Lights',
    candidateArtist: 'Random DJ Cover',
    candidateDurationSec: 200,
    targetTitle: 'Blinding Lights',
    targetArtist: 'The Weeknd',
    targetDurationSec: 200,
    isProgressive: true,
  });

  const wrongDurationScore = scoreFallbackCandidate({
    candidateTitle: 'Blinding Lights',
    candidateArtist: 'The Weeknd',
    candidateDurationSec: 280,
    targetTitle: 'Blinding Lights',
    targetArtist: 'The Weeknd',
    targetDurationSec: 200,
    isProgressive: true,
  });

  const typeBeatScore = scoreFallbackCandidate({
    candidateTitle: 'Blinding Lights Type Beat',
    candidateArtist: 'The Weeknd',
    candidateDurationSec: 200,
    targetTitle: 'Blinding Lights',
    targetArtist: 'The Weeknd',
    targetDurationSec: 200,
    isProgressive: true,
  });

  const wrongTrackScore = scoreFallbackCandidate({
    candidateTitle: 'Totally Different Song',
    candidateArtist: 'Another Artist',
    candidateDurationSec: 200,
    targetTitle: 'Blinding Lights',
    targetArtist: 'The Weeknd',
    targetDurationSec: 200,
    isProgressive: true,
  });

  assert.ok(originalScore > 220);
  assert.equal(slowedScore, -10_000);
  assert.equal(wrongArtistScore, -10_000);
  assert.equal(wrongDurationScore, -10_000);
  assert.equal(typeBeatScore, -10_000);
  assert.equal(wrongTrackScore, -10_000);
});

test('parseHlsSegmentUrls extracts init map and segments while rejecting unsafe hosts or schemes', () => {
  const m3u8 = [
    '#EXTM3U',
    '#EXT-X-VERSION:7',
    '#EXT-X-MAP:URI="https://cf-hls-opus-media.sndcdn.com/init.mp4"',
    'https://cf-hls-opus-media.sndcdn.com/seg1.m4s',
    'https://169.254.169.254/latest/meta-data/',
    'http://cf-hls-opus-media.sndcdn.com/insecure.m4s',
    'https://evil.example.com/payload.m4s',
    '#EXTINF:5.0,',
    '/seg2.m4s',
  ].join('\n');

  const urls = parseHlsSegmentUrls(
    m3u8,
    'https://playback.media-streaming.soundcloud.cloud/playlist.m3u8'
  );

  assert.deepEqual(urls, [
    'https://cf-hls-opus-media.sndcdn.com/init.mp4',
    'https://cf-hls-opus-media.sndcdn.com/seg1.m4s',
    'https://playback.media-streaming.soundcloud.cloud/seg2.m4s',
  ]);
});

test('isSafeUpstreamAudioUrl allows SoundCloud and Audius CDN hosts and blocks SSRF URLs', () => {
  assert.equal(
    isSafeUpstreamAudioUrl('https://playback.media-streaming.soundcloud.cloud/abc/playlist.m3u8'),
    true
  );
  assert.equal(isSafeUpstreamAudioUrl('https://cf-media.sndcdn.com/track.mp3'), true);
  assert.equal(isSafeUpstreamAudioUrl('https://api.audius.co/v1/tracks/123/stream'), true);
  assert.equal(isSafeUpstreamAudioUrl('https://127.0.0.1:443/secret'), false);
  assert.equal(isSafeUpstreamAudioUrl('https://user:pass@cf-media.sndcdn.com/track.mp3'), false);
});
