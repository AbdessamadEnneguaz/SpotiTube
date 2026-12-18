import React from 'react';
import { X, Moon, Check } from 'lucide-react';

interface SleepTimerModalProps {
  isOpen: boolean;
  onClose: () => void;
  activeTimerMinutes: number | null;
  onSetTimer: (minutes: number | null) => void;
}

export const SleepTimerModal: React.FC<SleepTimerModalProps> = ({
  isOpen,
  onClose,
  activeTimerMinutes,
  onSetTimer
}) => {
  if (!isOpen) return null;

  const options: { label: string; minutes: number | null }[] = [
    { label: '5 minutes', minutes: 5 },
    { label: '15 minutes', minutes: 15 },
    { label: '30 minutes', minutes: 30 },
    { label: '45 minutes', minutes: 45 },
    { label: '1 hour', minutes: 60 },
    { label: 'End of track', minutes: -1 },
    { label: 'Turn off timer', minutes: null }
  ];

  return (
    <div
      className="fixed inset-0 z-50 bg-black/55 dark:bg-black/82 flex items-center justify-center p-4 select-none"
      onClick={onClose}
    >
      <div
        className="bg-white dark:bg-[#110E0F] border border-zinc-900/12 dark:border-white/14 w-full max-w-sm rounded-2xl p-5 shadow-2xl relative text-zinc-900 dark:text-[#F4F1F1]"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          onClick={onClose}
          aria-label="Close Sleep Timer"
          className="absolute top-4 right-4 text-zinc-500 hover:text-zinc-950 dark:text-[#A39E9F] dark:hover:text-white p-1.5 rounded-lg hover:bg-zinc-900/[0.06] dark:hover:bg-white/[0.06] transition-colors cursor-pointer"
        >
          <X className="w-5 h-5" />
        </button>

        <div className="flex items-center gap-3 mb-4">
          <div className="w-9 h-9 rounded-xl bg-zinc-900/[0.07] text-zinc-900 dark:bg-[#EF2323]/15 dark:text-[#FF443A] flex items-center justify-center">
            <Moon className="w-5 h-5" />
          </div>
          <div>
            <h2 className="font-display text-base font-bold text-zinc-950 dark:text-white">Sleep Timer</h2>
            <p className="text-xs text-zinc-500 dark:text-[#A39E9F]">Pause playback automatically</p>
          </div>
        </div>

        <div className="space-y-1">
          {options.map((opt) => {
            const isSelected = activeTimerMinutes === opt.minutes;
            return (
              <button
                type="button"
                key={opt.label}
                onClick={() => {
                  onSetTimer(opt.minutes);
                  onClose();
                }}
                className={`w-full flex items-center justify-between px-3.5 py-2.5 rounded-xl text-xs font-semibold active:scale-[0.98] transition-all cursor-pointer ${
                  isSelected
                    ? 'bg-zinc-950 text-white dark:bg-[#EF2323] font-bold shadow-md'
                    : 'text-zinc-700 hover:bg-zinc-900/[0.06] dark:text-[#D0CBCC] dark:hover:bg-white/[0.06]'
                }`}
              >
                <span>{opt.label}</span>
                {isSelected && <Check className="w-4 h-4" />}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
};
