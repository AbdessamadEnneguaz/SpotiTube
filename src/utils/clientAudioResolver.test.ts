import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  extractAudioFromPipedPayload,
  extractAudioCandidatesFromPipedPayload,
  extractAudioFromInvidiousPayload,
  extractAudioCandidatesFromInvidiousPayload,
  rankAudioCandidates,
  selectBestAudioCandidate,
  isSafeHttpsStreamUrl,
  isMirrorHealthy,
  recordMirrorFailure,
  recordMirrorSuccess,
  clearClientMirrorCache
} from './clientAudioResolver';

test('isSafeHttpsStreamUrl rejects unsafe protocols and allows https', () => {
  assert.equal(isSafeHttpsStreamUrl('https://cdn.example.com/audio.m4a'), true);
  assert.equal(isSafeHttpsStreamUrl('http://cdn.example.com/audio.m4a'), false);
  assert.equal(isSafeHttpsStreamUrl('javascript:alert(1)'), false);
  assert.equal(isSafeHttpsStreamUrl('data:audio/mp4;base64,AAAA'), false);
  assert.equal(isSafeHttpsStreamUrl(null), false);
});

test('extractAudioFromPipedPayload picks highest-bitrate playable audio/mp4 first', () => {
  const payload = {
    audioStreams: [
      { url: 'http://insecure.example.com/1.m4a', mimeType: 'audio/mp4', bitrate: 320000 },
      { url: 'https://proxy.example.com/opus.webm', mimeType: 'audio/webm', bitrate: 160000 },
      { url: 'https://proxy.example.com/low.m4a', mimeType: 'audio/mp4', bitrate: 48000 },
      { url: 'https://proxy.example.com/high.m4a', mimeType: 'audio/mp4', bitrate: 130000 }
    ]
  };

  const best = extractAudioFromPipedPayload(payload);
  assert.ok(best);
  assert.equal(best.url, 'https://proxy.example.com/high.m4a');
  assert.equal(best.bitrate, 130000);
});

test('extractAudioFromInvidiousPayload respects canPlay filter and avoids unplayable codecs', () => {
  const payload = {
    adaptiveFormats: [
      { url: 'https://inv.example.com/video.mp4', type: 'video/mp4; codecs="avc1"', bitrate: '800000' },
      { url: 'https://inv.example.com/audio.m4a', type: 'audio/mp4; codecs="mp4a.40.2"', bitrate: '128000' },
      { url: 'https://inv.example.com/audio.webm', type: 'audio/webm; codecs="opus"', bitrate: '150000' }
    ]
  };

  // Simulate iOS Safari rejecting audio/webm
  const iosCanPlay = (mime: string) => mime.includes('audio/mp4');
  const bestIos = extractAudioFromInvidiousPayload(payload, iosCanPlay);
  assert.ok(bestIos);
  assert.equal(bestIos.url, 'https://inv.example.com/audio.m4a');

  // If MP4 is rejected and WebM is accepted, fallback to WebM
  const webmOnly = selectBestAudioCandidate(
    [
      { url: 'https://inv.example.com/audio.m4a', mimeType: 'audio/mp4', bitrate: 128000 },
      { url: 'https://inv.example.com/audio.webm', mimeType: 'audio/webm', bitrate: 150000 }
    ],
    (mime) => mime.includes('audio/webm')
  );
  assert.ok(webmOnly);
  assert.equal(webmOnly.url, 'https://inv.example.com/audio.webm');
});

test('extractAudioFromPipedPayload falls back to muxed non-videoOnly MP4 when audioStreams is empty', () => {
  const payload = {
    audioStreams: [],
    videoStreams: [
      { url: 'https://cdn.example.com/silent-video.mp4', mimeType: 'video/mp4', videoOnly: true, bitrate: 1000000 },
      { url: 'https://cdn.example.com/muxed.mp4', mimeType: 'video/mp4', videoOnly: false, bitrate: 256000 }
    ]
  };
  const fallback = extractAudioFromPipedPayload(payload);
  assert.ok(fallback);
  assert.equal(fallback.url, 'https://cdn.example.com/muxed.mp4');
});

test('extractAudioCandidatesFromInvidiousPayload prioritizes proxied local=true endpoint over googlevideo', () => {
  const payload = {
    adaptiveFormats: [
      { url: 'https://rr1---sn.googlevideo.com/videoplayback?a=1', type: 'audio/mp4', bitrate: '256000' }
    ]
  };
  const candidates = extractAudioCandidatesFromInvidiousPayload(
    payload,
    undefined,
    'https://inv.nadeko.net',
    'tvTRZJ-4EyI'
  );
  assert.equal(candidates.length, 2);
  assert.ok(candidates[0].url.startsWith('https://inv.nadeko.net/latest_version'));
});

test('extractAudioCandidatesFromPipedPayload and rankAudioCandidates prioritize muxed MP4 for mp4 downloads', () => {
  const payload = {
    audioStreams: [
      { url: 'https://cdn.example.com/audio.m4a', mimeType: 'audio/mp4', bitrate: 128000 }
    ],
    videoStreams: [
      { url: 'https://cdn.example.com/1080p-silent.mp4', mimeType: 'video/mp4', videoOnly: true, bitrate: 3000000 },
      { url: 'https://cdn.example.com/720p-muxed.mp4', mimeType: 'video/mp4', videoOnly: false, bitrate: 800000 },
      { url: 'https://cdn.example.com/360p-muxed.mp4', mimeType: 'video/mp4', videoOnly: false, bitrate: 400000 }
    ]
  };
  const mp4s = extractAudioCandidatesFromPipedPayload(payload, undefined, 'mp4');
  assert.equal(mp4s.length, 2);
  assert.equal(mp4s[0].url, 'https://cdn.example.com/720p-muxed.mp4');

  const ranked = rankAudioCandidates(
    [
      { url: 'https://cdn.example.com/audio.m4a', mimeType: 'audio/mp4', bitrate: 128000 },
      { url: 'https://cdn.example.com/video.mp4', mimeType: 'video/mp4', bitrate: 600000 }
    ],
    undefined,
    false,
    'mp4'
  );
  assert.equal(ranked[0].mimeType, 'video/mp4');
});

test('mirror circuit breaker skips failed mirrors until cooldown expires or clears', () => {
  clearClientMirrorCache();
  const base = 'https://dead-mirror.example.com';
  const t0 = 1_000_000;
  assert.equal(isMirrorHealthy(base, t0), true);

  recordMirrorFailure(base, t0);
  assert.equal(isMirrorHealthy(base, t0 + 60_000), false);
  assert.equal(isMirrorHealthy(base, t0 + 5 * 60_000 + 1), true);

  recordMirrorFailure(base, t0);
  recordMirrorSuccess(base);
  assert.equal(isMirrorHealthy(base, t0 + 1_000), true);

  recordMirrorFailure(base, t0);
  clearClientMirrorCache();
  assert.equal(isMirrorHealthy(base, t0 + 1_000), true);
});

