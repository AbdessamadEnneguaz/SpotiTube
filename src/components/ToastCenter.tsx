import React from 'react';
import {
  X,
  CheckCircle2,
  SlidersHorizontal,
  Heart,
  ListMusic,
  HardDriveDownload,
  AlertTriangle,
  Sparkles,
} from 'lucide-react';
import { ToastItem, ToastVariant } from '../utils/notifications';

interface ToastCenterProps {
  toasts: ToastItem[];
  onDismiss: (id: string) => void;
  onAction?: (toast: ToastItem) => void;
}

function getVariantBadge(variant: ToastVariant): {
  bg: string;
  icon: React.ReactNode;
} {
  switch (variant) {
    case 'eq':
      return {
        bg: 'bg-[#EF4444]/18 text-[#FF443A] border-[#EF4444]/35',
        icon: <SlidersHorizontal className="w-4 h-4" />,
      };
    case 'favorite':
      return {
        bg: 'bg-[#EF4444]/18 text-[#FF443A] border-[#EF4444]/35',
        icon: <Heart className="w-4 h-4 fill-current" />,
      };
    case 'queue':
      return {
        bg: 'bg-white/[0.08] text-white border-white/15',
        icon: <ListMusic className="w-4 h-4 text-[#EF4444]" />,
      };
    case 'offline':
      return {
        bg: 'bg-[#22C55E]/15 text-[#4ADE80] border-[#22C55E]/30',
        icon: <HardDriveDownload className="w-4 h-4" />,
      };
    case 'success':
      return {
        bg: 'bg-[#22C55E]/15 text-[#4ADE80] border-[#22C55E]/30',
        icon: <CheckCircle2 className="w-4 h-4" />,
      };
    case 'warning':
      return {
        bg: 'bg-[#F59E0B]/15 text-[#FBBF24] border-[#F59E0B]/30',
        icon: <AlertTriangle className="w-4 h-4" />,
      };
    default:
      return {
        bg: 'bg-[#EF4444]/15 text-[#FF443A] border-[#EF4444]/30',
        icon: <Sparkles className="w-4 h-4" />,
      };
  }
}

export const ToastCenter: React.FC<ToastCenterProps> = ({
  toasts,
  onDismiss,
  onAction,
}) => {
  if (toasts.length === 0) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="pointer-events-none fixed bottom-[136px] sm:bottom-[98px] left-3 right-3 sm:left-auto sm:right-5 sm:w-[360px] z-[70] flex flex-col gap-2"
    >
      {toasts.map((toast) => {
        const badge = getVariantBadge(toast.variant);
        return (
          <div
            key={toast.id}
            className="pointer-events-auto animate-toast-in rounded-2xl bg-[#130E10]/95 backdrop-blur-xl border border-white/14 shadow-[0_18px_40px_rgba(0,0,0,0.85)] px-3 py-2.5 flex items-center gap-3"
          >
            {toast.thumbnail ? (
              <img
                src={toast.thumbnail}
                alt=""
                className="w-10 h-10 rounded-xl object-cover bg-zinc-900 border border-white/10 shrink-0"
              />
            ) : (
              <div
                className={`w-9 h-9 rounded-xl border flex items-center justify-center shrink-0 ${badge.bg}`}
              >
                {badge.icon}
              </div>
            )}

            <div className="min-w-0 flex-1">
              <div className="text-xs font-bold text-white truncate">
                {toast.title}
              </div>
              {toast.subtitle && (
                <div className="text-[11px] text-[#A39E9F] truncate mt-0.5">
                  {toast.subtitle}
                </div>
              )}
            </div>

            {toast.actionLabel && toast.actionId && onAction && (
              <button
                type="button"
                onClick={() => {
                  onAction(toast);
                  onDismiss(toast.id);
                }}
                className="px-2.5 min-h-[32px] rounded-lg bg-[#EF4444] hover:bg-[#DC2626] active:scale-95 text-[11px] font-bold text-white transition-all cursor-pointer shrink-0 whitespace-nowrap"
              >
                {toast.actionLabel}
              </button>
            )}

            <button
              type="button"
              onClick={() => onDismiss(toast.id)}
              aria-label="Dismiss notification"
              className="w-8 h-8 rounded-lg flex items-center justify-center text-[#8C8688] hover:text-white hover:bg-white/[0.08] transition-colors cursor-pointer shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        );
      })}
    </div>
  );
};
