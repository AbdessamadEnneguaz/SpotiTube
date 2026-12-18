import { AudioSettings } from '../types/music';
import { computeAutoHeadroomGain, EQ_BANDS } from './audioSettings';

const CORS_ENABLED_STREAM_HOSTS = [
  'api.piped.private.coffee',
  'pipedapi.kavin.rocks',
  'pipedapi.adminforge.de',
  'pipedapi.ducks.party',
  'private.coffee',
  'kavin.rocks',
  'adminforge.de',
  'ducks.party',
];

export function canRouteThroughWebAudio(
  srcUrl: string | null | undefined,
  currentOrigin?: string
): boolean {
  if (!srcUrl || typeof srcUrl !== 'string') return false;
  const trimmed = srcUrl.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('blob:') || trimmed.startsWith('data:')) return true;
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) return true;
  try {
    const parsed = new URL(trimmed, currentOrigin || 'https://kiddwave.vercel.app');
    if (currentOrigin && parsed.origin === currentOrigin) return true;
    if (parsed.protocol === 'https:') {
      const host = parsed.hostname.toLowerCase();
      if (CORS_ENABLED_STREAM_HOSTS.some((h) => host === h || host.endsWith(`.${h}`))) {
        return true;
      }
    }
  } catch {
    return false;
  }
  return false;
}

interface AttachedDeck {
  element: HTMLAudioElement;
  source: MediaElementAudioSourceNode;
  gain: GainNode;
}

/**
 * Manages the Web Audio API mastering pipeline for Kiddwave:
 * Source -> Deck Gain -> Loudness Normalization (DynamicsCompressorNode + makeup gain)
 * -> Auto-Headroom Trim -> 5-Band Equalizer -> Safety Limiter -> Analyser -> Master Gain -> Destination.
 *
 * Putting Loudness Normalization BEFORE the 5-band Equalizer prevents the compressor
 * from squashing intentional Bass Boost / EQ curve shaping!
 */
export class KiddwaveAudioEngine {
  private ctx: AudioContext | null = null;
  private eqNodes: BiquadFilterNode[] = [];
  private compressorNode: DynamicsCompressorNode | null = null;
  private makeupGainNode: GainNode | null = null;
  private headroomGainNode: GainNode | null = null;
  private limiterNode: DynamicsCompressorNode | null = null;
  private eqInputNode: GainNode | null = null;
  private analyserNode: AnalyserNode | null = null;
  private timeAnalyserData: Uint8Array<ArrayBuffer> | null = null;
  private freqAnalyserData: Uint8Array<ArrayBuffer> | null = null;
  private masterGainNode: GainNode | null = null;
  private decks = new WeakMap<HTMLAudioElement, AttachedDeck>();
  private currentSettings: AudioSettings | null = null;
  private masterVolume = 0.85;
  private masterMuted = false;
  private isWebAudioBroken = false;

  private ensureGraph(): boolean {
    if (this.isWebAudioBroken || typeof window === 'undefined') return false;
    if (this.ctx && this.ctx.state !== 'closed') return true;

    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) {
      this.isWebAudioBroken = true;
      return false;
    }

