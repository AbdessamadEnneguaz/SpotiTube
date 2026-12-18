import React, { useMemo, useRef, useState } from 'react';
import {
  Play,
  Pause,
  Heart,
  HardDriveDownload,
  Globe2,
  SlidersHorizontal,
  RotateCw,
  TrendingUp,
} from 'lucide-react';
import { AppView, OfflineTrackMetadata, Playlist, Track } from '../types/music';
import { CoverImage } from '../components/CoverImage';
import { HeroArtistStage } from '../components/HeroArtistStage';
import {
  CURATED_TRACKS,
  DEFAULT_FAVORITES_COVER,
  PLAYLISTS,
} from '../data/curatedTracks';
import { CachedTrackEntry } from '../utils/trackCache';
import {
  buildQuickAccessItems,
  extractPopularArtists,
  QuickAccessItem,
} from '../utils/libraryFeed';

interface HomePageProps {
  featuredTracks: Track[];
  dailyTopTracks: Track[];
  dailyDateLabel: string;
  isRefreshingDailyTop?: boolean;
  cachedTrackEntries: CachedTrackEntry[];
  offlineTracks: OfflineTrackMetadata[];
  likedCount: number;
  currentTrack: Track | null;
  isPlaying: boolean;
  currentTime?: number;
  duration?: number;
  cachedYoutubeIds: Set<string>;
  offlineSavedIds?: Set<string>;
  isOfflineMode: boolean;
  countriesCount: number;
  onNavigatePage: (view: AppView) => void;
  onOpenDailyChart?: () => void;
  onRefreshDailyTop?: () => void;
  onOpenPlaylist: (playlistId: string) => void;
  onOpenOfflineVault: () => void;
  onOpenAudioSettings?: () => void;
  onOpenLyrics?: () => void;
  onPrevious?: () => void;
  onNext?: () => void;
  onSaveOffline?: (track: Track) => void;
  onSelectArtist: (artistName: string) => void;
  onInspectTrack: (track: Track, list: Track[]) => void;
  onPlayToggleTrack: (track: Track, list: Track[]) => void;
}

type HomeVibeKey = 'all' | 'energy' | 'chill' | 'global' | 'bass';

const HOME_VIBES: Array<{ id: HomeVibeKey; label: string }> = [
  { id: 'all', label: 'All Vibes' },
  { id: 'energy', label: 'High Energy' },
  { id: 'bass', label: 'Bass & Hip-Hop' },
  { id: 'global', label: 'Afro & Global' },
  { id: 'chill', label: 'Chill & Acoustic' },
];

function matchesVibe(track: Track, vibe: HomeVibeKey): boolean {
  if (vibe === 'all') return true;
  if (vibe === 'energy') {
    return track.genre === 'pop' || track.genre === 'electronic' || track.genre === 'kpop';
  }
  if (vibe === 'bass') {
    return track.genre === 'hiphop' || track.genre === 'rap' || track.genre === 'electronic';
  }
  if (vibe === 'global') {
    return (
      track.genre === 'afrobeats' ||
      track.genre === 'chaabi' ||
      track.genre === 'rai' ||
      track.genre === 'latin' ||
      track.genre === 'global'
    );
  }
  return track.genre === 'global' || track.genre === 'pop' || track.genre === 'other';
}

