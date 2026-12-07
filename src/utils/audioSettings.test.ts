import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEFAULT_AUDIO_SETTINGS,
  EQ_BANDS,
  EQ_PRESETS,
  EQ_PRESET_ORDER,
  applyEqPreset,
  clampEqDb,
  computeAutoHeadroomGain,
  computeEqCurvePoints,
  getEqPresetLabel,
  normalizeCrossfadeSeconds,
  sanitizeAudioSettings,
  serializeAudioBridgePayload,
  updateEqBand,
} from './audioSettings';

test('EQ_BANDS exposes the exact 5 Spotify-style bands', () => {
  assert.deepEqual(
    EQ_BANDS.map((b) => b.label),
    ['60Hz', '230Hz', '910Hz', '3.6kHz', '14kHz']
  );
  assert.deepEqual(
    EQ_BANDS.map((b) => b.frequency),
    [60, 230, 910, 3600, 14000]
  );
});

test('EQ_PRESETS includes all required presets and applies gains', () => {
  assert.deepEqual(EQ_PRESET_ORDER, [
    'flat',
    'bass_boost',
    'pop',
    'rock',
    'vocal',
    'electronic',
  ]);
  const bass = applyEqPreset(DEFAULT_AUDIO_SETTINGS.equalizer, 'bass_boost');
  assert.equal(bass.preset, 'bass_boost');
  assert.ok(bass.band60Hz > 5);
  assert.ok(bass.band230Hz > 2);
});

test('updateEqBand switches preset to custom when sliders diverge from presets and reverts when matching', () => {
  const custom = updateEqBand(DEFAULT_AUDIO_SETTINGS.equalizer, 'band60Hz', 6.5);
  assert.equal(custom.preset, 'custom');
  assert.equal(getEqPresetLabel(custom.preset), 'Custom');

  const reverted = updateEqBand(custom, 'band60Hz', 0);
  assert.equal(reverted.preset, 'flat');
  assert.equal(getEqPresetLabel(reverted.preset), 'Flat');
});

test('clampEqDb and updateEqBand enforce [-12, 12] dB limits', () => {
  assert.equal(clampEqDb(99), 12);
  assert.equal(clampEqDb(-25), -12);
  assert.equal(clampEqDb(Number.NaN), 0);

  const custom = updateEqBand(DEFAULT_AUDIO_SETTINGS.equalizer, 'band60Hz', 20);
  assert.equal(custom.band60Hz, 12);
});

test('computeAutoHeadroomGain attenuates safely on strong positive boosts without affecting flat', () => {
  assert.equal(computeAutoHeadroomGain(DEFAULT_AUDIO_SETTINGS.equalizer), 1);
  const bass = applyEqPreset(DEFAULT_AUDIO_SETTINGS.equalizer, 'bass_boost');
  const trim = computeAutoHeadroomGain(bass);
  assert.ok(trim > 0.55 && trim < 0.9);
});

test('computeEqCurvePoints produces boosted bass curve for bass_boost and flat zeros for flat', () => {
  const flatCurve = computeEqCurvePoints(DEFAULT_AUDIO_SETTINGS.equalizer);
  assert.ok(flatCurve.every((v) => v === 0));

  const bass = applyEqPreset(DEFAULT_AUDIO_SETTINGS.equalizer, 'bass_boost');
  const bassCurve = computeEqCurvePoints(bass);
  assert.ok(bassCurve[0] > 7);
  assert.ok(bassCurve[1] > 6);
  assert.ok(bassCurve[5] < bassCurve[0]);
});

test('serializeAudioBridgePayload builds clean JSON for Android DSP bridge', () => {
  const raw = serializeAudioBridgePayload(DEFAULT_AUDIO_SETTINGS, true);
  const parsed = JSON.parse(raw);
  assert.equal(parsed.enableNativeDsp, true);
  assert.equal(parsed.normalizationEnabled, true);
  assert.equal(parsed.preset, 'flat');
  assert.deepEqual(parsed.bands, [0, 0, 0, 0, 0]);
});

test('normalizeCrossfadeSeconds restricts values to 0 | 2 | 4', () => {
  assert.equal(normalizeCrossfadeSeconds(0), 0);
  assert.equal(normalizeCrossfadeSeconds(2), 2);
  assert.equal(normalizeCrossfadeSeconds(4), 4);
  assert.equal(normalizeCrossfadeSeconds(7), 0);
});

test('sanitizeAudioSettings safely normalizes malformed persisted JSON and supports custom preset', () => {
  const clean = sanitizeAudioSettings({
    normalizationEnabled: false,
    crossfadeSeconds: 4,
    equalizer: {
      preset: 'custom',
      band60Hz: 50,
      band230Hz: -50,
    },
  });
  assert.equal(clean.normalizationEnabled, false);
  assert.equal(clean.crossfadeSeconds, 4);
  assert.equal(clean.equalizer.preset, 'custom');
  assert.equal(clean.equalizer.band60Hz, 12);
  assert.equal(clean.equalizer.band230Hz, -12);
});
