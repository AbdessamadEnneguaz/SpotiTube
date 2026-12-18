import React, { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  Film,
  Music,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react';
import { Track } from '../types/music';
import { isAndroidDeviceDownloadAvailable } from '../utils/deviceDownload';
import { formatStorageBytes } from '../utils/offlineDb';
import {
  computeSheetBackdropOpacity,
  shouldDismissSheetOnDrag,
  triggerHapticTap,
} from '../utils/touchGestures';
import { CoverImage } from './CoverImage';

export type DownloadChoiceMode = 'mp3' | 'mp4' | null;

interface DownloadChoiceModalProps {
  track: Track | null;
  isOpen: boolean;
  isSavedInApp: boolean;
  savedSizeBytes?: number;
  activeMode: DownloadChoiceMode;
  progress: number | null;
  deviceMp3Done: boolean;
  deviceMp4Done: boolean;
  errorMessage: string | null;
  onClose: () => void;
  onDownloadMp3: (track: Track) => void;
  onDownloadMp4: (track: Track) => void;
  onRemoveFromApp: (youtubeId: string) => void;
}

export const DownloadChoiceModal: React.FC<DownloadChoiceModalProps> = ({
  track,
  isOpen,
  isSavedInApp,
  savedSizeBytes = 0,
  activeMode,
  progress,
  deviceMp3Done,
  deviceMp4Done,
  errorMessage,
  onClose,
  onDownloadMp3,
  onDownloadMp4,
  onRemoveFromApp,
}) => {
  const [dragY, setDragY] = useState(0);
  const [isDragging, setIsDragging] = useState(false);
  const dragRef = useRef<{ pointerId: number; startY: number; startTime: number } | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setDragY(0);
    setIsDragging(false);
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [isOpen, onClose]);

  if (!isOpen || !track) return null;

  const isAndroid = isAndroidDeviceDownloadAvailable();
  const isBusy = activeMode !== null;
  const pct = typeof progress === 'number' ? Math.max(0, Math.min(100, progress)) : null;

  const handleSheetPointerDown = (e: React.PointerEvent) => {
    if (isBusy) return;
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
    dragRef.current = { pointerId: e.pointerId, startY: e.clientY, startTime: performance.now() };
    setIsDragging(true);
  };

  const handleSheetPointerMove = (e: React.PointerEvent) => {
    const d = dragRef.current;
    if (!d || d.pointerId !== e.pointerId) return;
    const dy = Math.max(0, e.clientY - d.startY);
    setDragY(dy);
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
      aria-label={`Télécharger ${track.title}`}
      onClick={onClose}
      style={{ opacity: computeSheetBackdropOpacity(dragY) }}
      className="fixed inset-0 z-[65] bg-black/60 dark:bg-black/76 flex items-end sm:items-center justify-center sm:p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{ transform: dragY > 0 ? `translate3d(0, ${dragY}px, 0)` : undefined }}
        className={`w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl bg-white dark:bg-[#0D0A0B] border border-zinc-900/12 dark:border-white/12 shadow-[0_24px_60px_rgba(0,0,0,0.42)] dark:shadow-[0_28px_70px_rgba(0,0,0,0.95)] overflow-hidden ${
          isDragging ? '' : 'transition-transform duration-250 ease-[cubic-bezier(0.22,1,0.36,1)]'
        }`}
      >
        <div
          onPointerDown={handleSheetPointerDown}
          onPointerMove={handleSheetPointerMove}
          onPointerUp={handleSheetPointerEnd}
          onPointerCancel={handleSheetPointerEnd}
          className="touch-none cursor-grab active:cursor-grabbing"
        >
          <div className="sm:hidden w-12 h-1.5 rounded-full bg-zinc-900/20 dark:bg-white/25 mx-auto mt-2.5" />

          {/* Header with track card */}
          <div className="px-4 py-3.5 sm:px-5 sm:py-4 border-b border-zinc-900/10 dark:border-white/[0.08] flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <CoverImage
              src={track.thumbnail}
              alt={track.title}
              youtubeId={track.youtubeId}
              loading="eager"
              className="w-12 h-12 rounded-xl object-cover shrink-0 bg-zinc-200 dark:bg-[#171213] border border-zinc-900/10 dark:border-white/10"
            />
            <div className="min-w-0">
              <h2 className="font-display text-base font-extrabold text-zinc-950 dark:text-white truncate">
                Télécharger
              </h2>
              <p className="text-xs text-zinc-700 dark:text-[#D0CBCC] truncate">{track.title}</p>
              <p className="text-[11px] text-zinc-500 dark:text-[#8C8688] truncate">
                {track.artist}
                {isSavedInApp && savedSizeBytes > 0
                  ? ` · Téléchargé (${formatStorageBytes(savedSizeBytes)})`
                  : ''}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer les options de téléchargement"
            className="w-10 h-10 rounded-xl bg-zinc-900/[0.06] hover:bg-zinc-900/[0.12] dark:bg-white/[0.05] dark:hover:bg-white/[0.12] active:scale-95 text-zinc-600 hover:text-zinc-950 dark:text-[#A39E9F] dark:hover:text-white flex items-center justify-center transition-all cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
          </div>
        </div>

        {/* Two Format Choices Body */}
        <div className="p-4 sm:p-5 space-y-3">
          <p className="text-xs text-zinc-600 dark:text-[#A39E9F]">
            Choisissez le format à installer sur votre appareil :
          </p>

          {/* Choice 1: Télécharger Audio (MP3 / M4A) + Offline Vault */}
          <div className="space-y-2">
            <button
              type="button"
              disabled={isBusy}
              onClick={() => onDownloadMp3(track)}
              className={`w-full text-left p-3.5 rounded-2xl border transition-all active:scale-[0.99] flex items-center gap-3.5 ${
                deviceMp3Done
                  ? 'bg-emerald-500/10 border-emerald-500/35 hover:border-emerald-500/55 cursor-pointer'
                  : activeMode === 'mp3'
                    ? 'bg-[#EF4444]/14 border-[#EF4444]/50 cursor-wait'
                    : 'bg-zinc-50 dark:bg-[#141011] border-zinc-900/10 dark:border-white/[0.08] hover:border-[#EF4444]/50 hover:bg-zinc-100 dark:hover:bg-[#191315] cursor-pointer disabled:opacity-50'
              }`}
            >
              <div
                className={`w-11 h-11 rounded-xl flex items-center justify-center shrink-0 border ${
                  deviceMp3Done
                    ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-600 dark:text-[#4ADE80]'
                    : 'bg-[#EF4444]/15 border-[#EF4444]/35 text-[#EF4444]'
                }`}
              >
                {deviceMp3Done ? (
                  <CheckCircle2 className="w-5 h-5" />
                ) : (
                  <Music className="w-5 h-5" />
                )}
              </div>

              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-bold text-zinc-950 dark:text-white">
                    Télécharger Audio (MP3 / M4A)
                  </span>
                  {activeMode === 'mp3' && pct !== null ? (
                    <span className="text-xs font-mono font-bold text-[#DC2626] dark:text-[#FF443A] tabular-nums shrink-0">
                      {pct}%
                    </span>
                  ) : deviceMp3Done ? (
                    <span className="text-[11px] font-semibold text-emerald-600 dark:text-[#4ADE80] shrink-0">
                      Téléchargé
                    </span>
                  ) : (
                    <span className="text-[11px] font-semibold text-[#DC2626] dark:text-[#EF4444] shrink-0">
                      Audio + Offline
                    </span>
                  )}
                </div>
                <p className="text-xs text-zinc-600 dark:text-[#A39E9F] mt-0.5 leading-snug">
                  {isAndroid
                    ? 'Installe le fichier MP3/M4A dans Downloads/Kiddwave + lecture hors-ligne dans Kiddwave.'
                    : 'Installe le fichier audio sur votre appareil + disponible hors-ligne avec Lyrics & EQ.'}
                </p>
                {activeMode === 'mp3' && pct !== null && (
                  <div className="mt-2 h-1.5 w-full rounded-full bg-zinc-900/10 dark:bg-white/10 overflow-hidden">
                    <div
                      className="h-full bg-gradient-to-r from-[#DC2626] to-[#FF5A52] transition-[width] duration-150"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                )}
              </div>
            </button>

            {isSavedInApp && !isBusy && (
              <button
                type="button"
                onClick={() => onRemoveFromApp(track.youtubeId)}
                className="w-full py-2 px-3 rounded-xl bg-zinc-900/[0.04] hover:bg-[#EF4444]/12 dark:bg-white/[0.04] border border-zinc-900/10 dark:border-white/[0.07] hover:border-[#EF4444]/35 text-xs font-medium text-zinc-600 dark:text-[#A39E9F] hover:text-[#DC2626] dark:hover:text-[#FF5A52] flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Retirer du cache hors-ligne</span>
              </button>
            )}
          </div>

          {/* Choice 2: Télécharger Vidéo (MP4) */}
          <button
            type="button"
            disabled={isBusy}
            onClick={() => onDownloadMp4(track)}
            className={`w-full text-left p-3.5 rounded-2xl border transition-all active:scale-[0.99] flex items-center gap-3.5 ${
              deviceMp4Done
                ? 'bg-emerald-500/10 border-emerald-500/35 hover:border-emerald-500/55 cursor-pointer'
                : activeMode === 'mp4'
                  ? 'bg-[#EF4444]/14 border-[#EF4444]/50 cursor-wait'
                  : 'bg-zinc-50 dark:bg-[#141011] border-zinc-900/10 dark:border-white/[0.08] hover:border-zinc-900/25 dark:hover:border-white/30 hover:bg-zinc-100 dark:hover:bg-[#191315] cursor-pointer disabled:opacity-50'
            }`}
          >
            <div
              className={`w-11 h-11 rounded-xl flex items-center justify-center shrink-0 border ${
                deviceMp4Done
                  ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-600 dark:text-[#4ADE80]'
                  : 'bg-zinc-900/[0.06] dark:bg-white/[0.07] border-zinc-900/10 dark:border-white/15 text-zinc-900 dark:text-white'
              }`}
            >
              {deviceMp4Done ? (
                <CheckCircle2 className="w-5 h-5" />
              ) : (
                <Film className="w-5 h-5" />
              )}
            </div>

            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-bold text-zinc-950 dark:text-white">
                  Télécharger Vidéo (MP4)
                </span>
                {activeMode === 'mp4' && pct !== null ? (
                  <span className="text-xs font-mono font-bold text-[#DC2626] dark:text-[#FF443A] tabular-nums shrink-0">
                    {pct}%
                  </span>
                ) : deviceMp4Done ? (
                  <span className="text-[11px] font-semibold text-emerald-600 dark:text-[#4ADE80] shrink-0">
                    Téléchargé
                  </span>
                ) : (
                  <span className="text-[11px] font-semibold text-zinc-600 dark:text-[#D0CBCC] shrink-0">
                    MP4 File
                  </span>
                )}
              </div>
              <p className="text-xs text-zinc-600 dark:text-[#A39E9F] mt-0.5 leading-snug">
                {isAndroid
                  ? 'Installe la vidéo MP4 directement dans Downloads/Kiddwave sur votre téléphone.'
                  : 'Installe la vidéo MP4 directement sur votre appareil.'}
              </p>
              {activeMode === 'mp4' && pct !== null && (
                <div className="mt-2 h-1.5 w-full rounded-full bg-zinc-900/10 dark:bg-white/10 overflow-hidden">
                  <div
                    className="h-full bg-gradient-to-r from-[#DC2626] to-[#FF5A52] transition-[width] duration-150"
                    style={{ width: `${pct}%` }}
                  />
                </div>
              )}
            </div>
          </button>

          {/* Clear Retryable Error Feedback */}
          {errorMessage && (
            <div className="rounded-xl bg-[#EF4444]/12 border border-[#EF4444]/35 p-3 flex items-start justify-between gap-2.5">
              <div className="min-w-0">
                <div className="text-xs font-bold text-[#DC2626] dark:text-[#FF5A52]">
                  Téléchargement indisponible
                </div>
                <p className="text-[11px] text-zinc-700 dark:text-[#E4E4E7] mt-0.5 leading-relaxed">
                  {errorMessage}
                </p>
              </div>
              <button
                type="button"
                disabled={isBusy}
                onClick={() => onDownloadMp3(track)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#EF4444] hover:bg-[#DC2626] text-white text-[11px] font-bold shrink-0 cursor-pointer"
              >
                <RefreshCw className="w-3 h-3" />
                <span>Réessayer</span>
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
