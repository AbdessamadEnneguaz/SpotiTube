import assert from 'node:assert/strict';
import test from 'node:test';
import { canRouteThroughWebAudio, KiddwaveAudioEngine } from './audioEngine';

test('canRouteThroughWebAudio allows same-origin, blob URLs, and CORS-enabled mirror hosts', () => {
  assert.equal(canRouteThroughWebAudio('blob:https://kiddwave.vercel.app/1234', 'https://kiddwave.vercel.app'), true);
  assert.equal(canRouteThroughWebAudio('/api/audio?v=dQw4w9WgXcQ', 'https://kiddwave.vercel.app'), true);
  assert.equal(canRouteThroughWebAudio('https://pipedapi.ducks.party/streams/abc', 'https://kiddwave.vercel.app'), true);
  assert.equal(canRouteThroughWebAudio('https://rr1---sn.googlevideo.com/videoplayback', 'https://kiddwave.vercel.app'), false);
  assert.equal(canRouteThroughWebAudio(null), false);
});

test('KiddwaveAudioEngine handles master volume and mute cleanly without AudioContext in SSR/Node', () => {
  const engine = new KiddwaveAudioEngine();
  assert.equal(engine.getContextState(), 'unavailable');
  assert.doesNotThrow(() => {
    engine.setMasterVolume(100, false);
    engine.setMasterVolume(42, true);
    engine.setMasterVolume(Number.NaN, false);
  });
});
