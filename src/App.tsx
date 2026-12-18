import React, { Suspense, lazy, useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { Sidebar } from './components/Sidebar';
import { MobileNav } from './components/MobileNav';
import { Header } from './components/Header';
import { PlayerBar } from './components/PlayerBar';
import { YouTubePlayerEmbed } from './components/YouTubePlayerEmbed';
import { OfflineIndicator } from './components/OfflineIndicator';
import { SplashScreen } from './components/SplashScreen';
import { ApkUpdateBanner } from './components/ApkUpdateBanner';
import { ToastCenter } from './components/ToastCenter';
import { HomePage } from './pages/HomePage';
import studioWomanBg from './assets/images/bg_woman_headphones_music_1797448304062.jpg';
import {
  AppThemeMode,
  applyThemeModeToDocument,
  loadThemeMode,
  saveThemeMode,
} from './utils/theme';
import {
  CURATED_TRACKS,
  PLAYLISTS,
  WORLD_COUNTRY_PRESETS,
  DEFAULT_FAVORITES_COVER,
  WorldCountryPreset
} from './data/curatedTracks';
import {
  AppView,
  AudioEngineRuntimeStatus,
  AudioSettings,
  LyricsData,
  OfflineTrackMetadata,
  Track,
  Playlist,
  RepeatMode,
} from './types/music';
import { searchYouTube } from './services/youtubeApi';
import { fetchTrackLyrics } from './services/lyricsApi';
import { selectBestLyricsCandidate } from './utils/lyricsSync';
import { loadAudioSettings, saveAudioSettings } from './utils/audioSettings';
import { useAlbumColor } from './utils/useAlbumColor';
import {
  ToastItem,
  CreateToastInput,
  createToastItem,
  enqueueToast,
  dismissToast,
  dispatchSystemAlertNotification,
} from './utils/notifications';
import {
  OfflineStorageStats,
  clearAllOfflineTracks,
  deleteOfflineTrack,
  downloadTrackToDevice,
  getOfflineStorageStats,
  listOfflineTracks,
  saveTrackOffline,
} from './utils/offlineDb';
import type { DownloadChoiceMode } from './components/DownloadChoiceModal';
import {
  getNextIndex,
  getPreviousIndex,
  addToQueue,
  removeFromQueue,
  reorderQueue,
  generateShuffledIndices
} from './utils/playerQueue';
import {
  addSearchTerm,
  removeSearchTerm,
  clearSearchTerms,
  loadRecentSearches,
  saveRecentSearches
} from './utils/recentSearches';
import {
  CachedTrackEntry,
  loadCachedTrackEntries,
  saveCachedTrackEntries,
  recordTrackPlay,
  getFrequentTracks,
  syncTrackToServiceWorkerCache,
  warmCuratedCoversCache
} from './utils/trackCache';
import {
  getCachedYoutubeIdSet,
  isTrackPlayableOffline,
  filterTracksForOffline
} from './utils/offlineMode';
import { useOnlineStatus } from './hooks/useOnlineStatus';
import { safeParseJson, sanitizeMediaUrl, sanitizeClientText } from './utils/security';
import { unlockAudioKeepAlive } from './utils/backgroundAudio';
import {
  INITIAL_ROUTE,
  RouteEntry,
  pushRoute,
  popRoute,
  canGoBackFromRoute
} from './utils/navigation';
import {
  resolveGlobalMediaShortcut,
  clampSeekTime,
  EditableTargetLike
} from './utils/keyboardShortcuts';
import {
  AndroidBridgeLike,
  AppVersionManifest,
  detectAndroidApkEnv,
  loadDismissedApkVersion,
  parseApkVersionManifest,
  saveDismissedApkVersion,
  shouldShowApkUpdateBanner
} from './utils/apkUpdate';
import {
  buildDailyChartQuery,
  filterDailyChartCandidates,
  formatDailyChartDateLabel,
  getCalendarDateKey,
  getDailyFallbackRotation,
  loadCachedDailyTop,
  mergeDailyTopTracks,
  saveCachedDailyTop
} from './utils/dailyTopTracks';

// Lazy-loaded pages (code-split chunks keep initial load light & fast on phones)
const CountriesPage = lazy(() => import('./pages/CountriesPage'));
const MixesPage = lazy(() => import('./pages/MixesPage'));
const ChartsPage = lazy(() => import('./pages/ChartsPage'));
const RecentPage = lazy(() => import('./pages/RecentPage'));
const PlaylistPage = lazy(() => import('./pages/PlaylistPage'));
const SearchPage = lazy(() => import('./pages/SearchPage'));
const LibraryPage = lazy(() => import('./pages/LibraryPage'));

// Lazy-loaded heavy modals & drawers (mounted only when opened)
const QueueDrawer = lazy(() =>
  import('./components/QueueDrawer').then((m) => ({ default: m.QueueDrawer }))
);
const ExpandedCoverModal = lazy(() =>
  import('./components/ExpandedCoverModal').then((m) => ({ default: m.ExpandedCoverModal }))
);
const SleepTimerModal = lazy(() =>
  import('./components/SleepTimerModal').then((m) => ({ default: m.SleepTimerModal }))
);
const CreatePlaylistModal = lazy(() =>
  import('./components/CreatePlaylistModal').then((m) => ({ default: m.CreatePlaylistModal }))
);
const LegalModal = lazy(() =>
  import('./components/LegalModal').then((m) => ({ default: m.LegalModal }))
);
const BackgroundPermissionModal = lazy(() =>
  import('./components/BackgroundPermissionModal').then((m) => ({
    default: m.BackgroundPermissionModal
  }))
);
const AudioSettingsModal = lazy(() =>
  import('./components/AudioSettingsModal').then((m) => ({
    default: m.AudioSettingsModal
  }))
);
const LyricsView = lazy(() =>
  import('./components/LyricsView').then((m) => ({
    default: m.LyricsView
  }))
);
const DownloadChoiceModal = lazy(() =>
  import('./components/DownloadChoiceModal').then((m) => ({
    default: m.DownloadChoiceModal
  }))
);

const PageLoader: React.FC = () => (
  <div className="flex items-center justify-center py-20 text-[#A39E9F] gap-3">
    <div className="w-5 h-5 border-2 border-[#EF4444] border-t-transparent rounded-full animate-spin" />
    <span className="text-xs font-medium text-[#D0CBCC]">Loading page...</span>
  </div>
);

export default function App() {
  // Dual-theme (Light / Dark) state persisted in localStorage
  const [themeMode, setThemeMode] = useState<AppThemeMode>(() => loadThemeMode());
  const [studioBgFailed, setStudioBgFailed] = useState(false);

  useEffect(() => {
    applyThemeModeToDocument(themeMode);
    saveThemeMode(themeMode);
  }, [themeMode]);

  const handleToggleTheme = useCallback(() => {
    setThemeMode((prev) => (prev === 'dark' ? 'light' : 'dark'));
  }, []);

  // Interactive Your Library Drawer states (Desktop collapsible + Mobile swipeable)
  const [isDesktopLibraryOpen, setIsDesktopLibraryOpen] = useState<boolean>(() => {
    if (typeof window === 'undefined') return true;
    try {
      return window.localStorage.getItem('kiddwave_library_open') !== '0';
    } catch {
      return true;
    }
  });
  const [isMobileLibraryOpen, setIsMobileLibraryOpen] = useState(false);
  const leftEdgeSwipeRef = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    try {
      window.localStorage.setItem('kiddwave_library_open', isDesktopLibraryOpen ? '1' : '0');
    } catch {
      // ignore storage restriction
    }
  }, [isDesktopLibraryOpen]);

  // Animated Splash Screen (once per session, skipped automatically if ?autostart=1)
  const [showSplash, setShowSplash] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    if (new URLSearchParams(window.location.search).has('autostart')) return false;
    try {
      return window.sessionStorage.getItem('kiddwave_splash_seen') !== '1';
    } catch {
      return true;
    }
  });
  const handleSplashComplete = useCallback(() => {
    try {
      window.sessionStorage.setItem('kiddwave_splash_seen', '1');
    } catch {
      // Ignore storage restriction
    }
    setShowSplash(false);
  }, []);

  // In-App Native APK Update Checker (active only inside Android APK wrapper)
  const [androidApkEnv] = useState(() => {
    if (typeof window === 'undefined') {
      return { isAndroidWrapper: false, installedVersion: null as string | null };
    }
    const win = window as unknown as {
      KiddwaveAndroid?: AndroidBridgeLike;
      SpotiTubeAndroid?: AndroidBridgeLike;
    };
    return detectAndroidApkEnv({
      userAgent: navigator.userAgent,
      kiddwaveBridge: win.KiddwaveAndroid,
      legacyBridge: win.SpotiTubeAndroid
    });
  });
  const [apkUpdateManifest, setApkUpdateManifest] = useState<AppVersionManifest | null>(null);
  const [dismissedApkVersion, setDismissedApkVersion] = useState<string | null>(() =>
    loadDismissedApkVersion()
  );

  useEffect(() => {
    if (!androidApkEnv.isAndroidWrapper) return;
    let cancelled = false;
    fetch(`/app-version.json?ts=${Date.now()}`, {
      cache: 'no-store',
      headers: { Accept: 'application/json' }
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (cancelled) return;
        const parsed = parseApkVersionManifest(data);
        if (parsed) {
          setApkUpdateManifest(parsed);
        }
      })
      .catch(() => {
        // Ignore version check error offline
      });
    return () => {
      cancelled = true;
    };
  }, [androidApkEnv.isAndroidWrapper]);

  const showApkUpdateBanner = useMemo(
    () =>
      shouldShowApkUpdateBanner({
        isAndroidWrapper: androidApkEnv.isAndroidWrapper,
        installedVersion: androidApkEnv.installedVersion,
        manifest: apkUpdateManifest,
        dismissedVersion: dismissedApkVersion
      }),
    [androidApkEnv, apkUpdateManifest, dismissedApkVersion]
  );

  const handleDismissApkUpdate = useCallback(() => {
    if (!apkUpdateManifest) return;
    saveDismissedApkVersion(apkUpdateManifest.latestApkVersion);
    setDismissedApkVersion(apkUpdateManifest.latestApkVersion);
  }, [apkUpdateManifest]);

  // Multi-page Navigation & History Stack
  const [currentRoute, setCurrentRoute] = useState<RouteEntry>(INITIAL_ROUTE);
  const [navHistory, setNavHistory] = useState<RouteEntry[]>([]);
  const currentView = currentRoute.view;
  const selectedPlaylistId = currentRoute.playlistId;
  const [libraryInitialTab, setLibraryInitialTab] = useState<'all' | 'offline'>('all');

  const [selectedRegion, setSelectedRegion] = useState<string>('daily');
  const [searchQuery, setSearchQuery] = useState('');
  const [isSearching, setIsSearching] = useState(false);
  const [searchResults, setSearchResults] = useState<Track[]>(CURATED_TRACKS);
  const [searchStatusMsg, setSearchStatusMsg] = useState<string | null>(null);

  // Recent Searches State (persisted in localStorage)
  const [recentSearches, setRecentSearches] = useState<string[]>(() => loadRecentSearches());

  // Frequently Played Track Metadata Cache (persisted in localStorage & SW Cache Storage)
  const [cachedTrackEntries, setCachedTrackEntries] = useState<CachedTrackEntry[]>(() =>
    loadCachedTrackEntries()
  );

  // Automatic Offline Detection & Interactive Toast Stack
  const isOnline = useOnlineStatus();
  const isOfflineMode = !isOnline;
  const wasOnlineRef = useRef(isOnline);
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const pushToast = useCallback((input: CreateToastInput) => {
    const item = createToastItem(input);
    setToasts((prev) => enqueueToast(prev, item, 3));
    window.setTimeout(() => {
      setToasts((prev) => dismissToast(prev, item.id));
    }, 3600);
  }, []);

  const setOfflineNotice = useCallback(
    (message: string) => {
      pushToast({
        title: message,
        variant: 'info',
      });
    },
    [pushToast]
  );

  useEffect(() => {
    saveCachedTrackEntries(cachedTrackEntries);
  }, [cachedTrackEntries]);

  useEffect(() => {
    if (wasOnlineRef.current === isOnline) return;
    wasOnlineRef.current = isOnline;
    pushToast({
      title: isOnline ? 'Connection Restored' : 'Offline Mode Active',
      subtitle: isOnline
        ? 'Live search & high-res streaming ready'
        : `${cachedTrackEntries.length} cached ${cachedTrackEntries.length === 1 ? 'track' : 'tracks'} available`,
      variant: isOnline ? 'success' : 'warning',
    });
  }, [isOnline, cachedTrackEntries.length, pushToast]);

  useEffect(() => {
    const timer = setTimeout(() => {
      void warmCuratedCoversCache(CURATED_TRACKS);
    }, 1200);
    return () => clearTimeout(timer);
  }, []);

  const frequentTracks = useMemo(() => {
    return getFrequentTracks(cachedTrackEntries, 5);
  }, [cachedTrackEntries]);

  // Daily Top Charts (Auto-refreshes each calendar day with live hits & daily fallback)
  const [dailyDateKey, setDailyDateKey] = useState<string>(() => getCalendarDateKey());
  const [dailyTopTracks, setDailyTopTracks] = useState<Track[]>(() => {
    const todayKey = getCalendarDateKey();
    const cached = loadCachedDailyTop(todayKey);
    if (cached && cached.tracks.length > 0) {
      return cached.tracks;
    }
    return getDailyFallbackRotation(CURATED_TRACKS, todayKey, 12);
  });
  const [dailyTopSource, setDailyTopSource] = useState<'live' | 'daily_rotation'>(() => {
    const todayKey = getCalendarDateKey();
    const cached = loadCachedDailyTop(todayKey);
    return cached?.source === 'live' ? 'live' : 'daily_rotation';
  });
  const [isRefreshingDailyTop, setIsRefreshingDailyTop] = useState(false);

  const dailyDateLabel = useMemo(
    () => formatDailyChartDateLabel(dailyDateKey),
    [dailyDateKey]
  );

  // Detect midnight / date rollover if user leaves app open across days
  useEffect(() => {
    const syncCalendarDate = () => {
      const nextKey = getCalendarDateKey();
      setDailyDateKey((prev) => {
        if (prev === nextKey) return prev;
        const cached = loadCachedDailyTop(nextKey);
        if (cached && cached.tracks.length > 0) {
          setDailyTopTracks(cached.tracks);
          setDailyTopSource(cached.source);
        } else {
          setDailyTopTracks(getDailyFallbackRotation(CURATED_TRACKS, nextKey, 12));
          setDailyTopSource('daily_rotation');
        }
        return nextKey;
      });
    };

    const interval = window.setInterval(syncCalendarDate, 15 * 60 * 1000);
    window.addEventListener('visibilitychange', syncCalendarDate);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener('visibilitychange', syncCalendarDate);
    };
  }, []);

  const fetchAndUpdateDailyTop = useCallback(
    async (dateKey: string, notifyOnDone = false) => {
      if (isOfflineMode) return;
      setIsRefreshingDailyTop(true);
      try {
        const query = buildDailyChartQuery(dateKey);
        const res = await searchYouTube(query);
        const liveSingles = filterDailyChartCandidates(res.tracks, 12);
        const fallbackRotation = getDailyFallbackRotation(CURATED_TRACKS, dateKey, 12);
        const nextTracks = mergeDailyTopTracks(liveSingles, fallbackRotation, 10, 12);
        const nextSource = liveSingles.length >= 4 ? 'live' : 'daily_rotation';

        setDailyTopTracks(nextTracks);
        setDailyTopSource(nextSource);
        saveCachedDailyTop({
          dateKey,
          updatedAt: Date.now(),
          source: nextSource,
          tracks: nextTracks,
        });

        if (notifyOnDone) {
          pushToast({
            title: "Today's Top Hits Updated",
            subtitle: `${formatDailyChartDateLabel(dateKey)} · ${nextTracks.length} chart tracks`,
            variant: 'success',
          });
        }
      } catch {
        // Keep daily rotation seamlessly without noise
      } finally {
        setIsRefreshingDailyTop(false);
      }
    },
    [isOfflineMode, pushToast]
  );

  // Auto-fetch live daily top tracks once per calendar day when online
  useEffect(() => {
    if (isOfflineMode || dailyTopSource === 'live') return;
    const cached = loadCachedDailyTop(dailyDateKey);
    if (cached && cached.source === 'live' && cached.tracks.length > 0) {
      setDailyTopTracks(cached.tracks);
      setDailyTopSource('live');
      return;
    }
    const timer = window.setTimeout(() => {
      void fetchAndUpdateDailyTop(dailyDateKey, false);
    }, 350);
    return () => window.clearTimeout(timer);
  }, [dailyDateKey, dailyTopSource, isOfflineMode, fetchAndUpdateDailyTop]);

  const handleRefreshDailyTop = useCallback(() => {
    const todayKey = getCalendarDateKey();
    setDailyDateKey(todayKey);
    void fetchAndUpdateDailyTop(todayKey, true);
  }, [fetchAndUpdateDailyTop]);

  // IndexedDB Offline Library State (real binary audio + cover blobs)
  const [offlineTracks, setOfflineTracks] = useState<OfflineTrackMetadata[]>([]);
  const [offlineStorageStats, setOfflineStorageStats] = useState<OfflineStorageStats>({
    trackCount: 0,
    totalBytes: 0,
    quotaBytes: null,
    usageBytes: null,
  });
  const [downloadProgressMap, setDownloadProgressMap] = useState<Record<string, number>>({});
  const [isSavingPlaylistOffline, setIsSavingPlaylistOffline] = useState(false);

  const refreshOfflineLibrary = useCallback(async () => {
    const list = await listOfflineTracks();
    const stats = await getOfflineStorageStats(list);
    setOfflineTracks(list);
    setOfflineStorageStats(stats);
  }, []);

  useEffect(() => {
    void refreshOfflineLibrary();
  }, [refreshOfflineLibrary]);

  const offlineSavedIds = useMemo(() => {
    return new Set(offlineTracks.map((item) => item.youtubeId));
  }, [offlineTracks]);

  const cachedYoutubeIds = useMemo(() => {
    const combined = getCachedYoutubeIdSet(cachedTrackEntries);
    offlineSavedIds.forEach((id) => combined.add(id));
    return combined;
  }, [cachedTrackEntries, offlineSavedIds]);

  const cachedTracksList = useMemo(() => {
    const seen = new Set<string>();
    const list: Track[] = [];
    for (const item of offlineTracks) {
      if (item.track?.youtubeId && !seen.has(item.track.youtubeId)) {
        seen.add(item.track.youtubeId);
        list.push(item.track);
      }
    }
    for (const entry of cachedTrackEntries) {
      if (entry.track?.youtubeId && !seen.has(entry.track.youtubeId)) {
        seen.add(entry.track.youtubeId);
        list.push(entry.track);
      }
    }
    return list;
  }, [cachedTrackEntries, offlineTracks]);

  useEffect(() => {
    saveRecentSearches(recentSearches);
  }, [recentSearches]);

  // Audio Mastering Settings (EQ, Normalization, Crossfade) persisted in localStorage
  const [audioSettings, setAudioSettings] = useState<AudioSettings>(() => loadAudioSettings());
  const [audioRuntimeStatus, setAudioRuntimeStatus] = useState<AudioEngineRuntimeStatus>({
    dspPath: 'idle',
    contextState: 'unavailable',
    isAndroidBridgeAvailable: androidApkEnv.isAndroidWrapper,
  });
  useEffect(() => {
    saveAudioSettings(audioSettings);
  }, [audioSettings]);

  // Live Synced Lyrics State (LRCLIB + Auto-Sync Alignment)
  const [lyricsData, setLyricsData] = useState<LyricsData>({
    syncedLines: [],
    plainText: null,
    source: 'none',
  });
  const [isLyricsLoading, setIsLyricsLoading] = useState(false);
  const [leadingSilenceSec, setLeadingSilenceSec] = useState<number | null>(null);
  const refinedLyricsDurTrackRef = useRef<string>('');

  // Modals & Panels State
  const [isQueueOpen, setIsQueueOpen] = useState(false);
  const [isLyricsOpen, setIsLyricsOpen] = useState(false);
  const [isAudioSettingsOpen, setIsAudioSettingsOpen] = useState(false);
  const [isExpandedCoverOpen, setIsExpandedCoverOpen] = useState(false);
  const [isSleepTimerOpen, setIsSleepTimerOpen] = useState(false);
  const [isBgPermissionOpen, setIsBgPermissionOpen] = useState(false);
  const [isCreatePlaylistOpen, setIsCreatePlaylistOpen] = useState(false);
  const [isLegalOpen, setIsLegalOpen] = useState(false);
  const [legalTab, setLegalTab] = useState<'privacy' | 'terms' | 'dmca' | 'cookies'>('privacy');

  // Sleep Timer state
  const [sleepTimerMinutes, setSleepTimerMinutes] = useState<number | null>(null);
  const [, setSleepTimerSecondsLeft] = useState<number | null>(null);

  // Custom User Playlists
  const [customPlaylists, setCustomPlaylists] = useState<Playlist[]>(() => {
    try {
      const saved = localStorage.getItem('spotitube_custom_playlists');
      const parsed = safeParseJson<Playlist[]>(
        saved,
        [],
        (val): val is Playlist[] => Array.isArray(val)
      );
      return parsed
        .filter((pl) => pl && typeof pl.id === 'string' && typeof pl.name === 'string')
        .map((pl) => ({
          ...pl,
          name: sanitizeClientText(pl.name, 80) || 'Custom Playlist',
          description: sanitizeClientText(pl.description || '', 200),
          coverImage: sanitizeMediaUrl(pl.coverImage, DEFAULT_FAVORITES_COVER),
          tracks: Array.isArray(pl.tracks) ? pl.tracks : []
        }));
    } catch {
      return [];
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem('spotitube_custom_playlists', JSON.stringify(customPlaylists));
    } catch {
      // storage error
    }
  }, [customPlaylists]);

  const allPlaylists = useMemo(() => {
    return [...PLAYLISTS, ...customPlaylists];
  }, [customPlaylists]);

  // Player State
  const [currentTrack, setCurrentTrack] = useState<Track | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [volume, setVolume] = useState(85);
  const [isMuted, setIsMuted] = useState(false);
  const [repeatMode, setRepeatMode] = useState<RepeatMode>('off');
  const [isShuffle, setIsShuffle] = useState(false);
  const [seekTarget, setSeekTarget] = useState<number | null>(null);
  const albumPalette = useAlbumColor(currentTrack?.thumbnail, currentTrack?.youtubeId);

  // Queue & History
  const [queue, setQueue] = useState<Track[]>([]);
  const [queueIndex, setQueueIndex] = useState(0);
  const [shuffledIndices, setShuffledIndices] = useState<number[]>([]);
  const failedFallbackIdsRef = useRef<Set<string>>(new Set());

  // Navigation helpers
  const routeRef = useRef(currentRoute);
  const historyRef = useRef(navHistory);
  routeRef.current = currentRoute;
  historyRef.current = navHistory;

  const searchFocusTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (searchFocusTimerRef.current !== null) {
        window.clearTimeout(searchFocusTimerRef.current);
      }
    };
  }, []);

  const triggerSearchKeyboardFocus = useCallback(() => {
    if (searchFocusTimerRef.current !== null) {
      window.clearTimeout(searchFocusTimerRef.current);
      searchFocusTimerRef.current = null;
    }
    const focusAndShowKeyboard = () => {
      const input = document.getElementById('spotitube-search-input') as HTMLInputElement | null;
      if (input) {
        input.focus({ preventScroll: true });
      }
      try {
        (window as unknown as {
          SpotiTubeAndroid?: { showKeyboard?: () => void };
        }).SpotiTubeAndroid?.showKeyboard?.();
      } catch {
        // ignore outside native wrapper
      }
    };

    // Focus synchronously inside user gesture, then reinforce after page transition
    focusAndShowKeyboard();
    searchFocusTimerRef.current = window.setTimeout(() => {
      focusAndShowKeyboard();
      searchFocusTimerRef.current = null;
    }, 140);
  }, []);

  const navigateTo = useCallback(
    (view: AppView, playlistId: string | null = null, options?: { focusSearch?: boolean }) => {
      const transition = pushRoute(historyRef.current, routeRef.current, { view, playlistId });
      setNavHistory(transition.history);
      setCurrentRoute(transition.current);
      if (view === 'search' && options?.focusSearch) {
        triggerSearchKeyboardFocus();
      }
    },
    [triggerSearchKeyboardFocus]
  );

  const handleNavigate = useCallback(
    (view: AppView) => {
      if (view === 'library') {
        setLibraryInitialTab('all');
      }
      navigateTo(view, null, { focusSearch: view === 'search' });
    },
    [navigateTo]
  );

  const handleOpenOfflineVault = useCallback(() => {
    setLibraryInitialTab('offline');
    navigateTo('library', null);
  }, [navigateTo]);

  const handleOpenPlaylist = useCallback(
    (playlistId: string) => {
      navigateTo('playlist', playlistId);
    },
    [navigateTo]
  );

  const handleBack = useCallback(() => {
    const transition = popRoute(historyRef.current, routeRef.current);
    setNavHistory(transition.history);
    setCurrentRoute(transition.current);
  }, []);

  const [downloadChoiceTrack, setDownloadChoiceTrack] = useState<Track | null>(null);
  const [downloadChoiceMode, setDownloadChoiceMode] = useState<DownloadChoiceMode>(null);
  const [downloadChoiceError, setDownloadChoiceError] = useState<string | null>(null);
  const [deviceDownloadedMp3Ids, setDeviceDownloadedMp3Ids] = useState<Set<string>>(() => new Set());
  const [deviceDownloadedMp4Ids, setDeviceDownloadedMp4Ids] = useState<Set<string>>(() => new Set());

  const hasOpenModalOrDrawer =
    Boolean(downloadChoiceTrack) ||
    isAudioSettingsOpen ||
    isLyricsOpen ||
    isExpandedCoverOpen ||
    isQueueOpen ||
    isLegalOpen ||
    isSleepTimerOpen ||
    isCreatePlaylistOpen ||
    isBgPermissionOpen;

  const canGoBack = canGoBackFromRoute(navHistory, currentRoute);

  // Sync Android hardware Back button with SPA history stack and open modals
  useEffect(() => {
    const shouldInterceptBack = canGoBack || hasOpenModalOrDrawer;
    try {
      (window as unknown as {
        SpotiTubeAndroid?: { setCanGoBack?: (val: boolean) => void };
      }).SpotiTubeAndroid?.setCanGoBack?.(shouldInterceptBack);
    } catch {
      // ignore outside native wrapper
    }

    const win = window as unknown as { __spotitubeBack?: () => void };
    win.__spotitubeBack = () => {
      if (downloadChoiceTrack) {
        setDownloadChoiceTrack(null);
      } else if (isAudioSettingsOpen) {
        setIsAudioSettingsOpen(false);
      } else if (isLyricsOpen) {
        setIsLyricsOpen(false);
      } else if (isExpandedCoverOpen) {
        setIsExpandedCoverOpen(false);
      } else if (isQueueOpen) {
        setIsQueueOpen(false);
      } else if (isLegalOpen) {
        setIsLegalOpen(false);
      } else if (isSleepTimerOpen) {
        setIsSleepTimerOpen(false);
      } else if (isCreatePlaylistOpen) {
        setIsCreatePlaylistOpen(false);
      } else if (isBgPermissionOpen) {
        setIsBgPermissionOpen(false);
      } else {
        handleBack();
      }
    };

    return () => {
      delete win.__spotitubeBack;
    };
  }, [
    canGoBack,
    hasOpenModalOrDrawer,
    downloadChoiceTrack,
    isAudioSettingsOpen,
    isLyricsOpen,
    isExpandedCoverOpen,
    isQueueOpen,
    isLegalOpen,
    isSleepTimerOpen,
    isCreatePlaylistOpen,
    isBgPermissionOpen,
    handleBack
  ]);

  const handleSelectRecentSearch = useCallback(
    (term: string) => {
      setSearchQuery(term);
      navigateTo('search');
      setRecentSearches((prev) => addSearchTerm(prev, term));
    },
    [navigateTo]
  );

  const handleSelectCountry = useCallback(
    (country: WorldCountryPreset) => {
      handleSelectRecentSearch(country.query);
    },
    [handleSelectRecentSearch]
  );

  const handleRemoveRecentSearch = useCallback((term: string) => {
    setRecentSearches((prev) => removeSearchTerm(prev, term));
  }, []);

  const handleClearAllRecentSearches = useCallback(() => {
    setRecentSearches(clearSearchTerms());
  }, []);

  const handleAddRecentSearch = useCallback((term: string) => {
    if (term.trim()) {
      setRecentSearches((prev) => addSearchTerm(prev, term));
    }
  }, []);

  // User Liked Songs
  const [likedTrackIds, setLikedTrackIds] = useState<Set<string>>(() => {
    try {
      const saved = localStorage.getItem('spotitube_liked_ids');
      const parsed = safeParseJson<string[]>(
        saved,
        ['global_1', 'africa_burna', 'asia_bts'],
        (val): val is string[] => Array.isArray(val) && val.every((x) => typeof x === 'string')
      );
      return new Set(parsed.slice(0, 500));
    } catch {
      return new Set(['global_1', 'africa_burna', 'asia_bts']);
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem('spotitube_liked_ids', JSON.stringify(Array.from(likedTrackIds)));
    } catch {
      // storage error
    }
  }, [likedTrackIds]);

  useEffect(() => {
    if (sleepTimerMinutes === null || sleepTimerMinutes === -1) {
      setSleepTimerSecondsLeft(null);
      return;
    }

    setSleepTimerSecondsLeft(sleepTimerMinutes * 60);

    const interval = setInterval(() => {
      setSleepTimerSecondsLeft((prev) => {
        if (prev === null || prev <= 1) {
          clearInterval(interval);
          setIsPlaying(false);
          setSleepTimerMinutes(null);
          return null;
        }
        return prev - 1;
      });
    }, 1000);

    return () => clearInterval(interval);
  }, [sleepTimerMinutes]);

  useEffect(() => {
    if (isShuffle) {
      setShuffledIndices(generateShuffledIndices(queue.length, queueIndex));
    }
  }, [isShuffle, queue.length]);

  const likedTracks = useMemo(() => {
    return CURATED_TRACKS.filter((t) => likedTrackIds.has(t.id));
  }, [likedTrackIds]);

  const chartTracks = useMemo(() => {
    if (selectedRegion === 'daily') return dailyTopTracks;
    if (selectedRegion === 'all') return CURATED_TRACKS;
    if (selectedRegion === 'global') return CURATED_TRACKS.slice(0, 12);
    return CURATED_TRACKS.filter((t) => t.region === selectedRegion || t.genre === selectedRegion);
  }, [selectedRegion, dailyTopTracks]);

  const mainContentRef = useRef<HTMLElement>(null);

  const viewKey = useMemo(() => {
    if (currentView === 'playlist') {
      return `playlist-${selectedPlaylistId || 'default'}`;
    }
    return currentView;
  }, [currentView, selectedPlaylistId]);

  useEffect(() => {
    if (mainContentRef.current) {
      mainContentRef.current.scrollTo({ top: 0, behavior: 'instant' });
    }
  }, [viewKey]);

  const activePlaylist = useMemo<Playlist | null>(() => {
    if (selectedPlaylistId === 'liked') {
      return {
        id: 'liked',
        name: 'Saved Favorites',
        description: 'Your personal collection of tracks across all countries.',
        regionLabel: 'Personal Vault',
        coverImage: DEFAULT_FAVORITES_COVER,
        tracks: likedTracks
      };
    }
    return allPlaylists.find((p) => p.id === selectedPlaylistId) || null;
  }, [selectedPlaylistId, likedTracks, allPlaylists]);

  // Search effect with debounce
  useEffect(() => {
    const trimmed = searchQuery.trim();
    if (!trimmed) {
      if (isOfflineMode) {
        setSearchResults(cachedTracksList);
        setSearchStatusMsg(
          cachedTracksList.length > 0
            ? `Offline Mode · showing ${cachedTracksList.length} cached ${cachedTracksList.length === 1 ? 'track' : 'tracks'}`
            : 'Offline Mode · no cached tracks saved yet'
        );
      } else {
        setSearchResults(CURATED_TRACKS);
        setSearchStatusMsg(null);
      }
      setIsSearching(false);
      return;
    }

    if (isOfflineMode) {
      let cancelled = false;
      setIsSearching(false);
      void searchYouTube(searchQuery, { offlineOnly: true }).then((res) => {
        if (cancelled) return;
        setSearchResults(res.tracks);
        setSearchStatusMsg(res.message || 'Offline Mode · cached search');
      });
      return () => {
        cancelled = true;
      };
    }

    const timer = setTimeout(async () => {
      setIsSearching(true);
      const res = await searchYouTube(searchQuery, { offlineOnly: false });
      setSearchResults(res.tracks);
      setIsSearching(false);
      if (res.source === 'local_backend') {
        setSearchStatusMsg(`Live catalog · ${res.tracks.length} tracks`);
      } else {
        setSearchStatusMsg(res.message || `Catalog · ${res.tracks.length} tracks`);
      }
    }, 350);

    return () => clearTimeout(timer);
  }, [searchQuery, isOfflineMode, cachedTracksList]);

  // Eagerly fetch LRCLIB synced lyrics whenever the active track changes
  useEffect(() => {
    setLeadingSilenceSec(null);
    refinedLyricsDurTrackRef.current = '';

    if (!currentTrack) {
      setLyricsData({ syncedLines: [], plainText: null, source: 'none' });
      setIsLyricsLoading(false);
      return;
    }

    let cancelled = false;
    setIsLyricsLoading(true);
    fetchTrackLyrics(currentTrack)
      .then((res) => {
        if (!cancelled) {
          setLyricsData(res);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setLyricsData({ syncedLines: [], plainText: null, source: 'none' });
        }
      })
      .finally(() => {
        if (!cancelled) setIsLyricsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [currentTrack?.youtubeId]);

  // Automatically re-align lyrics to real player duration once audio/video metadata loads
  useEffect(() => {
    if (!currentTrack || !Number.isFinite(duration) || duration <= 15) return;

    setLyricsData((prev) => selectBestLyricsCandidate(prev, duration));

    const trackKey = `${currentTrack.youtubeId}:${Math.round(duration)}`;
    const matchedDur = lyricsData.matchedDuration;
    const needsDurationRefetch =
      !isLyricsLoading &&
      refinedLyricsDurTrackRef.current !== trackKey &&
      ((matchedDur && Math.abs(matchedDur - duration) > 12) ||
        (!matchedDur &&
          currentTrack.durationSeconds > 15 &&
          Math.abs(currentTrack.durationSeconds - duration) > 12));

    if (!needsDurationRefetch) return;
    refinedLyricsDurTrackRef.current = trackKey;

    let cancelled = false;
    fetchTrackLyrics(currentTrack, duration)
      .then((res) => {
        if (!cancelled && res.source !== 'none') {
          setLyricsData(selectBestLyricsCandidate(res, duration));
        }
      })
      .catch(() => {
        // Keep previously resolved lyrics cleanly
      });

    return () => {
      cancelled = true;
    };
  }, [duration, currentTrack?.youtubeId, lyricsData.matchedDuration, isLyricsLoading]);

  const handleCacheTrack = useCallback((track: Track) => {
    setCachedTrackEntries((prev) => {
      const updated = recordTrackPlay(prev, track);
      saveCachedTrackEntries(updated);
      return updated;
    });
    void syncTrackToServiceWorkerCache(track);
    setOfflineNotice(`Cached "${track.title}" for offline playback`);
  }, []);

  const handleRequestDownloadOptions = useCallback((track: Track) => {
    if (!track?.youtubeId) return;
    setDownloadChoiceError(null);
    setDownloadChoiceTrack(track);
  }, []);

  const handleDownloadTrackFormat = useCallback(
    async (track: Track, format: 'mp3' | 'mp4') => {
      if (!track?.youtubeId) return;
      if (isOfflineMode && (format === 'mp4' || !offlineSavedIds.has(track.youtubeId))) {
        const msg = 'Connectez-vous à Internet pour télécharger ce titre.';
        setDownloadChoiceError(msg);
        pushToast({ title: 'Connexion requise', subtitle: msg, variant: 'warning' });
        return;
      }

      setDownloadChoiceError(null);
      setDownloadChoiceMode(format);
      setDownloadProgressMap((prev) => ({ ...prev, [track.youtubeId]: 5 }));
      try {
        const saved = await downloadTrackToDevice(
          track,
          (pct) => {
            setDownloadProgressMap((prev) => ({ ...prev, [track.youtubeId]: pct }));
          },
          format
        );

        if (format === 'mp3') {
          setDeviceDownloadedMp3Ids((prev) => {
            const next = new Set(prev);
            next.add(track.youtubeId);
            return next;
          });
          if (saved.savedOffline) {
            setCachedTrackEntries((prev) => {
              const updated = recordTrackPlay(prev, track);
              saveCachedTrackEntries(updated);
              return updated;
            });
            void syncTrackToServiceWorkerCache(track);
            await refreshOfflineLibrary();
          }
        } else {
          setDeviceDownloadedMp4Ids((prev) => {
            const next = new Set(prev);
            next.add(track.youtubeId);
            return next;
          });
        }

        pushToast({
          title:
            format === 'mp4'
              ? 'Vidéo MP4 téléchargée'
              : saved.target === 'android_downloads'
                ? 'Audio téléchargé sur téléphone'
                : 'Téléchargement terminé',
          subtitle: saved.filename,
          variant: 'offline',
          thumbnail: track.thumbnail,
          actionLabel: format === 'mp3' && saved.savedOffline ? 'Hors-ligne' : undefined,
          actionId: format === 'mp3' && saved.savedOffline ? 'open_vault' : undefined,
        });
        if (saved.target !== 'android_downloads') {
          dispatchSystemAlertNotification(
            'Téléchargé · Kiddwave',
            `"${saved.filename}" installé sur votre appareil.`
          );
        }
      } catch (err) {
        const msg =
          err instanceof Error
            ? err.message
            : 'Téléchargement indisponible pour ce titre pour le moment.';
        setDownloadChoiceError(msg);
        pushToast({ title: 'Échec du téléchargement', subtitle: msg, variant: 'warning' });
      } finally {
        setDownloadChoiceMode(null);
        setDownloadProgressMap((prev) => {
          const copy = { ...prev };
          delete copy[track.youtubeId];
          return copy;
        });
      }
    },
    [isOfflineMode, offlineSavedIds, pushToast, refreshOfflineLibrary]
  );

  const handleDeleteOfflineTrack = useCallback(
    async (youtubeId: string) => {
      await deleteOfflineTrack(youtubeId);
      await refreshOfflineLibrary();
      pushToast({ title: 'Retiré du stockage hors-ligne', variant: 'info' });
    },
    [pushToast, refreshOfflineLibrary]
  );

  const handleClearAllOffline = useCallback(async () => {
    await clearAllOfflineTracks();
    await refreshOfflineLibrary();
    setOfflineNotice('Stockage hors-ligne vidé');
  }, [refreshOfflineLibrary]);

  const handleSavePlaylistOffline = useCallback(
    async (playlist: Playlist) => {
      if (!playlist?.tracks?.length) return;
      if (isOfflineMode) {
        setOfflineNotice('Connectez-vous à Internet pour tout télécharger.');
        return;
      }
      setIsSavingPlaylistOffline(true);
      let savedCount = 0;
      try {
        for (const track of playlist.tracks) {
          if (offlineSavedIds.has(track.youtubeId)) {
            savedCount += 1;
            continue;
          }
          setDownloadProgressMap((prev) => ({ ...prev, [track.youtubeId]: 5 }));
          try {
            await saveTrackOffline(track, (pct) => {
              setDownloadProgressMap((prev) => ({ ...prev, [track.youtubeId]: pct }));
            });
            savedCount += 1;
            await refreshOfflineLibrary();
          } catch {
            // Continue saving remaining tracks if a single stream fails
          } finally {
            setDownloadProgressMap((prev) => {
              const copy = { ...prev };
              delete copy[track.youtubeId];
              return copy;
            });
          }
        }
        setOfflineNotice(`${savedCount}/${playlist.tracks.length} titres téléchargés depuis "${playlist.name}"`);
      } finally {
        setIsSavingPlaylistOffline(false);
      }
    },
    [isOfflineMode, offlineSavedIds, refreshOfflineLibrary]
  );

  const handlePlayTrack = useCallback(
    (track: Track, contextList?: Track[]) => {
      if (!isTrackPlayableOffline(track, cachedYoutubeIds, isOfflineMode)) {
        setOfflineNotice(`"${track.title}" requires an internet connection.`);
        return;
      }

      unlockAudioKeepAlive();
      const rawList = contextList || (currentView === 'search' ? searchResults : chartTracks);
      const activeList = filterTracksForOffline(rawList, cachedYoutubeIds, isOfflineMode);
      const foundIndex = activeList.findIndex(
        (t) => t.id === track.id || t.youtubeId === track.youtubeId
      );

      if (foundIndex >= 0) {
        setQueue(activeList);
        setQueueIndex(foundIndex);
      } else {
        const updatedQueue = [
          ...filterTracksForOffline(queue, cachedYoutubeIds, isOfflineMode),
          track
        ];
        setQueue(updatedQueue);
        setQueueIndex(updatedQueue.length - 1);
      }

      setCurrentTrack(track);
      setIsPlaying(true);
      setCurrentTime(0);
      setDuration(track.durationSeconds || 210);

      setCachedTrackEntries((prev) => {
        const updated = recordTrackPlay(prev, track);
        saveCachedTrackEntries(updated);
        return updated;
      });
      void syncTrackToServiceWorkerCache(track);
    },
    [currentView, searchResults, chartTracks, queue, cachedYoutubeIds, isOfflineMode]
  );

  const handleInspectTrack = useCallback(
    (track: Track, contextList?: Track[]) => {
      if (!isTrackPlayableOffline(track, cachedYoutubeIds, isOfflineMode)) {
        setOfflineNotice(`"${track.title}" requires an internet connection.`);
        return;
      }
      if (!(currentTrack?.id === track.id || currentTrack?.youtubeId === track.youtubeId)) {
        handlePlayTrack(track, contextList);
      }
      setIsExpandedCoverOpen(true);
    },
    [currentTrack, handlePlayTrack, cachedYoutubeIds, isOfflineMode]
  );

  const handlePlayWorldRotation = useCallback(() => {
    const playable = filterTracksForOffline(CURATED_TRACKS, cachedYoutubeIds, isOfflineMode);
    const first = playable[0] || CURATED_TRACKS[0];
    if (first) handlePlayTrack(first, CURATED_TRACKS);
  }, [cachedYoutubeIds, isOfflineMode, handlePlayTrack]);

  const handlePlayPause = useCallback(() => {
    unlockAudioKeepAlive();
    if (!currentTrack) {
      if (queue.length > 0) {
        const firstPlayable = filterTracksForOffline(queue, cachedYoutubeIds, isOfflineMode)[0];
        if (firstPlayable) {
          handlePlayTrack(firstPlayable);
        }
      } else {
        handlePlayWorldRotation();
      }
      return;
    }
    if (!isPlaying && !isTrackPlayableOffline(currentTrack, cachedYoutubeIds, isOfflineMode)) {
      setOfflineNotice(`"${currentTrack.title}" is unavailable while offline.`);
      return;
    }
    setIsPlaying((prev) => !prev);
  }, [currentTrack, isPlaying, queue, cachedYoutubeIds, isOfflineMode, handlePlayTrack, handlePlayWorldRotation]);

  const handlePlayToggleTrack = useCallback(
    (track: Track, contextList: Track[]) => {
      const isCurrent =
        currentTrack?.id === track.id || currentTrack?.youtubeId === track.youtubeId;
      if (isCurrent) {
        handlePlayPause();
      } else {
        handlePlayTrack(track, contextList);
      }
    },
    [currentTrack, handlePlayPause, handlePlayTrack]
  );

  const handleNext = useCallback(() => {
    if (sleepTimerMinutes === -1) {
      setIsPlaying(false);
      setSleepTimerMinutes(null);
      return;
    }

    const nextIdx = getNextIndex(queue.length, queueIndex, repeatMode, isShuffle, shuffledIndices);
    if (nextIdx !== null && nextIdx >= 0 && nextIdx < queue.length) {
      const nextTrack = queue[nextIdx];
      if (!isTrackPlayableOffline(nextTrack, cachedYoutubeIds, isOfflineMode)) {
        const fallbackIdx = queue.findIndex((t) =>
          isTrackPlayableOffline(t, cachedYoutubeIds, isOfflineMode)
        );
        if (fallbackIdx < 0) {
          setIsPlaying(false);
          setOfflineNotice('No more cached tracks in queue while offline.');
          return;
        }
        const fallbackTrack = queue[fallbackIdx];
        setQueueIndex(fallbackIdx);
        setCurrentTrack(fallbackTrack);
        setIsPlaying(true);
        setCurrentTime(0);
        setDuration(fallbackTrack.durationSeconds || 210);
        return;
      }
      setQueueIndex(nextIdx);
      setCurrentTrack(nextTrack);
      setIsPlaying(true);
      setCurrentTime(0);
      setDuration(nextTrack.durationSeconds || 210);
    } else {
      setIsPlaying(false);
    }
  }, [
    queue,
    queueIndex,
    repeatMode,
    isShuffle,
    shuffledIndices,
    sleepTimerMinutes,
    cachedYoutubeIds,
    isOfflineMode
  ]);

  const handlePrevious = useCallback(() => {
    if (currentTime > 3) {
      setSeekTarget(0);
      setCurrentTime(0);
      return;
    }
    const prevIdx = getPreviousIndex(queue.length, queueIndex, isShuffle, shuffledIndices);
    if (prevIdx !== null && prevIdx >= 0 && prevIdx < queue.length) {
      const prevTrack = queue[prevIdx];
      if (!isTrackPlayableOffline(prevTrack, cachedYoutubeIds, isOfflineMode)) {
        setOfflineNotice('Previous track requires internet connection.');
        return;
      }
      setQueueIndex(prevIdx);
      setCurrentTrack(prevTrack);
      setIsPlaying(true);
      setCurrentTime(0);
      setDuration(prevTrack.durationSeconds || 210);
    }
  }, [currentTime, queue, queueIndex, isShuffle, shuffledIndices, cachedYoutubeIds, isOfflineMode]);

  const lastSeekAtRef = useRef<number>(0);
  const lastSeekTargetRef = useRef<number>(0);

  const handleSeek = useCallback((seconds: number) => {
    lastSeekAtRef.current = Date.now();
    lastSeekTargetRef.current = seconds;
    lastTimeRef.current = seconds;
    shortcutStateRef.current.currentTime = seconds;
    setSeekTarget(seconds);
    setCurrentTime(seconds);
  }, []);

  const handleToggleLike = useCallback(
    (track: Track) => {
      const wasLiked = likedTrackIds.has(track.id);
      setLikedTrackIds((prev) => {
        const next = new Set(prev);
        if (next.has(track.id)) {
          next.delete(track.id);
        } else {
          next.add(track.id);
        }
        return next;
      });
      pushToast({
        title: wasLiked ? 'Removed from Favorites' : 'Saved to Favorites',
        subtitle: `${track.title} · ${track.artist}`,
        variant: 'favorite',
        thumbnail: track.thumbnail,
      });
    },
    [likedTrackIds, pushToast]
  );

  const handleAddToQueue = useCallback(
    (track: Track) => {
      setQueue((prev) => addToQueue(prev, track, false));
      pushToast({
        title: 'Added to Queue',
        subtitle: track.title,
        variant: 'queue',
        thumbnail: track.thumbnail,
        actionLabel: 'Queue',
        actionId: 'open_queue',
      });
    },
    [pushToast]
  );

  const handlePlayNext = useCallback(
    (track: Track) => {
      setQueue((prev) => addToQueue(prev, track, true, queueIndex));
      pushToast({
        title: 'Playing Next',
        subtitle: track.title,
        variant: 'queue',
        thumbnail: track.thumbnail,
        actionLabel: 'Queue',
        actionId: 'open_queue',
      });
    },
    [queueIndex, pushToast]
  );

  const handleRemoveFromQueue = useCallback(
    (indexToRemove: number) => {
      setQueue((prev) => removeFromQueue(prev, indexToRemove));
      if (indexToRemove < queueIndex) {
        setQueueIndex((prev) => prev - 1);
      }
    },
    [queueIndex]
  );

  const handleMoveTrack = useCallback((fromIndex: number, toIndex: number) => {
    setQueue((prev) => reorderQueue(prev, fromIndex, toIndex));
  }, []);

  const handleClearUpcomingQueue = useCallback(() => {
    setQueue((prev) => prev.slice(0, queueIndex + 1));
    pushToast({ title: 'Upcoming queue cleared', variant: 'queue' });
  }, [queueIndex, pushToast]);

  const handleCreatePlaylist = useCallback(
    (newPlaylist: Playlist) => {
      setCustomPlaylists((prev) => [...prev, newPlaylist]);
      navigateTo('playlist', newPlaylist.id);
      pushToast({
        title: `Created "${newPlaylist.name}"`,
        subtitle: 'Playlist saved to Your Library',
        variant: 'success',
      });
    },
    [navigateTo, pushToast]
  );

  const handleAddToPlaylist = useCallback(
    (playlistId: string, track: Track) => {
      let targetName = 'Playlist';
      setCustomPlaylists((prev) =>
        prev.map((pl) => {
          if (pl.id === playlistId) {
            targetName = pl.name;
            const exists = pl.tracks.some(
              (t) => t.id === track.id || t.youtubeId === track.youtubeId
            );
            if (exists) return pl;
            return {
              ...pl,
              tracks: [...pl.tracks, track]
            };
          }
          return pl;
        })
      );
      pushToast({
        title: `Added to "${targetName}"`,
        subtitle: track.title,
        variant: 'success',
        thumbnail: track.thumbnail,
      });
    },
    [pushToast]
  );

  const handlePlayerStateChange = useCallback(
    (state: 'playing' | 'paused' | 'ended' | 'buffering') => {
      if (state === 'playing') {
        setIsPlaying(true);
      } else if (state === 'paused') {
        setIsPlaying(false);
      } else if (state === 'ended') {
        if (repeatMode === 'one') {
          setSeekTarget(0);
          setCurrentTime(0);
          setIsPlaying(true);
        } else {
          handleNext();
        }
      }
    },
    [handleNext, repeatMode]
  );

  const fallbackAttemptsRef = useRef<Record<string, number>>({});

  const handleTrackError = useCallback(
    async (failedTrack: Track, errorCode: number) => {
      if ((errorCode === 100 || errorCode === 101 || errorCode === 150) && !isOfflineMode) {
        failedFallbackIdsRef.current.add(failedTrack.youtubeId);
        const attempts = fallbackAttemptsRef.current[failedTrack.id] || 0;
        if (attempts < 1) {
          fallbackAttemptsRef.current[failedTrack.id] = attempts + 1;
          try {
            const res = await searchYouTube(`${failedTrack.title} ${failedTrack.artist} audio`, {
              offlineOnly: false
            });
            const alternative = res.tracks.find(
              (t) => t.youtubeId && !failedFallbackIdsRef.current.has(t.youtubeId)
            );
            if (alternative) {
              setCurrentTrack((prev) =>
                prev && prev.id === failedTrack.id
                  ? { ...prev, youtubeId: alternative.youtubeId, thumbnail: alternative.thumbnail }
                  : prev
              );
              setIsPlaying(true);
              return;
            }
          } catch {
            // ignore fallback search errors
          }
        }
      }
      setIsPlaying(false);
    },
    [isOfflineMode]
  );

  const lastTimeRef = useRef(0);
  const handleTimeUpdate = useCallback(
    (curr: number, dur: number) => {
      const msSinceSeek = Date.now() - lastSeekAtRef.current;
      if (msSinceSeek < 320 && Math.abs(curr - lastSeekTargetRef.current) > 1.2) {
        if (dur > 0 && Math.abs(duration - dur) > 2) {
          setDuration(dur);
        }
        return;
      }
      if (
        Math.abs(curr - lastTimeRef.current) >= 0.25 ||
        Math.abs(curr - lastTimeRef.current) > 1.0
      ) {
        lastTimeRef.current = curr;
        setCurrentTime(curr);
      }
      if (dur > 0 && Math.abs(duration - dur) > 2) {
        setDuration(dur);
      }
    },
    [duration]
  );

  const handleLeadingSilenceDetected = useCallback(
    (youtubeId: string, silenceSec: number) => {
      if (shortcutStateRef.current.currentTrack?.youtubeId === youtubeId) {
        setLeadingSilenceSec(silenceSec);
      }
    },
    []
  );

  const featuredHomeTracks = useMemo(
    () => (dailyTopTracks.length >= 11 ? dailyTopTracks.slice(5, 11) : CURATED_TRACKS.slice(0, 8)),
    [dailyTopTracks]
  );

  const nextQueueTrack = useMemo(() => {
    if (sleepTimerMinutes === -1 || repeatMode === 'one') return null;
    const idx = getNextIndex(queue.length, queueIndex, repeatMode, isShuffle, shuffledIndices);
    if (idx === null || idx < 0 || idx >= queue.length) return null;
    const candidate = queue[idx];
    if (!isTrackPlayableOffline(candidate, cachedYoutubeIds, isOfflineMode)) return null;
    return candidate;
  }, [queue, queueIndex, repeatMode, isShuffle, shuffledIndices, sleepTimerMinutes, cachedYoutubeIds, isOfflineMode]);

  const isEqCustomized = useMemo(() => {
    const eq = audioSettings.equalizer;
    return (
      eq.preset !== 'flat' ||
      eq.band60Hz !== 0 ||
      eq.band230Hz !== 0 ||
      eq.band910Hz !== 0 ||
      eq.band3600Hz !== 0 ||
      eq.band14000Hz !== 0 ||
      audioSettings.crossfadeSeconds > 0
    );
  }, [audioSettings]);

  // Latest playback refs for zero-churn global desktop keyboard shortcuts
  const shortcutStateRef = useRef({
    currentTrack,
    currentTime,
    duration,
    handlePlayPause,
    handleSeek
  });
  shortcutStateRef.current = {
    currentTrack,
    currentTime,
    duration,
    handlePlayPause,
    handleSeek
  };

  useEffect(() => {
    const handleGlobalKeyDown = (e: KeyboardEvent) => {
      const action = resolveGlobalMediaShortcut(
        {
          key: e.key,
          code: e.code,
          repeat: e.repeat,
          ctrlKey: e.ctrlKey,
          metaKey: e.metaKey,
          altKey: e.altKey,
          shiftKey: e.shiftKey
        },
        e.target as EditableTargetLike | null
      );
      if (!action) return;

      const state = shortcutStateRef.current;
      if (action.type === 'toggle-play') {
        e.preventDefault();
        state.handlePlayPause();
        return;
      }

      if (action.type === 'seek-delta' && state.currentTrack) {
        e.preventDefault();
        const nextSec = clampSeekTime(
          state.currentTime,
          action.deltaSeconds,
          state.duration || state.currentTrack.durationSeconds || 0
        );
        state.handleSeek(nextSec);
      }
    };

    window.addEventListener('keydown', handleGlobalKeyDown, { capture: true });
    return () => window.removeEventListener('keydown', handleGlobalKeyDown, { capture: true });
  }, []);

  return (
    <div
      onTouchStart={(e) => {
        if (typeof window !== 'undefined' && window.innerWidth >= 768) return;
        const touch = e.touches[0];
        if (touch && touch.clientX <= 30 && !isMobileLibraryOpen) {
          leftEdgeSwipeRef.current = { x: touch.clientX, y: touch.clientY };
        } else {
          leftEdgeSwipeRef.current = null;
        }
      }}
      onTouchEnd={(e) => {
        const start = leftEdgeSwipeRef.current;
        leftEdgeSwipeRef.current = null;
        if (!start) return;
        const touch = e.changedTouches[0];
        if (!touch) return;
        const dx = touch.clientX - start.x;
        const dy = Math.abs(touch.clientY - start.y);
        if (dx >= 42 && dx > dy * 1.4) {
          setIsMobileLibraryOpen(true);
        }
      }}
      className="relative flex flex-col h-[100dvh] w-full overflow-hidden bg-[#F4F5F7] dark:bg-[#050506] text-[#111318] dark:text-[#F4F1F1] font-sans antialiased transition-colors duration-300"
    >
      {/* Full-Site Atmospheric Studio Headphones Backdrop */}
      <div aria-hidden="true" className="fixed inset-0 z-0 pointer-events-none overflow-hidden">
        {!studioBgFailed && (
          <img
            src={studioWomanBg}
            alt=""
            referrerPolicy="no-referrer"
            loading="eager"
            decoding="async"
            fetchPriority="low"
            onError={() => setStudioBgFailed(true)}
            className="w-full h-full object-cover object-[70%_18%] scale-[1.02] opacity-22 dark:opacity-75 transition-opacity duration-500 select-none"
          />
        )}
        <div className="absolute inset-0 bg-gradient-to-br from-[#F8F9FB]/88 via-[#F2F4F7]/84 to-[#E9ECF1]/82 dark:from-[#070506]/66 dark:via-[#090607]/50 dark:to-[#1E080C]/40 transition-colors duration-300" />
        <div
          className="hidden dark:block absolute inset-0 transition-opacity duration-700"
          style={{
            backgroundImage: `radial-gradient(ellipse 85% 55% at 70% 18%, rgba(${albumPalette.rgbTuple}, ${currentTrack ? '0.26' : '0.14'}) 0%, transparent 72%)`,
          }}
        />
      </div>

      {showSplash && <SplashScreen onComplete={handleSplashComplete} />}

      {/* Full-Width Studio Glass Top Header */}
      <Header
        currentView={currentView}
        canGoBack={canGoBack}
        searchQuery={searchQuery}
        recentSearches={recentSearches}
        isOfflineMode={isOfflineMode}
        themeMode={themeMode}
        onToggleTheme={handleToggleTheme}
        onSearchChange={(q) => {
          setSearchQuery(q);
          if (currentView !== 'search' && q.trim()) {
            navigateTo('search');
          }
        }}
        onSubmitSearch={(term) => {
          handleAddRecentSearch(term);
        }}
        onSelectRecentSearch={handleSelectRecentSearch}
        onRemoveRecentSearch={handleRemoveRecentSearch}
        onClearRecentSearches={handleClearAllRecentSearches}
        onOpenLegal={(tab) => {
          setLegalTab(tab || 'privacy');
          setIsLegalOpen(true);
        }}
        onOpenSleepTimer={() => setIsSleepTimerOpen(true)}
        onNavigateHome={() => handleNavigate('home')}
        onOpenBrowse={() => handleNavigate(currentView === 'mixes' ? 'countries' : 'mixes')}
        onBack={handleBack}
      />

      {/* Application Workspace: Interactive Library Drawer + Frosted Content Viewport */}
      <div className="relative z-10 flex flex-1 min-h-0 gap-0 md:px-2.5 md:pb-2 overflow-hidden bg-transparent">
        {/* Interactive Your Library Drawer (Swipeable & Collapsible) */}
        <Sidebar
          currentView={currentView}
          selectedPlaylistId={selectedPlaylistId}
          customPlaylists={customPlaylists}
          likedCount={likedTrackIds.size}
          offlineTracks={offlineTracks}
          cachedTrackEntries={cachedTrackEntries}
          currentTrack={currentTrack}
          isDesktopOpen={isDesktopLibraryOpen}
          onDesktopOpenChange={setIsDesktopLibraryOpen}
          isMobileOpen={isMobileLibraryOpen}
          onMobileOpenChange={setIsMobileLibraryOpen}
          onNavigate={handleNavigate}
          onOpenOfflineVault={handleOpenOfflineVault}
          onSelectPlaylist={handleOpenPlaylist}
          onPlayTrack={handlePlayTrack}
          onSelectArtist={handleSelectRecentSearch}
          onOpenLegal={(tab) => {
            setLegalTab(tab || 'privacy');
            setIsLegalOpen(true);
          }}
          onOpenCreatePlaylist={() => setIsCreatePlaylistOpen(true)}
        />

        {/* Central Content Viewport with Lightweight Studio Surface */}
        <div
          className="flex-1 min-w-0 min-h-0 flex flex-col bg-white/82 dark:bg-[#09090b]/68 md:backdrop-blur-sm md:border md:border-zinc-900/10 dark:md:border-white/[0.09] md:rounded-2xl overflow-hidden relative transition-colors duration-300 shadow-[0_12px_34px_-20px_rgba(15,23,42,0.18)] dark:shadow-[0_18px_48px_-20px_rgba(0,0,0,0.45)]"
          style={
            themeMode === 'dark'
              ? {
                  backgroundImage: `radial-gradient(ellipse 92% 46% at 50% 0%, rgba(${albumPalette.rgbTuple}, ${currentTrack ? '0.24' : '0.12'}) 0%, transparent 74%)`,
                }
              : undefined
          }
        >
          {showApkUpdateBanner && apkUpdateManifest && androidApkEnv.installedVersion && (
            <ApkUpdateBanner
              manifest={apkUpdateManifest}
              installedVersion={androidApkEnv.installedVersion}
              onDismiss={handleDismissApkUpdate}
            />
          )}

          <main
            ref={mainContentRef}
            className="flex-1 min-h-0 overflow-y-auto px-3 sm:px-5 md:px-6 py-4 sm:py-5 pb-6 scrollbar-thin"
          >
            <div key={viewKey} className="animate-view-fade-slide w-full max-w-7xl mx-auto">
              {currentView === 'home' && (
                <HomePage
                  featuredTracks={featuredHomeTracks}
                  dailyTopTracks={dailyTopTracks}
                  dailyDateLabel={dailyDateLabel}
                  isRefreshingDailyTop={isRefreshingDailyTop}
                  cachedTrackEntries={cachedTrackEntries}
                  offlineTracks={offlineTracks}
                  likedCount={likedTrackIds.size}
                  currentTrack={currentTrack}
                  isPlaying={isPlaying}
                  currentTime={Math.floor(currentTime)}
                  duration={duration}
                  cachedYoutubeIds={cachedYoutubeIds}
                  offlineSavedIds={offlineSavedIds}
                  isOfflineMode={isOfflineMode}
                  countriesCount={WORLD_COUNTRY_PRESETS.length}
                  onNavigatePage={handleNavigate}
                  onOpenDailyChart={() => {
                    setSelectedRegion('daily');
                    navigateTo('charts');
                  }}
                  onRefreshDailyTop={handleRefreshDailyTop}
                  onOpenPlaylist={handleOpenPlaylist}
                  onOpenOfflineVault={handleOpenOfflineVault}
                  onOpenAudioSettings={() => setIsAudioSettingsOpen(true)}
                  onOpenLyrics={() => setIsLyricsOpen(true)}
                  onPrevious={handlePrevious}
                  onNext={handleNext}
                  onSaveOffline={handleRequestDownloadOptions}
                  onSelectArtist={handleSelectRecentSearch}
                  onInspectTrack={handleInspectTrack}
                  onPlayToggleTrack={handlePlayToggleTrack}
                />
              )}

              {currentView !== 'home' && (
                <Suspense fallback={<PageLoader />}>
                  {currentView === 'countries' && (
                    <CountriesPage onSelectCountry={handleSelectCountry} />
                  )}

                  {currentView === 'mixes' && (
                    <MixesPage
                      playlists={allPlaylists}
                      cachedYoutubeIds={cachedYoutubeIds}
                      isOfflineMode={isOfflineMode}
                      onOpenPlaylist={handleOpenPlaylist}
                      onPlayPlaylist={handlePlayTrack}
                    />
                  )}

                  {currentView === 'charts' && (
                    <ChartsPage
                      selectedRegion={selectedRegion}
                      onSelectRegion={setSelectedRegion}
                      dailyDateLabel={dailyDateLabel}
                      isRefreshingDailyTop={isRefreshingDailyTop}
                      onRefreshDailyTop={handleRefreshDailyTop}
                      tracks={chartTracks}
                      currentTrack={currentTrack}
                      isPlaying={isPlaying}
                      likedTrackIds={likedTrackIds}
                      cachedYoutubeIds={cachedYoutubeIds}
                      offlineSavedIds={offlineSavedIds}
                      downloadProgressMap={downloadProgressMap}
                      isOfflineMode={isOfflineMode}
                      customPlaylists={customPlaylists}
                      onPlayTrack={handlePlayTrack}
                      onInspectTrack={handleInspectTrack}
                      onToggleLike={handleToggleLike}
                      onAddToQueue={handleAddToQueue}
                      onPlayNext={handlePlayNext}
                      onAddToPlaylist={handleAddToPlaylist}
                      onCacheTrack={handleCacheTrack}
                      onSaveOffline={handleRequestDownloadOptions}
                      onDeleteOffline={handleDeleteOfflineTrack}
                    />
                  )}

                  {currentView === 'recent' && (
                    <RecentPage
                      frequentTracks={frequentTracks}
                      cachedTracksList={cachedTracksList}
                      currentTrack={currentTrack}
                      isPlaying={isPlaying}
                      likedTrackIds={likedTrackIds}
                      cachedYoutubeIds={cachedYoutubeIds}
                      offlineSavedIds={offlineSavedIds}
                      downloadProgressMap={downloadProgressMap}
                      isOfflineMode={isOfflineMode}
                      customPlaylists={customPlaylists}
                      onPlayTrack={handlePlayTrack}
                      onInspectTrack={handleInspectTrack}
                      onToggleLike={handleToggleLike}
                      onAddToQueue={handleAddToQueue}
                      onPlayNext={handlePlayNext}
                      onAddToPlaylist={handleAddToPlaylist}
                      onCacheTrack={handleCacheTrack}
                      onSaveOffline={handleRequestDownloadOptions}
                      onDeleteOffline={handleDeleteOfflineTrack}
                    />
                  )}

                  {currentView === 'playlist' && activePlaylist && (
                    <PlaylistPage
                      playlist={activePlaylist}
                      currentTrack={currentTrack}
                      isPlaying={isPlaying}
                      likedTrackIds={likedTrackIds}
                      cachedYoutubeIds={cachedYoutubeIds}
                      offlineSavedIds={offlineSavedIds}
                      downloadProgressMap={downloadProgressMap}
                      isSavingPlaylist={isSavingPlaylistOffline}
                      isOfflineMode={isOfflineMode}
                      customPlaylists={customPlaylists}
                      onPlayTrack={handlePlayTrack}
                      onInspectTrack={handleInspectTrack}
                      onToggleLike={handleToggleLike}
                      onAddToQueue={handleAddToQueue}
                      onPlayNext={handlePlayNext}
                      onAddToPlaylist={handleAddToPlaylist}
                      onCacheTrack={handleCacheTrack}
                      onSaveOffline={handleRequestDownloadOptions}
                      onDeleteOffline={handleDeleteOfflineTrack}
                      onSavePlaylistOffline={handleSavePlaylistOffline}
                    />
                  )}

                  {currentView === 'search' && (
                    <SearchPage
                      searchQuery={searchQuery}
                      searchStatusMsg={searchStatusMsg}
                      isSearching={isSearching}
                      searchResults={searchResults}
                      recentSearches={recentSearches}
                      cachedTracksList={cachedTracksList}
                      currentTrack={currentTrack}
                      isPlaying={isPlaying}
                      likedTrackIds={likedTrackIds}
                      cachedYoutubeIds={cachedYoutubeIds}
                      offlineSavedIds={offlineSavedIds}
                      downloadProgressMap={downloadProgressMap}
                      isOfflineMode={isOfflineMode}
                      customPlaylists={customPlaylists}
                      onSelectSearch={handleSelectRecentSearch}
                      onRemoveSearch={handleRemoveRecentSearch}
                      onClearAllSearches={handleClearAllRecentSearches}
                      onAddRecentSearch={handleAddRecentSearch}
                      onPlayTrack={handlePlayTrack}
                      onInspectTrack={handleInspectTrack}
                      onToggleLike={handleToggleLike}
                      onAddToQueue={handleAddToQueue}
                      onPlayNext={handlePlayNext}
                      onAddToPlaylist={handleAddToPlaylist}
                      onCacheTrack={handleCacheTrack}
                      onSaveOffline={handleRequestDownloadOptions}
                      onDeleteOffline={handleDeleteOfflineTrack}
                    />
                  )}

                  {currentView === 'library' && (
                    <LibraryPage
                      initialTab={libraryInitialTab}
                      likedCount={likedTrackIds.size}
                      cachedCount={cachedTracksList.length}
                      playlists={allPlaylists}
                      offlineTracks={offlineTracks}
                      offlineStorageStats={offlineStorageStats}
                      currentTrack={currentTrack}
                      isPlaying={isPlaying}
                      onOpenPlaylist={handleOpenPlaylist}
                      onOpenRecent={() => navigateTo('recent')}
                      onOpenCreatePlaylist={() => setIsCreatePlaylistOpen(true)}
                      onPlayTrack={handlePlayTrack}
                      onDeleteOfflineTrack={handleDeleteOfflineTrack}
                      onClearAllOffline={handleClearAllOffline}
                    />
                  )}
                </Suspense>
              )}
            </div>
          </main>
        </div>

        {/* Lazy Dynamic Queue Side Drawer */}
        {isQueueOpen && (
          <Suspense fallback={null}>
            <QueueDrawer
              isOpen={isQueueOpen}
              onClose={() => setIsQueueOpen(false)}
              currentTrack={currentTrack}
              queue={queue}
              queueIndex={queueIndex}
              onPlayTrackAt={(idx) => {
                if (idx >= 0 && idx < queue.length) {
                  const track = queue[idx];
                  if (!isTrackPlayableOffline(track, cachedYoutubeIds, isOfflineMode)) {
                    setOfflineNotice(`"${track.title}" requires an internet connection.`);
                    return;
                  }
                  unlockAudioKeepAlive();
                  setQueueIndex(idx);
                  setCurrentTrack(track);
                  setIsPlaying(true);
                  setCurrentTime(0);
                  setDuration(track.durationSeconds || 210);
                }
              }}
              onRemoveTrackAt={handleRemoveFromQueue}
              onMoveTrack={handleMoveTrack}
              onClearQueue={handleClearUpcomingQueue}
            />
          </Suspense>
        )}
      </div>

      {/* Lazy Modals (only downloaded/mounted on demand) */}
      {isExpandedCoverOpen && (
        <Suspense fallback={null}>
          <ExpandedCoverModal
            isOpen={isExpandedCoverOpen}
            onClose={() => setIsExpandedCoverOpen(false)}
            track={currentTrack}
            catalog={CURATED_TRACKS}
            isPlaying={isPlaying}
            currentTime={currentTime}
            duration={duration}
            repeatMode={repeatMode}
            isShuffle={isShuffle}
            isLiked={currentTrack ? likedTrackIds.has(currentTrack.id) : false}
            isSavedOffline={currentTrack ? offlineSavedIds.has(currentTrack.youtubeId) : false}
            downloadProgress={currentTrack ? (downloadProgressMap[currentTrack.youtubeId] ?? null) : null}
            lyricsData={lyricsData}
            isLyricsLoading={isLyricsLoading}
            detectedLeadingSilenceSec={leadingSilenceSec}
            onPlayPause={handlePlayPause}
            onNext={handleNext}
            onPrevious={handlePrevious}
            onSeek={handleSeek}
            onToggleRepeat={() => {
              setRepeatMode((prev) => {
                if (prev === 'off') return 'all';
                if (prev === 'all') return 'one';
                return 'off';
              });
            }}
            onToggleShuffle={() => setIsShuffle((prev) => !prev)}
            onToggleLike={(track) => handleToggleLike(track)}
            onPlayTrack={handlePlayTrack}
            onSearchArtist={handleSelectRecentSearch}
            onOpenLyrics={() => setIsLyricsOpen(true)}
            onOpenAudioSettings={() => setIsAudioSettingsOpen(true)}
            onOpenQueue={() => {
              if (typeof window !== 'undefined' && window.innerWidth >= 768) {
                setIsExpandedCoverOpen(false);
              }
              setIsQueueOpen(true);
            }}
            onSaveOffline={handleRequestDownloadOptions}
            onDeleteOffline={handleDeleteOfflineTrack}
          />
        </Suspense>
      )}

      {isLyricsOpen && (
        <Suspense fallback={null}>
          <LyricsView
            isOpen={isLyricsOpen}
            onClose={() => setIsLyricsOpen(false)}
            track={currentTrack}
            lyricsData={lyricsData}
            isLoading={isLyricsLoading}
            currentTime={currentTime}
            duration={duration}
            isPlaying={isPlaying}
            detectedLeadingSilenceSec={leadingSilenceSec}
            onPlayPause={handlePlayPause}
            onSeek={handleSeek}
          />
        </Suspense>
      )}

      {isAudioSettingsOpen && (
        <Suspense fallback={null}>
          <AudioSettingsModal
            isOpen={isAudioSettingsOpen}
            onClose={() => setIsAudioSettingsOpen(false)}
            settings={audioSettings}
            onChange={setAudioSettings}
            runtimeStatus={audioRuntimeStatus}
            isPlaying={isPlaying}
            volume={volume}
            isMuted={isMuted}
            onVolumeChange={(val) => {
              setVolume(val);
              if (val > 0 && isMuted) setIsMuted(false);
            }}
            onToggleMute={() => setIsMuted((prev) => !prev)}
            onNotify={(title, subtitle) =>
              pushToast({ title, subtitle, variant: 'eq' })
            }
          />
        </Suspense>
      )}

      {isSleepTimerOpen && (
        <Suspense fallback={null}>
          <SleepTimerModal
            isOpen={isSleepTimerOpen}
            onClose={() => setIsSleepTimerOpen(false)}
            activeTimerMinutes={sleepTimerMinutes}
            onSetTimer={(mins) => {
              setSleepTimerMinutes(mins);
              pushToast({
                title:
                  mins === null
                    ? 'Sleep Timer Off'
                    : mins === -1
                      ? 'Sleep After Current Track'
                      : `Sleep Timer: ${mins} min`,
                variant: 'info',
              });
            }}
          />
        </Suspense>
      )}

      {isCreatePlaylistOpen && (
        <Suspense fallback={null}>
          <CreatePlaylistModal
            isOpen={isCreatePlaylistOpen}
            onClose={() => setIsCreatePlaylistOpen(false)}
            onCreatePlaylist={handleCreatePlaylist}
          />
        </Suspense>
      )}

      <YouTubePlayerEmbed
        currentTrack={currentTrack}
        nextTrack={nextQueueTrack}
        repeatMode={repeatMode}
        audioSettings={audioSettings}
        isPlaying={isPlaying}
        volume={volume}
        isMuted={isMuted}
        seekTarget={seekTarget}
        onClearSeek={() => setSeekTarget(null)}
        onTimeUpdate={handleTimeUpdate}
        onPlayerStateChange={handlePlayerStateChange}
        onTrackError={handleTrackError}
        onPlayPause={handlePlayPause}
        onNext={handleNext}
        onCrossfadeNext={handleNext}
        onPrevious={handlePrevious}
        onSeek={handleSeek}
        onLeadingSilenceDetected={handleLeadingSilenceDetected}
        onEngineStatusChange={setAudioRuntimeStatus}
      />

      <PlayerBar
        currentTrack={currentTrack}
        isPlaying={isPlaying}
        currentTime={currentTime}
        duration={duration}
        volume={volume}
        isMuted={isMuted}
        repeatMode={repeatMode}
        isShuffle={isShuffle}
        isLiked={currentTrack ? likedTrackIds.has(currentTrack.id) : false}
        isSavedOffline={currentTrack ? offlineSavedIds.has(currentTrack.youtubeId) : false}
        downloadProgress={currentTrack ? (downloadProgressMap[currentTrack.youtubeId] ?? null) : null}
        isQueueOpen={isQueueOpen}
        isLyricsOpen={isLyricsOpen}
        isEqCustomized={isEqCustomized}
        accentRgb={albumPalette.rgbTuple}
        queueCount={queue.length > 0 ? Math.max(0, queue.length - queueIndex - 1) : 0}
        onPlayPause={handlePlayPause}
        onNext={handleNext}
        onPrevious={handlePrevious}
        onSeek={handleSeek}
        onVolumeChange={(val) => {
          setVolume(val);
          if (val > 0 && isMuted) setIsMuted(false);
        }}
        onToggleMute={() => setIsMuted((prev) => !prev)}
        onToggleShuffle={() => {
          const next = !isShuffle;
          setIsShuffle(next);
          pushToast({
            title: next ? 'Shuffle Enabled' : 'Shuffle Off',
            variant: 'info',
          });
        }}
        onToggleRepeat={() => {
          const nextMode: RepeatMode =
            repeatMode === 'off' ? 'all' : repeatMode === 'all' ? 'one' : 'off';
          setRepeatMode(nextMode);
          pushToast({
            title:
              nextMode === 'off'
                ? 'Repeat Off'
                : nextMode === 'all'
                  ? 'Repeating Queue'
                  : 'Repeating Current Track',
            variant: 'info',
          });
        }}
        onToggleLike={(track) => handleToggleLike(track)}
        onSaveOffline={handleRequestDownloadOptions}
        onDeleteOffline={handleDeleteOfflineTrack}
        onToggleQueue={() => setIsQueueOpen((prev) => !prev)}
        onToggleLyrics={() => setIsLyricsOpen((prev) => !prev)}
        onOpenAudioSettings={() => setIsAudioSettingsOpen(true)}
        onOpenExpandedCover={() => setIsExpandedCoverOpen(true)}
      />

      <MobileNav
        currentView={currentView}
        isLibraryDrawerOpen={isMobileLibraryOpen}
        onNavigate={(view) => {
          setIsMobileLibraryOpen(false);
          handleNavigate(view);
        }}
        onToggleLibraryDrawer={() => setIsMobileLibraryOpen((prev) => !prev)}
        onOpenCreatePlaylist={() => setIsCreatePlaylistOpen(true)}
      />

      {isBgPermissionOpen && (
        <Suspense fallback={null}>
          <BackgroundPermissionModal
            isOpen={isBgPermissionOpen}
            onClose={() => setIsBgPermissionOpen(false)}
            onPermissionGranted={() => {
              pushToast({
                title: 'Background & Alerts Enabled',
                subtitle: 'Lock-screen controls and offline cache ready',
                variant: 'success',
              });
            }}
          />
        </Suspense>
      )}

      {downloadChoiceTrack && (
        <Suspense fallback={null}>
          <DownloadChoiceModal
            track={downloadChoiceTrack}
            isOpen={Boolean(downloadChoiceTrack)}
            isSavedInApp={offlineSavedIds.has(downloadChoiceTrack.youtubeId)}
            savedSizeBytes={
              offlineTracks.find((t) => t.youtubeId === downloadChoiceTrack.youtubeId)?.sizeBytes ?? 0
            }
            activeMode={downloadChoiceMode}
            progress={downloadProgressMap[downloadChoiceTrack.youtubeId] ?? null}
            deviceMp3Done={deviceDownloadedMp3Ids.has(downloadChoiceTrack.youtubeId)}
            deviceMp4Done={deviceDownloadedMp4Ids.has(downloadChoiceTrack.youtubeId)}
            errorMessage={downloadChoiceError}
            onClose={() => {
              if (!downloadChoiceMode) {
                setDownloadChoiceTrack(null);
                setDownloadChoiceError(null);
              }
            }}
            onDownloadMp3={(t) => handleDownloadTrackFormat(t, 'mp3')}
            onDownloadMp4={(t) => handleDownloadTrackFormat(t, 'mp4')}
            onRemoveFromApp={handleDeleteOfflineTrack}
          />
        </Suspense>
      )}

      <ToastCenter
        toasts={toasts}
        onDismiss={(id) => setToasts((prev) => dismissToast(prev, id))}
        onAction={(toast) => {
          if (toast.actionId === 'open_queue') setIsQueueOpen(true);
          else if (toast.actionId === 'open_vault') handleOpenOfflineVault();
          else if (toast.actionId === 'open_eq') setIsAudioSettingsOpen(true);
          else if (toast.actionId === 'open_lyrics') setIsLyricsOpen(true);
        }}
      />

      <OfflineIndicator cachedTrackCount={cachedTrackEntries.length} />

      {isLegalOpen && (
        <Suspense fallback={null}>
          <LegalModal
            isOpen={isLegalOpen}
            onClose={() => setIsLegalOpen(false)}
            initialTab={legalTab}
          />
        </Suspense>
      )}
    </div>
  );
}
