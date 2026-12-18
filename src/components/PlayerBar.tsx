import React, { useRef, useState } from 'react';
import {
  Play,
  Pause,
  SkipBack,
  SkipForward,
  Shuffle,
  Repeat,
  Repeat1,
  Volume2,
  Volume1,
  VolumeX,
  ListMusic,
  Maximize2,
  Heart,
  Mic2,
  SlidersHorizontal,
  ArrowDownCircle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
} from 'lucide-react';
import { Track, RepeatMode } from '../types/music';
import { formatDuration } from '../utils/formatters';
import { computeSeekProgress } from '../utils/backgroundAudio';
import {
  GestureAxis,
  applyRubberBand,
  resolveGestureAxis,
  resolvePlayerSwipeAction,
  triggerHapticTap,
} from '../utils/touchGestures';
import { CoverImage } from './CoverImage';

interface PlayerBarProps {
  currentTrack: Track | null;
  isPlaying: boolean;
  currentTime: number;
  duration: number;
  volume: number;
  isMuted: boolean;
  repeatMode: RepeatMode;
  isShuffle: boolean;
  isLiked: boolean;
  isSavedOffline?: boolean;
  downloadProgress?: number | null;
  isQueueOpen: boolean;
  isLyricsOpen: boolean;
  isEqCustomized?: boolean;
  accentRgb?: string;
  queueCount: number;
  onPlayPause: () => void;
  onNext: () => void;
  onPrevious: () => void;
  onSeek: (seconds: number) => void;
  onVolumeChange: (vol: number) => void;
  onToggleMute: () => void;
  onToggleShuffle: () => void;
  onToggleRepeat: () => void;
  onToggleLike: (track: Track) => void;
  onSaveOffline?: (track: Track) => void;
  onDeleteOffline?: (youtubeId: string) => void;
  onToggleQueue: () => void;
  onToggleLyrics: () => void;
  onOpenAudioSettings: () => void;
  onOpenExpandedCover?: () => void;
}

