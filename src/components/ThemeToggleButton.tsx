import React from 'react';
import { Sun, Moon } from 'lucide-react';
import { AppThemeMode } from '../utils/theme';

interface ThemeToggleButtonProps {
  theme: AppThemeMode;
  onToggle: () => void;
  compact?: boolean;
}

export const ThemeToggleButton: React.FC<ThemeToggleButtonProps> = ({
  theme,
  onToggle,
  compact = false,
}) => {
  const isDark = theme === 'dark';

  return (
    <button
      type="button"
      onClick={onToggle}
      role="switch"
      aria-checked={!isDark}
      aria-label={isDark ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
      title={isDark ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
      className={`group relative inline-flex items-center rounded-full border transition-all duration-200 cursor-pointer shrink-0 select-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#EF4444] ${
        compact ? 'h-7 w-[48px] p-[3px]' : 'h-9 px-1.5 gap-1.5 min-w-[84px] lg:min-w-[104px]'
      } ${
        isDark
          ? 'bg-zinc-900/90 border-white/12 hover:border-[#EF4444]/50 shadow-[inset_0_1px_0_rgba(255,255,255,0.06),0_6px_16px_rgba(0,0,0,0.45)]'
          : 'bg-white/95 border-zinc-900/12 hover:border-[#EF4444]/45 shadow-[inset_0_1px_0_rgba(255,255,255,1),0_6px_16px_rgba(24,16,18,0.08)]'
      }`}
    >
      {/* Active Sliding Pill */}
      <span
        aria-hidden="true"
        className={`flex items-center justify-center rounded-full transition-all duration-200 shadow-sm ${
          compact ? 'w-[20px] h-[20px]' : 'w-6.5 h-6.5'
        } ${
          isDark
            ? 'translate-x-0 bg-gradient-to-br from-[#EF4444] to-[#991B1B] text-white shadow-[0_2px_10px_rgba(239,68,68,0.5)]'
            : compact
              ? 'translate-x-[20px] bg-gradient-to-br from-amber-400 to-orange-500 text-white shadow-[0_2px_10px_rgba(245,158,11,0.45)]'
              : 'translate-x-0 bg-gradient-to-br from-amber-400 to-orange-500 text-white shadow-[0_2px_10px_rgba(245,158,11,0.45)]'
        }`}
      >
        {isDark ? <Moon className={compact ? 'w-3 h-3' : 'w-3.5 h-3.5'} /> : <Sun className={compact ? 'w-3 h-3' : 'w-3.5 h-3.5'} />}
      </span>

      {!compact && (
        <span
          className={`text-xs font-bold tracking-tight pr-2 whitespace-nowrap ${
            isDark ? 'text-zinc-200 group-hover:text-white' : 'text-zinc-800 group-hover:text-zinc-950'
          }`}
        >
          <span className="hidden lg:inline">{isDark ? 'Dark' : 'Light'}</span>
          <span className="lg:hidden">{isDark ? 'Dark' : 'Light'}</span>
        </span>
      )}

      {/* Subtle Secondary Icon Track on Compact Mobile */}
      {compact && (
        <span
          aria-hidden="true"
          className={`pointer-events-none absolute flex items-center justify-center w-5 h-5 transition-opacity ${
            isDark
              ? 'right-1 text-zinc-400 opacity-70'
              : 'left-1 text-zinc-500 opacity-75'
          }`}
        >
          {isDark ? <Sun className="w-2.5 h-2.5" /> : <Moon className="w-2.5 h-2.5" />}
        </span>
      )}
    </button>
  );
};