    try {
      const ctx = new AudioCtx();
      const inputGain = ctx.createGain();
      inputGain.gain.value = 1;

      // Subtle Spotify-style transparent mastering: keeps original track clean & punchy with gentle polish
      const compressor = ctx.createDynamicsCompressor();
      compressor.threshold.value = -10;
      compressor.knee.value = 24;
      compressor.ratio.value = 1.8;
      compressor.attack.value = 0.02;
      compressor.release.value = 0.3;

      const makeupGain = ctx.createGain();
      makeupGain.gain.value = 1.06;

      const headroomGain = ctx.createGain();
      headroomGain.gain.value = 1.0;

      const bands: BiquadFilterNode[] = EQ_BANDS.map((def) => {
        const filter = ctx.createBiquadFilter();
        filter.type = def.filterType;
        filter.frequency.value = def.acousticFrequency;
        filter.Q.value = def.q;
        filter.gain.value = 0;
        return filter;
      });

      // Transparent true-peak safety limiter so EQ boosts never clip or buzz
      const limiter = ctx.createDynamicsCompressor();
      limiter.threshold.value = -1.0;
      limiter.knee.value = 2;
      limiter.ratio.value = 10;
      limiter.attack.value = 0.003;
      limiter.release.value = 0.12;

      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      analyser.smoothingTimeConstant = 0.78;

      const masterGain = ctx.createGain();
      masterGain.gain.value = this.masterMuted ? 0 : this.masterVolume;

      // Chain: input -> compressor -> makeupGain -> headroomGain -> band0..4 -> limiter -> analyser -> masterGain -> destination
      inputGain.connect(compressor);
      compressor.connect(makeupGain);
      makeupGain.connect(headroomGain);

      let prev: AudioNode = headroomGain;
      for (const band of bands) {
        prev.connect(band);
        prev = band;
      }
      prev.connect(limiter);
      limiter.connect(analyser);
      analyser.connect(masterGain);
      masterGain.connect(ctx.destination);

      this.ctx = ctx;
      this.eqInputNode = inputGain;
      this.compressorNode = compressor;
      this.makeupGainNode = makeupGain;
      this.headroomGainNode = headroomGain;
      this.eqNodes = bands;
      this.limiterNode = limiter;
      this.analyserNode = analyser;
      this.timeAnalyserData = new Uint8Array(new ArrayBuffer(analyser.fftSize));
      this.freqAnalyserData = new Uint8Array(new ArrayBuffer(analyser.frequencyBinCount));
      this.masterGainNode = masterGain;

      if (this.currentSettings) {
        this.applySettings(this.currentSettings);
      }

      return true;
    } catch {
      this.isWebAudioBroken = true;
      return false;
    }
  }

  public attachDeck(element: HTMLAudioElement | null, initialGain = 1): GainNode | null {
    if (!element) return null;
    const existing = this.decks.get(element);
    if (existing) {
      return existing.gain;
    }
    if (!this.ensureGraph() || !this.ctx || !this.eqInputNode) {
      return null;
    }

    try {
      const source = this.ctx.createMediaElementSource(element);
      const gain = this.ctx.createGain();
      gain.gain.value = initialGain;
      source.connect(gain);
      gain.connect(this.eqInputNode);

      this.decks.set(element, { element, source, gain });
      return gain;
    } catch {
      return null;
    }
  }

  public async ensureInitializedAndResume(): Promise<boolean> {
    if (!this.ensureGraph() || !this.ctx) return false;
    if (this.ctx.state === 'suspended') {
      try {
        await this.ctx.resume();
      } catch {
        return false;
      }
    }
    return this.ctx.state === 'running';
  }

  public resume(): void {
    if (!this.ctx) {
      this.ensureGraph();
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
  }

  public getContextState(): 'running' | 'suspended' | 'closed' | 'interrupted' | 'unavailable' {
    if (this.isWebAudioBroken || !this.ctx) return 'unavailable';
    return this.ctx.state as 'running' | 'suspended' | 'closed' | 'interrupted';
  }

  public setDeckGain(element: HTMLAudioElement | null, gainValue: number): boolean {
    if (!element) return false;
    const attached = this.decks.get(element);
    if (!attached || !this.ctx) return false;
    const clamped = Math.min(1, Math.max(0, Number.isFinite(gainValue) ? gainValue : 1));
    try {
      attached.gain.gain.setTargetAtTime(clamped, this.ctx.currentTime, 0.02);
      return true;
    } catch {
      attached.gain.gain.value = clamped;
      return true;
    }
  }

  public setMasterVolume(volumePercent: number, muted: boolean): void {
    const clampedPct = Math.min(100, Math.max(0, Number.isFinite(volumePercent) ? volumePercent : 85));
    this.masterVolume = clampedPct / 100;
    this.masterMuted = Boolean(muted);
    if (!this.masterGainNode || !this.ctx || this.ctx.state === 'closed') return;
    const target = this.masterMuted ? 0 : this.masterVolume;
    try {
      this.masterGainNode.gain.setTargetAtTime(target, this.ctx.currentTime, 0.02);
    } catch {
      this.masterGainNode.gain.value = target;
    }
  }

  public applySettings(settings: AudioSettings): void {
    this.currentSettings = settings;
    if (!this.ctx || this.ctx.state === 'closed') return;

    const now = this.ctx.currentTime;
    if (this.masterGainNode) {
      const targetVol = this.masterMuted ? 0 : this.masterVolume;
      try {
        this.masterGainNode.gain.setTargetAtTime(targetVol, now, 0.02);
      } catch {
        this.masterGainNode.gain.value = targetVol;
      }
    }

    EQ_BANDS.forEach((def, idx) => {
      const node = this.eqNodes[idx];
      if (!node) return;
      const gainDb = settings.equalizer[def.key] ?? 0;
      try {
        node.gain.setTargetAtTime(gainDb, now, 0.02);
      } catch {
        node.gain.value = gainDb;
      }
    });

    if (this.headroomGainNode) {
      const targetHeadroom = computeAutoHeadroomGain(settings.equalizer);
      try {
        this.headroomGainNode.gain.setTargetAtTime(targetHeadroom, now, 0.03);
      } catch {
        this.headroomGainNode.gain.value = targetHeadroom;
      }
    }

    if (this.compressorNode && this.makeupGainNode) {
      if (settings.normalizationEnabled) {
        try {
          this.compressorNode.threshold.setTargetAtTime(-10, now, 0.03);
          this.compressorNode.knee.setTargetAtTime(24, now, 0.03);
          this.compressorNode.ratio.setTargetAtTime(1.8, now, 0.03);
          this.makeupGainNode.gain.setTargetAtTime(1.06, now, 0.03);
        } catch {
          this.compressorNode.threshold.value = -10;
          this.compressorNode.ratio.value = 1.8;
          this.makeupGainNode.gain.value = 1.06;
        }
      } else {
        // Transparent bypass: 1:1 ratio and 0 dB threshold leave signal untouched
        try {
          this.compressorNode.threshold.setTargetAtTime(0, now, 0.03);
          this.compressorNode.knee.setTargetAtTime(0, now, 0.03);
          this.compressorNode.ratio.setTargetAtTime(1, now, 0.03);
          this.makeupGainNode.gain.setTargetAtTime(1.0, now, 0.03);
        } catch {
          this.compressorNode.threshold.value = 0;
          this.compressorNode.ratio.value = 1;
          this.makeupGainNode.gain.value = 1.0;
        }
      }
    }
  }

  /**
   * Plays a brief rich harmonic synth chord directly through the full mastering pipeline
   * (compressor -> EQ -> limiter -> analyser -> speakers) so users can audition
   * Bass Boost / Pop / Rock / Vocal presets immediately at any time.
   */
  public async playEqTestChord(): Promise<boolean> {
    const ready = await this.ensureInitializedAndResume();
    if (!ready || !this.ctx || !this.eqInputNode) return false;
    if (this.currentSettings) {
      this.applySettings(this.currentSettings);
    }

    const ctx = this.ctx;
    const now = ctx.currentTime;
    const bus = ctx.createGain();
    bus.gain.setValueAtTime(0.001, now);
    bus.gain.exponentialRampToValueAtTime(0.36, now + 0.05);
    bus.gain.exponentialRampToValueAtTime(0.24, now + 0.45);
    bus.gain.exponentialRampToValueAtTime(0.0008, now + 0.95);
    bus.connect(this.eqInputNode);

    const freqs = [65.41, 130.81, 246.94, 392.0, 987.77, 3951.07];
    freqs.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const oscGain = ctx.createGain();
      osc.type = idx <= 1 ? 'triangle' : idx <= 3 ? 'sawtooth' : 'sine';
      osc.frequency.setValueAtTime(freq, now);
      const weight = idx === 0 ? 0.45 : idx === 1 ? 0.35 : idx <= 3 ? 0.14 : 0.08;
      oscGain.gain.setValueAtTime(weight, now);
      osc.connect(oscGain);
      oscGain.connect(bus);
      osc.start(now);
      osc.stop(now + 0.98);
      if (idx === freqs.length - 1) {
        osc.onended = () => {
          try {
            bus.disconnect();
          } catch {
            // ignore
          }
        };
      }
    });

    return true;
  }

  public getIsWebAudioActive(element: HTMLAudioElement | null): boolean {
    if (!element || this.isWebAudioBroken) return false;
    return this.decks.has(element);
  }

  public getOutputRms(): number | null {
    if (!this.analyserNode || !this.timeAnalyserData || !this.ctx || this.ctx.state !== 'running') {
      return null;
    }
    try {
      this.analyserNode.getByteTimeDomainData(this.timeAnalyserData);
      let sumSq = 0;
      const len = this.timeAnalyserData.length;
      for (let i = 0; i < len; i += 1) {
        const norm = (this.timeAnalyserData[i] - 128) / 128;
        sumSq += norm * norm;
      }
      return Math.sqrt(sumSq / len);
    } catch {
      return null;
    }
  }

  /**
   * Returns logarithmically spaced frequency spectrum amplitudes in [0..1] for UI visualization.
   */
  public getFrequencySpectrum(barCount = 24): number[] | null {
    if (!this.analyserNode || !this.freqAnalyserData || !this.ctx || this.ctx.state !== 'running') {
      return null;
    }
    try {
      this.analyserNode.getByteFrequencyData(this.freqAnalyserData);
      const binCount = this.freqAnalyserData.length;
      const result: number[] = [];
      for (let i = 0; i < barCount; i += 1) {
        const startRatio = Math.pow(i / barCount, 1.45);
        const endRatio = Math.pow((i + 1) / barCount, 1.45);
        const startBin = Math.min(binCount - 1, Math.floor(startRatio * (binCount * 0.78)));
        const endBin = Math.min(
          binCount,
          Math.max(startBin + 1, Math.ceil(endRatio * (binCount * 0.78)))
        );
        let peak = 0;
        for (let b = startBin; b < endBin; b += 1) {
          if (this.freqAnalyserData[b] > peak) peak = this.freqAnalyserData[b];
        }
        result.push(Math.min(1, peak / 255));
      }
      return result;
    } catch {
      return null;
    }
  }

  public dispose(): void {
    if (this.ctx && this.ctx.state !== 'closed') {
      this.ctx.close().catch(() => {});
    }
    this.ctx = null;
    this.eqNodes = [];
    this.compressorNode = null;
    this.makeupGainNode = null;
    this.headroomGainNode = null;
    this.limiterNode = null;
    this.eqInputNode = null;
    this.analyserNode = null;
    this.timeAnalyserData = null;
    this.freqAnalyserData = null;
    this.masterGainNode = null;
  }
}

export const sharedAudioEngine = new KiddwaveAudioEngine();
