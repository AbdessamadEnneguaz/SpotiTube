import React, { useEffect, useRef, useState } from 'react';
import { loadYouTubeIFrameAPI } from '../services/youtubeApi';
import { YTPlayerInstance } from '../types/youtube';
import { AudioDspPath, AudioEngineRuntimeStatus, AudioSettings, RepeatMode, Track } from '../types/music';
import {
  buildMediaMetadataInit,
  isKeepAliveAudioUrl,
  parseMediaBridgeCommand,
  registerPrimaryAudioElement,
  setAudioKeepAlivePlaying,
  shouldPreserveIntentOnVisibilityPause,
} from '../utils/backgroundAudio';
import { resolveClientMirrorAudio } from '../utils/clientAudioResolver';
import {
  showBackgroundNowPlayingNotification,
  clearBackgroundNowPlayingNotification,
} from '../utils/backgroundPermission';
import { buildSignedAudioUrl, createSignedHeaders } from '../utils/requestSignature';
import { canRouteThroughWebAudio, sharedAudioEngine } from '../utils/audioEngine';
import { serializeAudioBridgePayload } from '../utils/audioSettings';
import {
  computeCrossfadeGains,
  isSignatureFresh,
  shouldPrefetchNextTrack,
  shouldTriggerCrossfade,
} from '../utils/gaplessPrefetch';
import { getOfflineTrackRecord } from '../utils/offlineDb';

interface YouTubePlayerEmbedProps {
  currentTrack: Track | null;
  nextTrack?: Track | null;
  repeatMode?: RepeatMode;
  audioSettings: AudioSettings;
  isPlaying: boolean;
  volume: number;
  isMuted: boolean;
  seekTarget: number | null;
  onClearSeek: () => void;
  onTimeUpdate: (currentTime: number, duration: number) => void;
  onPlayerStateChange: (state: 'playing' | 'paused' | 'ended' | 'buffering') => void;
  onTrackError?: (track: Track, errorCode: number) => void;
  onPlayPause?: () => void;
  onNext?: () => void;
  onCrossfadeNext?: () => void;
  onPrevious?: () => void;
  onSeek?: (seconds: number) => void;
  onLeadingSilenceDetected?: (youtubeId: string, silenceSec: number) => void;
  onEngineStatusChange?: (status: AudioEngineRuntimeStatus) => void;
}

type EngineMode = 'native_audio' | 'youtube_iframe';

interface CachedStreamEntry {
  url: string;
  signedAtMs: number;
  isBlob?: boolean;
  isFallback?: boolean;
}

interface PreparedDeckEntry {
  youtubeId: string;
  deckIndex: 0 | 1;
  url: string;
}

interface ActiveCrossfade {
  fromEl: HTMLAudioElement;
  toEl: HTMLAudioElement;
  durationMs: number;
  startedAtMs: number;
}

