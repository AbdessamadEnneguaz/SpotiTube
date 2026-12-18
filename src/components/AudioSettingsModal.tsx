import React, { useEffect, useRef, useState } from 'react';
import {
  X,
  SlidersHorizontal,
  Volume2,
  Volume1,
  VolumeX,
  AudioWaveform,
  RotateCcw,
  Sparkles,
  Play,
  CheckCircle2,
  Smartphone,
  Info,
} from 'lucide-react';
import {
  AudioEngineRuntimeStatus,
  AudioSettings,
  CrossfadeSeconds,
  EqualizerPreset,
} from '../types/music';
import {
  DEFAULT_AUDIO_SETTINGS,
  EQ_BANDS,
  EQ_PRESETS,
  EQ_PRESET_ORDER,
  EqBandKey,
  applyEqPreset,
  getEqPresetLabel,
  updateEqBand,
} from '../utils/audioSettings';
import { sharedAudioEngine } from '../utils/audioEngine';
import {
  computeSheetBackdropOpacity,
  shouldDismissSheetOnDrag,
  triggerHapticTap,
} from '../utils/touchGestures';
import { AudioVisualizer } from './AudioVisualizer';

interface AudioSettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  settings: AudioSettings;
  onChange: React.Dispatch<React.SetStateAction<AudioSettings>>;
  runtimeStatus?: AudioEngineRuntimeStatus;
  isPlaying?: boolean;
  volume?: number;
  isMuted?: boolean;
  onVolumeChange?: (vol: number) => void;
  onToggleMute?: () => void;
  onNotify?: (title: string, subtitle?: string) => void;
}

const CROSSFADE_OPTIONS: Array<{ value: CrossfadeSeconds; label: string; hint: string }> = [
  { value: 0, label: 'Off (0s)', hint: 'Instant gapless handoff' },
  { value: 2, label: '2s', hint: 'Subtle smooth blend' },
  { value: 4, label: '4s', hint: 'Studio DJ transition' },
];

