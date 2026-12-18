import React, { useCallback, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Library,
  Plus,
  Heart,
  HardDriveDownload,
  Pin,
  Play,
  ChevronLeft,
  ChevronRight,
  GripVertical,
} from 'lucide-react';
import { AppView, OfflineTrackMetadata, Playlist, Track } from '../types/music';
import { CoverImage } from './CoverImage';
import { CURATED_TRACKS, DEFAULT_FAVORITES_COVER } from '../data/curatedTracks';
import { CachedTrackEntry } from '../utils/trackCache';
import { formatStorageBytes } from '../utils/offlineDb';
import {
  SidebarFilter,
  extractPopularArtists,
  getRecentTracksFeed,
  isNewLibraryUser,
} from '../utils/libraryFeed';
import {
  computeDrawerDragOffset,
  resolveDrawerSnapState,
} from '../utils/libraryDrawer';
import { triggerHapticTap } from '../utils/touchGestures';

interface SidebarProps {
  currentView: AppView;
  selectedPlaylistId: string | null;
  customPlaylists: Playlist[];
  likedCount: number;
  offlineTracks: OfflineTrackMetadata[];
  cachedTrackEntries: CachedTrackEntry[];
  currentTrack: Track | null;
  isDesktopOpen: boolean;
  onDesktopOpenChange: (open: boolean) => void;
  isMobileOpen: boolean;
  onMobileOpenChange: (open: boolean) => void;
  onNavigate: (view: AppView) => void;
  onOpenOfflineVault: () => void;
  onSelectPlaylist: (playlistId: string) => void;
  onPlayTrack: (track: Track, list?: Track[]) => void;
  onSelectArtist: (artistName: string) => void;
  onOpenLegal: (tab?: 'privacy' | 'terms' | 'dmca' | 'cookies') => void;
  onOpenCreatePlaylist: () => void;
}

const FILTER_OPTIONS: Array<{ id: SidebarFilter; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'playlists', label: 'Playlists' },
  { id: 'artists', label: 'Artists' },
  { id: 'offline', label: 'Offline' },
];

const MOBILE_DRAWER_WIDTH = 304;
const DESKTOP_DRAWER_WIDTH = 304;