export const YouTubePlayerEmbed: React.FC<YouTubePlayerEmbedProps> = ({
  currentTrack,
  nextTrack = null,
  repeatMode = 'off',
  audioSettings,
  isPlaying,
  volume,
  isMuted,
  seekTarget,
  onClearSeek,
  onTimeUpdate,
  onPlayerStateChange,
  onTrackError,
  onPlayPause,
  onNext,
  onCrossfadeNext,
  onPrevious,
  onSeek,
  onLeadingSilenceDetected,
  onEngineStatusChange,
}) => {
  const playerRef = useRef<YTPlayerInstance | null>(null);
  const deckARef = useRef<HTMLAudioElement | null>(null);
  const deckBRef = useRef<HTMLAudioElement | null>(null);
  const bypassAudioRef = useRef<HTMLAudioElement | null>(null);

  const activeDeckIdxRef = useRef<0 | 1>(0);
  const isBypassActiveRef = useRef<boolean>(false);

  const currentTrackRef = useRef<Track | null>(currentTrack);
  const nextTrackRef = useRef<Track | null>(nextTrack);
  const repeatModeRef = useRef<RepeatMode>(repeatMode);
  const audioSettingsRef = useRef<AudioSettings>(audioSettings);
  const isPlayingRef = useRef<boolean>(isPlaying);
  const volumeRef = useRef<number>(volume);
  const isMutedRef = useRef<boolean>(isMuted);

  const onTimeUpdateRef = useRef(onTimeUpdate);
  const onPlayerStateChangeRef = useRef(onPlayerStateChange);
  const onTrackErrorRef = useRef(onTrackError);
  const onPlayPauseRef = useRef(onPlayPause);
  const onNextRef = useRef(onNext);
  const onCrossfadeNextRef = useRef(onCrossfadeNext);
  const onPreviousRef = useRef(onPrevious);
  const onSeekRef = useRef(onSeek);
  const onLeadingSilenceDetectedRef = useRef(onLeadingSilenceDetected);
  const onEngineStatusChangeRef = useRef(onEngineStatusChange);

  const isMountedRef = useRef<boolean>(true);
  const isPlayerReadyRef = useRef<boolean>(false);
  const isCreatingRef = useRef<boolean>(false);
  const pendingYtStartSecondsRef = useRef<number>(0);
  const isStartingCrossfadeRef = useRef<boolean>(false);
  const pendingHandoffElRef = useRef<HTMLAudioElement | null>(null);
  const pendingHandoffCleanupRef = useRef<(() => void) | null>(null);
  const ytResumeTimersRef = useRef<number[]>([]);
  const lastInternalPauseAtRef = useRef<WeakMap<HTMLAudioElement, number>>(new WeakMap());
  const deckTrackIdRef = useRef<WeakMap<HTMLAudioElement, string>>(new WeakMap());
  const loadedYtVideoIdRef = useRef<string | null>(null);
  const lastInternalYtPauseAtRef = useRef<number>(0);
  const lastHiddenAtRef = useRef<number>(-1);
  const engineModeRef = useRef<EngineMode>('youtube_iframe');
  const activeProbeSeqRef = useRef<number>(0);
  const lastPositionUpdateRef = useRef<number>(0);
  const keepAliveCtxRef = useRef<AudioContext | null>(null);
  const keepAliveOscRef = useRef<OscillatorNode | null>(null);

  const resolvedStreamCacheRef = useRef<Map<string, CachedStreamEntry>>(new Map());
  const blobUrlCacheRef = useRef<Map<string, string>>(new Map());
  const prefetchedForIdRef = useRef<string | null>(null);
  const preparedDeckRef = useRef<PreparedDeckEntry | null>(null);
  const crossfadeRef = useRef<ActiveCrossfade | null>(null);
  const skipNextTrackLoadIdRef = useRef<string | null>(null);
  const onsetTrackerRef = useRef<{ trackId: string; sawEarlySilence: boolean; resolved: boolean }>({
    trackId: '',
    sawEarlySilence: false,
    resolved: false,
  });

  const [isPlayerReady, setIsPlayerReady] = useState(false);
  const [engineMode, setEngineMode] = useState<EngineMode>('youtube_iframe');

  const getDeckEl = (idx: 0 | 1): HTMLAudioElement | null =>
    idx === 0 ? deckARef.current : deckBRef.current;

  const getActiveNativeAudioEl = (): HTMLAudioElement | null => {
    if (isBypassActiveRef.current) return bypassAudioRef.current;
    return getDeckEl(activeDeckIdxRef.current);
  };

  const getTargetMasterVolume = (): number =>
    isMutedRef.current ? 0 : Math.min(1, Math.max(0, volumeRef.current / 100));

  const setDeckOutputLevel = (el: HTMLAudioElement | null, gainFactor: number) => {
    if (!el) return;
    const masterVol = getTargetMasterVolume();
    const clampedFactor = Math.min(1, Math.max(0, gainFactor));
    if (sharedAudioEngine.getIsWebAudioActive(el)) {
      el.volume = masterVol;
      el.muted = isMutedRef.current;
      sharedAudioEngine.setDeckGain(el, clampedFactor);
    } else {
      el.volume = masterVol * clampedFactor;
      el.muted = isMutedRef.current;
    }
  };

  const getAllNativeAudioEls = (): HTMLAudioElement[] => {
    const els: HTMLAudioElement[] = [];
    if (deckARef.current) els.push(deckARef.current);
    if (deckBRef.current) els.push(deckBRef.current);
    if (bypassAudioRef.current) els.push(bypassAudioRef.current);
    return els;
  };

  const isSilentKeepAliveEl = (el: HTMLAudioElement | null): boolean => {
    if (!el) return false;
    const src = el.getAttribute('src') || el.currentSrc || '';
    return isKeepAliveAudioUrl(src);
  };

  const pauseNativeAudioEl = (el: HTMLAudioElement | null, clearSrc = false) => {
    if (!el) return;
    const isKeepAlive = isSilentKeepAliveEl(el);
    try {
      if (!el.paused) {
        lastInternalPauseAtRef.current.set(el, Date.now());
      }
      el.pause();
      if (clearSrc && el.getAttribute('src') && !isKeepAlive) {
        deckTrackIdRef.current.delete(el);
        el.removeAttribute('src');
        el.load();
      }
    } catch {
      // ignore
    }
  };

  const stopAllNativeAudio = (except: HTMLAudioElement | null = null, clearSrc = false) => {
    for (const el of getAllNativeAudioEls()) {
      if (el === except) continue;
      if (isSilentKeepAliveEl(el) && !clearSrc) continue;
      pauseNativeAudioEl(el, clearSrc);
    }
  };

  const clearPendingHandoff = () => {
    const cleanup = pendingHandoffCleanupRef.current;
    pendingHandoffCleanupRef.current = null;
    if (cleanup) {
      try {
        cleanup();
      } catch {
        // ignore
      }
    }
    pendingHandoffElRef.current = null;
  };

  const clearYtResumeTimers = () => {
    if (ytResumeTimersRef.current.length === 0) return;
    for (const id of ytResumeTimersRef.current) {
      window.clearTimeout(id);
    }
    ytResumeTimersRef.current = [];
  };

  const cancelCrossfade = (stopOutgoing = true) => {
    const cf = crossfadeRef.current;
    crossfadeRef.current = null;
    isStartingCrossfadeRef.current = false;
    if (cf && stopOutgoing) {
      pauseNativeAudioEl(cf.fromEl, true);
    }
  };

  const silenceYouTubePlayer = (playerOverride?: YTPlayerInstance | null) => {
    clearYtResumeTimers();
    const p = playerOverride ?? playerRef.current;
    if (!playerOverride || playerOverride === playerRef.current) {
      loadedYtVideoIdRef.current = null;
      lastInternalYtPauseAtRef.current = Date.now();
    }
    if (!p) return;
    try {
      p.mute?.();
    } catch {
      // ignore
    }
    try {
      p.pauseVideo?.();
    } catch {
      // ignore
    }
    try {
      p.stopVideo?.();
    } catch {
      // ignore
    }
  };

  const restoreYouTubePlayerVolume = () => {
    const p = playerRef.current;
    if (!p || !isPlayerReadyRef.current) return;
    try {
      p.setVolume(volumeRef.current);
      if (engineModeRef.current === 'youtube_iframe' && !isMutedRef.current) {
        p.unMute();
      } else {
        p.mute();
      }
    } catch {
      // ignore
    }
  };

  const isNativeElAuthorizedToPlay = (el: HTMLAudioElement): boolean => {
    if (isSilentKeepAliveEl(el)) return true;
    if (!isPlayingRef.current) return false;
    if (el === pendingHandoffElRef.current) return true;
    if (engineModeRef.current !== 'native_audio') return false;
    if (crossfadeRef.current && (el === crossfadeRef.current.fromEl || el === crossfadeRef.current.toEl)) {
      return true;
    }
    return el === getActiveNativeAudioEl();
  };

  useEffect(() => {
    currentTrackRef.current = currentTrack;
  }, [currentTrack]);

  useEffect(() => {
    nextTrackRef.current = nextTrack;
  }, [nextTrack]);

  useEffect(() => {
    repeatModeRef.current = repeatMode;
  }, [repeatMode]);

  const syncRuntimeAudioStatusAndAndroidBridge = (modeOverride?: EngineMode) => {
    const mode = modeOverride ?? engineModeRef.current;
    const activeEl = getActiveNativeAudioEl();
    const webAudioActive =
      mode === 'native_audio' &&
      !isBypassActiveRef.current &&
      sharedAudioEngine.getIsWebAudioActive(activeEl);

    const win =
      typeof window !== 'undefined'
        ? (window as unknown as {
            KiddwaveAndroid?: { applyAudioSettings?: (json: string) => void };
            SpotiTubeAndroid?: { applyAudioSettings?: (json: string) => void };
          })
        : null;
    const androidDspBridge = win?.KiddwaveAndroid?.applyAudioSettings
      ? win.KiddwaveAndroid
      : win?.SpotiTubeAndroid?.applyAudioSettings
        ? win.SpotiTubeAndroid
        : null;

    const isAndroidBridgeAvailable = Boolean(androidDspBridge);
    // Inside Android APK, let native hardware DSP process any audio path not already shaped by Web Audio
    const enableAndroidNativeDsp = isAndroidBridgeAvailable && !webAudioActive;
    if (androidDspBridge?.applyAudioSettings) {
      try {
        androidDspBridge.applyAudioSettings(
          serializeAudioBridgePayload(audioSettingsRef.current, enableAndroidNativeDsp)
        );
      } catch {
        // Ignore bridge call error cleanly
      }
    }

    let dspPath: AudioDspPath = 'idle';
    if (!currentTrackRef.current) {
      dspPath = isAndroidBridgeAvailable ? 'android_dsp' : 'idle';
    } else if (webAudioActive) {
      dspPath = 'web_audio';
    } else if (isAndroidBridgeAvailable) {
      dspPath = 'android_dsp';
    } else if (mode === 'native_audio' && isBypassActiveRef.current) {
      dspPath = 'bypass_audio';
    } else {
      dspPath = 'youtube_iframe';
    }

    onEngineStatusChangeRef.current?.({
      dspPath,
      contextState: sharedAudioEngine.getContextState(),
      isAndroidBridgeAvailable,
    });
  };

  useEffect(() => {
    audioSettingsRef.current = audioSettings;
    sharedAudioEngine.applySettings(audioSettings);
    sharedAudioEngine.setMasterVolume(volumeRef.current, isMutedRef.current);
    syncRuntimeAudioStatusAndAndroidBridge();
  }, [audioSettings]);

  useEffect(() => {
    isPlayingRef.current = isPlaying;
    if (isPlaying) {
      sharedAudioEngine.resume();
      syncRuntimeAudioStatusAndAndroidBridge();
      const timer = window.setTimeout(() => {
        if (isPlayingRef.current) {
          syncRuntimeAudioStatusAndAndroidBridge();
        }
      }, 450);
      return () => window.clearTimeout(timer);
    }
  }, [isPlaying]);

  useEffect(() => {
    volumeRef.current = volume;
    isMutedRef.current = isMuted;
    sharedAudioEngine.setMasterVolume(volume, isMuted);
  }, [volume, isMuted]);

  useEffect(() => {
    onTimeUpdateRef.current = onTimeUpdate;
    onPlayerStateChangeRef.current = onPlayerStateChange;
    onTrackErrorRef.current = onTrackError;
    onPlayPauseRef.current = onPlayPause;
    onNextRef.current = onNext;
    onCrossfadeNextRef.current = onCrossfadeNext;
    onPreviousRef.current = onPrevious;
    onSeekRef.current = onSeek;
    onLeadingSilenceDetectedRef.current = onLeadingSilenceDetected;
    onEngineStatusChangeRef.current = onEngineStatusChange;
  }, [
    onTimeUpdate,
    onPlayerStateChange,
    onTrackError,
    onPlayPause,
    onNext,
    onCrossfadeNext,
    onPrevious,
    onSeek,
    onLeadingSilenceDetected,
    onEngineStatusChange,
  ]);

  const setActiveEngine = (mode: EngineMode) => {
    engineModeRef.current = mode;
    setEngineMode(mode);
    syncRuntimeAudioStatusAndAndroidBridge(mode);
  };

  // Cleanup any created Blob URLs when unmounting completely
  useEffect(() => {
    return () => {
      blobUrlCacheRef.current.forEach((url) => {
        try {
          URL.revokeObjectURL(url);
        } catch {
          // ignore
        }
      });
      blobUrlCacheRef.current.clear();
    };
  }, []);

  // Register primary <audio> element for iOS/Android gesture unlock
  useEffect(() => {
    registerPrimaryAudioElement(deckARef.current);
    return () => {
      registerPrimaryAudioElement(null);
    };
  }, []);

  const ensureDeckAttachedForWebAudio = (el: HTMLAudioElement | null, gain = 1) => {
    if (!el) return;
    sharedAudioEngine.attachDeck(el, gain);
    sharedAudioEngine.applySettings(audioSettingsRef.current);
    sharedAudioEngine.setMasterVolume(volumeRef.current, isMutedRef.current);
    sharedAudioEngine.resume();
  };

  // Resolves a fresh playable URL for any track: Offline IndexedDB blob -> Backend /api/audio -> Client mirrors
  const resolveNativeStreamForTrack = async (
    track: Track,
    probeTimeoutMs = 4200
  ): Promise<CachedStreamEntry | null> => {
    if (!track || !track.youtubeId) return null;

    // 1. Offline IndexedDB storage (instant, works offline)
    try {
      const offlineRec = await getOfflineTrackRecord(track.youtubeId);
      if (offlineRec?.audioBlob && offlineRec.audioBlob.size > 1024) {
        let blobUrl = blobUrlCacheRef.current.get(track.youtubeId);
        if (!blobUrl) {
          blobUrl = URL.createObjectURL(offlineRec.audioBlob);
          blobUrlCacheRef.current.set(track.youtubeId, blobUrl);
        }
        return { url: blobUrl, signedAtMs: Date.now(), isBlob: true };
      }
    } catch {
      // Proceed to online streaming if IndexedDB unavailable
    }

    // Skip network probes when offline
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return null;
    }

    // 2. Signed backend /api/audio probe
    try {
      const hintParams: Record<string, string> = {};
      if (track.title) hintParams.title = track.title.slice(0, 120);
      if (track.artist) hintParams.artist = track.artist.slice(0, 80);
      if (track.durationSeconds && track.durationSeconds > 0) {
        hintParams.dur = String(Math.round(track.durationSeconds));
      }
      const probeQuery = new URLSearchParams({
        v: track.youtubeId,
        probe: '1',
        ...hintParams,
      });
      const sigHeaders = await createSignedHeaders('/api/audio', track.youtubeId);
      const probeRes = await fetch(
        `/api/audio?${probeQuery.toString()}`,
        {
          headers: sigHeaders,
          signal: AbortSignal.timeout(Math.max(probeTimeoutMs, 6500)),
        }
      );
      if (probeRes.ok) {
        const probeData = await probeRes.json();
        if (probeData?.available) {
          const isFallback = Boolean(probeData.fallbackSource);
          const signedUrl = await buildSignedAudioUrl(track.youtubeId, Date.now(), hintParams);
          return { url: signedUrl, signedAtMs: Date.now(), isBlob: false, isFallback };
        }
      }
    } catch {
      // ignore probe timeout/error
    }

    // 3. Client Piped/Invidious mirror fallback
    const refEl = deckARef.current;
    const canPlay = refEl
      ? (mime: string) => {
          try {
            return Boolean(refEl.canPlayType(mime));
          } catch {
            return true;
          }
        }
      : undefined;

    const mirror = await resolveClientMirrorAudio(track.youtubeId, canPlay);
    if (mirror?.url) {
      return { url: mirror.url, signedAtMs: Date.now(), isBlob: false };
    }
    return null;
  };

  // Pre-fetch next track stream and pre-warm standby deck cleanly in background
  const prefetchNextTrackStream = async (targetTrack: Track) => {
    if (!targetTrack || !targetTrack.youtubeId) return;
    try {
      const existing = resolvedStreamCacheRef.current.get(targetTrack.youtubeId);
      let resolved = existing;
      if (
        !resolved ||
        (resolved.url.startsWith('/api/audio') && !isSignatureFresh(resolved.signedAtMs))
      ) {
        const fresh = await resolveNativeStreamForTrack(targetTrack, 2200);
        if (!fresh) return;
        resolved = fresh;
        resolvedStreamCacheRef.current.set(targetTrack.youtubeId, fresh);
      }

      if (resolved.isFallback) return;

      // If still pointing to same next track and eligible for Web Audio, warm standby deck!
      if (
        isMountedRef.current &&
        engineModeRef.current === 'native_audio' &&
        nextTrackRef.current?.youtubeId === targetTrack.youtubeId &&
        canRouteThroughWebAudio(resolved.url, window.location.origin)
      ) {
        const playbackUrl =
          resolved.url.startsWith('/api/audio') && !isSignatureFresh(resolved.signedAtMs)
            ? await buildSignedAudioUrl(targetTrack.youtubeId)
            : resolved.url;

        if (
          !isMountedRef.current ||
          engineModeRef.current !== 'native_audio' ||
          crossfadeRef.current ||
          isStartingCrossfadeRef.current ||
          nextTrackRef.current?.youtubeId !== targetTrack.youtubeId
        ) {
          return;
        }

        const standbyIdx: 0 | 1 = activeDeckIdxRef.current === 0 ? 1 : 0;
        const standbyEl = getDeckEl(standbyIdx);
        if (standbyEl && standbyEl !== getActiveNativeAudioEl()) {
          pauseNativeAudioEl(standbyEl, false);
          ensureDeckAttachedForWebAudio(standbyEl, 0);
          setDeckOutputLevel(standbyEl, 0);
          standbyEl.preload = 'auto';
          deckTrackIdRef.current.set(standbyEl, targetTrack.youtubeId);
          standbyEl.src = playbackUrl;
          standbyEl.load();
          preparedDeckRef.current = {
            youtubeId: targetTrack.youtubeId,
            deckIndex: standbyIdx,
            url: playbackUrl,
          };
        }
      }
    } catch {
      // Background prefetch failures are always silent
    }
  };

  // Update MediaSession metadata & lock-screen action handlers
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    const ms = navigator.mediaSession;

    if (currentTrack && typeof MediaMetadata !== 'undefined') {
      try {
        ms.metadata = new MediaMetadata(buildMediaMetadataInit(currentTrack));
      } catch {
        // ignore unsupported browser metadata fields
      }
    } else {
      ms.metadata = null;
    }

    const safeAction = (action: MediaSessionAction, handler: MediaSessionActionHandler | null) => {
      try {
        ms.setActionHandler(action, handler);
      } catch {
        // ignore unsupported actions on older browsers
      }
    };

    safeAction('play', () => {
      if (!isPlayingRef.current) {
        onPlayPauseRef.current?.();
      }
      const activeNative = getActiveNativeAudioEl();
      const activeTrackId = currentTrackRef.current?.youtubeId;
      if (engineModeRef.current === 'native_audio' && activeNative) {
        silenceYouTubePlayer();
        if (!crossfadeRef.current) stopAllNativeAudio(activeNative, false);
        if (activeTrackId && deckTrackIdRef.current.get(activeNative) === activeTrackId) {
          sharedAudioEngine.resume();
          activeNative.play().catch(() => {});
        }
      } else if (playerRef.current && activeTrackId && loadedYtVideoIdRef.current === activeTrackId) {
        stopAllNativeAudio(null, false);
        restoreYouTubePlayerVolume();
        try {
          playerRef.current.playVideo();
        } catch {
          // ignore
        }
      }
    });

    safeAction('pause', () => {
      if (isPlayingRef.current) {
        onPlayPauseRef.current?.();
      }
    });

    safeAction('previoustrack', () => onPreviousRef.current?.());
    safeAction('nexttrack', () => onNextRef.current?.());

    safeAction('seekto', (details) => {
      if (typeof details.seekTime === 'number') {
        onSeekRef.current?.(Math.max(0, details.seekTime));
      }
    });

    safeAction('seekbackward', (details) => {
      const offset = details.seekOffset || 10;
      const activeNative = getActiveNativeAudioEl();
      const cur =
        engineModeRef.current === 'native_audio' && activeNative
          ? activeNative.currentTime || 0
          : playerRef.current?.getCurrentTime?.() || 0;
      onSeekRef.current?.(Math.max(0, cur - offset));
    });

    safeAction('seekforward', (details) => {
      const offset = details.seekOffset || 10;
      const activeNative = getActiveNativeAudioEl();
      const cur =
        engineModeRef.current === 'native_audio' && activeNative
          ? activeNative.currentTime || 0
          : playerRef.current?.getCurrentTime?.() || 0;
      onSeekRef.current?.(cur + offset);
    });
  }, [currentTrack]);

  // Listen to native Android MediaStyle notification buttons & lockscreen seekbar
  useEffect(() => {
    const win = window as unknown as {
      __spotitubeMediaControl?: (cmd: string) => void;
    };
    win.__spotitubeMediaControl = (rawCmd: string) => {
      const parsed = parseMediaBridgeCommand(rawCmd);
      if (!parsed) return;

      if (parsed.type === 'play') {
        if (!isPlayingRef.current) {
          onPlayPauseRef.current?.();
        }
        const activeNative = getActiveNativeAudioEl();
        const activeTrackId = currentTrackRef.current?.youtubeId;
        if (engineModeRef.current === 'native_audio' && activeNative) {
          silenceYouTubePlayer();
          if (!crossfadeRef.current) stopAllNativeAudio(activeNative, false);
          if (activeTrackId && deckTrackIdRef.current.get(activeNative) === activeTrackId) {
            sharedAudioEngine.resume();
            activeNative.play().catch(() => {});
          }
        } else if (playerRef.current && activeTrackId && loadedYtVideoIdRef.current === activeTrackId) {
          stopAllNativeAudio(null, false);
          restoreYouTubePlayerVolume();
          try {
            playerRef.current.playVideo();
          } catch {
            // ignore
          }
        }
      } else if (parsed.type === 'pause' || parsed.type === 'stop') {
        if (isPlayingRef.current) {
          onPlayPauseRef.current?.();
        }
      } else if (parsed.type === 'toggle') {
        onPlayPauseRef.current?.();
      } else if (parsed.type === 'next') {
        onNextRef.current?.();
      } else if (parsed.type === 'previous') {
        onPreviousRef.current?.();
      } else if (parsed.type === 'seek') {
        onSeekRef.current?.(parsed.seconds);
      }
    };
    return () => {
      delete win.__spotitubeMediaControl;
    };
  }, []);

  // Sync MediaSession playbackState, silent WAV + Web Audio keep-alive, and background notification
  useEffect(() => {
    if (typeof navigator !== 'undefined' && 'mediaSession' in navigator) {
      try {
        navigator.mediaSession.playbackState = currentTrack
          ? isPlaying
            ? 'playing'
            : 'paused'
          : 'none';
      } catch {
        // ignore
      }
    }

    // Only run silent keep-alive when playing via YouTube IFrame (native <audio> keeps session alive itself)
    const needsKeepAlive = Boolean(currentTrack && isPlaying && engineMode === 'youtube_iframe');
    setAudioKeepAlivePlaying(needsKeepAlive);

    if (needsKeepAlive) {
      try {
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (AudioCtx) {
          if (!keepAliveCtxRef.current || keepAliveCtxRef.current.state === 'closed') {
            const ctx = new AudioCtx();
            const osc = ctx.createOscillator();
            const gain = ctx.createGain();
            osc.frequency.value = 20;
            gain.gain.value = 0.0001;
            osc.connect(gain);
            gain.connect(ctx.destination);
            osc.start();
            keepAliveCtxRef.current = ctx;
            keepAliveOscRef.current = osc;
          } else if (keepAliveCtxRef.current.state === 'suspended') {
            keepAliveCtxRef.current.resume().catch(() => {});
          }
        }
      } catch {
        // ignore Web Audio autoplay restrictions
      }
    } else if (keepAliveCtxRef.current && keepAliveCtxRef.current.state === 'running') {
      keepAliveCtxRef.current.suspend().catch(() => {});
    }

    if (currentTrack && isPlaying && typeof document !== 'undefined' && document.hidden) {
      void showBackgroundNowPlayingNotification(currentTrack, true);
    } else if (!isPlaying || !currentTrack) {
      void clearBackgroundNowPlayingNotification();
    }

    try {
      const bridge = (window as unknown as {
        SpotiTubeAndroid?: {
          updateMediaState?: (
            hasTrack: boolean,
            playing: boolean,
            title: string,
            artist: string,
            artworkUrl: string,
            durationMs: number,
            positionMs: number
          ) => void;
          setPlayingState?: (playing: boolean, title: string, artist: string) => void;
        };
      }).SpotiTubeAndroid;

      const activeNative = getActiveNativeAudioEl();
      const curPosSec =
        engineModeRef.current === 'native_audio' && activeNative
          ? activeNative.currentTime || 0
          : playerRef.current?.getCurrentTime?.() || 0;
      const trackDurSec = currentTrack?.durationSeconds || 0;
      const artworkUrl =
        currentTrack?.thumbnail ||
        (currentTrack?.youtubeId ? `https://i.ytimg.com/vi/${currentTrack.youtubeId}/hqdefault.jpg` : '');

      if (bridge?.updateMediaState) {
        bridge.updateMediaState(
          Boolean(currentTrack),
          Boolean(currentTrack && isPlaying),
          currentTrack?.title || 'Kiddwave',
          currentTrack?.artist || 'Global Soundstage',
          artworkUrl,
          Math.max(0, Math.round(trackDurSec * 1000)),
          Math.max(0, Math.round(curPosSec * 1000))
        );
      } else {
        bridge?.setPlayingState?.(
          Boolean(currentTrack && isPlaying),
          currentTrack?.title || 'Kiddwave',
          currentTrack?.artist || 'Global Soundstage'
        );
      }
    } catch {
      // ignore outside native Android wrapper
    }
  }, [currentTrack, isPlaying, engineMode]);

  // Single guarded YT.Player factory (prevents duplicate hidden iframes from stale ready closures)
  const ensureYouTubePlayerInstance = () => {
    if (!isMountedRef.current || playerRef.current || isCreatingRef.current) return;
    isCreatingRef.current = true;

    loadYouTubeIFrameAPI()
      .then(() => {
        if (!isMountedRef.current || playerRef.current || !window.YT || !window.YT.Player) {
          isCreatingRef.current = false;
          return;
        }

        new window.YT.Player('spotitube-iframe-anchor', {
          height: '100%',
          width: '100%',
          playerVars: {
            autoplay: 0,
            controls: 1,
            modestbranding: 1,
            rel: 0,
            playsinline: 1,
            enablejsapi: 1,
            origin: window.location.origin,
          },
          events: {
            onReady: (event) => {
              if (!isMountedRef.current || (playerRef.current && playerRef.current !== event.target)) {
                silenceYouTubePlayer(event.target);
                try {
                  event.target.destroy?.();
                } catch {
                  // ignore
                }
                isCreatingRef.current = false;
                return;
              }

              playerRef.current = event.target;
              isCreatingRef.current = false;
              isPlayerReadyRef.current = true;
              setIsPlayerReady(true);

              try {
                const iframeEl = event.target.getIframe?.();
                if (iframeEl) {
                  iframeEl.setAttribute('allow', 'autoplay; encrypted-media; picture-in-picture');
                  iframeEl.setAttribute('tabindex', '-1');
                  iframeEl.style.pointerEvents = 'none';
                }
              } catch {
                // ignore
              }

              const active = currentTrackRef.current;
              if (engineModeRef.current !== 'youtube_iframe' || !active) {
                silenceYouTubePlayer(event.target);
                return;
              }

              restoreYouTubePlayerVolume();
              const startSec = pendingYtStartSecondsRef.current;
              pendingYtStartSecondsRef.current = 0;

              loadedYtVideoIdRef.current = active.youtubeId;
              if (isPlayingRef.current) {
                stopAllNativeAudio(null, false);
                event.target.loadVideoById(active.youtubeId, startSec);
              } else {
                event.target.cueVideoById(active.youtubeId, startSec);
              }
            },
            onStateChange: (event) => {
              if (!isMountedRef.current || (playerRef.current && event.target !== playerRef.current)) {
                silenceYouTubePlayer(event.target);
                return;
              }

              const state = event.data;
              if (engineModeRef.current !== 'youtube_iframe') {
                if (state === 1 || state === 3 || state === -1) {
                  silenceYouTubePlayer(event.target);
                }
                return;
              }

              if (pendingHandoffElRef.current) {
                if (state === 1) {
                  try {
                    event.target.mute();
                    event.target.pauseVideo();
                  } catch {
                    // ignore
                  }
                }
                return;
              }

              if (!isPlayingRef.current && state === 1) {
                try {
                  lastInternalYtPauseAtRef.current = Date.now();
                  event.target.pauseVideo();
                } catch {
                  // ignore
                }
                return;
              }

              if (state === 1) {
                stopAllNativeAudio(null, false);
                onPlayerStateChangeRef.current('playing');
              } else if (state === 2) {
                if (Date.now() - lastInternalYtPauseAtRef.current < 400) {
                  return;
                }
                const hiddenElapsedMs =
                  lastHiddenAtRef.current > 0 ? Date.now() - lastHiddenAtRef.current : -1;
                if (
                  shouldPreserveIntentOnVisibilityPause({
                    isDocumentHidden: document.hidden,
                    userIntendedPlay: isPlayingRef.current,
                    msSinceHidden: hiddenElapsedMs,
                  })
                ) {
                  clearYtResumeTimers();
                  for (const delayMs of [120, 400, 900, 1600]) {
                    const tid = window.setTimeout(() => {
                      if (
                        isMountedRef.current &&
                        engineModeRef.current === 'youtube_iframe' &&
                        isPlayingRef.current &&
                        !pendingHandoffElRef.current
                      ) {
                        try {
                          playerRef.current?.playVideo();
                        } catch {
                          // ignore
                        }
                      }
                    }, delayMs);
                    ytResumeTimersRef.current.push(tid);
                  }
                  return;
                }
                onPlayerStateChangeRef.current('paused');
              } else if (state === 0) {
                onPlayerStateChangeRef.current('ended');
              } else if (state === 3) {
                onPlayerStateChangeRef.current('buffering');
              }
            },
            onError: (err) => {
              if (!isMountedRef.current || engineModeRef.current !== 'youtube_iframe') return;
              console.warn('YouTube IFrame player error code:', err.data);
              if (currentTrackRef.current && onTrackErrorRef.current) {
                onTrackErrorRef.current(currentTrackRef.current, err.data);
              }
            },
          },
        });
      })
      .catch(() => {
        isCreatingRef.current = false;
      });
  };

  // Pre-warm YouTube IFrame API + run precision 80ms progress, pre-fetch, crossfade, and exclusivity watchdog loop
  useEffect(() => {
    isMountedRef.current = true;
    ensureYouTubePlayerInstance();

    const handleVisibilityChange = () => {
      if (document.hidden) {
        lastHiddenAtRef.current = Date.now();
        if (isPlayingRef.current && currentTrackRef.current) {
          void showBackgroundNowPlayingNotification(currentTrackRef.current, true);
        }
        return;
      }

      void clearBackgroundNowPlayingNotification();

      const activeNative = getActiveNativeAudioEl();
      const activeTrackId = currentTrackRef.current?.youtubeId;
      if (isPlayingRef.current && activeTrackId) {
        if (engineModeRef.current === 'native_audio' && activeNative) {
          silenceYouTubePlayer();
          if (!crossfadeRef.current) stopAllNativeAudio(activeNative, false);
          if (activeNative.paused && activeNative.src && deckTrackIdRef.current.get(activeNative) === activeTrackId) {
            sharedAudioEngine.resume();
            activeNative.play().catch(() => {});
          }
        } else if (
          playerRef.current &&
          isPlayerReadyRef.current &&
          !pendingHandoffElRef.current &&
          loadedYtVideoIdRef.current === activeTrackId
        ) {
          stopAllNativeAudio(null, false);
          restoreYouTubePlayerVolume();
          try {
            const st = playerRef.current.getPlayerState();
            if (st !== 1 && st !== 3) {
              playerRef.current.playVideo();
            }
          } catch {
            // ignore
          }
        }
      }
    };

    const handleWindowBlur = () => {
      requestAnimationFrame(() => {
        const active = document.activeElement;
        if (active && active.tagName === 'IFRAME' && active.id === 'spotitube-iframe-anchor') {
          try {
            (active as HTMLElement).blur();
            window.focus();
          } catch {
            // ignore
          }
        }
      });
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('blur', handleWindowBlur);

    const timer = setInterval(() => {
      let cur = 0;
      let dur = 0;
      const activeNative = getActiveNativeAudioEl();

      if (engineModeRef.current === 'native_audio' && activeNative) {
        cur = activeNative.currentTime || 0;
        dur = Number.isFinite(activeNative.duration)
          ? activeNative.duration
          : currentTrackRef.current?.durationSeconds || 0;
      } else {
        const p = playerRef.current;
        if (p && typeof p.getCurrentTime === 'function') {
          try {
            cur = p.getCurrentTime() || 0;
            dur = p.getDuration() || 0;
          } catch {
            // ignore transient ticks
          }
        }
      }

      // Single-source audio watchdog: ensure only the authorized engine/deck can produce audio
      for (const el of getAllNativeAudioEls()) {
        if (!el.paused && !isNativeElAuthorizedToPlay(el)) {
          pauseNativeAudioEl(el, false);
        }
      }
      if (playerRef.current && isPlayerReadyRef.current) {
        try {
          const ytState = playerRef.current.getPlayerState?.();
          if (engineModeRef.current !== 'youtube_iframe') {
            if (ytState === 1 || ytState === 3) {
              silenceYouTubePlayer();
            }
          } else if (!isPlayingRef.current && ytState === 1) {
            playerRef.current.pauseVideo();
          }
        } catch {
          // ignore transient ticks
        }
      }

      // Active crossfade gain envelope progression
      if (crossfadeRef.current && isPlayingRef.current) {
        const cf = crossfadeRef.current;
        const elapsed = Date.now() - cf.startedAtMs;
        const progress01 = Math.min(1, Math.max(0, elapsed / cf.durationMs));
        const { outgoingGain, incomingGain } = computeCrossfadeGains(progress01);
        setDeckOutputLevel(cf.fromEl, outgoingGain);
        setDeckOutputLevel(cf.toEl, incomingGain);

        if (progress01 >= 1) {
          pauseNativeAudioEl(cf.fromEl, true);
          setDeckOutputLevel(cf.toEl, 1);
          crossfadeRef.current = null;
        }
      }

      if (cur > 0 || dur > 0) {
        onTimeUpdateRef.current(cur, dur);

        // Automatic leading digital silence onset detection for same-origin / Web Audio tracks
        const activeId = currentTrackRef.current?.youtubeId;
        if (
          activeId &&
          isPlayingRef.current &&
          engineModeRef.current === 'native_audio' &&
          !isBypassActiveRef.current
        ) {
          const tracker = onsetTrackerRef.current;
          if (tracker.trackId !== activeId) {
            onsetTrackerRef.current = {
              trackId: activeId,
              sawEarlySilence: false,
              resolved: false,
            };
          } else if (!tracker.resolved) {
            if (cur > 20) {
              tracker.resolved = true;
            } else {
              const rms = sharedAudioEngine.getOutputRms();
              if (rms !== null) {
                if (cur < 0.7 && rms < 0.0018) {
                  tracker.sawEarlySilence = true;
                } else if (rms >= 0.003) {
                  tracker.resolved = true;
                  const detectedSilence =
                    tracker.sawEarlySilence && cur >= 0.45 ? Math.round(cur * 100) / 100 : 0;
                  onLeadingSilenceDetectedRef.current?.(activeId, detectedSilence);
                }
              }
            }
          }
        }

        // 1. Background Next-Track Pre-fetch at 75% or <=20s remaining
        const candidateNext = nextTrackRef.current;
        if (
          isPlayingRef.current &&
          shouldPrefetchNextTrack({
            currentTime: cur,
            duration: dur,
            nextTrackId: candidateNext?.youtubeId || null,
            alreadyPrefetchedId: prefetchedForIdRef.current,
            repeatMode: repeatModeRef.current,
          }) &&
          candidateNext
        ) {
          prefetchedForIdRef.current = candidateNext.youtubeId;
          void prefetchNextTrackStream(candidateNext);
        }

        // 2. Smooth Crossfade transition when remaining <= crossfadeSeconds
        const prepared = preparedDeckRef.current;
        const cfSec = audioSettingsRef.current.crossfadeSeconds;
        if (
          !crossfadeRef.current &&
          !isStartingCrossfadeRef.current &&
          !isBypassActiveRef.current &&
          isPlayingRef.current &&
          candidateNext &&
          prepared &&
          prepared.youtubeId === candidateNext.youtubeId &&
          shouldTriggerCrossfade({
            currentTime: cur,
            duration: dur,
            crossfadeSeconds: cfSec,
            hasPreparedNextTrack: true,
            engineMode: engineModeRef.current,
            repeatMode: repeatModeRef.current,
          })
        ) {
          const fromIdx = activeDeckIdxRef.current;
          const toIdx = prepared.deckIndex;
          const fromEl = getDeckEl(fromIdx);
          const toEl = getDeckEl(toIdx);
          const cfSeq = activeProbeSeqRef.current;
          if (fromEl && toEl && fromEl !== toEl && toEl.src) {
            isStartingCrossfadeRef.current = true;
            preparedDeckRef.current = null;
            pendingHandoffElRef.current = toEl;

            ensureDeckAttachedForWebAudio(toEl, 0);
            setDeckOutputLevel(toEl, 0);
            toEl.currentTime = 0;
            toEl
              .play()
              .then(() => {
                isStartingCrossfadeRef.current = false;
                if (pendingHandoffElRef.current === toEl) {
                  pendingHandoffElRef.current = null;
                }
                if (
                  !isMountedRef.current ||
                  !isPlayingRef.current ||
                  activeProbeSeqRef.current !== cfSeq ||
                  engineModeRef.current !== 'native_audio'
                ) {
                  pauseNativeAudioEl(toEl, false);
                  return;
                }
                skipNextTrackLoadIdRef.current = candidateNext.youtubeId;
                activeDeckIdxRef.current = toIdx;
                crossfadeRef.current = {
                  fromEl,
                  toEl,
                  durationMs: cfSec * 1000,
                  startedAtMs: Date.now(),
                };
                onCrossfadeNextRef.current?.();
              })
              .catch(() => {
                isStartingCrossfadeRef.current = false;
                if (pendingHandoffElRef.current === toEl) {
                  pendingHandoffElRef.current = null;
                }
                skipNextTrackLoadIdRef.current = null;
                pauseNativeAudioEl(toEl, false);
                setDeckOutputLevel(fromEl, 1);
              });
          }
        }

        // 3. Periodic MediaSession & Android lockscreen position sync
        const now = Date.now();
        if (now - lastPositionUpdateRef.current > 1000 && dur > 0) {
          lastPositionUpdateRef.current = now;
          const clampedSec = Math.min(cur, dur);
          if (
            typeof navigator !== 'undefined' &&
            'mediaSession' in navigator &&
            typeof navigator.mediaSession.setPositionState === 'function'
          ) {
            try {
              navigator.mediaSession.setPositionState({
                duration: dur,
                playbackRate: isPlayingRef.current ? 1 : 0,
                position: clampedSec,
              });
            } catch {
              // ignore
            }
          }
          try {
            const win = window as unknown as {
              SpotiTubeAndroid?: {
                updatePlaybackPosition?: (durationMs: number, positionMs: number, playing: boolean) => void;
              };
            };
            win.SpotiTubeAndroid?.updatePlaybackPosition?.(
              Math.max(0, Math.round(dur * 1000)),
              Math.max(0, Math.round(clampedSec * 1000)),
              isPlayingRef.current
            );
          } catch {
            // ignore outside Android wrapper
          }
        }
      }
    }, 80);

    return () => {
      isMountedRef.current = false;
      clearInterval(timer);
      clearPendingHandoff();
      clearYtResumeTimers();
      cancelCrossfade(true);
      stopAllNativeAudio(null, true);
      silenceYouTubePlayer();
      try {
        playerRef.current?.destroy?.();
      } catch {
        // ignore
      }
      playerRef.current = null;
      isPlayerReadyRef.current = false;
      isCreatingRef.current = false;
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('blur', handleWindowBlur);
      setAudioKeepAlivePlaying(false);
      try {
        keepAliveOscRef.current?.stop();
      } catch {
        // ignore
      }
      if (keepAliveCtxRef.current && keepAliveCtxRef.current.state !== 'closed') {
        keepAliveCtxRef.current.close().catch(() => {});
      }
      keepAliveOscRef.current = null;
      keepAliveCtxRef.current = null;
      void clearBackgroundNowPlayingNotification();
    };
  }, []);

  const startOrLoadYouTubeIFrame = (track: Track, startSeconds = 0) => {
    clearPendingHandoff();
    cancelCrossfade(true);
    stopAllNativeAudio(null, false);
    setActiveEngine('youtube_iframe');

    if (playerRef.current && isPlayerReadyRef.current) {
      restoreYouTubePlayerVolume();
      loadedYtVideoIdRef.current = track.youtubeId;
      try {
        if (isPlayingRef.current) {
          playerRef.current.loadVideoById(track.youtubeId, startSeconds);
        } else {
          playerRef.current.cueVideoById(track.youtubeId, startSeconds);
        }
      } catch (e) {
        console.warn('Error loading video by ID:', e);
      }
      return;
    }

    pendingYtStartSecondsRef.current = startSeconds;
    ensureYouTubePlayerInstance();
  };

  // Play native URL either through Web Audio mastering deck (same-origin/blob) or clean bypass deck (external mirror)
  const playNativeUrl = async (
    track: Track,
    url: string,
    startSeconds = 0,
    preferredDeckIdx?: 0 | 1,
    expectedSeq?: number
  ): Promise<boolean> => {
    const seq = expectedSeq ?? activeProbeSeqRef.current;
    const useWebAudio = canRouteThroughWebAudio(url, window.location.origin);

    clearPendingHandoff();
    cancelCrossfade(true);

    if (useWebAudio) {
      const targetIdx = preferredDeckIdx ?? activeDeckIdxRef.current;
      const el = getDeckEl(targetIdx);
      if (!el) return false;

      stopAllNativeAudio(el, false);
      isBypassActiveRef.current = false;
      activeDeckIdxRef.current = targetIdx;
      setActiveEngine('native_audio');
      silenceYouTubePlayer();

      ensureDeckAttachedForWebAudio(el, 1);

      deckTrackIdRef.current.set(el, track.youtubeId);
      if (el.src !== url && !el.src.endsWith(url)) {
        el.preload = 'auto';
        el.src = url;
      }
      if (startSeconds > 0.4) {
        try {
          el.currentTime = startSeconds;
        } catch {
          // ignore
        }
      }
      setDeckOutputLevel(el, 1);

      if (isPlayingRef.current) {
        sharedAudioEngine.resume();
        await el.play();
        if (
          !isMountedRef.current ||
          seq !== activeProbeSeqRef.current ||
          !isPlayingRef.current ||
          currentTrackRef.current?.youtubeId !== track.youtubeId ||
          engineModeRef.current !== 'native_audio' ||
          getActiveNativeAudioEl() !== el
        ) {
          pauseNativeAudioEl(el, false);
          return false;
        }
        stopAllNativeAudio(el, false);
        silenceYouTubePlayer();
      }
      return true;
    }

    // External CORS-restricted third-party mirror -> use un-tainted bypass <audio>
    const bypass = bypassAudioRef.current;
    if (!bypass) return false;

    stopAllNativeAudio(bypass, false);
    isBypassActiveRef.current = true;
    setActiveEngine('native_audio');
    silenceYouTubePlayer();

    bypass.preload = 'auto';
    deckTrackIdRef.current.set(bypass, track.youtubeId);
    bypass.src = url;
    if (startSeconds > 0.4) {
      try {
        bypass.currentTime = startSeconds;
      } catch {
        // ignore
      }
    }
    setDeckOutputLevel(bypass, 1);

    if (isPlayingRef.current) {
      await bypass.play();
      if (
        !isMountedRef.current ||
        seq !== activeProbeSeqRef.current ||
        !isPlayingRef.current ||
        currentTrackRef.current?.youtubeId !== track.youtubeId ||
        engineModeRef.current !== 'native_audio' ||
        getActiveNativeAudioEl() !== bypass
      ) {
        pauseNativeAudioEl(bypass, false);
        return false;
      }
      stopAllNativeAudio(bypass, false);
      silenceYouTubePlayer();
    }
    return true;
  };

  // Track change lifecycle: Offline IndexedDB -> Pre-fetched gapless deck -> Instant IFrame + background native upgrade
  useEffect(() => {
    if (!currentTrack) {
      activeProbeSeqRef.current += 1;
      clearPendingHandoff();
      cancelCrossfade(true);
      stopAllNativeAudio(null, false);
      silenceYouTubePlayer();
      return;
    }

    // Clear prefetch & onset detection state for newly playing track
    prefetchedForIdRef.current = null;
    onsetTrackerRef.current = {
      trackId: currentTrack.youtubeId,
      sawEarlySilence: false,
      resolved: false,
    };

    // If this track was just started cleanly via crossfade, preserve its active crossfading deck!
    if (skipNextTrackLoadIdRef.current === currentTrack.youtubeId) {
      skipNextTrackLoadIdRef.current = null;
      silenceYouTubePlayer();
      return;
    }

    const seq = ++activeProbeSeqRef.current;

    // Cancel any in-progress handoff/crossfade and silence every audio source before switching
    clearPendingHandoff();
    cancelCrossfade(true);
    const preparedEl =
      preparedDeckRef.current?.youtubeId === currentTrack.youtubeId
        ? getDeckEl(preparedDeckRef.current.deckIndex)
        : null;
    stopAllNativeAudio(preparedEl, true);
    silenceYouTubePlayer();

    let cancelled = false;
    const isStale = () =>
      cancelled ||
      !isMountedRef.current ||
      seq !== activeProbeSeqRef.current ||
      currentTrackRef.current?.youtubeId !== currentTrack.youtubeId;

    // Fast path 1: Already warmed & prepared on standby deck!
    const prepared = preparedDeckRef.current;
    if (prepared && prepared.youtubeId === currentTrack.youtubeId) {
      preparedDeckRef.current = null;
      const targetDeck = getDeckEl(prepared.deckIndex);
      if (targetDeck) {
        (async () => {
          const cached = resolvedStreamCacheRef.current.get(currentTrack.youtubeId);
          let finalUrl = prepared.url;
          if (cached?.url.startsWith('/api/audio') && !isSignatureFresh(cached.signedAtMs)) {
            finalUrl = await buildSignedAudioUrl(currentTrack.youtubeId);
            resolvedStreamCacheRef.current.set(currentTrack.youtubeId, {
              url: finalUrl,
              signedAtMs: Date.now(),
              isFallback: cached.isFallback,
            });
          }
          if (isStale()) return;
          try {
            await playNativeUrl(currentTrack, finalUrl, 0, prepared.deckIndex, seq);
          } catch {
            if (!isStale()) {
              startOrLoadYouTubeIFrame(currentTrack, 0);
            }
          }
        })();
        return () => {
          cancelled = true;
          clearPendingHandoff();
        };
      }
    }

    // Fast path 2: Cached stream URL from earlier prefetch or previous play
    const cachedStream = resolvedStreamCacheRef.current.get(currentTrack.youtubeId);
    if (cachedStream && !cachedStream.isFallback) {
      (async () => {
        const freshUrl =
          cachedStream.url.startsWith('/api/audio') && !isSignatureFresh(cachedStream.signedAtMs)
            ? await buildSignedAudioUrl(currentTrack.youtubeId)
            : cachedStream.url;
        if (freshUrl !== cachedStream.url) {
          resolvedStreamCacheRef.current.set(currentTrack.youtubeId, {
            url: freshUrl,
            signedAtMs: Date.now(),
            isBlob: cachedStream.isBlob,
            isFallback: cachedStream.isFallback,
          });
        }
        if (isStale()) return;
        try {
          await playNativeUrl(currentTrack, freshUrl, 0, undefined, seq);
        } catch {
          if (!isStale()) {
            startOrLoadYouTubeIFrame(currentTrack, 0);
          }
        }
      })();
      return () => {
        cancelled = true;
        clearPendingHandoff();
      };
    }

    // Fast path 3: Check IndexedDB offline storage before touching YouTube IFrame
    (async () => {
      const offlineRec = await getOfflineTrackRecord(currentTrack.youtubeId);
      if (isStale()) return;

      if (offlineRec?.audioBlob && offlineRec.audioBlob.size > 1024) {
        let blobUrl = blobUrlCacheRef.current.get(currentTrack.youtubeId);
        if (!blobUrl) {
          blobUrl = URL.createObjectURL(offlineRec.audioBlob);
          blobUrlCacheRef.current.set(currentTrack.youtubeId, blobUrl);
        }
        resolvedStreamCacheRef.current.set(currentTrack.youtubeId, {
          url: blobUrl,
          signedAtMs: Date.now(),
          isBlob: true,
          isFallback: false,
        });
        try {
          await playNativeUrl(currentTrack, blobUrl, 0, undefined, seq);
          return;
        } catch {
          if (isStale()) return;
          // Fall through if local blob decoding fails
        }
      }

      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        return;
      }

      // Start immediately via pre-warmed YouTube IFrame at 0ms while probing exact native stream in background
      startOrLoadYouTubeIFrame(currentTrack, 0);

      const resolved = await resolveNativeStreamForTrack(currentTrack, 4200);
      if (isStale() || !resolved || resolved.isFallback) {
        // Keep exact YouTube IFrame playing rather than cutting over mid-song to a fuzzy SoundCloud/Audius fallback
        return;
      }

      resolvedStreamCacheRef.current.set(currentTrack.youtubeId, resolved);

      const useWebAudio = canRouteThroughWebAudio(resolved.url, window.location.origin);
      const targetEl = useWebAudio ? getDeckEl(activeDeckIdxRef.current) : bypassAudioRef.current;
      if (!targetEl) return;

      clearPendingHandoff();
      pauseNativeAudioEl(targetEl, false);
      if (useWebAudio) {
        ensureDeckAttachedForWebAudio(targetEl, 1);
      }
      targetEl.preload = 'auto';
      deckTrackIdRef.current.set(targetEl, currentTrack.youtubeId);
      targetEl.src = resolved.url;

      const onCanPlayHandoff = () => {
        targetEl.removeEventListener('canplay', onCanPlayHandoff);
        if (pendingHandoffCleanupRef.current === cleanupListener) {
          pendingHandoffCleanupRef.current = null;
        }
        if (isStale() || !isPlayingRef.current || engineModeRef.current !== 'youtube_iframe') {
          pauseNativeAudioEl(targetEl, false);
          return;
        }

        const resumePos = playerRef.current?.getCurrentTime?.() || 0;
        // Mark handoff pending before pausing YouTube so onStateChange(2) does not flip isPlaying to false
        pendingHandoffElRef.current = targetEl;
        clearYtResumeTimers();
        lastInternalYtPauseAtRef.current = Date.now();
        try {
          playerRef.current?.mute?.();
          playerRef.current?.pauseVideo?.();
        } catch {
          // ignore
        }

        stopAllNativeAudio(targetEl, false);
        try {
          if (resumePos > 0.4) targetEl.currentTime = resumePos;
        } catch {
          // ignore
        }
        setDeckOutputLevel(targetEl, 1);

        if (useWebAudio) sharedAudioEngine.resume();
        targetEl
          .play()
          .then(() => {
            if (pendingHandoffElRef.current === targetEl) {
              pendingHandoffElRef.current = null;
            }
            if (isStale() || !isPlayingRef.current) {
              pauseNativeAudioEl(targetEl, false);
              return;
            }
            isBypassActiveRef.current = !useWebAudio;
            setActiveEngine('native_audio');
            stopAllNativeAudio(targetEl, false);
            silenceYouTubePlayer();
          })
          .catch(() => {
            if (pendingHandoffElRef.current === targetEl) {
              pendingHandoffElRef.current = null;
            }
            pauseNativeAudioEl(targetEl, true);
            // Restore YouTube IFrame seamlessly if browser blocks native audio handoff
            if (!isStale() && isPlayingRef.current && engineModeRef.current === 'youtube_iframe') {
              restoreYouTubePlayerVolume();
              try {
                playerRef.current?.playVideo();
              } catch {
                // ignore
              }
            }
          });
      };

      const cleanupListener = () => {
        targetEl.removeEventListener('canplay', onCanPlayHandoff);
      };
      pendingHandoffCleanupRef.current = cleanupListener;
      targetEl.addEventListener('canplay', onCanPlayHandoff, { once: true });
    })();

    return () => {
      cancelled = true;
      clearPendingHandoff();
    };
  }, [currentTrack?.youtubeId]);

  // Sync Play / Pause State across active engine (always silencing inactive sources and using refs to avoid stale mode closures)
  useEffect(() => {
    if (!currentTrack) return;

    const mode = engineModeRef.current;
    const activeNative = getActiveNativeAudioEl();

    if (!isPlaying) {
      clearPendingHandoff();
      clearYtResumeTimers();
      cancelCrossfade(true);
      stopAllNativeAudio(null, false);
      if (playerRef.current && isPlayerReadyRef.current) {
        try {
          if (mode !== 'youtube_iframe') {
            silenceYouTubePlayer();
          } else {
            const state = playerRef.current.getPlayerState();
            if (state === 1 || state === 3) {
              lastInternalYtPauseAtRef.current = Date.now();
              playerRef.current.pauseVideo();
            }
          }
        } catch {
          // player might not be fully active yet
        }
      }
      return;
    }

    if (mode === 'native_audio' && activeNative) {
      silenceYouTubePlayer();
      if (!crossfadeRef.current) {
        stopAllNativeAudio(activeNative, false);
      }
      if (
        activeNative.paused &&
        activeNative.src &&
        deckTrackIdRef.current.get(activeNative) === currentTrack.youtubeId
      ) {
        if (!isBypassActiveRef.current) sharedAudioEngine.resume();
        activeNative.play().catch(() => {});
      }
      return;
    }

    stopAllNativeAudio(null, false);
    if (
      !playerRef.current ||
      !isPlayerReadyRef.current ||
      pendingHandoffElRef.current ||
      loadedYtVideoIdRef.current !== currentTrack.youtubeId
    ) {
      return;
    }
    restoreYouTubePlayerVolume();
    try {
      const state = playerRef.current.getPlayerState();
      if (state !== 1 && state !== 3) {
        playerRef.current.playVideo();
      }
    } catch {
      // player might not be fully active yet
    }
  }, [isPlaying, isPlayerReady, currentTrack, engineMode]);

  // Sync Volume across active engines (never unmute YouTube while native_audio is active)
  useEffect(() => {
    const activeNative = getActiveNativeAudioEl();
    if (activeNative && !crossfadeRef.current) {
      setDeckOutputLevel(activeNative, 1);
    }

    restoreYouTubePlayerVolume();
  }, [volume, isMuted, isPlayerReady, engineMode]);

  // Sync Seek target across active engine & external lockscreen seekbar
  useEffect(() => {
    if (seekTarget === null) return;

    const activeNative = getActiveNativeAudioEl();
    const syncExternalSeekPosition = (posSec: number) => {
      const trackDurSec =
        (engineModeRef.current === 'native_audio' &&
        activeNative &&
        Number.isFinite(activeNative.duration)
          ? activeNative.duration
          : playerRef.current?.getDuration?.() || currentTrackRef.current?.durationSeconds) || 0;
      if (trackDurSec > 0) {
        const clampedSec = Math.min(trackDurSec, Math.max(0, posSec));
        if (
          typeof navigator !== 'undefined' &&
          'mediaSession' in navigator &&
          typeof navigator.mediaSession.setPositionState === 'function'
        ) {
          try {
            navigator.mediaSession.setPositionState({
              duration: trackDurSec,
              playbackRate: isPlayingRef.current ? 1 : 0,
              position: clampedSec,
            });
          } catch {
            // ignore
          }
        }
        try {
          const win = window as unknown as {
            SpotiTubeAndroid?: {
              updatePlaybackPosition?: (durationMs: number, positionMs: number, playing: boolean) => void;
            };
          };
          win.SpotiTubeAndroid?.updatePlaybackPosition?.(
            Math.max(0, Math.round(trackDurSec * 1000)),
            Math.max(0, Math.round(clampedSec * 1000)),
            isPlayingRef.current
          );
        } catch {
          // ignore outside Android wrapper
        }
      }
    };

    if (engineModeRef.current === 'native_audio' && activeNative) {
      try {
        activeNative.currentTime = seekTarget;
      } catch {
        // ignore
      }
      syncExternalSeekPosition(seekTarget);
      onClearSeek();
      return;
    }

    if (playerRef.current && isPlayerReadyRef.current) {
      try {
        playerRef.current.seekTo(seekTarget, true);
        if (document.activeElement?.id === 'spotitube-iframe-anchor') {
          (document.activeElement as HTMLElement).blur();
          window.focus();
        }
      } catch (e) {
        console.warn('Seek error:', e);
      }
      syncExternalSeekPosition(seekTarget);
      onClearSeek();
    }
  }, [seekTarget, isPlayerReady, engineMode]);

  const handleAudioElPlay = (el: HTMLAudioElement | null) => {
    if (!el) return;
    if (!isNativeElAuthorizedToPlay(el)) {
      pauseNativeAudioEl(el, false);
      return;
    }
    if (!isSilentKeepAliveEl(el)) {
      if (el !== pendingHandoffElRef.current) {
        silenceYouTubePlayer();
        if (!crossfadeRef.current) {
          stopAllNativeAudio(el, false);
        }
      } else {
        try {
          playerRef.current?.mute?.();
          playerRef.current?.pauseVideo?.();
        } catch {
          // ignore
        }
      }
    }
    if (el === getActiveNativeAudioEl() && engineModeRef.current === 'native_audio') {
      onPlayerStateChangeRef.current('playing');
    }
  };

  const handleAudioElPause = (el: HTMLAudioElement | null) => {
    if (!el) return;
    const lastInternal = lastInternalPauseAtRef.current.get(el) || 0;
    if (Date.now() - lastInternal < 250) {
      return;
    }
    if (
      el === getActiveNativeAudioEl() &&
      engineModeRef.current === 'native_audio' &&
      el.getAttribute('src') &&
      !isSilentKeepAliveEl(el) &&
      !document.hidden &&
      !crossfadeRef.current
    ) {
      onPlayerStateChangeRef.current('paused');
    }
  };

  const handleAudioElEnded = (el: HTMLAudioElement | null) => {
    if (el === getActiveNativeAudioEl() && engineModeRef.current === 'native_audio') {
      onPlayerStateChangeRef.current('ended');
    }
  };

  const handleAudioElError = (el: HTMLAudioElement | null) => {
    if (
      el === getActiveNativeAudioEl() &&
      engineModeRef.current === 'native_audio' &&
      currentTrackRef.current
    ) {
      const failedSrc = el?.getAttribute('src') || '';
      const resumeSec = el?.currentTime || 0;
      const isExternalHttps =
        failedSrc.startsWith('https://') &&
        !failedSrc.startsWith(window.location.origin);

      // If Web Audio CORS deck rejected a mirror, try untainted bypass <audio> before YouTube IFrame
      if (
        !isBypassActiveRef.current &&
        isExternalHttps &&
        bypassAudioRef.current &&
        el !== bypassAudioRef.current
      ) {
        const bypass = bypassAudioRef.current;
        stopAllNativeAudio(bypass, false);
        silenceYouTubePlayer();
        isBypassActiveRef.current = true;
        bypass.preload = 'auto';
        deckTrackIdRef.current.set(bypass, currentTrackRef.current.youtubeId);
        bypass.src = failedSrc;
        try {
          if (resumeSec > 0.4) bypass.currentTime = resumeSec;
        } catch {
          // ignore
        }
        setDeckOutputLevel(bypass, 1);
        syncRuntimeAudioStatusAndAndroidBridge('native_audio');
        if (isPlayingRef.current) {
          bypass.play().catch(() => {
            if (currentTrackRef.current) {
              startOrLoadYouTubeIFrame(currentTrackRef.current, resumeSec);
            }
          });
        }
        return;
      }

      if (typeof navigator === 'undefined' || navigator.onLine !== false) {
        startOrLoadYouTubeIFrame(currentTrackRef.current, resumeSec);
      }
    }
  };

  return (
    <>
      {/* Dual Web-Audio Mastering Decks (for /api/audio, IndexedDB blob:, and CORS-enabled CDN mirrors) */}
      <audio
        ref={deckARef}
        crossOrigin="anonymous"
        preload="auto"
        playsInline
        onPlay={() => handleAudioElPlay(deckARef.current)}
        onPause={() => handleAudioElPause(deckARef.current)}
        onEnded={() => handleAudioElEnded(deckARef.current)}
        onError={() => handleAudioElError(deckARef.current)}
      />
      <audio
        ref={deckBRef}
        crossOrigin="anonymous"
        preload="auto"
        playsInline
        onPlay={() => handleAudioElPlay(deckBRef.current)}
        onPause={() => handleAudioElPause(deckBRef.current)}
        onEnded={() => handleAudioElEnded(deckBRef.current)}
        onError={() => handleAudioElError(deckBRef.current)}
      />

      {/* Clean Bypass <audio> Deck (guarantees CORS-restricted external mirrors never go silent) */}
      <audio
        ref={bypassAudioRef}
        preload="auto"
        playsInline
        onPlay={() => handleAudioElPlay(bypassAudioRef.current)}
        onPause={() => handleAudioElPause(bypassAudioRef.current)}
        onEnded={() => handleAudioElEnded(bypassAudioRef.current)}
        onError={() => handleAudioElError(bypassAudioRef.current)}
      />

      {/* Hidden off-screen YouTube IFrame fallback */}
      <div
        aria-hidden="true"
        tabIndex={-1}
        className="fixed -z-10 bottom-0 right-0 w-px h-px opacity-0 pointer-events-none overflow-hidden"
      >
        <div id="spotitube-iframe-anchor" tabIndex={-1} className="w-[220px] h-[220px]" />
      </div>
    </>
  );
};
