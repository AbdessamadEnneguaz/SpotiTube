import React, { useEffect } from 'react';
import {
  CheckCircle2,
  FolderDown,
  HardDriveDownload,
  RefreshCw,
  Smartphone,
  Trash2,
  X,
} from 'lucide-react';
import { Track } from '../types/music';
import { isAndroidDeviceDownloadAvailable } from '../utils/deviceDownload';
import { formatStorageBytes } from '../utils/offlineDb';
import { CoverImage } from './CoverImage';

export type DownloadChoiceMode = 'app' | 'device' | null;

interface DownloadChoiceModalProps {
  track: Track | null;
  isOpen: boolean;
  isSavedInApp: boolean;
  savedSizeBytes?: number;
  activeMode: DownloadChoiceMode;
  progress: number | null;
  deviceSavedDone: boolean;
  errorMessage: string | null;
  onClose: () => void;
  onSaveToApp: (track: Track) => void;
  onSaveToDevice: (track: Track) => void;
  onRemoveFromApp: (youtubeId: string) => void;
}

export const DownloadChoiceModal: React.FC<DownloadChoiceModalProps> = ({
  track,
  isOpen,
  isSavedInApp,
  savedSizeBytes = 0,
  activeMode,
  progress,
  deviceSavedDone,
  errorMessage,
  onClose,
  onSaveToApp,
  onSaveToDevice,
  onRemoveFromApp,
}) => {
  useEffect(() => {
    if (!isOpen) return;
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

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Download options for ${track.title}`}
      onClick={onClose}
      className="fixed inset-0 z-[65] bg-black/78 backdrop-blur-md flex items-end sm:items-center justify-center sm:p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl bg-[#0D0A0B] border border-white/12 shadow-[0_28px_70px_rgba(0,0,0,0.95)] overflow-hidden"
      >
        <div className="sm:hidden w-10 h-1.5 rounded-full bg-white/20 mx-auto mt-2.5" />

        {/* Header with track card */}
        <div className="px-4 py-3.5 sm:px-5 sm:py-4 border-b border-white/[0.08] flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <CoverImage
              src={track.thumbnail}
              alt={track.title}
              youtubeId={track.youtubeId}
              loading="eager"
              className="w-12 h-12 rounded-xl object-cover shrink-0 bg-[#171213] border border-white/10"
            />
            <div className="min-w-0">
              <h2 className="font-display text-base font-extrabold text-white truncate">
                Download Audio
              </h2>
              <p className="text-xs text-[#D0CBCC] truncate">{track.title}</p>
              <p className="text-[11px] text-[#8C8688] truncate">
                {track.artist}
                {isSavedInApp && savedSizeBytes > 0
                  ? ` · Saved in App (${formatStorageBytes(savedSizeBytes)})`
                  : ''}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close download options"
            className="w-10 h-10 rounded-xl bg-white/[0.05] hover:bg-white/[0.12] active:scale-95 text-[#A39E9F] hover:text-white flex items-center justify-center transition-all cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Two Choices Body */}
        <div className="p-4 sm:p-5 space-y-3">
          <p className="text-xs text-[#A39E9F]">
            Choose where you want to install or save this track:
          </p>

          {/* Choice 1: Save in App (Offline Vault) */}
          <div className="space-y-2">
            <button
              type="button"
              disabled={isBusy || isSavedInApp}
              onClick={() => onSaveToApp(track)}
              className={`w-full text-left p-3.5 rounded-2xl border transition-all active:scale-[0.99] flex items-center gap-3.5 ${
                isSavedInApp
                  ? 'bg-[#22C55E]/10 border-[#22C55E]/35 cursor-default'
                  : activeMode === 'app'
                    ? 'bg-[#EF4444]/14 border-[#EF4444]/50 cursor-wait'
                    : 'bg-[#141011] border-white/[0.08] hover:border-[#EF4444]/50 hover:bg-[#191315] cursor-pointer disabled:opacity-50'
              }`}
            >
              <div
                className={`w-11 h-11 rounded-xl flex items-center justify-center shrink-0 border ${
                  isSavedInApp
                    ? 'bg-[#22C55E]/15 border-[#22C55E]/35 text-[#4ADE80]'
                    : 'bg-[#EF4444]/15 border-[#EF4444]/35 text-[#EF4444]'
                }`}
              >
                {isSavedInApp ? (
                  <CheckCircle2 className="w-5 h-5" />
                ) : (
                  <HardDriveDownload className="w-5 h-5" />
                )}
              </div>

              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-bold text-white">
                    Save in App (Offline Vault)
                  </span>
                  {activeMode === 'app' && pct !== null ? (
                    <span className="text-xs font-mono font-bold text-[#FF443A] tabular-nums shrink-0">
                      {pct}%
                    </span>
                  ) : isSavedInApp ? (
                    <span className="text-[11px] font-semibold text-[#4ADE80] shrink-0">
                      Saved
                    </span>
                  ) : (
                    <span className="text-[11px] font-semibold text-[#EF4444] shrink-0">
                      In-App
                    </span>
                  )}
                </div>
                <p className="text-xs text-[#A39E9F] mt-0.5 leading-snug">
                  Listen inside Kiddwave anytime with zero internet, Lyrics &amp; EQ.
                </p>
                {activeMode === 'app' && pct !== null && (
                  <div className="mt-2 h-1.5 w-full rounded-full bg-white/10 overflow-hidden">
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
                className="w-full py-2 px-3 rounded-xl bg-white/[0.04] hover:bg-[#EF4444]/12 border border-white/[0.07] hover:border-[#EF4444]/35 text-xs font-medium text-[#A39E9F] hover:text-[#FF5A52] flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Remove from App Offline Vault</span>
              </button>
            )}
          </div>

          {/* Choice 2: Save to Phone / Device Storage */}
          <button
            type="button"
            disabled={isBusy}
            onClick={() => onSaveToDevice(track)}
            className={`w-full text-left p-3.5 rounded-2xl border transition-all active:scale-[0.99] flex items-center gap-3.5 ${
              deviceSavedDone
                ? 'bg-[#22C55E]/10 border-[#22C55E]/35 hover:border-[#22C55E]/55 cursor-pointer'
                : activeMode === 'device'
                  ? 'bg-[#EF4444]/14 border-[#EF4444]/50 cursor-wait'
                  : 'bg-[#141011] border-white/[0.08] hover:border-white/30 hover:bg-[#191315] cursor-pointer disabled:opacity-50'
            }`}
          >
            <div
              className={`w-11 h-11 rounded-xl flex items-center justify-center shrink-0 border ${
                deviceSavedDone
                  ? 'bg-[#22C55E]/15 border-[#22C55E]/35 text-[#4ADE80]'
                  : 'bg-white/[0.07] border-white/15 text-white'
              }`}
            >
              {isAndroid ? (
                <Smartphone className="w-5 h-5" />
              ) : (
                <FolderDown className="w-5 h-5" />
              )}
            </div>

            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-bold text-white">
                  {isAndroid ? 'Save to Phone Storage' : 'Save to Phone / Device'}
                </span>
                {activeMode === 'device' && pct !== null ? (
                  <span className="text-xs font-mono font-bold text-[#FF443A] tabular-nums shrink-0">
                    {pct}%
                  </span>
                ) : deviceSavedDone ? (
                  <span className="text-[11px] font-semibold text-[#4ADE80] shrink-0">
                    Downloaded
                  </span>
                ) : (
                  <span className="text-[11px] font-semibold text-[#D0CBCC] shrink-0">
                    Audio File
                  </span>
                )}
              </div>
              <p className="text-xs text-[#A39E9F] mt-0.5 leading-snug">
                {isAndroid
                  ? 'Saves audio file directly into your phone Downloads/Kiddwave folder.'
                  : isSavedInApp
                    ? 'Instant export from Offline Vault to your device Downloads folder.'
                    : 'Downloads the audio file directly to your phone or computer.'}
              </p>
              {activeMode === 'device' && pct !== null && (
                <div className="mt-2 h-1.5 w-full rounded-full bg-white/10 overflow-hidden">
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
                <div className="text-xs font-bold text-[#FF5A52]">Download unavailable right now</div>
                <p className="text-[11px] text-[#E4E4E7] mt-0.5 leading-relaxed">
                  {errorMessage}
                </p>
              </div>
              <button
                type="button"
                disabled={isBusy}
                onClick={() => onSaveToApp(track)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#EF4444] hover:bg-[#DC2626] text-white text-[11px] font-bold shrink-0 cursor-pointer"
              >
                <RefreshCw className="w-3 h-3" />
                <span>Retry</span>
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