export const Sidebar: React.FC<SidebarProps> = React.memo(({
  currentView,
  selectedPlaylistId,
  customPlaylists,
  likedCount,
  offlineTracks,
  cachedTrackEntries,
  currentTrack,
  isDesktopOpen,
  onDesktopOpenChange,
  isMobileOpen,
  onMobileOpenChange,
  onNavigate,
  onOpenOfflineVault,
  onSelectPlaylist,
  onPlayTrack,
  onSelectArtist,
  onOpenLegal,
  onOpenCreatePlaylist,
}) => {
  const [activeFilter, setActiveFilter] = useState<SidebarFilter>('all');

  // Interactive finger/mouse drag state (shared cleanly between mobile & desktop drawers)
  const [mobileDragX, setMobileDragX] = useState<number | null>(null);
  const mobileDragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    startTime: number;
    wasOpen: boolean;
    lockedAxis: 'none' | 'x' | 'y';
  } | null>(null);

  const [desktopDragX, setDesktopDragX] = useState<number | null>(null);
  const desktopDragRef = useRef<{
    pointerId: number;
    startX: number;
    startTime: number;
    wasOpen: boolean;
    moved: boolean;
  } | null>(null);

  const isBrandNewUser = useMemo(
    () =>
      isNewLibraryUser({
        cachedCount: cachedTrackEntries.length,
        customPlaylistCount: customPlaylists.length,
        offlineCount: offlineTracks.length,
      }),
    [cachedTrackEntries.length, customPlaylists.length, offlineTracks.length]
  );

  const recentTracks = useMemo(
    () => getRecentTracksFeed(cachedTrackEntries, 8),
    [cachedTrackEntries]
  );

  const sidebarArtists = useMemo(() => {
    if (cachedTrackEntries.length === 0) {
      return activeFilter === 'artists'
        ? extractPopularArtists([], CURATED_TRACKS, 6)
        : [];
    }
    return extractPopularArtists(cachedTrackEntries, [], 6);
  }, [cachedTrackEntries, activeFilter]);

  const validOfflineTracks = useMemo(
    () => offlineTracks.filter((item) => Boolean(item?.track?.youtubeId)),
    [offlineTracks]
  );

  const offlineTrackList = useMemo(
    () => validOfflineTracks.map((item) => item.track),
    [validOfflineTracks]
  );

  const showPlaylists = activeFilter === 'all' || activeFilter === 'playlists';
  const showArtists = activeFilter === 'all' || activeFilter === 'artists';
  const showOffline = activeFilter === 'all' || activeFilter === 'offline';

  // Mobile pointer handlers for swipe-open / swipe-close
  const handleMobilePointerDown = useCallback(
    (e: React.PointerEvent, wasOpen: boolean) => {
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
      mobileDragRef.current = {
        pointerId: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        startTime: performance.now(),
        wasOpen,
        lockedAxis: 'none',
      };
    },
    []
  );

  const handleMobilePointerMove = useCallback((e: React.PointerEvent) => {
    const drag = mobileDragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;

    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;
    if (drag.lockedAxis === 'none') {
      if (Math.abs(dx) < 6 && Math.abs(dy) < 6) return;
      drag.lockedAxis = Math.abs(dx) >= Math.abs(dy) ? 'x' : 'y';
    }
    if (drag.lockedAxis !== 'x') return;

    const offset = computeDrawerDragOffset({
      startX: drag.startX,
      currentX: e.clientX,
      isOpen: drag.wasOpen,
      drawerWidth: MOBILE_DRAWER_WIDTH,
    });
    setMobileDragX(offset);
  }, []);

  const handleMobilePointerEnd = useCallback(
    (e: React.PointerEvent) => {
      const drag = mobileDragRef.current;
      if (!drag || drag.pointerId !== e.pointerId) return;
      mobileDragRef.current = null;

      if (drag.lockedAxis !== 'x') {
        setMobileDragX(null);
        return;
      }

      const elapsed = Math.max(16, performance.now() - drag.startTime);
      const velocity = (e.clientX - drag.startX) / elapsed;
      const shouldOpen = resolveDrawerSnapState({
        startX: drag.startX,
        endX: e.clientX,
        isOpen: drag.wasOpen,
        drawerWidth: MOBILE_DRAWER_WIDTH,
        velocityPxPerMs: velocity,
      });

      setMobileDragX(null);
      if (shouldOpen !== drag.wasOpen) {
        triggerHapticTap();
      }
      onMobileOpenChange(shouldOpen);
    },
    [onMobileOpenChange]
  );

  // Desktop pointer handlers for drag-grip slide open / close
  const handleDesktopPointerDown = useCallback(
    (e: React.PointerEvent, wasOpen: boolean) => {
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
      desktopDragRef.current = {
        pointerId: e.pointerId,
        startX: e.clientX,
        startTime: performance.now(),
        wasOpen,
        moved: false,
      };
    },
    []
  );

  const handleDesktopPointerMove = useCallback((e: React.PointerEvent) => {
    const drag = desktopDragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    if (Math.abs(e.clientX - drag.startX) > 4) {
      drag.moved = true;
    }
    if (!drag.moved) return;

    const offset = computeDrawerDragOffset({
      startX: drag.startX,
      currentX: e.clientX,
      isOpen: drag.wasOpen,
      drawerWidth: DESKTOP_DRAWER_WIDTH,
    });
    setDesktopDragX(offset);
  }, []);

  const handleDesktopPointerEnd = useCallback(
    (e: React.PointerEvent) => {
      const drag = desktopDragRef.current;
      if (!drag || drag.pointerId !== e.pointerId) return;
      desktopDragRef.current = null;

      if (!drag.moved) {
        setDesktopDragX(null);
        onDesktopOpenChange(!drag.wasOpen);
        return;
      }

      const elapsed = Math.max(16, performance.now() - drag.startTime);
      const velocity = (e.clientX - drag.startX) / elapsed;
      const shouldOpen = resolveDrawerSnapState({
        startX: drag.startX,
        endX: e.clientX,
        isOpen: drag.wasOpen,
        drawerWidth: DESKTOP_DRAWER_WIDTH,
        velocityPxPerMs: velocity,
      });
      setDesktopDragX(null);
      onDesktopOpenChange(shouldOpen);
    },
    [onDesktopOpenChange]
  );

  const closeMobileIfOpen = useCallback(() => {
    if (isMobileOpen) {
      onMobileOpenChange(false);
    }
  }, [isMobileOpen, onMobileOpenChange]);

  const renderLibraryInner = (isMobileDrawer: boolean) => (
    <>
      {/* Your Library Header */}
      <div className="px-4 pt-3.5 pb-2.5 flex items-center justify-between gap-2 shrink-0">
        <button
          type="button"
          onClick={() => {
            onNavigate('library');
            closeMobileIfOpen();
          }}
          className={`flex items-center gap-2.5 text-left transition-colors cursor-pointer group ${
            currentView === 'library'
              ? 'text-zinc-950 dark:text-white'
              : 'text-zinc-700 hover:text-zinc-950 dark:text-zinc-300 dark:hover:text-white'
          }`}
        >
          <Library className="w-5 h-5 shrink-0 text-[#EF4444] transition-transform group-hover:scale-105" />
          <span className="font-display font-bold text-base tracking-tight">
            Your Library
          </span>
        </button>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => {
              onOpenCreatePlaylist();
              closeMobileIfOpen();
            }}
            title="Create Playlist"
            aria-label="Create Playlist"
            className="w-8 h-8 rounded-full bg-zinc-900/[0.06] hover:bg-zinc-900/[0.12] dark:bg-zinc-900/90 dark:hover:bg-zinc-800 text-zinc-700 hover:text-zinc-950 dark:text-zinc-300 dark:hover:text-white flex items-center justify-center transition-colors cursor-pointer border border-zinc-900/10 dark:border-white/[0.08]"
          >
            <Plus className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={() =>
              isMobileDrawer
                ? onMobileOpenChange(false)
                : onDesktopOpenChange(false)
            }
            title="Hide Your Library"
            aria-label="Collapse Your Library"
            className="w-8 h-8 rounded-full bg-zinc-900/[0.06] hover:bg-[#EF4444]/15 dark:bg-zinc-900/90 dark:hover:bg-[#EF4444]/20 text-zinc-700 hover:text-[#DC2626] dark:text-zinc-300 dark:hover:text-[#FF6B63] flex items-center justify-center transition-colors cursor-pointer border border-zinc-900/10 dark:border-white/[0.08]"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Interactive Filter Pills */}
      <div className="px-4 pb-3 flex items-center gap-1.5 overflow-x-auto scrollbar-none shrink-0">
        {FILTER_OPTIONS.map((pill) => {
          const isSelected = activeFilter === pill.id;
          return (
            <button
              key={pill.id}
              type="button"
              onClick={() => setActiveFilter(pill.id)}
              className={`px-3 py-1.5 rounded-full text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                isSelected
                  ? 'bg-zinc-900 text-white dark:bg-white dark:text-zinc-950 shadow-sm'
                  : 'bg-zinc-900/[0.06] text-zinc-700 hover:bg-zinc-900/[0.12] hover:text-zinc-950 dark:bg-zinc-900/85 dark:text-zinc-300 dark:hover:bg-zinc-800 dark:hover:text-white'
              }`}
            >
              {pill.label}
            </button>
          );
        })}
      </div>

      {/* Dynamic Per-User Library Feed */}
      <div className="flex-1 overflow-y-auto px-2 pb-2 space-y-1 scrollbar-thin touch-pan-y">
        {/* Pinned: Saved Favorites */}
        {showPlaylists && (
          <button
            type="button"
            onClick={() => {
              onSelectPlaylist('liked');
              closeMobileIfOpen();
            }}
            className={`w-full flex items-center gap-3 px-2.5 py-2 rounded-xl transition-colors text-left cursor-pointer group ${
              selectedPlaylistId === 'liked'
                ? 'bg-[#EF4444]/14 dark:bg-white/[0.11] text-zinc-950 dark:text-white'
                : 'hover:bg-zinc-900/[0.05] dark:hover:bg-white/[0.06] text-zinc-800 dark:text-zinc-200'
            }`}
          >
            <div className="relative w-11 h-11 rounded-lg overflow-hidden shrink-0 bg-gradient-to-br from-[#EF4444] via-[#B91C1C] to-[#29080A]">
              <CoverImage
                src={DEFAULT_FAVORITES_COVER}
                alt="Saved Favorites"
                className="w-full h-full object-cover opacity-55 mix-blend-luminosity"
              />
              <div className="absolute inset-0 flex items-center justify-center">
                <Heart className="w-4 h-4 text-white fill-current drop-shadow" />
              </div>
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-[13px] font-semibold truncate text-zinc-950 dark:text-white">
                Saved Favorites
              </div>
              <div className="text-[11px] text-zinc-600 dark:text-zinc-400 flex items-center gap-1.5 truncate tabular-nums">
                <Pin className="w-3 h-3 text-[#EF4444] shrink-0 fill-current" />
                <span>Playlist · {likedCount} {likedCount === 1 ? 'track' : 'tracks'}</span>
              </div>
            </div>
          </button>
        )}

        {/* Pinned: Offline Vault */}
        {showOffline && (
          <button
            type="button"
            onClick={() => {
              onOpenOfflineVault();
              closeMobileIfOpen();
            }}
            className={`w-full flex items-center gap-3 px-2.5 py-2 rounded-xl transition-colors text-left cursor-pointer group ${
              currentView === 'library'
                ? 'bg-[#EF4444]/14 dark:bg-white/[0.11] text-zinc-950 dark:text-white'
                : 'hover:bg-zinc-900/[0.05] dark:hover:bg-white/[0.06] text-zinc-800 dark:text-zinc-200'
            }`}
          >
            <div className="w-11 h-11 rounded-lg shrink-0 bg-zinc-900 dark:bg-gradient-to-br dark:from-[#2B0A0D] dark:to-[#110C0D] border border-zinc-900/10 dark:border-[#EF4444]/35 flex items-center justify-center text-white dark:text-[#EF4444]">
              <HardDriveDownload className="w-5 h-5" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-[13px] font-semibold truncate text-zinc-950 dark:text-white">
                Offline Vault
              </div>
              <div className="text-[11px] text-zinc-600 dark:text-zinc-400 flex items-center gap-1.5 truncate tabular-nums">
                <Pin className="w-3 h-3 text-[#EF4444] shrink-0 fill-current" />
                <span>
                  Offline · {validOfflineTracks.length}{' '}
                  {validOfflineTracks.length === 1 ? 'track' : 'tracks'}
                </span>
              </div>
            </div>
          </button>
        )}

        {/* Custom User Playlists */}
        {showPlaylists &&
          customPlaylists.map((playlist) => {
            const isSelected = selectedPlaylistId === playlist.id;
            return (
              <button
                type="button"
                key={playlist.id}
                onClick={() => {
                  onSelectPlaylist(playlist.id);
                  closeMobileIfOpen();
                }}
                className={`w-full flex items-center gap-3 px-2.5 py-2 rounded-xl transition-colors text-left cursor-pointer group ${
                  isSelected
                    ? 'bg-[#EF4444]/14 dark:bg-white/[0.11] text-zinc-950 dark:text-white'
                    : 'hover:bg-zinc-900/[0.05] dark:hover:bg-white/[0.06] text-zinc-800 dark:text-zinc-200'
                }`}
              >
                <CoverImage
                  src={playlist.coverImage}
                  alt={playlist.name}
                  youtubeId={playlist.tracks[0]?.youtubeId}
                  className="w-11 h-11 rounded-lg object-cover shrink-0 bg-zinc-200 dark:bg-zinc-900"
                />
                <div className="min-w-0 flex-1">
                  <div className="text-[13px] font-semibold truncate text-zinc-950 dark:text-white">
                    {playlist.name}
                  </div>
                  <div className="text-[11px] text-zinc-600 dark:text-zinc-400 truncate tabular-nums">
                    Playlist · {playlist.tracks.length} tracks
                  </div>
                </div>
              </button>
            );
          })}

        {/* Offline Tracks List when Offline Pill is Selected */}
        {activeFilter === 'offline' && (
          <div className="pt-2 space-y-1">
            {validOfflineTracks.length === 0 ? (
              <div className="mx-1.5 mt-2 rounded-xl bg-zinc-900/[0.04] dark:bg-zinc-900/85 border border-zinc-900/10 dark:border-white/[0.06] p-3.5 space-y-2.5">
                <div className="text-xs font-bold text-zinc-950 dark:text-white">
                  No offline tracks yet
                </div>
                <p className="text-[11px] text-zinc-600 dark:text-zinc-400 leading-relaxed">
                  Cliquez sur Télécharger dans le lecteur pour écouter hors-ligne et installer vos morceaux.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    onNavigate('charts');
                    closeMobileIfOpen();
                  }}
                  className="px-3.5 py-1.5 rounded-full bg-zinc-900 text-white dark:bg-white dark:text-zinc-950 text-[11px] font-bold hover:scale-[1.02] transition-transform cursor-pointer"
                >
                  Browse Charts
                </button>
              </div>
            ) : (
              validOfflineTracks.map((entry) => {
                const isActive = currentTrack?.youtubeId === entry.youtubeId;
                return (
                  <button
                    key={entry.youtubeId}
                    type="button"
                    onClick={() => {
                      onPlayTrack(entry.track, offlineTrackList);
                      closeMobileIfOpen();
                    }}
                    className={`w-full flex items-center gap-3 px-2.5 py-2 rounded-xl transition-colors text-left cursor-pointer group ${
                      isActive
                        ? 'bg-[#EF4444]/12 dark:bg-white/[0.09] text-[#DC2626] dark:text-[#EF4444]'
                        : 'hover:bg-zinc-900/[0.05] dark:hover:bg-white/[0.06] text-zinc-800 dark:text-zinc-200'
                    }`}
                  >
                    <CoverImage
                      src={entry.track.thumbnail}
                      alt={entry.track.title}
                      youtubeId={entry.youtubeId}
                      className="w-10 h-10 rounded-lg object-cover shrink-0 bg-zinc-200 dark:bg-zinc-900"
                    />
                    <div className="min-w-0 flex-1">
                      <div
                        className={`text-[13px] font-medium truncate ${
                          isActive
                            ? 'text-[#DC2626] dark:text-[#EF4444]'
                            : 'text-zinc-950 dark:text-white'
                        }`}
                      >
                        {entry.track.title}
                      </div>
                      <div className="text-[11px] text-zinc-600 dark:text-zinc-400 truncate tabular-nums">
                        {entry.track.artist} · {formatStorageBytes(entry.sizeBytes + entry.coverSizeBytes)}
                      </div>
                    </div>
                    <Play className="w-3.5 h-3.5 text-zinc-500 dark:text-zinc-400 opacity-0 group-hover:opacity-100 shrink-0 fill-current" />
                  </button>
                );
              })
            )}
          </div>
        )}

        {/* Frequently Played Artists (Circular Avatars) */}
        {showArtists && sidebarArtists.length > 0 && (
          <div className="pt-1 space-y-1">
            {activeFilter === 'artists' && (
              <div className="px-2.5 pb-1 text-[11px] font-semibold text-zinc-500">
                {cachedTrackEntries.length > 0 ? 'Frequent Artists' : 'Popular Artists'}
              </div>
            )}
            {sidebarArtists.map((artist) => (
              <button
                key={artist.name}
                type="button"
                onClick={() => {
                  onSelectArtist(artist.name);
                  closeMobileIfOpen();
                }}
                className="w-full flex items-center gap-3 px-2.5 py-2 rounded-xl hover:bg-zinc-900/[0.05] dark:hover:bg-white/[0.06] transition-colors text-left cursor-pointer group"
              >
                <CoverImage
                  src={artist.image}
                  alt={artist.name}
                  youtubeId={artist.youtubeId}
                  className="w-11 h-11 rounded-full object-cover shrink-0 bg-zinc-200 dark:bg-zinc-900 border border-zinc-900/10 dark:border-white/[0.08]"
                />
                <div className="min-w-0 flex-1">
                  <div className="text-[13px] font-semibold truncate text-zinc-950 dark:text-white">
                    {artist.name}
                  </div>
                  <div className="text-[11px] text-zinc-600 dark:text-zinc-400 truncate">
                    Artist{artist.playCount > 0 ? ` · ${artist.playCount} plays` : ''}
                  </div>
                </div>
              </button>
            ))}
          </div>
        )}

        {/* Recently Played Tracks (when user has history under 'All') */}
        {activeFilter === 'all' && recentTracks.length > 0 && (
          <div className="pt-2 space-y-1">
            <div className="px-2.5 pb-1 text-[11px] font-semibold text-zinc-500">
              Recently Played
            </div>
            {recentTracks.map((track) => {
              const isActive = currentTrack?.youtubeId === track.youtubeId;
              return (
                <button
                  key={track.youtubeId}
                  type="button"
                  onClick={() => {
                    onPlayTrack(track, recentTracks);
                    closeMobileIfOpen();
                  }}
                  className={`w-full flex items-center gap-3 px-2.5 py-2 rounded-xl transition-colors text-left cursor-pointer group ${
                    isActive
                      ? 'bg-[#EF4444]/12 dark:bg-white/[0.09]'
                      : 'hover:bg-zinc-900/[0.05] dark:hover:bg-white/[0.06]'
                  }`}
                >
                  <CoverImage
                    src={track.thumbnail}
                    alt={track.title}
                    youtubeId={track.youtubeId}
                    className="w-11 h-11 rounded-lg object-cover shrink-0 bg-zinc-200 dark:bg-zinc-900"
                  />
                  <div className="min-w-0 flex-1">
                    <div
                      className={`text-[13px] font-medium truncate ${
                        isActive
                          ? 'text-[#DC2626] dark:text-[#EF4444]'
                          : 'text-zinc-950 dark:text-white'
                      }`}
                    >
                      {track.title}
                    </div>
                    <div className="text-[11px] text-zinc-600 dark:text-zinc-400 truncate">
                      Track · {track.artist}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        )}

        {/* Brand-New User Starter Cards */}
        {isBrandNewUser && (activeFilter === 'all' || activeFilter === 'playlists') && (
          <div className="pt-2 px-1 space-y-2.5">
            <div className="rounded-xl bg-zinc-900/[0.04] dark:bg-zinc-900/85 border border-zinc-900/10 dark:border-white/[0.06] p-3.5 space-y-2">
              <div className="text-[13px] font-bold text-zinc-950 dark:text-white">
                Create your first playlist
              </div>
              <p className="text-[11px] text-zinc-600 dark:text-zinc-400 leading-relaxed">
                It&apos;s easy, we&apos;ll help you build your custom mix.
              </p>
              <button
                type="button"
                onClick={() => {
                  onOpenCreatePlaylist();
                  closeMobileIfOpen();
                }}
                className="px-3.5 py-1.5 rounded-full bg-zinc-900 text-white dark:bg-white dark:text-zinc-950 text-xs font-bold hover:scale-[1.03] transition-transform cursor-pointer"
              >
                Create playlist
              </button>
            </div>

            <div className="rounded-xl bg-zinc-900/[0.04] dark:bg-zinc-900/85 border border-zinc-900/10 dark:border-white/[0.06] p-3.5 space-y-2">
              <div className="text-[13px] font-bold text-zinc-950 dark:text-white">
                Explore World Mixes
              </div>
              <p className="text-[11px] text-zinc-600 dark:text-zinc-400 leading-relaxed">
                Stream global playlists across 10+ countries and scenes.
              </p>
              <button
                type="button"
                onClick={() => {
                  onNavigate('mixes');
                  closeMobileIfOpen();
                }}
                className="px-3.5 py-1.5 rounded-full bg-zinc-900/[0.08] hover:bg-zinc-900/[0.14] text-zinc-900 dark:bg-white/10 dark:hover:bg-white/15 dark:text-white text-xs font-bold transition-colors cursor-pointer"
              >
                Browse mixes
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Quiet Legal Footer */}
      <div className="px-4 py-3 border-t border-zinc-900/10 dark:border-white/[0.06] flex items-center flex-wrap gap-x-2 gap-y-1 text-[11px] text-zinc-500 shrink-0">
        <button
          type="button"
          onClick={() => {
            onOpenLegal('privacy');
            closeMobileIfOpen();
          }}
          className="hover:text-zinc-900 dark:hover:text-zinc-200 transition-colors cursor-pointer"
        >
          Privacy
        </button>
        <span aria-hidden="true">·</span>
        <button
          type="button"
          onClick={() => {
            onOpenLegal('terms');
            closeMobileIfOpen();
          }}
          className="hover:text-zinc-900 dark:hover:text-zinc-200 transition-colors cursor-pointer"
        >
          Terms
        </button>
        <span aria-hidden="true">·</span>
        <button
          type="button"
          onClick={() => {
            onOpenLegal('dmca');
            closeMobileIfOpen();
          }}
          className="hover:text-zinc-900 dark:hover:text-zinc-200 transition-colors cursor-pointer"
        >
          DMCA
        </button>
        <span aria-hidden="true">·</span>
        <button
          type="button"
          onClick={() => {
            onOpenLegal('cookies');
            closeMobileIfOpen();
          }}
          className="hover:text-zinc-900 dark:hover:text-zinc-200 transition-colors cursor-pointer"
        >
          Cookies
        </button>
      </div>
    </>
  );

  // Compute mobile slide progress
  const isMobileVisible = isMobileOpen || mobileDragX !== null;
  const mobileTranslatePx =
    mobileDragX !== null ? mobileDragX : isMobileOpen ? 0 : -MOBILE_DRAWER_WIDTH;

  const desktopDragRatio =
    desktopDragX !== null
      ? Math.max(0, Math.min(1, 1 + desktopDragX / DESKTOP_DRAWER_WIDTH))
      : isDesktopOpen
        ? 1
        : 0;

  return (
    <>
      {/* Desktop Interactive Collapsible / Draggable Library Panel */}
      <div className="hidden md:flex items-stretch h-full shrink-0 relative z-20">
        <aside
          aria-label="Your Library"
          style={
            desktopDragX !== null
              ? {
                  width: `${Math.round(desktopDragRatio * 304)}px`,
                  opacity: Math.max(0.15, desktopDragRatio),
                }
              : undefined
          }
          className={`relative h-full bg-white/94 dark:bg-zinc-950/90 border border-zinc-900/10 dark:border-white/[0.08] rounded-2xl flex flex-col text-zinc-600 dark:text-zinc-400 text-sm overflow-hidden shadow-[0_12px_32px_-16px_rgba(15,23,42,0.18)] dark:shadow-[0_16px_44px_-16px_rgba(0,0,0,0.45)] ${
            desktopDragX === null
              ? 'transition-[width,opacity,transform] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]'
              : ''
          } ${
            desktopDragX === null
              ? isDesktopOpen
                ? 'w-72 lg:w-80 opacity-100 mr-2'
                : 'w-0 opacity-0 pointer-events-none border-0 mr-0'
              : 'mr-2'
          }`}
        >
          {renderLibraryInner(false)}

          {/* Interactive Right-Edge Drag Handle to Swipe/Drag Library Shut */}
          {isDesktopOpen && (
            <div
              role="separator"
              aria-orientation="vertical"
              aria-label="Drag to hide Your Library"
              title="Drag left or click to tuck Your Library"
              onPointerDown={(e) => handleDesktopPointerDown(e, true)}
              onPointerMove={handleDesktopPointerMove}
              onPointerUp={handleDesktopPointerEnd}
              onPointerCancel={handleDesktopPointerEnd}
              className="absolute inset-y-4 right-0 w-3 flex items-center justify-center cursor-grab active:cursor-grabbing touch-none group/grip z-10"
            >
              <span className="w-1 h-10 rounded-full bg-zinc-900/15 dark:bg-white/15 group-hover/grip:bg-[#EF4444]/80 transition-colors" />
            </div>
          )}
        </aside>

        {/* Desktop Left-Edge Pull Tab when Your Library is tucked away */}
        {!isDesktopOpen && desktopDragX === null && (
          <button
            type="button"
            onPointerDown={(e) => handleDesktopPointerDown(e, false)}
            onPointerMove={handleDesktopPointerMove}
            onPointerUp={handleDesktopPointerEnd}
            onPointerCancel={handleDesktopPointerEnd}
            aria-label="Pull or click to open Your Library"
            title="Pull right or click to open Your Library"
            className="self-center mr-1.5 w-9 py-4 rounded-r-2xl rounded-l-md bg-white/82 dark:bg-zinc-950/78 hover:bg-white dark:hover:bg-zinc-900 backdrop-blur-xl border border-zinc-900/12 dark:border-white/[0.1] hover:border-[#EF4444]/45 text-zinc-700 dark:text-zinc-200 hover:text-[#EF4444] shadow-[0_10px_28px_rgba(0,0,0,0.35)] flex flex-col items-center justify-center gap-2 transition-all cursor-grab active:cursor-grabbing touch-none group"
          >
            <Library className="w-4 h-4 text-[#EF4444]" />
            <GripVertical className="w-3.5 h-3.5 opacity-60 group-hover:opacity-100" />
            <ChevronRight className="w-3.5 h-3.5 group-hover:translate-x-0.5 transition-transform" />
          </button>
        )}
      </div>

      {/* Mobile Finger-Swipeable Slide-Over Drawer + Left-Edge Pull Handle (portaled above Header/PlayerBar) */}
      {typeof document !== 'undefined' &&
        !isMobileOpen &&
        mobileDragX === null &&
        createPortal(
          <button
            type="button"
            onClick={() => onMobileOpenChange(true)}
            onPointerDown={(e) => handleMobilePointerDown(e, false)}
            onPointerMove={handleMobilePointerMove}
            onPointerUp={handleMobilePointerEnd}
            onPointerCancel={handleMobilePointerEnd}
            aria-label="Swipe or tap to open Your Library"
            className="md:hidden fixed left-0 top-[52%] -translate-y-1/2 z-[35] w-4 h-16 rounded-r-xl bg-white/92 dark:bg-zinc-950/88 border border-l-0 border-zinc-900/15 dark:border-white/15 shadow-[2px_6px_16px_rgba(0,0,0,0.22)] flex flex-col items-center justify-center text-zinc-700 dark:text-[#EF4444] cursor-pointer touch-none active:scale-95 transition-transform"
          >
            <span className="w-1 h-6 rounded-full bg-zinc-700/70 dark:bg-[#EF4444]/85" />
          </button>,
          document.body
        )}

      {typeof document !== 'undefined' &&
        isMobileVisible &&
        createPortal(
          <div className="md:hidden fixed inset-0 z-[70]">
            {/* Backdrop Scrim */}
            <div
              onClick={() => onMobileOpenChange(false)}
              className="absolute inset-0 bg-black/50 transition-opacity duration-200"
              style={{
                opacity: Math.max(0, Math.min(1, 1 + mobileTranslatePx / MOBILE_DRAWER_WIDTH)),
              }}
            />

            {/* Interactive Finger-Tracking Drawer */}
            <aside
              aria-label="Your Library Drawer"
              onPointerDown={(e) => handleMobilePointerDown(e, true)}
              onPointerMove={handleMobilePointerMove}
              onPointerUp={handleMobilePointerEnd}
              onPointerCancel={handleMobilePointerEnd}
              style={{
                width: `${MOBILE_DRAWER_WIDTH}px`,
                transform: `translate3d(${mobileTranslatePx}px, 0, 0)`,
              }}
              className={`absolute inset-y-2 left-2 max-w-[84vw] bg-white dark:bg-[#0D0B0C] border border-zinc-900/12 dark:border-white/[0.1] rounded-2xl flex flex-col text-zinc-700 dark:text-zinc-300 text-sm overflow-hidden shadow-[0_22px_56px_rgba(0,0,0,0.45)] ${
                mobileDragX === null
                  ? 'transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]'
                  : ''
              }`}
            >
              {renderLibraryInner(true)}

              {/* Subtle Finger Swipe Grip Indicator on Drawer Right Edge */}
              <div
                aria-hidden="true"
                className="absolute inset-y-0 right-1 flex items-center pointer-events-none"
              >
                <span className="w-1 h-10 rounded-full bg-zinc-900/15 dark:bg-white/20" />
              </div>
            </aside>
          </div>,
          document.body
        )}
    </>
  );
});
