import React from 'react';
import { Home, Search, Library, PlusSquare } from 'lucide-react';
import { AppView } from '../types/music';
import { triggerHapticTap } from '../utils/touchGestures';

interface MobileNavProps {
  currentView: AppView;
  isLibraryDrawerOpen?: boolean;
  onNavigate: (view: AppView) => void;
  onToggleLibraryDrawer?: () => void;
  onOpenCreatePlaylist: () => void;
}

export const MobileNav: React.FC<MobileNavProps> = React.memo(({
  currentView,
  isLibraryDrawerOpen = false,
  onNavigate,
  onToggleLibraryDrawer,
  onOpenCreatePlaylist
}) => {
  const isHomeTab =
    currentView === 'home' ||
    currentView === 'countries' ||
    currentView === 'mixes' ||
    currentView === 'charts' ||
    currentView === 'recent';

  const activeCls = 'text-zinc-950 font-bold dark:text-[#EF4444] dark:font-semibold';
  const inactiveCls = 'text-zinc-500 hover:text-zinc-900 dark:text-[#A39E9F] dark:hover:text-white';

  return (
    <nav
      aria-label="Mobile Navigation"
      className="md:hidden mx-2 mb-1.5 rounded-2xl frame-3d-console px-2 pt-1 pb-[max(0.25rem,env(safe-area-inset-bottom))] grid grid-cols-4 items-center shrink-0 select-none z-40"
    >
      <button
        type="button"
        onClick={() => {
          triggerHapticTap();
          onNavigate('home');
        }}
        className={`flex flex-col items-center justify-center gap-0.5 min-h-[44px] rounded-xl transition-transform active:scale-95 cursor-pointer ${
          isHomeTab && !isLibraryDrawerOpen ? activeCls : inactiveCls
        }`}
      >
        <Home className="w-5 h-5" />
        <span className="text-[10px] leading-tight whitespace-nowrap">Home</span>
      </button>

      <button
        type="button"
        onClick={() => {
          triggerHapticTap();
          onNavigate('search');
        }}
        className={`flex flex-col items-center justify-center gap-0.5 min-h-[44px] rounded-xl transition-transform active:scale-95 cursor-pointer ${
          currentView === 'search' && !isLibraryDrawerOpen ? activeCls : inactiveCls
        }`}
      >
        <Search className="w-5 h-5" />
        <span className="text-[10px] leading-tight whitespace-nowrap">Search</span>
      </button>

      <button
        type="button"
        onClick={() => {
          triggerHapticTap();
          if (onToggleLibraryDrawer && !isLibraryDrawerOpen && currentView !== 'library') {
            onToggleLibraryDrawer();
          } else {
            onNavigate('library');
          }
        }}
        className={`flex flex-col items-center justify-center gap-0.5 min-h-[44px] rounded-xl transition-transform active:scale-95 cursor-pointer ${
          isLibraryDrawerOpen || currentView === 'library' || currentView === 'playlist'
            ? activeCls
            : inactiveCls
        }`}
      >
        <Library className="w-5 h-5" />
        <span className="text-[10px] leading-tight whitespace-nowrap">Library</span>
      </button>

      <button
        type="button"
        onClick={() => {
          triggerHapticTap();
          onOpenCreatePlaylist();
        }}
        className={`flex flex-col items-center justify-center gap-0.5 min-h-[44px] rounded-xl transition-transform active:scale-95 cursor-pointer ${inactiveCls}`}
      >
        <PlusSquare className="w-5 h-5" />
        <span className="text-[10px] leading-tight whitespace-nowrap">New Mix</span>
      </button>
    </nav>
  );
});
