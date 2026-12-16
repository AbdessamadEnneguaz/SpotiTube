import React from 'react';
import { Home, Search, Library, PlusSquare } from 'lucide-react';
import { AppView } from '../types/music';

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

  return (
    <nav
      aria-label="Mobile Navigation"
      className="md:hidden mx-2 mb-1.5 rounded-2xl frame-3d-console backdrop-blur-md px-2 pt-1 pb-[max(0.25rem,env(safe-area-inset-bottom))] grid grid-cols-4 items-center shrink-0 select-none z-40"
    >
      <button
        type="button"
        onClick={() => onNavigate('home')}
        className={`flex flex-col items-center justify-center gap-0.5 min-h-[44px] rounded-xl transition-colors cursor-pointer ${
          isHomeTab && !isLibraryDrawerOpen
            ? 'text-[#EF4444] font-semibold'
            : 'text-zinc-600 hover:text-zinc-950 dark:text-[#A39E9F] dark:hover:text-white'
        }`}
      >
        <Home className="w-5 h-5" />
        <span className="text-[10px] leading-tight whitespace-nowrap">Home</span>
      </button>

      <button
        type="button"
        onClick={() => onNavigate('search')}
        className={`flex flex-col items-center justify-center gap-0.5 min-h-[44px] rounded-xl transition-colors cursor-pointer ${
          currentView === 'search' && !isLibraryDrawerOpen
            ? 'text-[#EF4444] font-semibold'
            : 'text-zinc-600 hover:text-zinc-950 dark:text-[#A39E9F] dark:hover:text-white'
        }`}
      >
        <Search className="w-5 h-5" />
        <span className="text-[10px] leading-tight whitespace-nowrap">Search</span>
      </button>

      <button
        type="button"
        onClick={() => {
          if (onToggleLibraryDrawer && !isLibraryDrawerOpen && currentView !== 'library') {
            onToggleLibraryDrawer();
          } else {
            onNavigate('library');
          }
        }}
        className={`flex flex-col items-center justify-center gap-0.5 min-h-[44px] rounded-xl transition-colors cursor-pointer ${
          isLibraryDrawerOpen || currentView === 'library' || currentView === 'playlist'
            ? 'text-[#EF4444] font-semibold'
            : 'text-zinc-600 hover:text-zinc-950 dark:text-[#A39E9F] dark:hover:text-white'
        }`}
      >
        <Library className="w-5 h-5" />
        <span className="text-[10px] leading-tight whitespace-nowrap">Library</span>
      </button>

      <button
        type="button"
        onClick={onOpenCreatePlaylist}
        className="flex flex-col items-center justify-center gap-0.5 min-h-[44px] rounded-xl text-zinc-600 hover:text-zinc-950 dark:text-[#A39E9F] dark:hover:text-white transition-colors cursor-pointer"
      >
        <PlusSquare className="w-5 h-5" />
        <span className="text-[10px] leading-tight whitespace-nowrap">New Mix</span>
      </button>
    </nav>
  );
});
