import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  Maximize2,
  Minimize2,
  Play,
  Pause,
  Music,
} from 'lucide-react';
import { Track, LyricsData } from '../types/music';
import { findActiveLyricIndex } from '../utils/lrcParser';
import { computeAutoSyncOffset } from '../utils/lyricsSync';
import { useSyncedPlaybackTime } from '../utils/useSyncedPlaybackTime';
import { formatDuration } from '../utils/formatters';
import { useAlbumColor } from '../utils/useAlbumColor';
import { CoverImage } from './CoverImage';

interface LyricsViewProps {
  isOpen: boolean;
  onClose: () => void;
  track: Track | null;
  lyricsData: LyricsData;
  isLoading: boolean;
  currentTime: number;
  duration: number;
  isPlaying: boolean;
  detectedLeadingSilenceSec?: number | null;
  onPlayPause: () => void;
  onSeek: (seconds: number) => void;
}

export const LyricsView: React.FC<LyricsViewProps> = ({
  isOpen,
  onClose,
  track,
  lyricsData,
  isLoading,
  currentTime,
  duration,
  isPlaying,
  detectedLeadingSilenceSec = null,
  onPlayPause,
  onSeek,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const activeLineRef = useRef<HTMLButtonElement>(null);
  const needsInstantScrollRef = useRef<boolean>(true);
  const userScrollPauseUntilRef = useRef<number>(0);

  const [isFullScreen, setIsFullScreen] = useState(true);
  const [isSeeking, setIsSeeking] = useState(false);
  const [seekValue, setSeekValue] = useState(0);

  const palette = useAlbumColor(track?.thumbnail, track?.youtubeId);

  useEffect(() => {
    if (isOpen) {
      needsInstantScrollRef.current = true;
      userScrollPauseUntilRef.current = 0;
    }
  }, [isOpen, track?.youtubeId]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [isOpen, onClose]);

  const effectiveDuration =
    duration > 0 ? duration : track?.durationSeconds || 0;

  const syncedLines = lyricsData.syncedLines;

  const autoSyncOffset = useMemo(
    () =>
      computeAutoSyncOffset({
        actualDurationSec: effectiveDuration,
        matchedDurationSec: lyricsData.matchedDuration,
        lines: syncedLines,
        detectedLeadingSilenceSec,
      }),
    [
      effectiveDuration,
      lyricsData.matchedDuration,
      syncedLines,
      detectedLeadingSilenceSec,
    ]
  );

  const smoothTime = useSyncedPlaybackTime(
    currentTime,
    isPlaying,
    isSeeking,
    track?.youtubeId
  );

  const effectiveTime = Math.max(0, smoothTime + autoSyncOffset);
  const activeIndex = findActiveLyricIndex(syncedLines, effectiveTime);

  // Instant center on open/track-switch, smooth auto-center on live line transitions
  useEffect(() => {
    if (!isOpen || activeIndex < 0 || !activeLineRef.current || !containerRef.current) {
      return;
    }
    if (Date.now() < userScrollPauseUntilRef.current && !needsInstantScrollRef.current) {
      return;
    }
    const behavior: ScrollBehavior = needsInstantScrollRef.current ? 'auto' : 'smooth';
    needsInstantScrollRef.current = false;
    activeLineRef.current.scrollIntoView({
      behavior,
      block: 'center',
    });
  }, [activeIndex, isOpen]);

  if (!isOpen) return null;

  const hasSynced = syncedLines.length > 0;
  const plainLines = lyricsData.plainText
    ? lyricsData.plainText.split(/\r?\n/)
    : [];

  const displayTime = isSeeking ? seekValue : currentTime;
  const progressPercent =
    effectiveDuration > 0
      ? Math.min(100, Math.max(0, (displayTime / effectiveDuration) * 100))
      : 0;

  const pauseAutoScrollBriefly = () => {
    userScrollPauseUntilRef.current = Date.now() + 2500;
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={track ? `Lyrics for ${track.title}` : 'Live Synced Lyrics'}
      className={`fixed z-[60] flex flex-col transition-all duration-500 shadow-[0_28px_80px_rgba(0,0,0,0.95)] select-none text-white overflow-hidden bg-[#080607] ${
        isFullScreen
          ? 'inset-0'
          : 'top-0 right-0 bottom-0 sm:bottom-[88px] w-full sm:w-[460px] md:w-[540px] border-l border-white/12'
      }`}
    >
      {/* Atmospheric Blurred Cover Backdrop + Studio Light Halo */}
      <div aria-hidden="true" className="absolute inset-0 -z-10 overflow-hidden pointer-events-none">
        {track && (
          <CoverImage
            src={track.thumbnail}
            alt=""
            youtubeId={track.youtubeId}
            loading="eager"
            className="w-full h-full object-cover blur-3xl scale-125 opacity-35"
          />
        )}
        <div
          className="absolute inset-0 transition-colors duration-700"
          style={{
            background: `radial-gradient(ellipse 85% 60% at 50% 18%, rgba(${palette.rgbTuple}, 0.56) 0%, rgba(11, 8, 10, 0.88) 58%, #070506 100%)`,
          }}
        />
      </div>

      {/* Floating Frosted Studio Header */}
      <header className="relative px-4 sm:px-7 pt-[max(0.875rem,env(safe-area-inset-top))] pb-3.5 flex items-center justify-between gap-3 bg-black/28 backdrop-blur-2xl border-b border-white/10 shrink-0">
        <div className="flex items-center gap-3 min-w-0 flex-1">
          {track ? (
            <div className="relative w-11 h-11 rounded-xl overflow-hidden shrink-0 border border-white/20 shadow-[0_6px_18px_rgba(0,0,0,0.45)]">
              <CoverImage
                src={track.thumbnail}
                alt={track.title}
                youtubeId={track.youtubeId}
                loading="eager"
                className="w-full h-full object-cover bg-black/30"
              />
              {isPlaying && (
                <div className="absolute bottom-1 right-1 px-1 py-0.5 rounded bg-black/70 flex items-end gap-[2px] h-3.5">
                  <span className="w-[2px] h-2.5 bg-[#EF4444] rounded-full eq-bar" />
                  <span className="w-[2px] h-2.5 bg-white rounded-full eq-bar eq-bar-delay-1" />
                  <span className="w-[2px] h-2.5 bg-[#EF4444] rounded-full eq-bar eq-bar-delay-2" />
                </div>
              )}
            </div>
          ) : (
            <div className="w-11 h-11 rounded-xl bg-white/10 border border-white/15 flex items-center justify-center shrink-0">
              <Music className="w-4 h-4 text-white/80" />
            </div>
          )}

          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 min-w-0">
              <h2 className="font-display text-sm sm:text-base font-extrabold text-white truncate">
                {track ? track.title : 'Live Synced Lyrics'}
              </h2>
              {hasSynced && (
                <span className="hidden sm:inline-flex items-center px-2 py-0.5 rounded-full bg-white/12 border border-white/18 text-[10px] font-mono font-bold tracking-wider text-white/90 shrink-0">
                  AUTO-SYNC
                </span>
              )}
            </div>
            <p className="text-xs text-white/75 font-medium truncate mt-0.5">
              {track ? track.artist : 'Select a track'}
            </p>
          </div>
        </div>

        {/* Right Header Controls */}
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => setIsFullScreen((prev) => !prev)}
            aria-label={isFullScreen ? 'Dock Lyrics Drawer' : 'Fullscreen Lyrics'}
            title={isFullScreen ? 'Dock side drawer' : 'Expand fullscreen'}
            className="hidden sm:flex w-10 h-10 rounded-full bg-white/10 hover:bg-white/20 border border-white/12 text-white/90 hover:text-white items-center justify-center transition-colors cursor-pointer"
          >
            {isFullScreen ? (
              <Minimize2 className="w-4 h-4" />
            ) : (
              <Maximize2 className="w-4 h-4" />
            )}
          </button>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close Lyrics View"
            title="Close Lyrics"
            className="w-10 h-10 rounded-full bg-white/10 hover:bg-white/20 border border-white/12 text-white flex items-center justify-center transition-colors cursor-pointer"
          >
            <ChevronDown className="w-5 h-5" />
          </button>
        </div>
      </header>

      {/* Scrollable Studio-Glass Lyrics Canvas with Soft Vertical Alpha Mask */}
      <div
        ref={containerRef}
        onWheel={pauseAutoScrollBriefly}
        onTouchMove={pauseAutoScrollBriefly}
        className="flex-1 overflow-y-auto px-5 sm:px-10 py-12 sm:py-16 scrollbar-none [mask-image:linear-gradient(to_bottom,transparent_0%,black_10%,black_88%,transparent_100%)]"
      >
        <div
          className={`mx-auto ${
            isFullScreen ? 'max-w-3xl' : 'max-w-md'
          } space-y-3 sm:space-y-4`}
        >
          {isLoading ? (
            <div className="py-24 flex flex-col items-center justify-center gap-3 text-white/80">
              <div className="w-7 h-7 border-2 border-white border-t-transparent rounded-full animate-spin" />
              <p className="text-sm font-semibold">Loading synced lyrics...</p>
            </div>
          ) : hasSynced ? (
            syncedLines.map((line, idx) => {
              const isActive = idx === activeIndex;
              const isPast = idx < activeIndex;

              return (
                <button
                  type="button"
                  key={`${line.time}-${idx}`}
                  ref={isActive ? activeLineRef : null}
                  data-active-lyric={isActive ? 'true' : undefined}
                  onClick={() => {
                    userScrollPauseUntilRef.current = 0;
                    onSeek(Math.max(0, line.time - autoSyncOffset));
                  }}
                  className={`block w-full text-left font-display leading-snug tracking-tight origin-left transition-all duration-300 cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-white/40 ${
                    isActive
                      ? 'rounded-2xl bg-white/[0.13] backdrop-blur-md border border-white/22 shadow-[0_14px_38px_rgba(0,0,0,0.35)] px-5 py-3.5 text-2xl sm:text-3xl md:text-4xl font-extrabold text-white scale-[1.02]'
                      : isPast
                        ? 'px-3 py-1.5 text-xl sm:text-2xl md:text-3xl font-bold text-white/32 hover:text-white/80'
                        : 'px-3 py-1.5 text-xl sm:text-2xl md:text-3xl font-bold text-white/62 hover:text-white'
                  }`}
                >
                  {line.text}
                </button>
              );
            })
          ) : plainLines.length > 0 ? (
            <div className="rounded-3xl bg-white/[0.06] backdrop-blur-md border border-white/12 p-6 sm:p-8 space-y-4">
              {plainLines.map((line, idx) => (
                <p
                  key={idx}
                  className={`font-display text-xl md:text-3xl font-bold leading-snug tracking-tight text-white/90 ${
                    line.trim() === '' ? 'h-4' : ''
                  }`}
                >
                  {line}
                </p>
              ))}
            </div>
          ) : (
            <div className="text-white/80 py-24 flex flex-col items-center text-center gap-3 px-4">
              <div className="w-12 h-12 rounded-2xl bg-white/10 border border-white/15 flex items-center justify-center text-white">
                <Music className="w-6 h-6" />
              </div>
              <p className="text-lg font-bold text-white">
                No lyrics found for this track
              </p>
              <p className="text-sm text-white/65 max-w-sm leading-relaxed">
                Instrumental recordings, live mixes, or regional releases may not have lyrics indexed on LRCLIB yet.
              </p>
            </div>
          )}
        </div>
      </div>

      {/* Floating Translucent Glass Transport Dock */}
      <div className="px-4 sm:px-8 pb-[max(1rem,env(safe-area-inset-bottom))] pt-2 shrink-0">
        <div className="max-w-xl mx-auto rounded-3xl bg-black/45 backdrop-blur-2xl border border-white/14 shadow-[0_18px_46px_rgba(0,0,0,0.55)] px-5 py-3.5 space-y-2.5">
          {/* Interactive Progress Scrubber */}
          <div className="space-y-1">
            <div className="relative h-5 flex items-center group cursor-pointer">
              <div className="w-full h-1.5 rounded-full bg-white/20 overflow-hidden">
                <div
                  className="h-full bg-gradient-to-r from-white via-[#FF6B63] to-[#EF4444] rounded-full transition-[width] duration-100"
                  style={{ width: `${progressPercent}%` }}
                />
              </div>
              <div
                aria-hidden="true"
                className="pointer-events-none absolute top-1/2 -translate-y-1/2 w-3.5 h-3.5 rounded-full bg-white shadow-md transition-transform group-hover:scale-125"
                style={{
                  left: `calc(${progressPercent}% - ${(progressPercent / 100) * 14}px)`,
                }}
              />
              <input
                type="range"
                min={0}
                max={effectiveDuration > 0 ? effectiveDuration : 100}
                step={1}
                value={displayTime}
                disabled={!track}
                onMouseDown={() => {
                  setIsSeeking(true);
                  setSeekValue(currentTime);
                }}
                onTouchStart={() => {
                  setIsSeeking(true);
                  setSeekValue(currentTime);
                }}
                onChange={(e) => {
                  const val = parseFloat(e.target.value);
                  if (Number.isFinite(val)) {
                    setSeekValue(val);
                    if (!isSeeking) onSeek(val);
                  }
                }}
                onMouseUp={() => {
                  setIsSeeking(false);
                  onSeek(seekValue);
                }}
                onTouchEnd={() => {
                  setIsSeeking(false);
                  onSeek(seekValue);
                }}
                aria-label="Lyrics view track progress seekbar"
                className="absolute inset-0 w-full h-full opacity-0 cursor-pointer disabled:cursor-not-allowed"
              />
            </div>
            <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-white/75">
              <span>{formatDuration(displayTime)}</span>
              <span className="font-sans text-[10px] font-semibold tracking-wider text-white/60 uppercase">
                {hasSynced ? 'Auto-Synced · LRCLIB' : lyricsData.plainText ? 'Lyrics · LRCLIB' : 'LRCLIB'}
              </span>
              <span>{formatDuration(effectiveDuration)}</span>
            </div>
          </div>

          {/* Centered Play / Pause Circular White Button */}
          <div className="flex items-center justify-center">
            <button
              type="button"
              onClick={onPlayPause}
              disabled={!track}
              aria-label={isPlaying ? 'Pause' : 'Play'}
              className="w-12 h-12 rounded-full bg-white text-black hover:scale-105 active:scale-95 transition-transform shadow-[0_8px_24px_rgba(0,0,0,0.45)] flex items-center justify-center cursor-pointer disabled:opacity-40"
            >
              {isPlaying ? (
                <Pause className="w-5 h-5 fill-current" />
              ) : (
                <Play className="w-5 h-5 fill-current translate-x-0.5" />
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
