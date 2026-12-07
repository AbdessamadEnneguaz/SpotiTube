import {
  AudioSettings,
  CrossfadeSeconds,
  EqualizerPreset,
  EqualizerSettings,
} from '../types/music';
import { safeParseJson } from './security';

export const AUDIO_SETTINGS_STORAGE_KEY = 'kiddwave_audio_settings_v1';

export type EqBandKey =
  | 'band60Hz'
  | 'band230Hz'
  | 'band910Hz'
  | 'band3600Hz'
  | 'band14000Hz';

export type SelectableEqPreset = Exclude<EqualizerPreset, 'custom'>;

export interface EqBandDefinition {
  key: EqBandKey;
  frequency: number;
  acousticFrequency: number;
  label: string;
  filterType: BiquadFilterType;
  q: number;
}

export const EQ_BANDS: EqBandDefinition[] = [
  { key: 'band60Hz', frequency: 60, acousticFrequency: 95, label: '60Hz', filterType: 'lowshelf', q: 0.7 },
  { key: 'band230Hz', frequency: 230, acousticFrequency: 240, label: '230Hz', filterType: 'peaking', q: 0.9 },
  { key: 'band910Hz', frequency: 910, acousticFrequency: 910, label: '910Hz', filterType: 'peaking', q: 0.95 },
  { key: 'band3600Hz', frequency: 3600, acousticFrequency: 3600, label: '3.6kHz', filterType: 'peaking', q: 0.9 },
  { key: 'band14000Hz', frequency: 14000, acousticFrequency: 11000, label: '14kHz', filterType: 'highshelf', q: 0.7 },
];

export interface EqPresetDefinition {
  id: SelectableEqPreset;
  label: string;
  gains: Record<EqBandKey, number>;
}

export const EQ_PRESETS: Record<SelectableEqPreset, EqPresetDefinition> = {
  flat: {
    id: 'flat',
    label: 'Flat',
    gains: { band60Hz: 0, band230Hz: 0, band910Hz: 0, band3600Hz: 0, band14000Hz: 0 },
  },
  bass_boost: {
    id: 'bass_boost',
    label: 'Bass Boost',
    gains: { band60Hz: 8.5, band230Hz: 5.5, band910Hz: 0, band3600Hz: 1, band14000Hz: 2 },
  },
  pop: {
    id: 'pop',
    label: 'Pop',
    gains: { band60Hz: 2.5, band230Hz: 1.5, band910Hz: 2.5, band3600Hz: 4.5, band14000Hz: 3.5 },
  },
  rock: {
    id: 'rock',
    label: 'Rock',
    gains: { band60Hz: 5, band230Hz: 2, band910Hz: -1.5, band3600Hz: 4, band14000Hz: 5 },
  },
  vocal: {
    id: 'vocal',
    label: 'Vocal',
    gains: { band60Hz: -3.5, band230Hz: -1, band910Hz: 4.5, band3600Hz: 5.5, band14000Hz: 2.5 },
  },
  electronic: {
    id: 'electronic',
    label: 'Electronic',
    gains: { band60Hz: 6.5, band230Hz: 3, band910Hz: -2, band3600Hz: 4, band14000Hz: 6 },
  },
};

export const EQ_PRESET_ORDER: SelectableEqPreset[] = [
  'flat',
  'bass_boost',
  'pop',
  'rock',
  'vocal',
  'electronic',
];

export function getEqPresetLabel(preset: EqualizerPreset): string {
  if (preset === 'custom') return 'Custom';
  return EQ_PRESETS[preset]?.label || 'Flat';
}

export const DEFAULT_AUDIO_SETTINGS: AudioSettings = {
  normalizationEnabled: true,
  crossfadeSeconds: 0,
  equalizer: {
    preset: 'flat',
    ...EQ_PRESETS.flat.gains,
  },
};

export function clampEqDb(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round(Math.min(12, Math.max(-12, value)) * 10) / 10;
}

export function normalizeCrossfadeSeconds(value: unknown): CrossfadeSeconds {
  if (value === 2 || value === 4) return value;
  return 0;
}

export function applyEqPreset(
  current: EqualizerSettings,
  preset: EqualizerPreset
): EqualizerSettings {
  if (preset === 'custom') {
    return { ...current, preset: 'custom' };
  }
  const def = EQ_PRESETS[preset] || EQ_PRESETS.flat;
  return {
    ...current,
    preset: def.id,
    band60Hz: def.gains.band60Hz,
    band230Hz: def.gains.band230Hz,
    band910Hz: def.gains.band910Hz,
    band3600Hz: def.gains.band3600Hz,
    band14000Hz: def.gains.band14000Hz,
  };
}

export function updateEqBand(
  current: EqualizerSettings,
  band: EqBandKey,
  dbValue: number
): EqualizerSettings {
  const next: EqualizerSettings = {
    ...current,
    [band]: clampEqDb(dbValue),
  };

  const matchingPreset = EQ_PRESET_ORDER.find((presetId) => {
    const g = EQ_PRESETS[presetId].gains;
    return (
      Math.abs(next.band60Hz - g.band60Hz) < 0.05 &&
      Math.abs(next.band230Hz - g.band230Hz) < 0.05 &&
      Math.abs(next.band910Hz - g.band910Hz) < 0.05 &&
      Math.abs(next.band3600Hz - g.band3600Hz) < 0.05 &&
      Math.abs(next.band14000Hz - g.band14000Hz) < 0.05
    );
  });

  next.preset = matchingPreset ?? 'custom';
  return next;
}

