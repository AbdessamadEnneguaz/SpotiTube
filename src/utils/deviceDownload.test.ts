import assert from 'node:assert/strict';
import test from 'node:test';
import {
  base64ToBytes,
  buildSafeAudioFilename,
  bytesToBase64,
  getExtensionForMimeType,
} from './deviceDownload';

test('getExtensionForMimeType maps common audio and video MIME types accurately', () => {
  assert.equal(getExtensionForMimeType('audio/mp4; codecs="mp4a.40.2"'), 'm4a');
  assert.equal(getExtensionForMimeType('audio/mpeg'), 'mp3');
  assert.equal(getExtensionForMimeType('audio/webm; codecs="opus"'), 'webm');
  assert.equal(getExtensionForMimeType('audio/ogg'), 'ogg');
  assert.equal(getExtensionForMimeType('video/mp4; codecs="avc1.42E01E, mp4a.40.2"'), 'mp4');
  assert.equal(getExtensionForMimeType('video/m4v'), 'mp4');
  assert.equal(getExtensionForMimeType(undefined), 'm4a');
});

test('buildSafeAudioFilename strips illegal filesystem characters cleanly', () => {
  assert.equal(
    buildSafeAudioFilename('HUMBLE.', 'Kendrick Lamar', 'audio/mp4'),
    'Kendrick Lamar - HUMBLE.m4a'
  );
  assert.equal(
    buildSafeAudioFilename('Song: Part 1 / Remix?*<>', 'Art/ist\\Name', 'audio/mpeg'),
    'Art ist Name - Song Part 1 Remix.mp3'
  );
  assert.equal(
    buildSafeAudioFilename('Concert Clip', 'Artist', 'video/mp4'),
    'Artist - Concert Clip.mp4'
  );
  assert.equal(
    buildSafeAudioFilename('../..', '', 'audio/webm'),
    'Kiddwave Track.webm'
  );
});

test('bytesToBase64 and base64ToBytes round-trip binary chunks accurately', () => {
  const sample = new Uint8Array([0, 12, 127, 128, 255, 65, 66, 67]);
  const encoded = bytesToBase64(sample);
  const decoded = base64ToBytes(encoded);
  assert.deepEqual(Array.from(decoded), Array.from(sample));
});