export const HomePage: React.FC<HomePageProps> = React.memo(({
  featuredTracks,
  dailyTopTracks,
  dailyDateLabel,
  isRefreshingDailyTop = false,
  cachedTrackEntries,
  offlineTracks,
  likedCount,
  currentTrack,
  isPlaying,
  currentTime = 0,
  duration = 0,
  cachedYoutubeIds,
  offlineSavedIds,
  isOfflineMode,
  countriesCount,
  onNavigatePage,
  onOpenDailyChart,
  onRefreshDailyTop,
  onOpenPlaylist,
  onOpenOfflineVault,
  onOpenAudioSettings,
  onOpenLyrics,
  onPrevious,
  onNext,
  onSaveOffline,
  onSelectArtist,
  onInspectTrack,
  onPlayToggleTrack,
}) => {
  const [activeVibe, setActiveVibe] = useState<HomeVibeKey>('all');
  const dailyChartSectionRef = useRef<HTMLElement>(null);

  const quickAccessItems = useMemo(
    () =>
      buildQuickAccessItems({
        cachedEntries: cachedTrackEntries,
        curatedTracks: CURATED_TRACKS,
        playlists: PLAYLISTS,
        likedCount,
        offlineCount: offlineTracks.length,
      }),
    [cachedTrackEntries, likedCount, offlineTracks.length]
  );

  const dailyChartLeadTracks = useMemo(
    () => (dailyTopTracks.length > 0 ? dailyTopTracks : CURATED_TRACKS).slice(0, 5),
    [dailyTopTracks]
  );

  const isDailyChartPlaying = Boolean(
    isPlaying &&
      currentTrack &&
      dailyTopTracks.some(
        (t) => t.youtubeId === currentTrack.youtubeId || t.id === currentTrack.id
      )
  );

  const trendingTracks = useMemo(() => {
    const combinedPool = [...dailyTopTracks, ...featuredTracks, ...CURATED_TRACKS];
    const dedupedPool: Track[] = [];
    const seen = new Set<string>();
    for (const t of combinedPool) {
      if (!seen.has(t.youtubeId)) {
        seen.add(t.youtubeId);
        dedupedPool.push(t);
      }
    }

    const pool =
      activeVibe === 'all'
        ? (featuredTracks.length >= 6 ? featuredTracks : dedupedPool)
        : dedupedPool.filter((t) => matchesVibe(t, activeVibe));
    return (pool.length > 0 ? pool : CURATED_TRACKS).slice(0, 6);
  }, [dailyTopTracks, featuredTracks, activeVibe]);

  const popularArtists = useMemo(
    () => extractPopularArtists(cachedTrackEntries, CURATED_TRACKS, 6),
    [cachedTrackEntries]
  );

  const offlineTrackList = useMemo(
    () => offlineTracks.map((o) => o.track).filter(Boolean),
    [offlineTracks]
  );

  const handleQuickTileClick = (item: QuickAccessItem) => {
    if (item.kind === 'favorites') {
      onOpenPlaylist('liked');
      return;
    }
    if (item.kind === 'offline') {
      onOpenOfflineVault();
      return;
    }
    if (item.kind === 'playlist' && item.playlist) {
      onOpenPlaylist(item.playlist.id);
      return;
    }
    if (item.kind === 'track' && item.track) {
      onInspectTrack(item.track, CURATED_TRACKS);
    }
  };

  const handleQuickTilePlay = (
    e: React.MouseEvent,
    item: QuickAccessItem
  ) => {
    e.stopPropagation();
    if (item.kind === 'favorites') {
      onOpenPlaylist('liked');
      return;
    }
    if (item.kind === 'offline') {
      if (offlineTrackList.length > 0) {
        onPlayToggleTrack(offlineTrackList[0], offlineTrackList);
      } else {
        onOpenOfflineVault();
      }
      return;
    }
    if (item.kind === 'playlist' && item.playlist?.tracks[0]) {
      onPlayToggleTrack(item.playlist.tracks[0], item.playlist.tracks);
      return;
    }
    if (item.kind === 'track' && item.track) {
      onPlayToggleTrack(item.track, CURATED_TRACKS);
    }
  };

  const activeSpotlightTrack = dailyChartLeadTracks[0] || trendingTracks[0] || CURATED_TRACKS[0] || null;
  const heroSavedTarget = currentTrack || activeSpotlightTrack;
  const isHeroTrackSavedOffline = Boolean(
    heroSavedTarget &&
      (offlineSavedIds?.has(heroSavedTarget.youtubeId) ||
        offlineTracks.some((item) => item.youtubeId === heroSavedTarget.youtubeId))
  );

  return (
    <div className="space-y-6 pb-4">
      {/* Editorial Crimson-Lit Female Portrait Hero Stage */}
      <HeroArtistStage
        spotlightTrack={activeSpotlightTrack}
        spotlightList={dailyTopTracks.length > 0 ? dailyTopTracks : CURATED_TRACKS}
        currentTrack={currentTrack}
        isPlaying={isPlaying}
        currentTime={currentTime}
        duration={duration}
        dailyDateLabel={dailyDateLabel}
        isOfflineMode={isOfflineMode}
        isSavedOffline={isHeroTrackSavedOffline}
        onPlayToggleTrack={onPlayToggleTrack}
        onInspectTrack={onInspectTrack}
        onPrevious={onPrevious}
        onNext={onNext}
        onSaveOffline={onSaveOffline}
        onOpenDailyChart={() =>
          onOpenDailyChart ? onOpenDailyChart() : onNavigatePage('charts')
        }
        onNavigatePage={onNavigatePage}
        onOpenAudioSettings={onOpenAudioSettings}
        onOpenOfflineVault={onOpenOfflineVault}
        onOpenLyrics={onOpenLyrics}
        onScrollToCharts={() => {
          dailyChartSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }}
      />

      {/* Interactive Vibe Filter Bar + Quick Studio Equalizer Launcher */}
      <div className="flex items-center justify-between gap-2 sm:gap-3">
        <div
          role="tablist"
          aria-label="Music vibe filters"
          className="flex items-center gap-1.5 sm:gap-2 overflow-x-auto scrollbar-none py-0.5 pr-3 flex-1 min-w-0 [mask-image:linear-gradient(to_right,black_92%,transparent_100%)] sm:[mask-image:none]"
        >
          {HOME_VIBES.map((vibe) => {
            const active = activeVibe === vibe.id;
            return (
              <button
                key={vibe.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setActiveVibe(vibe.id)}
                className={`px-3 sm:px-3.5 min-h-[34px] sm:min-h-[36px] rounded-full text-[11px] sm:text-xs font-semibold transition-all active:scale-95 cursor-pointer whitespace-nowrap shrink-0 border ${
                  active
                    ? 'bg-zinc-900 text-white border-zinc-900 shadow-[0_4px_14px_rgba(0,0,0,0.18)] dark:bg-white dark:text-black dark:border-white dark:shadow-[0_4px_14px_rgba(255,255,255,0.2)]'
                    : 'bg-white/75 text-zinc-800 border-zinc-900/10 hover:bg-white hover:text-zinc-950 dark:bg-white/[0.06] dark:text-zinc-200 dark:border-white/[0.06] dark:hover:bg-white/[0.14] dark:hover:text-white'
                }`}
              >
                {vibe.label}
              </button>
            );
          })}
        </div>

        {onOpenAudioSettings && (
          <button
            type="button"
            onClick={onOpenAudioSettings}
            aria-label="Studio EQ"
            className="inline-flex items-center gap-1.5 px-3 sm:px-3.5 min-h-[36px] rounded-full bg-white hover:bg-zinc-100 dark:bg-white/[0.08] dark:hover:bg-white/[0.14] border border-zinc-900/12 dark:border-white/12 text-xs font-semibold text-zinc-900 dark:text-white transition-all active:scale-95 cursor-pointer whitespace-nowrap shrink-0 shadow-sm dark:shadow-none"
          >
            <SlidersHorizontal className="w-3.5 h-3.5 text-zinc-700 dark:text-[#EF4444]" />
            <span className="sm:hidden">EQ</span>
            <span className="hidden sm:inline">Studio EQ</span>
          </button>
        )}
      </div>

      {/* Top Section: Quick-Access 2x3 Grid (Spotify-Style Compact Tiles) */}
      <section aria-label="Quick Access">
        <div className="grid grid-cols-2 lg:grid-cols-3 gap-2.5">
          {quickAccessItems.map((item) => {
            const isTrackActive = Boolean(
              item.track &&
                (currentTrack?.id === item.track.id ||
                  currentTrack?.youtubeId === item.track.youtubeId)
            );
            const isOfflineLocked = Boolean(
              isOfflineMode &&
                item.kind === 'track' &&
                item.track &&
                !cachedYoutubeIds.has(item.track.youtubeId)
            );

            return (
              <div
                key={item.id}
                role="button"
                tabIndex={0}
                onClick={() => handleQuickTileClick(item)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    handleQuickTileClick(item);
                  }
                }}
                className={`group relative h-12 sm:h-16 rounded-lg overflow-hidden flex items-center gap-2 sm:gap-3 pr-2 sm:pr-12 transition-all active:scale-[0.97] cursor-pointer select-none border ${
                  isTrackActive
                    ? 'bg-zinc-900/[0.07] border-zinc-900/25 dark:bg-[#EF4444]/14 dark:border-[#EF4444]/40 shadow-sm'
                    : 'bg-white hover:bg-zinc-50 border-zinc-900/10 dark:bg-white/[0.07] dark:hover:bg-white/[0.14] dark:border-white/[0.06]'
                } ${isOfflineLocked ? 'opacity-50' : ''}`}
              >
                {/* Left Square Cover / Emblem */}
                {item.kind === 'favorites' ? (
                  <div className="relative w-12 sm:w-16 h-full shrink-0 bg-gradient-to-br from-[#EF4444] via-[#B91C1C] to-[#2B0709] flex items-center justify-center">
                    <CoverImage
                      src={DEFAULT_FAVORITES_COVER}
                      alt="Saved Favorites"
                      className="w-full h-full object-cover opacity-50 mix-blend-luminosity"
                    />
                    <Heart className="w-4 h-4 sm:w-5 sm:h-5 text-white fill-current absolute" />
                  </div>
                ) : item.kind === 'offline' ? (
                  <div className="w-12 sm:w-16 h-full shrink-0 bg-zinc-900 dark:bg-gradient-to-br dark:from-[#2B0A0D] dark:to-[#110C0D] border-r border-zinc-900/10 dark:border-white/[0.06] flex items-center justify-center text-white dark:text-[#EF4444]">
                    <HardDriveDownload className="w-4 h-4 sm:w-5 sm:h-5" />
                  </div>
                ) : (
                  <CoverImage
                    src={item.image || ''}
                    alt={item.title}
                    youtubeId={item.youtubeId}
                    loading="eager"
                    className="w-12 sm:w-16 h-full object-cover shrink-0 bg-zinc-200 dark:bg-zinc-900"
                  />
                )}

                {/* Title & Quiet Subtitle */}
                <div className="min-w-0 flex-1">
                  <div
                    className={`text-[11px] sm:text-sm font-bold leading-tight line-clamp-2 sm:line-clamp-none sm:truncate flex items-center gap-1.5 ${
                      isTrackActive
                        ? 'text-[#DC2626] dark:text-[#FF443A]'
                        : 'text-zinc-950 dark:text-white'
                    }`}
                  >
                    {isTrackActive && isPlaying && (
                      <span aria-hidden="true" className="hidden sm:inline-flex items-end gap-[2px] h-3 shrink-0">
                        <span className="w-[2.5px] h-3 bg-[#EF4444] rounded-full eq-bar" />
                        <span className="w-[2.5px] h-3 bg-[#FF5A52] rounded-full eq-bar eq-bar-delay-1" />
                        <span className="w-[2.5px] h-3 bg-[#EF4444] rounded-full eq-bar eq-bar-delay-2" />
                      </span>
                    )}
                    <span className="truncate">{item.title}</span>
                  </div>
                  <div className="hidden sm:block text-[11px] text-zinc-600 dark:text-zinc-400 truncate mt-0.5">
                    {item.subtitle}
                  </div>
                </div>

                {/* Hover Crimson Circular Play Button (Desktop / Tablet) */}
                {!isOfflineLocked && (
                  <button
                    type="button"
                    onClick={(e) => handleQuickTilePlay(e, item)}
                    aria-label={`Play ${item.title}`}
                    className={`hidden sm:flex absolute right-2.5 top-1/2 -translate-y-1/2 w-9 h-9 rounded-full bg-[#EF4444] hover:bg-[#DC2626] hover:scale-105 text-white items-center justify-center shadow-[0_6px_16px_rgba(0,0,0,0.65)] transition-all cursor-pointer ${
                      isTrackActive && isPlaying
                        ? 'opacity-100 scale-100'
                        : 'opacity-0 group-hover:opacity-100 group-focus-within:opacity-100'
                    }`}
                  >
                    {isTrackActive && isPlaying ? (
                      <Pause className="w-3.5 h-3.5 fill-current" />
                    ) : (
                      <Play className="w-3.5 h-3.5 fill-current translate-x-0.5" />
                    )}
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* Spotify-Style Today's Top Hits (Auto-Refreshed Daily Chart) */}
      <section
        ref={dailyChartSectionRef}
        className="space-y-3 scroll-mt-4"
        aria-label="Today's Top Hits"
      >
        <div className="flex items-end justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-xs text-zinc-600 dark:text-zinc-400 mb-0.5">
              <TrendingUp className="w-3.5 h-3.5 text-[#EF4444] shrink-0" />
              <span>Daily Chart</span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">Updated {dailyDateLabel}</span>
            </div>
            <div className="flex items-baseline gap-2.5 flex-wrap">
              <h2 className="font-display text-lg sm:text-2xl font-extrabold text-zinc-950 dark:text-white tracking-tight truncate">
                Today&apos;s Top Hits
              </h2>
              <span className="font-script text-xl sm:text-2xl text-zinc-600 dark:text-[#FF6B63] leading-none">
                Daily Selection
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {onRefreshDailyTop && !isOfflineMode && (
              <button
                type="button"
                onClick={onRefreshDailyTop}
                disabled={isRefreshingDailyTop}
                aria-label="Refresh daily top tracks"
                title="Refresh today's top chart"
                className="w-8 h-8 rounded-full bg-zinc-900/[0.06] hover:bg-zinc-900/[0.12] dark:bg-white/[0.06] dark:hover:bg-white/[0.14] text-zinc-700 hover:text-zinc-950 dark:text-zinc-300 dark:hover:text-white flex items-center justify-center transition-colors cursor-pointer disabled:opacity-60"
              >
                <RotateCw
                  className={`w-3.5 h-3.5 ${isRefreshingDailyTop ? 'animate-spin text-[#EF4444]' : ''}`}
                />
              </button>
            )}
            <button
              type="button"
              onClick={() => (onOpenDailyChart ? onOpenDailyChart() : onNavigatePage('charts'))}
              className="text-xs font-bold text-zinc-600 hover:text-zinc-950 dark:text-zinc-400 dark:hover:text-white hover:underline transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              Show all
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-[260px_1fr] gap-3.5 items-stretch">
          {/* Left Chart Editorial Spotlight Card */}
          <div className="relative rounded-2xl overflow-hidden bg-gradient-to-br from-zinc-900 via-zinc-800 to-zinc-950 dark:from-[#420C12] dark:via-[#1B0B0D] dark:to-[#0D0A0B] border border-zinc-900/15 dark:border-white/[0.08] p-4 flex flex-col justify-between min-h-[168px] lg:min-h-[280px] shadow-[0_14px_30px_-16px_rgba(15,23,42,0.45)] dark:shadow-[0_14px_34px_-16px_rgba(0,0,0,0.85)]">
            {dailyChartLeadTracks[0]?.thumbnail && (
              <CoverImage
                src={dailyChartLeadTracks[0].thumbnail}
                alt="Today's Top Hits Cover"
                youtubeId={dailyChartLeadTracks[0].youtubeId}
                loading="eager"
                className="absolute inset-0 w-full h-full object-cover opacity-28 mix-blend-luminosity scale-105 pointer-events-none"
              />
            )}
            <div
              aria-hidden="true"
              className="absolute inset-0 bg-gradient-to-t from-zinc-950/90 via-zinc-900/55 to-transparent dark:from-[#0A0809] dark:via-[#14090B]/70 pointer-events-none"
            />

            <div className="relative z-10 flex items-center justify-between gap-2">
              <span className="text-[11px] font-bold tracking-wide text-zinc-200 dark:text-[#FF6B63]">
                Kiddwave Charts
              </span>
              <span className="text-[11px] font-mono tabular-nums text-zinc-300">
                Top {Math.max(1, dailyTopTracks.length)}
              </span>
            </div>

            <div className="relative z-10 mt-6 space-y-3">
              <div>
                <div className="font-display text-xl sm:text-2xl font-extrabold text-white leading-tight">
                  Daily Top Hits
                </div>
                <p className="text-xs text-zinc-300 mt-1 line-clamp-2">
                  The most played songs for {dailyDateLabel}, refreshed daily.
                </p>
              </div>

              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => {
                    const firstPlayable = dailyTopTracks.find((t) =>
                      !isOfflineMode || cachedYoutubeIds.has(t.youtubeId)
                    );
                    if (firstPlayable) {
                      onPlayToggleTrack(firstPlayable, dailyTopTracks);
                    }
                  }}
                  aria-label="Play Today's Top Hits"
                  className="inline-flex items-center gap-2 px-4 min-h-[40px] rounded-full bg-white text-zinc-950 hover:bg-zinc-100 dark:bg-[#EF4444] dark:hover:bg-[#DC2626] dark:text-white active:scale-95 text-xs font-bold shadow-[0_8px_20px_rgba(0,0,0,0.3)] dark:shadow-[0_8px_20px_rgba(239,68,68,0.4)] transition-all cursor-pointer whitespace-nowrap shrink-0"
                >
                  {isDailyChartPlaying ? (
                    <Pause className="w-3.5 h-3.5 fill-current" />
                  ) : (
                    <Play className="w-3.5 h-3.5 fill-current translate-x-0.5" />
                  )}
                  <span>{isDailyChartPlaying ? 'Pause Chart' : 'Play Daily Top'}</span>
                </button>
              </div>
            </div>
          </div>

          {/* Right Ranked Top 5 Songs of the Day */}
          <div className="rounded-2xl bg-white/80 dark:bg-zinc-900/55 border border-zinc-900/10 dark:border-white/[0.08] divide-y divide-zinc-900/[0.07] dark:divide-white/[0.05] overflow-hidden flex flex-col justify-center">
            {dailyChartLeadTracks.map((track, idx) => {
              const isCurrent =
                currentTrack?.id === track.id ||
                currentTrack?.youtubeId === track.youtubeId;
              const isCached = cachedYoutubeIds.has(track.youtubeId);
              const isDisabled = isOfflineMode && !isCached;

              return (
                <div
                  key={`daily_${track.youtubeId}`}
                  role="button"
                  tabIndex={0}
                  onClick={() => onInspectTrack(track, dailyTopTracks)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onInspectTrack(track, dailyTopTracks);
                    }
                  }}
                  className={`group flex items-center gap-3 px-3 sm:px-4 min-h-[56px] py-2 transition-colors cursor-pointer ${
                    isCurrent
                      ? 'bg-[#EF4444]/12'
                      : 'hover:bg-zinc-900/[0.05] dark:hover:bg-white/[0.05]'
                  } ${isDisabled ? 'opacity-45' : ''}`}
                >
                  <span
                    className={`w-5 text-center font-mono text-xs font-bold tabular-nums shrink-0 ${
                      idx === 0 || isCurrent
                        ? 'text-[#DC2626] dark:text-[#FF443A]'
                        : 'text-zinc-500 dark:text-zinc-400'
                    }`}
                  >
                    {idx + 1}
                  </span>

                  <div className="relative w-10 h-10 rounded-md overflow-hidden bg-zinc-200 dark:bg-zinc-900 shrink-0">
                    <CoverImage
                      src={track.thumbnail}
                      alt={track.title}
                      youtubeId={track.youtubeId}
                      loading="eager"
                      className={`w-full h-full object-cover ${isDisabled ? 'grayscale' : ''}`}
                    />
                    {!isDisabled && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onPlayToggleTrack(track, dailyTopTracks);
                        }}
                        aria-label={
                          isCurrent && isPlaying
                            ? `Pause ${track.title}`
                            : `Play ${track.title}`
                        }
                        className={`absolute inset-0 bg-black/55 flex items-center justify-center text-white transition-opacity cursor-pointer ${
                          isCurrent && isPlaying
                            ? 'opacity-100'
                            : 'opacity-0 group-hover:opacity-100 focus-visible:opacity-100'
                        }`}
                      >
                        {isCurrent && isPlaying ? (
                          <Pause className="w-4 h-4 fill-current text-[#FF443A]" />
                        ) : (
                          <Play className="w-4 h-4 fill-current translate-x-0.5" />
                        )}
                      </button>
                    )}
                  </div>

                  <div className="min-w-0 flex-1">
                    <div
                      className={`text-sm font-semibold truncate flex items-center gap-1.5 ${
                        isCurrent
                          ? 'text-[#DC2626] dark:text-[#FF443A]'
                          : 'text-zinc-950 dark:text-white'
                      }`}
                    >
                      {isCurrent && isPlaying && (
                        <span aria-hidden="true" className="inline-flex items-end gap-[2px] h-3 shrink-0">
                          <span className="w-[2.5px] h-3 bg-[#EF4444] rounded-full eq-bar" />
                          <span className="w-[2.5px] h-3 bg-[#FF5A52] rounded-full eq-bar eq-bar-delay-1" />
                          <span className="w-[2.5px] h-3 bg-[#EF4444] rounded-full eq-bar eq-bar-delay-2" />
                        </span>
                      )}
                      <span className="truncate">{track.title}</span>
                    </div>
                    <div className="text-xs text-zinc-600 dark:text-zinc-400 truncate mt-0.5">
                      {track.artist}
                    </div>
                  </div>

                  <span className="text-xs font-mono tabular-nums text-zinc-500 dark:text-zinc-400 shrink-0">
                    {track.durationFormatted}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* Row 1 — Trending Tracks Shelf */}
      <section className="space-y-3 perf-shelf" aria-label="Trending Tracks">
        <div className="flex items-baseline justify-between gap-3">
          <div className="flex items-baseline gap-2.5 flex-wrap">
            <h2 className="font-display text-lg sm:text-2xl font-extrabold text-zinc-950 dark:text-white tracking-tight">
              {activeVibe === 'all'
                ? 'Trending Tracks'
                : `${HOME_VIBES.find((v) => v.id === activeVibe)?.label || 'Trending'}`}
            </h2>
            <span className="font-script text-xl sm:text-2xl text-zinc-600 dark:text-[#FF6B63] leading-none">
              Curated Waves
            </span>
          </div>
          <button
            type="button"
            onClick={() => onNavigatePage('charts')}
            className="text-xs font-bold text-zinc-600 hover:text-zinc-950 dark:text-zinc-400 dark:hover:text-white hover:underline transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            Show all
          </button>
        </div>

        <div className="flex overflow-x-auto gap-3 pb-1 scrollbar-none md:grid md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 md:gap-4 md:overflow-visible">
          {trendingTracks.map((track, idx) => {
            const isCurrent =
              currentTrack?.id === track.id ||
              currentTrack?.youtubeId === track.youtubeId;
            const isCached = cachedYoutubeIds.has(track.youtubeId);
            const isDisabled = isOfflineMode && !isCached;

            return (
              <div
                key={track.id}
                role="button"
                tabIndex={0}
                onClick={() => onInspectTrack(track, trendingTracks)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onInspectTrack(track, trendingTracks);
                  }
                }}
                className={`group w-[148px] sm:w-[168px] md:w-auto shrink-0 p-2.5 sm:p-3 rounded-xl transition-all active:scale-[0.98] cursor-pointer flex flex-col border backdrop-blur-none ${
                  isCurrent
                    ? 'bg-[#EF4444]/12 border-[#EF4444]/35 shadow-[0_12px_28px_-14px_rgba(239,68,68,0.45)]'
                    : 'bg-white/75 hover:bg-white/95 border-zinc-900/10 dark:bg-zinc-900/48 dark:hover:bg-zinc-800/80 dark:border-white/[0.04] dark:hover:border-white/[0.1]'
                } ${isDisabled ? 'opacity-45' : ''}`}
              >
                <div className="relative aspect-square w-full rounded-lg overflow-hidden bg-zinc-200 dark:bg-zinc-900 mb-2.5 shadow-[0_8px_22px_rgba(0,0,0,0.22)] dark:shadow-[0_8px_24px_rgba(0,0,0,0.55)]">
                  <CoverImage
                    src={track.thumbnail}
                    alt={track.title}
                    youtubeId={track.youtubeId}
                    loading={idx < 3 ? 'eager' : 'lazy'}
                    className={`w-full h-full object-cover transition-transform duration-300 group-hover:scale-105 ${
                      isDisabled ? 'grayscale' : ''
                    }`}
                  />

                  {!isDisabled && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onPlayToggleTrack(track, trendingTracks);
                      }}
                      aria-label={
                        isCurrent && isPlaying
                          ? `Pause ${track.title}`
                          : `Play ${track.title}`
                      }
                      className={`absolute bottom-2 right-2 w-10 h-10 sm:w-11 sm:h-11 rounded-full bg-[#EF4444] hover:bg-[#DC2626] hover:scale-105 text-white flex items-center justify-center shadow-[0_8px_20px_rgba(0,0,0,0.65)] transition-all duration-200 cursor-pointer ${
                        isCurrent && isPlaying
                          ? 'opacity-100 translate-y-0'
                          : 'opacity-0 translate-y-2 group-hover:opacity-100 group-hover:translate-y-0 group-focus-within:opacity-100 group-focus-within:translate-y-0'
                      }`}
                    >
                      {isCurrent && isPlaying ? (
                        <Pause className="w-4 h-4 fill-current" />
                      ) : (
                        <Play className="w-4 h-4 fill-current translate-x-0.5" />
                      )}
                    </button>
                  )}
                </div>

                <div
                  className={`text-sm font-semibold truncate flex items-center gap-1.5 ${
                    isCurrent
                      ? 'text-[#DC2626] dark:text-[#FF443A]'
                      : 'text-zinc-950 dark:text-white'
                  }`}
                >
                  {isCurrent && isPlaying && (
                    <span aria-hidden="true" className="inline-flex items-end gap-[2px] h-3 shrink-0">
                      <span className="w-[2.5px] h-3 bg-[#EF4444] rounded-full eq-bar" />
                      <span className="w-[2.5px] h-3 bg-[#FF5A52] rounded-full eq-bar eq-bar-delay-1" />
                      <span className="w-[2.5px] h-3 bg-[#EF4444] rounded-full eq-bar eq-bar-delay-2" />
                    </span>
                  )}
                  <span className="truncate">{track.title}</span>
                </div>
                <div className="text-xs text-zinc-600 dark:text-zinc-400 truncate mt-0.5">
                  {track.artist}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Row 2 — Popular Artists Shelf (Circular Portraits) */}
      <section className="space-y-3 perf-shelf" aria-label="Popular Artists">
        <div className="flex items-baseline justify-between gap-3">
          <h2 className="font-display text-lg sm:text-2xl font-extrabold text-zinc-950 dark:text-white tracking-tight">
            Popular Artists
          </h2>
          <button
            type="button"
            onClick={() => onNavigatePage('charts')}
            className="text-xs font-bold text-zinc-600 hover:text-zinc-950 dark:text-zinc-400 dark:hover:text-white hover:underline transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            Show all
          </button>
        </div>

        <div className="flex overflow-x-auto gap-3 pb-1 scrollbar-none md:grid md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 md:gap-4 md:overflow-visible">
          {popularArtists.map((artist, idx) => {
            const isArtistCurrent = Boolean(
              currentTrack &&
                artist.tracks.some(
                  (t) =>
                    t.youtubeId === currentTrack.youtubeId ||
                    t.id === currentTrack.id
                )
            );
            const isDisabled =
              isOfflineMode &&
              !artist.tracks.some((t) => cachedYoutubeIds.has(t.youtubeId));

            return (
              <div
                key={artist.name}
                role="button"
                tabIndex={0}
                onClick={() => onSelectArtist(artist.name)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onSelectArtist(artist.name);
                  }
                }}
                className={`group w-[144px] sm:w-[164px] md:w-auto shrink-0 p-2.5 sm:p-3 rounded-xl bg-white/75 hover:bg-white/95 border border-zinc-900/10 dark:bg-zinc-900/45 dark:hover:bg-zinc-800/75 dark:border-white/[0.04] backdrop-blur-none transition-all active:scale-[0.98] cursor-pointer flex flex-col ${
                  isDisabled ? 'opacity-45' : ''
                }`}
              >
                <div className="relative aspect-square w-full mb-2.5">
                  <div className="w-full h-full rounded-full overflow-hidden bg-zinc-200 dark:bg-zinc-900 shadow-[0_8px_22px_rgba(0,0,0,0.22)] dark:shadow-[0_8px_24px_rgba(0,0,0,0.6)]">
                    <CoverImage
                      src={artist.image}
                      alt={artist.name}
                      youtubeId={artist.youtubeId}
                      loading={idx < 3 ? 'eager' : 'lazy'}
                      className={`w-full h-full object-cover transition-transform duration-300 group-hover:scale-105 ${
                        isDisabled ? 'grayscale' : ''
                      }`}
                    />
                  </div>

                  {!isDisabled && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onPlayToggleTrack(artist.topTrack, artist.tracks);
                      }}
                      aria-label={`Play ${artist.name}`}
                      className={`absolute bottom-1 right-1 w-10 h-10 sm:w-11 sm:h-11 rounded-full bg-[#EF4444] hover:bg-[#DC2626] hover:scale-105 text-white flex items-center justify-center shadow-[0_8px_20px_rgba(0,0,0,0.65)] transition-all duration-200 cursor-pointer ${
                        isArtistCurrent && isPlaying
                          ? 'opacity-100 translate-y-0'
                          : 'opacity-0 translate-y-2 group-hover:opacity-100 group-hover:translate-y-0 group-focus-within:opacity-100 group-focus-within:translate-y-0'
                      }`}
                    >
                      {isArtistCurrent && isPlaying ? (
                        <Pause className="w-4 h-4 fill-current" />
                      ) : (
                        <Play className="w-4 h-4 fill-current translate-x-0.5" />
                      )}
                    </button>
                  )}
                </div>

                <div
                  className={`text-sm font-semibold truncate ${
                    isArtistCurrent
                      ? 'text-[#DC2626] dark:text-[#EF4444]'
                      : 'text-zinc-950 dark:text-white'
                  }`}
                >
                  {artist.name}
                </div>
                <div className="text-xs text-zinc-600 dark:text-zinc-400 truncate mt-0.5">
                  Artist
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Row 3 — Explore Countries & World Mixes */}
      <section className="space-y-3 perf-shelf" aria-label="Explore Countries and World Mixes">
        <div className="flex items-baseline justify-between gap-3">
          <h2 className="font-display text-lg sm:text-2xl font-extrabold text-zinc-950 dark:text-white tracking-tight">
            Explore Countries &amp; World Mixes
          </h2>
          <button
            type="button"
            onClick={() => onNavigatePage('mixes')}
            className="text-xs font-bold text-zinc-600 hover:text-zinc-950 dark:text-zinc-400 dark:hover:text-white hover:underline transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            Show all
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {PLAYLISTS.slice(0, 3).map((playlist: Playlist) => (
            <div
              key={playlist.id}
              role="button"
              tabIndex={0}
              onClick={() => onOpenPlaylist(playlist.id)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onOpenPlaylist(playlist.id);
                }
              }}
              className="group p-3 rounded-xl bg-white/75 hover:bg-white/95 border border-zinc-900/10 dark:bg-zinc-900/55 dark:hover:bg-zinc-800/80 dark:border-white/[0.05] backdrop-blur-none flex items-center gap-3 transition-all active:scale-[0.985] cursor-pointer"
            >
              <CoverImage
                src={playlist.coverImage}
                alt={playlist.name}
                youtubeId={playlist.tracks[0]?.youtubeId}
                className="w-14 h-14 rounded-lg object-cover shrink-0 bg-zinc-200 dark:bg-zinc-900"
              />
              <div className="min-w-0 flex-1">
                <div className="text-sm font-bold text-zinc-950 dark:text-white truncate">
                  {playlist.name}
                </div>
                <div className="text-xs text-zinc-600 dark:text-zinc-400 truncate mt-0.5">
                  {playlist.regionLabel || 'Global'} · {playlist.tracks.length} tracks
                </div>
              </div>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  if (playlist.tracks[0]) {
                    onPlayToggleTrack(playlist.tracks[0], playlist.tracks);
                  }
                }}
                aria-label={`Play ${playlist.name}`}
                className="w-9 h-9 rounded-full bg-[#EF4444] hover:bg-[#DC2626] text-white flex items-center justify-center opacity-90 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity cursor-pointer shrink-0 shadow-lg"
              >
                <Play className="w-3.5 h-3.5 fill-current translate-x-0.5" />
              </button>
            </div>
          ))}

          {/* Direct Country Scenes Discovery Card */}
          <button
            type="button"
            onClick={() => onNavigatePage('countries')}
            className="group p-3 rounded-xl bg-white hover:bg-zinc-50 dark:bg-gradient-to-br dark:from-[#2B0A0D] dark:to-zinc-900/90 dark:hover:from-[#3A0E13] dark:hover:to-zinc-800/90 border border-zinc-900/10 dark:border-[#EF4444]/25 flex items-center gap-3 text-left transition-all active:scale-[0.97] cursor-pointer"
          >
            <div className="w-14 h-14 rounded-lg bg-zinc-900 text-white dark:bg-[#EF4444]/16 dark:border dark:border-[#EF4444]/35 dark:text-[#EF4444] flex items-center justify-center shrink-0">
              <Globe2 className="w-6 h-6" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-sm font-bold text-zinc-950 dark:text-white truncate">
                Browse Countries
              </div>
              <div className="text-xs text-zinc-700 dark:text-zinc-300 truncate mt-0.5 tabular-nums">
                {countriesCount} global music scenes
              </div>
            </div>
          </button>
        </div>
      </section>
    </div>
  );
});