/**
 * Computes subtle linear headroom trim when positive EQ gains stack heavily,
 * preventing digital clipping while preserving punchy perceived gain.
 */
export function computeAutoHeadroomGain(eq: EqualizerSettings): number {
  const maxBoost = Math.max(
    0,
    eq.band60Hz,
    eq.band230Hz,
    eq.band910Hz,
    eq.band3600Hz,
    eq.band14000Hz
  );
  if (maxBoost <= 2) return 1.0;
  const trimDb = Math.min(4.5, (maxBoost - 2) * 0.38);
  return Math.pow(10, -trimDb / 20);
}

/**
 * Computes approximate perceptual EQ magnitude response (in dB) at arbitrary frequencies
 * for the visual EQ curve without requiring a live AudioContext.
 */
export const CURVE_SAMPLE_FREQUENCIES = [
  32, 60, 110, 230, 460, 910, 1800, 3600, 7200, 14000, 18000,
];

export function computeEqCurvePoints(
  eq: EqualizerSettings,
  frequencies: number[] = CURVE_SAMPLE_FREQUENCIES
): number[] {
  return frequencies.map((freq) => {
    let totalDb = 0;
    const logF = Math.log2(Math.max(20, freq));

    for (const band of EQ_BANDS) {
      const g = eq[band.key] ?? 0;
      if (Math.abs(g) < 0.01) continue;
      const logCenter = Math.log2(band.acousticFrequency);
      const octDiff = logF - logCenter;

      if (band.filterType === 'lowshelf') {
        const w = 1 / (1 + Math.exp(octDiff * 2.4));
        totalDb += g * w;
      } else if (band.filterType === 'highshelf') {
        const w = 1 / (1 + Math.exp(-octDiff * 2.4));
        totalDb += g * w;
      } else {
        const sigma = 0.85;
        const w = Math.exp(-(octDiff * octDiff) / (2 * sigma * sigma));
        totalDb += g * w;
      }
    }

    return Math.round(Math.min(14, Math.max(-14, totalDb)) * 100) / 100;
  });
}

export function serializeAudioBridgePayload(
  settings: AudioSettings,
  enableNativeDsp: boolean
): string {
  const clean = sanitizeAudioSettings(settings);
  return JSON.stringify({
    enableNativeDsp,
    normalizationEnabled: clean.normalizationEnabled,
    preset: clean.equalizer.preset,
    bands: [
      clean.equalizer.band60Hz,
      clean.equalizer.band230Hz,
      clean.equalizer.band910Hz,
      clean.equalizer.band3600Hz,
      clean.equalizer.band14000Hz,
    ],
  });
}

export function sanitizeAudioSettings(raw: unknown): AudioSettings {
  if (!raw || typeof raw !== 'object') {
    return {
      ...DEFAULT_AUDIO_SETTINGS,
      equalizer: { ...DEFAULT_AUDIO_SETTINGS.equalizer },
    };
  }
  const obj = raw as Partial<AudioSettings>;
  const eqRaw = (obj.equalizer || {}) as Partial<EqualizerSettings>;
  const presetCandidate = eqRaw.preset;
  const isKnownPreset =
    presetCandidate === 'custom' ||
    Boolean(presetCandidate && presetCandidate in EQ_PRESETS);
  const preset: EqualizerPreset = isKnownPreset && presetCandidate ? presetCandidate : 'flat';
  const fallbackGains =
    preset === 'custom' ? EQ_PRESETS.flat.gains : EQ_PRESETS[preset].gains;

  return {
    normalizationEnabled:
      typeof obj.normalizationEnabled === 'boolean'
        ? obj.normalizationEnabled
        : DEFAULT_AUDIO_SETTINGS.normalizationEnabled,
    crossfadeSeconds: normalizeCrossfadeSeconds(obj.crossfadeSeconds),
    equalizer: {
      preset,
      band60Hz: clampEqDb(Number(eqRaw.band60Hz ?? fallbackGains.band60Hz)),
      band230Hz: clampEqDb(Number(eqRaw.band230Hz ?? fallbackGains.band230Hz)),
      band910Hz: clampEqDb(Number(eqRaw.band910Hz ?? fallbackGains.band910Hz)),
      band3600Hz: clampEqDb(Number(eqRaw.band3600Hz ?? fallbackGains.band3600Hz)),
      band14000Hz: clampEqDb(Number(eqRaw.band14000Hz ?? fallbackGains.band14000Hz)),
    },
  };
}

export function loadAudioSettings(): AudioSettings {
  try {
    if (typeof localStorage === 'undefined') return sanitizeAudioSettings(null);
    const raw = localStorage.getItem(AUDIO_SETTINGS_STORAGE_KEY);
    if (!raw) return sanitizeAudioSettings(null);
    const parsed = safeParseJson<unknown>(raw, null);
    return sanitizeAudioSettings(parsed);
  } catch {
    return sanitizeAudioSettings(null);
  }
}

export function saveAudioSettings(settings: AudioSettings): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(
      AUDIO_SETTINGS_STORAGE_KEY,
      JSON.stringify(sanitizeAudioSettings(settings))
    );
  } catch {
    // Ignore storage quota errors cleanly
  }
}