export const PlayerBar: React.FC<PlayerBarProps> = React.memo(({
  currentTrack,
  isPlaying,
  currentTime,
  duration,
  volume,
  isMuted,
  repeatMode,
  isShuffle,
  isLiked,
  isSavedOffline = false,
  downloadProgress = null,
  isQueueOpen,
  isLyricsOpen,
  isEqCustomized = false,
  accentRgb,
  queueCount,
  onPlayPause,
  onNext,
  onPrevious,
  onSeek,
  onVolumeChange,
  onToggleMute,
  onToggleShuffle,
  onToggleRepeat,
  onToggleLike,
  onSaveOffline,
  onDeleteOffline,
  onToggleQueue,
  onToggleLyrics,
  onOpenAudioSettings,
  onOpenExpandedCover,
}) => {
  const [isSeeking, setIsSeeking] = useState(false);
  const [seekValue, setSeekValue] = useState(0);
  const seekValueRef = useRef(0);
  const isSeekingRef = useRef(false);

  // Real-time finger-following gesture state (horizontal skip + upward expand)
  const [dragOffset, setDragOffset] = useState<{ x: number; y: number } | null>(null);
  const gestureRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    startTime: number;
    lockedAxis: GestureAxis;
    dx: number;
    dy: number;
  } | null>(null);
  const suppressClickRef = useRef(false);

  const displayTime = isSeeking ? seekValue : currentTime;
  const { percent: progressPercent } = computeSeekProgress(displayTime, duration);
  const volumePercent = isMuted ? 0 : volume;

  const handleSeekStart = () => {
    if (!currentTrack) return;
    isSeekingRef.current = true;
    seekValueRef.current = currentTime;
    setIsSeeking(true);
    setSeekValue(currentTime);
  };

  const handleSeekChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const nextVal = parseFloat(e.target.value);
    if (!Number.isFinite(nextVal)) return;
    seekValueRef.current = nextVal;
    setSeekValue(nextVal);
    if (!isSeekingRef.current) {
      onSeek(nextVal);
    }
  };

  const handleSeekCommit = () => {
    if (!isSeekingRef.current) return;
    isSeekingRef.current = false;
    setIsSeeking(false);
    onSeek(seekValueRef.current);
  };

  const handleOfflineClick = () => {
    if (!currentTrack) return;
    if (downloadProgress === null) {
      if (onSaveOffline) {
        onSaveOffline(currentTrack);
      } else if (isSavedOffline) {
        onDeleteOffline?.(currentTrack.youtubeId);
      }
    }
  };

  const handlePlayerPointerDown = (e: React.PointerEvent<HTMLElement>) => {
    if (!currentTrack) return;
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    const target = e.target as HTMLElement | null;
    if (target?.closest('input[type="range"]')) return;
    gestureRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      startTime: performance.now(),
      lockedAxis: 'none',
      dx: 0,
      dy: 0,
    };
  };

  const handlePlayerPointerMove = (e: React.PointerEvent<HTMLElement>) => {
    const g = gestureRef.current;
    if (!g || g.pointerId !== e.pointerId) return;
    const dx = e.clientX - g.startX;
    const dy = e.clientY - g.startY;
    if (g.lockedAxis === 'none') {
      const axis = resolveGestureAxis({ dx, dy, thresholdPx: 8 });
      if (axis === 'none') return;
      g.lockedAxis = axis;
    }
    g.dx = dx;
    g.dy = dy;
    if (g.lockedAxis === 'x') {
      setDragOffset({ x: applyRubberBand(dx, 92, 0.3), y: 0 });
    } else if (dy < 0) {
      setDragOffset({ x: 0, y: applyRubberBand(dy, 72, 0.25) });
    }
  };

  const handlePlayerPointerEnd = (e: React.PointerEvent<HTMLElement>) => {
    const g = gestureRef.current;
    if (!g || g.pointerId !== e.pointerId) return;
    gestureRef.current = null;
    setDragOffset(null);

    if (g.lockedAxis === 'none') return;
    const action = resolvePlayerSwipeAction({
      dx: g.dx,
      dy: g.dy,
      elapsedMs: performance.now() - g.startTime,
      lockedAxis: g.lockedAxis,
    });

    if (action !== 'none') {
      suppressClickRef.current = true;
      window.setTimeout(() => {
        suppressClickRef.current = false;
      }, 220);
      triggerHapticTap();
      if (action === 'next') onNext();
      else if (action === 'previous') onPrevious();
      else if (action === 'expand') onOpenExpandedCover?.();
    }
  };

  if (!currentTrack) {
    return null;
  }

  const swipeDirHint =
    dragOffset && dragOffset.x <= -28
      ? 'next'
      : dragOffset && dragOffset.x >= 28
        ? 'prev'
        : null;

  return (
    <footer
      data-testid="player-bar"
      onPointerDown={handlePlayerPointerDown}
      onPointerMove={handlePlayerPointerMove}
      onPointerUp={handlePlayerPointerEnd}
      onPointerCancel={handlePlayerPointerEnd}
      onClickCapture={(e) => {
        if (suppressClickRef.current) {
          e.preventDefault();
          e.stopPropagation();
        }
      }}
      className={`animate-player-bar-enter frame-3d-console rounded-2xl mx-2 sm:mx-3 mb-1.5 md:mb-2.5 text-zinc-600 dark:text-[#A39E9F] select-none z-40 relative shrink-0 overflow-hidden touch-pan-y ${
        dragOffset === null ? 'transition-[transform,border-color,background-color] duration-250 ease-[cubic-bezier(0.22,1,0.36,1)]' : ''
      }`}
      style={{
        ...(accentRgb ? { borderColor: `rgba(${accentRgb}, 0.28)` } : undefined),
        transform: dragOffset
          ? `translate3d(${dragOffset.x}px, ${dragOffset.y}px, 0)`
          : undefined,
      }}
    >
      {swipeDirHint && (
        <div
          aria-hidden="true"
          className={`pointer-events-none absolute inset-y-0 z-20 flex items-center px-3 text-zinc-900 dark:text-white ${
            swipeDirHint === 'next' ? 'right-0 bg-gradient-to-l from-zinc-900/12 dark:from-white/15 to-transparent' : 'left-0 bg-gradient-to-r from-zinc-900/12 dark:from-white/15 to-transparent'
          }`}
        >
          {swipeDirHint === 'next' ? <ChevronRight className="w-5 h-5" /> : <ChevronLeft className="w-5 h-5" />}
        </div>
      )}
      {/* MOBILE MINI-PLAYER (< sm): Floating sleek console card with top-edge scrubber */}
      <div className="sm:hidden">
        <div className="relative mx-3 mt-2 h-1 rounded-full bg-zinc-900/12 dark:bg-white/15 group cursor-pointer">
          <div
            className={`h-full rounded-full bg-zinc-900 dark:bg-gradient-to-r dark:from-[#DC2626] dark:to-[#FF443A] ${
              isSeeking ? 'transition-none' : 'transition-[width] duration-150'
            }`}
            style={{ width: `${progressPercent}%` }}
          />
          {currentTrack && (
            <div
              data-testid="player-seek-thumb"
              aria-hidden="true"
              className={`pointer-events-none absolute top-1/2 -translate-y-1/2 rounded-full transition-transform ${
                isSeeking
                  ? 'w-3.5 h-3.5 bg-white border-2 border-zinc-900 dark:border-[#EF4444] shadow-md scale-110'
                  : 'w-2.5 h-2.5 bg-white border-2 border-zinc-900 dark:border-[#EF4444] shadow-sm'
              }`}
              style={{
                left: `calc(${progressPercent}% - ${(progressPercent / 100) * (isSeeking ? 14 : 10)}px)`,
              }}
            />
          )}
          <input
            type="range"
            min={0}
            max={duration > 0 ? duration : 100}
            step={1}
            value={displayTime}
            onChange={handleSeekChange}
            onPointerDown={handleSeekStart}
            onPointerUp={handleSeekCommit}
            onPointerCancel={handleSeekCommit}
            onMouseDown={handleSeekStart}
            onMouseUp={handleSeekCommit}
            onTouchStart={handleSeekStart}
            onTouchEnd={handleSeekCommit}
            onBlur={handleSeekCommit}
            disabled={!currentTrack}
            aria-label="Mobile track progress seekbar"
            className="absolute -top-3 inset-x-0 w-full h-7 opacity-0 cursor-pointer disabled:cursor-not-allowed touch-none z-10"
          />
        </div>

        <div className="h-[58px] px-3 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 flex-1 min-w-0">
            <button
              type="button"
              onClick={onOpenExpandedCover}
              className="flex items-center gap-2.5 flex-1 min-w-0 text-left cursor-pointer"
              aria-label={`Open player for ${currentTrack.title}`}
            >
              <div
                className={`relative w-10 h-10 rounded-xl overflow-hidden shrink-0 transition-shadow ${
                  isPlaying
                    ? 'ring-2 ring-zinc-900/35 dark:ring-[#EF4444]/70 shadow-sm dark:shadow-[0_4px_14px_rgba(239,68,68,0.4)]'
                    : 'border border-zinc-900/10 dark:border-white/15'
                }`}
              >
                <CoverImage
                  src={currentTrack.thumbnail}
                  alt={currentTrack.title}
                  youtubeId={currentTrack.youtubeId}
                  loading="eager"
                  className="w-full h-full object-cover bg-zinc-200 dark:bg-[#171213]"
                />
              </div>
              <div className="min-w-0 flex-1">
                <div className="text-zinc-950 dark:text-[#F4F1F1] text-xs font-bold truncate">
                  {currentTrack.title}
                </div>
                <div className="text-zinc-600 dark:text-[#A39E9F] text-[11px] truncate flex items-center gap-1.5">
                  <span className="truncate font-medium text-zinc-600 dark:text-[#FF6B63]">
                    {currentTrack.artist}
                  </span>
                  {duration > 0 && (
                    <span className="text-[10px] font-mono tabular-nums text-zinc-500 dark:text-[#6F6A6B] shrink-0">
                      · {formatDuration(displayTime)}/{formatDuration(duration)}
                    </span>
                  )}
                </div>
              </div>
            </button>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            {currentTrack && (
              <button
                type="button"
                onClick={() => onToggleLike(currentTrack)}
                aria-label={isLiked ? 'Unlike track' : 'Like track'}
                className={`min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl transition-colors cursor-pointer ${
                  isLiked
                    ? 'text-[#EF4444]'
                    : 'text-zinc-500 dark:text-[#A39E9F] hover:text-zinc-900 dark:hover:text-white'
                }`}
              >
                <Heart className={`w-4 h-4 ${isLiked ? 'fill-current' : ''}`} />
              </button>
            )}

            <button
              type="button"
              onClick={onToggleQueue}
              aria-label="Open playback queue"
              className={`min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl transition-colors cursor-pointer relative ${
                isQueueOpen
                  ? 'text-[#EF4444]'
                  : 'text-zinc-500 dark:text-[#A39E9F] hover:text-zinc-900 dark:hover:text-white'
              }`}
            >
              <ListMusic className="w-4 h-4" />
              {queueCount > 0 && (
                <span className="absolute top-1 right-1 text-[9px] font-mono tabular-nums font-bold bg-[#EF4444] text-white min-w-[14px] h-3.5 px-0.5 rounded flex items-center justify-center">
                  {queueCount > 9 ? '9+' : queueCount}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={onNext}
              aria-label="Next track"
              disabled={!currentTrack}
              className="min-w-[36px] min-h-[40px] flex items-center justify-center text-zinc-700 dark:text-[#D0CBCC] hover:text-zinc-950 dark:hover:text-white disabled:opacity-35 cursor-pointer"
            >
              <SkipForward className="w-4 h-4 fill-current" />
            </button>

            <button
              type="button"
              onClick={onPlayPause}
              aria-label={isPlaying ? 'Pause' : 'Play'}
              disabled={!currentTrack}
              className="w-10 h-10 rounded-full bg-zinc-900 dark:bg-gradient-to-br dark:from-[#FF4B42] dark:to-[#B91C1C] text-white flex items-center justify-center active:scale-90 transition-all disabled:opacity-35 cursor-pointer shadow-md dark:shadow-[0_6px_18px_rgba(239,68,68,0.45)]"
            >
              {isPlaying ? (
                <Pause className="w-4 h-4 fill-current" />
              ) : (
                <Play className="w-4 h-4 fill-current translate-x-0.5" />
              )}
            </button>
          </div>
        </div>
      </div>

      {/* DESKTOP / TABLET FLOATING STUDIO CONSOLE BAR (sm+) */}
      <div className="hidden sm:flex h-[84px] px-4 lg:px-5 items-center justify-between gap-4">
        {/* LEFT: Framed Artwork with Playing Halo, Title/Artist, Favorite & Download */}
        <div className="flex items-center gap-3 w-[30%] min-w-[220px] max-w-[360px]">
          <button
            type="button"
            onClick={onOpenExpandedCover}
            title="Expand Now Playing"
            aria-label={`Expand ${currentTrack.title}`}
            className={`relative group shrink-0 cursor-pointer rounded-xl overflow-hidden transition-all ${
              isPlaying
                ? 'ring-2 ring-zinc-900/35 dark:ring-[#EF4444]/65 shadow-sm dark:shadow-[0_6px_22px_rgba(239,68,68,0.38)]'
                : 'border border-zinc-900/12 dark:border-white/14 shadow-sm dark:shadow-[0_6px_16px_rgba(0,0,0,0.35)]'
            }`}
          >
            <CoverImage
              src={currentTrack.thumbnail}
              alt={currentTrack.title}
              youtubeId={currentTrack.youtubeId}
              loading="eager"
              className="w-14 h-14 object-cover bg-zinc-200 dark:bg-[#171213] transition-transform duration-300 group-hover:scale-105"
            />
          </button>

          <div className="min-w-0 flex-1">
            <button
              type="button"
              onClick={onOpenExpandedCover}
              className="text-zinc-950 dark:text-white text-sm font-bold truncate hover:underline cursor-pointer flex items-center gap-2 text-left w-full"
            >
              {isPlaying && (
                <span aria-hidden="true" className="inline-flex items-end gap-[2px] h-3 shrink-0">
                  <span className="w-[2.5px] h-3 bg-zinc-900 dark:bg-[#EF4444] rounded-full eq-bar" />
                  <span className="w-[2.5px] h-3 bg-zinc-600 dark:bg-[#FF5A52] rounded-full eq-bar eq-bar-delay-1" />
                  <span className="w-[2.5px] h-3 bg-zinc-900 dark:bg-[#EF4444] rounded-full eq-bar eq-bar-delay-2" />
                </span>
              )}
              <span className="truncate">{currentTrack.title}</span>
            </button>
            <div className="text-xs font-semibold text-zinc-600 dark:text-[#FF6B63] truncate mt-0.5">
              {currentTrack.artist}
            </div>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => onToggleLike(currentTrack)}
              aria-label={isLiked ? 'Unlike track' : 'Like track'}
              title={isLiked ? 'Remove from Favorites' : 'Add to Favorites'}
              className={`p-2 rounded-xl transition-colors cursor-pointer ${
                isLiked
                  ? 'text-[#EF4444] bg-[#EF4444]/10'
                  : 'text-zinc-500 dark:text-[#A39E9F] hover:text-zinc-950 dark:hover:text-white hover:bg-zinc-900/[0.06] dark:hover:bg-white/[0.06]'
              }`}
            >
              <Heart className={`w-4 h-4 ${isLiked ? 'fill-current' : ''}`} />
            </button>

            <button
              type="button"
              onClick={handleOfflineClick}
              aria-label={
                isSavedOffline
                  ? 'Téléchargé — options de téléchargement'
                  : 'Télécharger Audio ou MP4'
              }
              title={
                typeof downloadProgress === 'number' && downloadProgress < 100
                  ? `Téléchargement ${downloadProgress}%`
                  : isSavedOffline
                    ? 'Téléchargé (cliquer pour options)'
                    : 'Télécharger (MP3 / MP4)'
              }
              className={`p-2 rounded-xl transition-colors cursor-pointer ${
                isSavedOffline
                  ? 'text-emerald-600 dark:text-[#22C55E] hover:text-emerald-500'
                  : 'text-zinc-500 dark:text-[#A39E9F] hover:text-zinc-950 dark:hover:text-white hover:bg-zinc-900/[0.06] dark:hover:bg-white/[0.06]'
              }`}
            >
              {typeof downloadProgress === 'number' && downloadProgress < 100 ? (
                <span className="w-4 h-4 border-2 border-[#22C55E] border-t-transparent rounded-full animate-spin block" />
              ) : isSavedOffline ? (
                <CheckCircle2 className="w-4 h-4" />
              ) : (
                <ArrowDownCircle className="w-4 h-4" />
              )}
            </button>
          </div>
        </div>

        {/* CENTER: Sculpted Crimson Play Medallion & Glowing Progress Scrubber */}
        <div className="flex flex-col items-center justify-center gap-1.5 flex-1 max-w-[560px]">
          <div className="flex items-center gap-3 sm:gap-4">
            <button
              type="button"
              onClick={onToggleShuffle}
              title={isShuffle ? 'Shuffle Active' : 'Shuffle'}
              aria-label="Toggle shuffle"
              className={`p-1.5 rounded-lg transition-colors cursor-pointer ${
                isShuffle
                  ? 'text-[#EF4444]'
                  : 'text-zinc-500 dark:text-[#A39E9F] hover:text-zinc-950 dark:hover:text-white'
              }`}
            >
              <Shuffle className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={onPrevious}
              aria-label="Previous track"
              disabled={!currentTrack}
              className="p-1.5 text-zinc-700 dark:text-[#D0CBCC] hover:text-zinc-950 dark:hover:text-white disabled:opacity-35 transition-colors cursor-pointer"
            >
              <SkipBack className="w-4 h-4 fill-current" />
            </button>

            <button
              type="button"
              onClick={onPlayPause}
              aria-label={isPlaying ? 'Pause' : 'Play'}
              disabled={!currentTrack}
              className={`w-10 h-10 rounded-full flex items-center justify-center transition-all hover:scale-105 active:scale-90 disabled:opacity-35 cursor-pointer ${
                currentTrack
                  ? 'bg-zinc-900 dark:bg-gradient-to-br dark:from-[#FF4B42] dark:to-[#B91C1C] text-white shadow-md dark:shadow-[0_8px_22px_rgba(239,68,68,0.48)]'
                  : 'bg-zinc-900/15 dark:bg-white/15 text-zinc-600 dark:text-white/60'
              }`}
            >
              {isPlaying ? (
                <Pause className="w-4 h-4 fill-current" />
              ) : (
                <Play className="w-4 h-4 fill-current translate-x-0.5" />
              )}
            </button>

            <button
              type="button"
              onClick={onNext}
              aria-label="Next track"
              disabled={!currentTrack}
              className="p-1.5 text-zinc-700 dark:text-[#D0CBCC] hover:text-zinc-950 dark:hover:text-white disabled:opacity-35 transition-colors cursor-pointer"
            >
              <SkipForward className="w-4 h-4 fill-current" />
            </button>

            <button
              type="button"
              onClick={onToggleRepeat}
              aria-label={`Toggle repeat (currently ${repeatMode})`}
              className={`p-1.5 rounded-lg transition-colors cursor-pointer relative ${
                repeatMode !== 'off'
                  ? 'text-[#EF4444]'
                  : 'text-zinc-500 dark:text-[#A39E9F] hover:text-zinc-950 dark:hover:text-white'
              }`}
            >
              {repeatMode === 'one' ? (
                <Repeat1 className="w-4 h-4" />
              ) : (
                <Repeat className="w-4 h-4" />
              )}
            </button>
          </div>

          {/* Interactive Progress Scrubber Row */}
          <div className="w-full flex items-center gap-2.5">
            <span className="text-[11px] font-mono tabular-nums text-zinc-600 dark:text-[#A39E9F] w-9 text-right shrink-0">
              {formatDuration(displayTime)}
            </span>

            <div className="relative flex-1 h-4 flex items-center group cursor-pointer">
              <div className="w-full h-1.5 rounded-full bg-zinc-900/12 dark:bg-white/18 overflow-hidden group-hover:h-2 transition-[height]">
                <div
                  className={`h-full bg-zinc-900 dark:bg-gradient-to-r dark:from-white dark:via-[#FF6B63] dark:to-[#EF4444] rounded-full ${
                    isSeeking ? 'transition-none' : 'transition-[width,background-color] duration-150'
                  }`}
                  style={{ width: `${progressPercent}%` }}
                />
              </div>

              {currentTrack && isSeeking && (
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute -top-7 px-2 py-0.5 rounded-md bg-zinc-900 dark:bg-[#161112] border border-[#EF4444]/60 text-[10px] font-mono font-semibold text-white shadow-lg tabular-nums whitespace-nowrap -translate-x-1/2"
                  style={{
                    left: `clamp(16px, ${progressPercent}%, calc(100% - 16px))`,
                  }}
                >
                  {formatDuration(displayTime)}
                </div>
              )}

              <div
                data-testid="player-seek-thumb-desktop"
                aria-hidden="true"
                className={`pointer-events-none absolute top-1/2 -translate-y-1/2 w-3.5 h-3.5 rounded-full bg-white border-2 border-[#EF4444] shadow-[0_0_10px_rgba(239,68,68,0.65)] transition-opacity ${
                  currentTrack
                    ? 'opacity-0 group-hover:opacity-100'
                    : 'opacity-0'
                }`}
                style={{
                  left: `calc(${progressPercent}% - ${(progressPercent / 100) * 14}px)`,
                }}
              />

              <input
                type="range"
                min={0}
                max={duration > 0 ? duration : 100}
                step={1}
                value={displayTime}
                onChange={handleSeekChange}
                onPointerDown={handleSeekStart}
                onPointerUp={handleSeekCommit}
                onPointerCancel={handleSeekCommit}
                onMouseDown={handleSeekStart}
                onMouseUp={handleSeekCommit}
                onTouchStart={handleSeekStart}
                onTouchEnd={handleSeekCommit}
                onBlur={handleSeekCommit}
                disabled={!currentTrack}
                aria-label="Track progress seekbar"
                className="absolute inset-0 w-full h-full opacity-0 cursor-pointer disabled:cursor-not-allowed touch-none z-10"
              />
            </div>

            <span className="text-[11px] font-mono tabular-nums text-zinc-500 dark:text-[#6F6A6B] w-9 text-left shrink-0">
              {formatDuration(duration)}
            </span>
          </div>
        </div>

        {/* RIGHT: Lyrics, Queue, Studio EQ, Volume Slider, Expand */}
        <div className="flex items-center justify-end gap-1.5 w-[30%] min-w-[230px]">
          <button
            type="button"
            onClick={onToggleLyrics}
            disabled={!currentTrack}
            title="Lyrics"
            aria-label="Open live synced lyrics"
            className={`p-2 rounded-xl transition-colors cursor-pointer disabled:opacity-35 ${
              isLyricsOpen
                ? 'text-[#EF4444] bg-[#EF4444]/12'
                : 'text-zinc-500 dark:text-[#A39E9F] hover:text-zinc-950 dark:hover:text-white hover:bg-zinc-900/[0.06] dark:hover:bg-white/[0.06]'
            }`}
          >
            <Mic2 className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={onToggleQueue}
            title="Queue"
            aria-label="Open playback queue"
            className={`p-2 rounded-xl transition-colors cursor-pointer relative ${
              isQueueOpen
                ? 'text-[#EF4444] bg-[#EF4444]/12'
                : 'text-zinc-500 dark:text-[#A39E9F] hover:text-zinc-950 dark:hover:text-white hover:bg-zinc-900/[0.06] dark:hover:bg-white/[0.06]'
            }`}
          >
            <ListMusic className="w-4 h-4" />
            {queueCount > 0 && (
              <span className="absolute -top-0.5 -right-0.5 text-[9px] font-mono font-bold bg-[#EF4444] text-white min-w-[15px] h-3.5 px-1 rounded flex items-center justify-center tabular-nums">
                {queueCount > 9 ? '9+' : queueCount}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={onOpenAudioSettings}
            title="Audio Engine & Equalizer"
            aria-label="Open audio engine and equalizer"
            className={`p-2 rounded-xl transition-colors cursor-pointer ${
              isEqCustomized
                ? 'text-[#EF4444] bg-[#EF4444]/12'
                : 'text-zinc-500 dark:text-[#A39E9F] hover:text-zinc-950 dark:hover:text-white hover:bg-zinc-900/[0.06] dark:hover:bg-white/[0.06]'
            }`}
          >
            <SlidersHorizontal className="w-4 h-4" />
          </button>

          <div className="hidden lg:flex items-center gap-2 w-24 group px-1">
            <button
              type="button"
              onClick={onToggleMute}
              aria-label={isMuted ? 'Unmute' : 'Mute'}
              className="text-zinc-500 dark:text-[#A39E9F] hover:text-zinc-950 dark:hover:text-white transition-colors cursor-pointer"
            >
              {isMuted || volume === 0 ? (
                <VolumeX className="w-4 h-4" />
              ) : volume < 50 ? (
                <Volume1 className="w-4 h-4" />
              ) : (
                <Volume2 className="w-4 h-4" />
              )}
            </button>

            <div className="relative flex-1 flex items-center">
              <div className="w-full h-1.5 bg-zinc-900/15 dark:bg-white/18 rounded-full overflow-hidden group-hover:h-2 transition-[height]">
                <div
                  className="h-full bg-zinc-800 dark:bg-white group-hover:bg-[#EF4444] rounded-full transition-colors"
                  style={{ width: `${volumePercent}%` }}
                />
              </div>
              <input
                type="range"
                min={0}
                max={100}
                value={volumePercent}
                onChange={(e) => onVolumeChange(parseFloat(e.target.value))}
                aria-label="Audio volume"
                className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
              />
            </div>
          </div>

          <button
            type="button"
            onClick={onOpenExpandedCover}
            disabled={!currentTrack}
            title="Full screen player"
            aria-label="Open full screen player"
            className="p-2 rounded-xl text-zinc-500 dark:text-[#A39E9F] hover:text-zinc-950 dark:hover:text-white hover:bg-zinc-900/[0.06] dark:hover:bg-white/[0.06] disabled:opacity-35 transition-colors cursor-pointer"
          >
            <Maximize2 className="w-4 h-4" />
          </button>
        </div>
      </div>
    </footer>
  );
});