export const AudioSettingsModal: React.FC<AudioSettingsModalProps> = ({
  isOpen,
  onClose,
  settings,
  onChange,
  runtimeStatus,
  isPlaying = false,
  volume = 85,
  isMuted = false,
  onVolumeChange,
  onToggleMute,
  onNotify,
}) => {
  const [isTestingEq, setIsTestingEq] = useState(false);
  const [dragY, setDragY] = useState(0);
  const [isDragging, setIsDragging] = useState(false);
  const dragRef = useRef<{ pointerId: number; startY: number; startTime: number } | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setDragY(0);
    setIsDragging(false);
    void sharedAudioEngine.ensureInitializedAndResume();
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const effectiveVolume = isMuted ? 0 : Math.max(0, Math.min(100, volume));

  const handleSelectPreset = (preset: EqualizerPreset) => {
    void sharedAudioEngine.ensureInitializedAndResume();
    onChange((prev) => ({
      ...prev,
      equalizer: applyEqPreset(prev.equalizer, preset),
    }));
    onNotify?.(`EQ: ${getEqPresetLabel(preset)}`, 'Mastering curve applied immediately');
  };

  const handleBandChange = (bandKey: EqBandKey, val: number) => {
    void sharedAudioEngine.ensureInitializedAndResume();
    onChange((prev) => ({
      ...prev,
      equalizer: updateEqBand(prev.equalizer, bandKey, val),
    }));
  };

  const handleMasterVolumeSlider = (nextVol: number) => {
    void sharedAudioEngine.ensureInitializedAndResume();
    const clamped = Math.max(0, Math.min(100, nextVol));
    sharedAudioEngine.setMasterVolume(clamped, false);
    onVolumeChange?.(clamped);
  };

  const handleMasterMuteButton = () => {
    void sharedAudioEngine.ensureInitializedAndResume();
    const nextMuted = !isMuted;
    sharedAudioEngine.setMasterVolume(volume, nextMuted);
    onToggleMute?.();
  };

  const handleResetAll = () => {
    void sharedAudioEngine.ensureInitializedAndResume();
    onChange(() => ({
      normalizationEnabled: DEFAULT_AUDIO_SETTINGS.normalizationEnabled,
      crossfadeSeconds: DEFAULT_AUDIO_SETTINGS.crossfadeSeconds,
      equalizer: { ...DEFAULT_AUDIO_SETTINGS.equalizer },
    }));
    sharedAudioEngine.setMasterVolume(85, false);
    onVolumeChange?.(85);
    onNotify?.('Audio Engine Reset', 'Volume, equalizer & crossfade restored to defaults');
  };

  const handleTestEqSound = async () => {
    setIsTestingEq(true);
    try {
      sharedAudioEngine.setMasterVolume(volume, isMuted);
      const ok = await sharedAudioEngine.playEqTestChord();
      if (ok) {
        onNotify?.(
          `Previewing ${getEqPresetLabel(settings.equalizer.preset)} EQ`,
          'Processed live through compressor, 5-band EQ & limiter'
        );
      }
    } finally {
      window.setTimeout(() => setIsTestingEq(false), 900);
    }
  };

  const formatDb = (db: number) => `${db > 0 ? '+' : ''}${db.toFixed(1)}`;

  const dspPath = runtimeStatus?.dspPath ?? 'idle';
  const statusPill = (() => {
    if (dspPath === 'web_audio') {
      return {
        label: 'Web Audio Mastering Active',
        tone: 'text-emerald-700 dark:text-[#4ADE80] bg-emerald-500/12 border-emerald-500/30',
        icon: <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />,
      };
    }
    if (dspPath === 'android_dsp') {
      return {
        label: 'Android Native DSP Active',
        tone: 'text-emerald-700 dark:text-[#4ADE80] bg-emerald-500/12 border-emerald-500/30',
        icon: <Smartphone className="w-3.5 h-3.5 shrink-0" />,
      };
    }
    if (dspPath === 'youtube_iframe' || dspPath === 'bypass_audio') {
      return {
        label: 'External Stream · Télécharger for full browser DSP',
        tone: 'text-amber-700 dark:text-[#FBBF24] bg-amber-500/12 border-amber-500/30',
        icon: <Info className="w-3.5 h-3.5 shrink-0" />,
      };
    }
    return {
      label: 'Web Audio Engine Ready',
      tone: 'text-zinc-700 dark:text-[#D0CBCC] bg-zinc-900/[0.05] dark:bg-white/[0.06] border-zinc-900/10 dark:border-white/12',
      icon: <SlidersHorizontal className="w-3.5 h-3.5 shrink-0 text-[#EF4444]" />,
    };
  })();

  const handleSheetPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
    dragRef.current = { pointerId: e.pointerId, startY: e.clientY, startTime: performance.now() };
    setIsDragging(true);
  };

  const handleSheetPointerMove = (e: React.PointerEvent) => {
    const d = dragRef.current;
    if (!d || d.pointerId !== e.pointerId) return;
    setDragY(Math.max(0, e.clientY - d.startY));
  };

  const handleSheetPointerEnd = (e: React.PointerEvent) => {
    const d = dragRef.current;
    if (!d || d.pointerId !== e.pointerId) return;
    dragRef.current = null;
    const dy = Math.max(0, e.clientY - d.startY);
    const dismiss = shouldDismissSheetOnDrag({ dy, elapsedMs: performance.now() - d.startTime });
    setIsDragging(false);
    setDragY(0);
    if (dismiss) {
      triggerHapticTap();
      onClose();
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Audio Engine & 5-Band Equalizer"
      onClick={onClose}
      style={{ opacity: computeSheetBackdropOpacity(dragY) }}
      className="fixed inset-0 z-[60] bg-black/60 dark:bg-black/76 flex items-end sm:items-center justify-center sm:p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{ transform: dragY > 0 ? `translate3d(0, ${dragY}px, 0)` : undefined }}
        className={`frame-3d w-full sm:max-w-xl rounded-t-3xl sm:rounded-2xl max-h-[92dvh] flex flex-col overflow-hidden bg-white dark:bg-[#0D0A0B] border border-zinc-900/12 dark:border-white/12 shadow-[0_24px_60px_rgba(0,0,0,0.42)] dark:shadow-[0_28px_70px_rgba(0,0,0,0.95)] ${
          isDragging ? '' : 'transition-transform duration-250 ease-[cubic-bezier(0.22,1,0.36,1)]'
        }`}
      >
        {/* Mobile grab handle + swipe-down header */}
        <div
          onPointerDown={handleSheetPointerDown}
          onPointerMove={handleSheetPointerMove}
          onPointerUp={handleSheetPointerEnd}
          onPointerCancel={handleSheetPointerEnd}
          className="touch-none cursor-grab active:cursor-grabbing shrink-0"
        >
          <div className="sm:hidden w-12 h-1.5 rounded-full bg-zinc-900/20 dark:bg-white/25 mx-auto mt-2.5" />

          {/* Header */}
          <div className="px-4 py-3 sm:px-5 sm:py-3.5 border-b border-zinc-900/10 dark:border-white/[0.08] flex items-center justify-between gap-2.5">
            <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
              <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl bg-zinc-900/8 dark:bg-[#EF4444]/15 border border-zinc-900/12 dark:border-[#EF4444]/35 flex items-center justify-center text-zinc-900 dark:text-[#EF4444] shrink-0">
                <SlidersHorizontal className="w-4 h-4 sm:w-5 sm:h-5" />
              </div>
              <div className="min-w-0">
                <h2 className="font-display text-[15px] sm:text-lg font-extrabold text-zinc-950 dark:text-white truncate">
                  Audio Engine &amp; Equalizer
                </h2>
                <p className="text-[11px] sm:text-xs text-zinc-600 dark:text-[#A39E9F] truncate">
                  Master sound output, loudness normalizer &amp; 5-band shaping
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={handleResetAll}
                title="Reset audio settings to defaults"
                aria-label="Reset audio settings"
                className="min-w-[40px] min-h-[40px] px-2 sm:px-2.5 rounded-xl bg-zinc-900/[0.06] hover:bg-zinc-900/[0.12] dark:bg-white/[0.05] dark:hover:bg-white/[0.1] active:scale-95 text-zinc-700 hover:text-zinc-950 dark:text-[#D0CBCC] dark:hover:text-white text-xs font-medium flex items-center justify-center gap-1 transition-all cursor-pointer whitespace-nowrap"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Reset</span>
              </button>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close audio settings"
                className="w-10 h-10 rounded-xl bg-zinc-900/[0.06] hover:bg-zinc-900/[0.12] dark:bg-white/[0.05] dark:hover:bg-white/[0.12] active:scale-95 text-zinc-600 hover:text-zinc-950 dark:text-[#A39E9F] dark:hover:text-white flex items-center justify-center transition-all cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
          </div>
        </div>

        {/* Scrollable Controls */}
        <div className="flex-1 overflow-y-auto px-4 py-3 sm:px-5 sm:py-3.5 space-y-2.5 sm:space-y-3 scrollbar-thin">
          {/* Engine Runtime Status + Audition Test Chord */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div
              className={`inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-lg border text-[11px] font-semibold min-w-0 max-w-full ${statusPill.tone}`}
            >
              {statusPill.icon}
              <span className="truncate">{statusPill.label}</span>
            </div>

            <button
              type="button"
              onClick={handleTestEqSound}
              disabled={isTestingEq}
              className="inline-flex items-center gap-1.5 px-3 sm:px-3.5 min-h-[34px] rounded-lg bg-[#EF4444] hover:bg-[#DC2626] active:scale-95 text-white text-xs font-bold shadow-[0_4px_14px_rgba(239,68,68,0.35)] transition-all cursor-pointer disabled:opacity-75 shrink-0"
            >
              <Play className="w-3.5 h-3.5 fill-current" />
              <span>{isTestingEq ? 'Playing Tone...' : 'Test EQ Sound'}</span>
            </button>
          </div>

          {/* Master Volume & Sound Output Control */}
          <section className="rounded-2xl bg-zinc-50 dark:bg-[#141011] border border-zinc-900/10 dark:border-white/[0.08] p-2.5 sm:p-3 space-y-2">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={handleMasterMuteButton}
                  aria-label={isMuted ? 'Unmute audio output' : 'Mute audio output'}
                  className={`w-9 h-9 rounded-xl border flex items-center justify-center transition-colors cursor-pointer shrink-0 ${
                    isMuted || effectiveVolume === 0
                      ? 'bg-[#EF4444]/15 border-[#EF4444]/40 text-[#EF4444]'
                      : 'bg-zinc-900/[0.05] dark:bg-white/[0.06] border-zinc-900/10 dark:border-white/12 text-zinc-900 dark:text-white hover:border-[#EF4444]/40'
                  }`}
                >
                  {isMuted || effectiveVolume === 0 ? (
                    <VolumeX className="w-4 h-4" />
                  ) : effectiveVolume < 50 ? (
                    <Volume1 className="w-4 h-4" />
                  ) : (
                    <Volume2 className="w-4 h-4 text-[#EF4444]" />
                  )}
                </button>
                <div>
                  <div className="text-xs sm:text-sm font-bold text-zinc-950 dark:text-white">
                    Master Sound Output
                  </div>
                  <div className="text-[11px] text-zinc-500 dark:text-[#A39E9F]">
                    Controls Web Audio &amp; device player gain
                  </div>
                </div>
              </div>

              <span className="text-xs font-mono font-bold tabular-nums px-2 py-1 rounded-lg bg-zinc-900/[0.06] dark:bg-white/[0.07] text-zinc-900 dark:text-white">
                {isMuted ? 'Muted' : `${Math.round(effectiveVolume)}%`}
              </span>
            </div>

            <div className="relative h-6 flex items-center group">
              <div className="w-full h-2 rounded-full bg-zinc-900/12 dark:bg-white/15 overflow-hidden">
                <div
                  className="h-full bg-gradient-to-r from-[#DC2626] to-[#FF5A52] rounded-full transition-[width] duration-75"
                  style={{ width: `${effectiveVolume}%` }}
                />
              </div>
              <div
                aria-hidden="true"
                className="pointer-events-none absolute top-1/2 -translate-y-1/2 w-4 h-4 rounded-full bg-white border-2 border-[#EF4444] shadow-md"
                style={{
                  left: `calc(${effectiveVolume}% - ${(effectiveVolume / 100) * 16}px)`,
                }}
              />
              <input
                type="range"
                min={0}
                max={100}
                step={1}
                value={effectiveVolume}
                onChange={(e) => handleMasterVolumeSlider(parseFloat(e.target.value))}
                aria-label="Master sound output volume"
                className="absolute inset-0 w-full h-full opacity-0 cursor-pointer touch-none"
              />
            </div>
          </section>

          {/* Live Frequency Response Curve & Spectrum */}
          <AudioVisualizer
            equalizer={settings.equalizer}
            normalizationEnabled={settings.normalizationEnabled}
            isLiveAudioActive={isPlaying || isTestingEq}
          />

          {/* 5-Band Equalizer & Presets */}
          <section className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-[#EF4444]" />
                <h3 className="font-display text-sm font-bold text-zinc-950 dark:text-white">
                  5-Band Equalizer
                </h3>
              </div>
              <span className="text-xs font-medium text-zinc-600 dark:text-[#A39E9F]">
                Active:{' '}
                <strong
                  className={
                    settings.equalizer.preset === 'custom'
                      ? 'text-[#DC2626] dark:text-[#FF443A]'
                      : 'text-zinc-950 dark:text-white'
                  }
                >
                  {getEqPresetLabel(settings.equalizer.preset)}
                </strong>
              </span>
            </div>

            {/* Presets Grid */}
            <div className="grid grid-cols-3 gap-1.5 sm:gap-2">
              {EQ_PRESET_ORDER.map((presetId) => {
                const def = EQ_PRESETS[presetId];
                const isActive = settings.equalizer.preset === presetId;
                return (
                  <button
                    type="button"
                    key={presetId}
                    onClick={() => handleSelectPreset(presetId)}
                    className={`min-h-[34px] sm:min-h-[36px] px-2.5 sm:px-3 py-1 rounded-xl text-xs font-semibold transition-all active:scale-[0.97] cursor-pointer border whitespace-nowrap ${
                      isActive
                        ? 'bg-[#EF4444] dark:bg-[#EF4444]/22 text-white border-[#EF4444] shadow-[0_6px_16px_rgba(239,68,68,0.28)]'
                        : 'bg-zinc-50 dark:bg-[#141011] text-zinc-700 dark:text-[#D0CBCC] border-zinc-900/10 dark:border-white/[0.08] hover:text-zinc-950 dark:hover:text-white hover:border-[#EF4444]/40 dark:hover:border-white/25'
                    }`}
                  >
                    {def.label}
                  </button>
                );
              })}
            </div>

            {/* Studio Console Fader Rack (5 Vertical Sliders) */}
            <div className="rounded-2xl bg-zinc-50 dark:bg-[#141011] border border-zinc-900/10 dark:border-white/[0.08] p-2.5 sm:p-3">
              <div className="grid grid-cols-5 gap-2 sm:gap-3">
                {EQ_BANDS.map((band) => {
                  const dbVal = settings.equalizer[band.key];
                  const pct = ((dbVal + 12) / 24) * 100;
                  const fillBottom = Math.min(50, pct);
                  const fillHeight = Math.abs(pct - 50);

                  return (
                    <div
                      key={band.key}
                      className="flex flex-col items-center gap-1.5 select-none"
                    >
                      <button
                        type="button"
                        onDoubleClick={() => handleBandChange(band.key, 0)}
                        onClick={() => {
                          if (dbVal !== 0) handleBandChange(band.key, 0);
                        }}
                        title="Tap to reset band to 0 dB"
                        className={`text-[11px] font-mono font-bold tabular-nums px-1.5 py-0.5 rounded transition-colors cursor-pointer ${
                          dbVal === 0
                            ? 'text-zinc-500 dark:text-[#8C8688]'
                            : dbVal > 0
                              ? 'text-[#DC2626] dark:text-[#FF443A] bg-[#EF4444]/12'
                              : 'text-zinc-900 dark:text-[#E4E4E7] bg-zinc-900/[0.07] dark:bg-white/[0.07]'
                        }`}
                      >
                        {formatDb(dbVal)}
                      </button>

                      {/* Vertical Fader Well */}
                      <div className="relative w-10 sm:w-12 h-24 sm:h-28 flex items-center justify-center">
                        {/* Center 0 dB hairline */}
                        <div
                          aria-hidden="true"
                          className="pointer-events-none absolute inset-x-2 top-1/2 h-px bg-zinc-900/15 dark:bg-white/15"
                        />

                        {/* Track Rail */}
                        <div className="relative w-2 h-full rounded-full bg-zinc-900/12 dark:bg-white/10 overflow-hidden">
                          <div
                            className={`absolute left-0 right-0 rounded-full transition-all duration-75 ${
                              dbVal >= 0
                                ? 'bg-gradient-to-t from-[#DC2626] to-[#FF5A52]'
                                : 'bg-zinc-500 dark:bg-white/45'
                            }`}
                            style={{
                              bottom: `${fillBottom}%`,
                              height: `${fillHeight}%`,
                            }}
                          />
                        </div>

                        {/* Glowing Fader Thumb */}
                        <div
                          aria-hidden="true"
                          className={`pointer-events-none absolute w-5 h-5 rounded-full border-2 shadow-md transition-transform ${
                            dbVal !== 0
                              ? 'bg-white border-[#EF4444] shadow-[0_0_12px_rgba(239,68,68,0.8)]'
                              : 'bg-white dark:bg-zinc-200 border-zinc-400 dark:border-zinc-500'
                          }`}
                          style={{
                            bottom: `calc(${pct}% - ${(pct / 100) * 20}px)`,
                          }}
                        />

                        {/* Accessible Range Input Rotated Vertically */}
                        <input
                          type="range"
                          min={-12}
                          max={12}
                          step={0.5}
                          value={dbVal}
                          onChange={(e) =>
                            handleBandChange(band.key, parseFloat(e.target.value))
                          }
                          aria-label={`${band.label} equalizer gain in decibels`}
                          className="absolute w-24 sm:w-28 h-10 -rotate-90 opacity-0 cursor-pointer touch-none"
                        />
                      </div>

                      <div className="text-[11px] font-mono font-semibold text-zinc-700 dark:text-[#D0CBCC] tabular-nums">
                        {band.label}
                      </div>
                    </div>
                  );
                })}
              </div>
              <div className="text-[10px] text-center text-zinc-500 dark:text-[#7A7476] mt-1.5">
                Drag faders to sculpt tone · Tap any dB readout to zero that band
              </div>
            </div>
          </section>

          {/* Loudness Normalization */}
          <section className="rounded-2xl bg-zinc-50 dark:bg-[#141011] border border-zinc-900/10 dark:border-white/[0.08] p-2.5 sm:p-3 flex items-center justify-between gap-3">
            <div className="flex items-start gap-3 min-w-0">
              <div className="w-9 h-9 rounded-xl bg-[#EF4444]/12 border border-[#EF4444]/25 flex items-center justify-center text-[#DC2626] dark:text-[#FF443A] shrink-0 mt-0.5">
                <Volume2 className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <div className="text-sm font-bold text-zinc-950 dark:text-white">
                  Loudness Normalization
                </div>
                <p className="text-xs text-zinc-600 dark:text-[#A39E9F] mt-0.5 leading-relaxed">
                  Pre-EQ dynamics leveler balances quiet and loud tracks while keeping your EQ boost punchy.
                </p>
              </div>
            </div>

            <button
              type="button"
              role="switch"
              aria-checked={settings.normalizationEnabled}
              aria-label="Toggle Loudness Normalization"
              onClick={() => {
                void sharedAudioEngine.ensureInitializedAndResume();
                const nextEnabled = !settings.normalizationEnabled;
                onChange((prev) => ({
                  ...prev,
                  normalizationEnabled: nextEnabled,
                }));
                onNotify?.(
                  nextEnabled ? 'Loudness Normalization On' : 'Loudness Normalization Off',
                  nextEnabled ? 'Consistent volume leveling active' : 'Raw dynamic range'
                );
              }}
              className={`relative inline-flex h-7 w-12 shrink-0 cursor-pointer items-center rounded-full border transition-colors ${
                settings.normalizationEnabled
                  ? 'bg-[#EF4444] border-[#F87171]/60'
                  : 'bg-zinc-300 dark:bg-[#221D1F] border-zinc-900/10 dark:border-white/15'
              }`}
            >
              <span
                className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform ${
                  settings.normalizationEnabled ? 'translate-x-6' : 'translate-x-1'
                }`}
              />
            </button>
          </section>

          {/* Smooth Crossfade */}
          <section className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <AudioWaveform className="w-4 h-4 text-[#EF4444]" />
                <h3 className="font-display text-sm font-bold text-zinc-950 dark:text-white">
                  Track Crossfade
                </h3>
              </div>
              <span className="text-xs font-mono tabular-nums text-[#DC2626] dark:text-[#FF443A]">
                {settings.crossfadeSeconds === 0
                  ? 'Gapless Off'
                  : `${settings.crossfadeSeconds}s overlap`}
              </span>
            </div>

            <div className="grid grid-cols-3 gap-2">
              {CROSSFADE_OPTIONS.map((opt) => {
                const active = settings.crossfadeSeconds === opt.value;
                return (
                  <button
                    type="button"
                    key={opt.value}
                    onClick={() => {
                      onChange((prev) => ({ ...prev, crossfadeSeconds: opt.value }));
                      onNotify?.(
                        opt.value === 0 ? 'Crossfade Off' : `Crossfade: ${opt.value}s`,
                        opt.hint
                      );
                    }}
                    className={`min-h-[42px] px-3 py-1.5 rounded-xl text-left transition-all active:scale-[0.97] cursor-pointer border ${
                      active
                        ? 'bg-[#EF4444] text-white border-[#F87171]/60 shadow-[0_6px_16px_rgba(239,68,68,0.32)]'
                        : 'bg-zinc-50 dark:bg-[#141011] text-zinc-700 dark:text-[#D0CBCC] border-zinc-900/10 dark:border-white/[0.08] hover:border-[#EF4444]/40 hover:text-zinc-950 dark:hover:text-white'
                    }`}
                  >
                    <div className="text-xs font-bold tabular-nums">{opt.label}</div>
                    <div
                      className={`text-[10px] mt-0.5 truncate ${
                        active ? 'text-white/85' : 'text-zinc-500 dark:text-[#A39E9F]'
                      }`}
                    >
                      {opt.hint}
                    </div>
                  </button>
                );
              })}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
};
