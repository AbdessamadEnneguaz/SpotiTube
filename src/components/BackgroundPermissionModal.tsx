import React, { useState, useEffect } from 'react';
import { X, Radio, Bell, CheckCircle2, Smartphone, AlertCircle, HardDrive } from 'lucide-react';
import {
  getNotificationPermissionState,
  markAppPermissionsPrompted,
  NotificationPermStatus,
  requestBackgroundPlayPermissions
} from '../utils/backgroundPermission';

interface BackgroundPermissionModalProps {
  isOpen: boolean;
  onClose: () => void;
  onPermissionGranted?: () => void;
}

export const BackgroundPermissionModal: React.FC<BackgroundPermissionModalProps> = ({
  isOpen,
  onClose,
  onPermissionGranted
}) => {
  const [notifStatus, setNotifStatus] = useState<NotificationPermStatus>('default');
  const [audioUnlocked, setAudioUnlocked] = useState(false);
  const [persistentStorage, setPersistentStorage] = useState(false);
  const [isRequesting, setIsRequesting] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setNotifStatus(getNotificationPermissionState());
      if (typeof navigator !== 'undefined' && navigator.storage?.persisted) {
        navigator.storage.persisted().then(setPersistentStorage).catch(() => {});
      }
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const handleDismiss = () => {
    markAppPermissionsPrompted();
    onClose();
  };

  const handleEnableAllPermissions = async () => {
    setIsRequesting(true);
    try {
      const res = await requestBackgroundPlayPermissions();
      setNotifStatus(res.notification);
      setAudioUnlocked(res.audioUnlocked);
      setPersistentStorage(res.persistentStorage);
      onPermissionGranted?.();
      onClose();
    } finally {
      setIsRequesting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 dark:bg-black/82 p-4"
      onClick={handleDismiss}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="bg-perm-title"
        className="w-full max-w-md max-h-[92dvh] overflow-y-auto rounded-2xl bg-white dark:bg-[#110E0F] border border-zinc-900/12 dark:border-white/14 p-5 sm:p-6 shadow-2xl text-zinc-900 dark:text-[#F4F1F1] relative space-y-4"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          onClick={handleDismiss}
          aria-label="Close permissions prompt"
          className="absolute top-4 right-4 text-zinc-500 hover:text-zinc-950 dark:text-[#A39E9F] dark:hover:text-white p-1.5 rounded-lg hover:bg-zinc-900/[0.06] dark:hover:bg-white/[0.06] cursor-pointer"
        >
          <X className="w-5 h-5" />
        </button>

        <div className="flex items-center gap-2 text-zinc-900 dark:text-[#FF443A]">
          <Radio className="w-4 h-4" />
          <span className="text-xs font-semibold">Kiddwave Permissions</span>
        </div>

        <div>
          <h3 id="bg-perm-title" className="font-display text-lg font-bold text-zinc-950 dark:text-white">
            Allow Permissions for Background &amp; Offline Play
          </h3>
          <p className="mt-1.5 text-xs sm:text-sm text-zinc-600 dark:text-[#D0CBCC] leading-relaxed">
            Allow permissions so audio keeps running when switching apps and cached tracks remain available offline.
          </p>
        </div>

        <div className="space-y-2.5">
          <div className="flex items-center justify-between rounded-xl bg-zinc-100 dark:bg-[#070607]/85 border border-zinc-900/10 dark:border-white/[0.08] px-3.5 py-2.5">
            <div className="flex items-center gap-2.5">
              <Bell className="w-4 h-4 text-zinc-900 dark:text-[#FF443A] shrink-0" />
              <div>
                <div className="text-xs font-semibold text-zinc-950 dark:text-white">Media Notifications</div>
                <div className="text-[11px] text-zinc-500 dark:text-[#A39E9F]">Lock-screen controls &amp; playback alerts</div>
              </div>
            </div>
            <span
              className={`text-xs font-semibold shrink-0 ${
                notifStatus === 'granted'
                  ? 'text-emerald-600 dark:text-[#FF443A]'
                  : notifStatus === 'denied'
                    ? 'text-rose-600 dark:text-rose-400'
                    : 'text-zinc-600 dark:text-[#D0CBCC]'
              }`}
            >
              {notifStatus === 'granted'
                ? 'Allowed'
                : notifStatus === 'denied'
                  ? 'Blocked'
                  : notifStatus === 'unsupported'
                    ? 'N/A'
                    : 'Required'}
            </span>
          </div>

          <div className="flex items-center justify-between rounded-xl bg-zinc-100 dark:bg-[#070607]/85 border border-zinc-900/10 dark:border-white/[0.08] px-3.5 py-2.5">
            <div className="flex items-center gap-2.5">
              <Smartphone className="w-4 h-4 text-zinc-900 dark:text-[#FF443A] shrink-0" />
              <div>
                <div className="text-xs font-semibold text-zinc-950 dark:text-white">Background Audio Focus</div>
                <div className="text-[11px] text-zinc-500 dark:text-[#A39E9F]">Maintains continuous audio session</div>
              </div>
            </div>
            <span className="text-xs font-semibold text-zinc-900 dark:text-[#FF443A] shrink-0">
              {audioUnlocked ? 'Unlocked' : 'Ready'}
            </span>
          </div>

          <div className="flex items-center justify-between rounded-xl bg-zinc-100 dark:bg-[#070607]/85 border border-zinc-900/10 dark:border-white/[0.08] px-3.5 py-2.5">
            <div className="flex items-center gap-2.5">
              <HardDrive className="w-4 h-4 text-zinc-900 dark:text-[#FF443A] shrink-0" />
              <div>
                <div className="text-xs font-semibold text-zinc-950 dark:text-white">Persistent Offline Cache</div>
                <div className="text-[11px] text-zinc-500 dark:text-[#A39E9F]">Protects cached tracks offline</div>
              </div>
            </div>
            <span className="text-xs font-semibold text-zinc-900 dark:text-[#FF443A] shrink-0">
              {persistentStorage ? 'Allowed' : 'Ready'}
            </span>
          </div>
        </div>

        {notifStatus === 'denied' && (
          <div className="flex items-start gap-2 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 dark:bg-[#EF2323]/10 dark:border-[#EF2323]/30 p-3 text-xs dark:text-[#F4F1F1]">
            <AlertCircle className="w-4 h-4 text-amber-600 dark:text-[#FF443A] shrink-0 mt-0.5" />
            <span>
              Browser notifications are blocked. Open Site Settings and set Notifications to <strong>Allow</strong>.
            </span>
          </div>
        )}

        <div className="flex items-center gap-2.5 pt-1">
          <button
            type="button"
            onClick={handleDismiss}
            className="px-4 py-2.5 rounded-xl bg-zinc-900/[0.06] hover:bg-zinc-900/[0.12] dark:bg-white/[0.07] dark:hover:bg-white/[0.12] text-xs sm:text-sm font-semibold text-zinc-800 dark:text-[#F4F1F1] transition-colors cursor-pointer"
          >
            Not now
          </button>
          <button
            type="button"
            onClick={handleEnableAllPermissions}
            disabled={isRequesting}
            className="flex-1 flex items-center justify-center gap-2 rounded-xl bg-zinc-950 hover:bg-zinc-800 dark:bg-[#EF2323] dark:hover:bg-[#FF3830] py-2.5 px-4 text-xs sm:text-sm font-bold text-white active:scale-[0.98] transition-all cursor-pointer disabled:opacity-60 shadow-md"
          >
            <CheckCircle2 className="w-4 h-4" />
            <span>{isRequesting ? 'Allowing...' : 'Allow All Permissions'}</span>
          </button>
        </div>
      </div>
    </div>
  );
};
