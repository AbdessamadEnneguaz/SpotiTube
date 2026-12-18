import React, { useState } from 'react';
import {
  Play,
  Pause,
  SkipBack,
  SkipForward,
  Download,
  CheckCircle2,
  SlidersHorizontal,
  Mic2,
  HardDriveDownload,
  Globe2,
  ArrowDown,
} from 'lucide-react';
import heroArtistBackdrop from '../assets/images/hero_artist_crimson_backdrop_1797447718305.jpg';
import { AppView, Track } from '../types/music';
import { CoverImage } from './CoverImage';
import { formatDuration } from '../utils/formatters';

interface HeroArtistStageProps {
  spotlightTrack: Track | null;
  spotlightList: Track[];
  currentTrack: Track | null;
  isPlaying: boolean;
  currentTime: number;
  duration: number;
  dailyDateLabel: string;
  isOfflineMode: boolean;
  isSavedOffline: boolean;
  onPlayToggleTrack: (track: Track, list: Track[]) => void;
  onInspectTrack: (track: Track, list: Track[]) => void;
  onPrevious?: () => void;
  onNext?: () => void;
  onSaveOffline?: (track: Track) => void;
  onOpenDailyChart: () => void;
  onNavigatePage: (view: AppView) => void;
  onOpenAudioSettings?: () => void;
  onOpenOfflineVault: () => void;
  onOpenLyrics?: () => void;
  onScrollToCharts: () => void;
}

export const HeroArtistStage: React.FC<HeroArtistStageProps> = React.memo(({
  spotlightTrack,
  spotlightList,
  currentTrack,
  isPlaying,
  currentTime,
  duration,
  dailyDateLabel,
  isOfflineMode,
  isSavedOffline,
  onPlayToggleTrack,
  onInspectTrack,
  onPrevious,
  onNext,
  onSaveOffline,
  onOpenDailyChart,
  onNavigatePage,
  onOpenAudioSettings,
  onOpenOfflineVault,
  onOpenLyrics,
  onScrollToCharts,
}) => {
  const [portraitFailed, setPortraitFailed] = useState(false);

  const activeHeroTrack = currentTrack || spotlightTrack;
  const isHeroTrackPlaying = Boolean(
    isPlaying &&
      activeHeroTrack &&
      currentTrack &&
      (currentTrack.id === activeHeroTrack.id ||
        currentTrack.youtubeId === activeHeroTrack.youtubeId)
  );

  const isDailyActivePlaying = Boolean(
    isPlaying &&
      currentTrack &&
      spotlightList.some(
        (t) => t.id === currentTrack.id || t.youtubeId === currentTrack.youtubeId
      )
  );

  const totalSeconds =
    currentTrack && activeHeroTrack?.youtubeId === currentTrack.youtubeId && duration > 0
      ? duration
      : activeHeroTrack?.durationSeconds || 0;
  const elapsedSeconds =
    currentTrack && activeHeroTrack?.youtubeId === currentTrack.youtubeId
      ? Math.min(currentTime, totalSeconds || currentTime)
      : 0;
  const progressPercent =
    totalSeconds > 0 ? Math.min(100, Math.max(0, (elapsedSeconds / totalSeconds) * 100)) : 0;

  return (
    <section
      aria-label="Featured Studio Showcase"
      className="relative rounded-2xl overflow-hidden bg-white dark:bg-[#070506] border border-zinc-900/10 dark:border-white/[0.08] shadow-[0_16px_42px_-20px_rgba(15,23,42,0.18)] dark:shadow-[0_24px_60px_-20px_rgba(0,0,0,0.95)] transition-colors duration-300"
    >
      {/* Background Stage Lighting, Dot-Matrix Corners & Female Artist Portrait */}
      <div className="relative min-h-[340px] sm:min-h-[390px] lg:min-h-[420px] flex flex-col justify-between overflow-hidden">
        {/* Ambient Studio Glow (neutral soft silver in Light Mode, crimson stage glow in Dark Mode) */}
        <div
          aria-hidden="true"
          className="absolute inset-0 bg-[radial-gradient(ellipse_62%_75%_at_76%_42%,rgba(148,163,184,0.22)_0%,rgba(241,245,249,0.55)_52%,rgba(255,255,255,0.96)_90%)] dark:bg-[radial-gradient(ellipse_60%_75%_at_76%_42%,rgba(185,28,28,0.42)_0%,rgba(69,10,15,0.22)_46%,rgba(7,5,6,0.98)_88%)] pointer-events-none"
        />

        {/* Editorial Dot-Matrix Texture on Outer Stage Corners */}
        <div
          aria-hidden="true"
          className="hidden sm:block absolute top-3 left-3 w-32 h-40 editorial-dot-matrix opacity-55 dark:opacity-70 pointer-events-none"
        />
        <div
          aria-hidden="true"
          className="hidden sm:block absolute top-3 right-3 w-28 h-48 editorial-dot-matrix opacity-55 dark:opacity-70 pointer-events-none"
        />

        {/* Right-Aligned Low-Key Female Artist Portrait Backdrop */}
        {!portraitFailed && (
          <img
            src={heroArtistBackdrop}
            alt="Kiddwave featured vocalist studio portrait"
            referrerPolicy="no-referrer"
            loading="eager"
            decoding="async"
            fetchPriority="high"
            onError={() => setPortraitFailed(true)}
            className="absolute inset-y-0 right-0 w-full sm:w-[74%] lg:w-[68%] h-full object-cover object-[74%_18%] sm:object-[64%_16%] opacity-28 dark:opacity-90 pointer-events-none select-none transition-opacity duration-300"
          />
        )}

        {/* Measured Contrast Scrims (Bright Ivory in Light Mode, Deep Obsidian in Dark Mode) */}
        <div
          aria-hidden="true"
          className="absolute inset-0 bg-gradient-to-r from-white via-white/92 sm:via-white/82 to-white/15 dark:from-[#070506] dark:via-[#070506]/88 dark:sm:via-[#070506]/78 dark:to-transparent pointer-events-none"
        />
        <div
          aria-hidden="true"
          className="absolute inset-0 bg-gradient-to-t from-white via-transparent to-white/70 dark:from-[#070506] dark:via-transparent dark:to-[#070506]/65 pointer-events-none"
        />

        {/* Top Row: Ornate Calligraphy Signature + Clean Unboxed Editorial Navigation */}
        <div className="relative z-10 flex items-center justify-between gap-3 px-4 sm:px-7 pt-4 sm:pt-5">
          <div className="flex items-baseline gap-2.5 min-w-0 shrink-0">
            <span className="font-script text-[30px] sm:text-[42px] leading-none text-zinc-900 dark:text-white dark:drop-shadow-[0_2px_14px_rgba(0,0,0,0.9)] select-none">
              Kiddwave
            </span>
          </div>

          <nav
            aria-label="Featured collections"
            className="flex items-center gap-3.5 sm:gap-6 text-xs sm:text-[13px] font-semibold text-zinc-600 dark:text-zinc-300"
          >
            <button
              type="button"
              onClick={onScrollToCharts}
              className="text-zinc-950 dark:text-white border-b-2 border-zinc-900 dark:border-[#EF4444] pb-1 whitespace-nowrap shrink-0 cursor-pointer"
            >
              Daily Hits
            </button>
            <button
              type="button"
              onClick={onOpenDailyChart}
              className="hover:text-zinc-950 dark:hover:text-white pb-1 border-b-2 border-transparent hover:border-zinc-900/35 dark:hover:border-white/40 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Charts
            </button>
            <button
              type="button"
              onClick={() => onNavigatePage('mixes')}
              className="hover:text-zinc-950 dark:hover:text-white pb-1 border-b-2 border-transparent hover:border-zinc-900/35 dark:hover:border-white/40 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <span className="sm:hidden">Mixes</span>
              <span className="hidden sm:inline">World Mixes</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigatePage('countries')}
              className="hidden sm:inline-block hover:text-zinc-950 dark:hover:text-white pb-1 border-b-2 border-transparent hover:border-zinc-900/35 dark:hover:border-white/40 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Countries
            </button>
          </nav>
        </div>

        {/* Main Hero Split: Editorial Typography Left + Studio Action Rail Right */}
        <div className="relative z-10 flex items-end sm:items-center justify-between gap-4 px-4 sm:px-7 py-5 sm:py-7">
          <div className="max-w-xl min-w-0">
            <div className="flex items-baseline gap-3 flex-wrap mb-1.5">
              <span className="font-script text-[28px] sm:text-[36px] text-zinc-700 dark:text-[#FF6B63] leading-none dark:drop-shadow-[0_2px_10px_rgba(0,0,0,0.85)]">
                Sound &amp; Rhythm
              </span>
              <span className="text-[11px] font-mono tabular-nums text-zinc-500 dark:text-zinc-400">
                {dailyDateLabel}
              </span>
            </div>

            <h1 className="font-display font-extrabold text-zinc-950 dark:text-white tracking-[0.2em] sm:tracking-[0.26em] text-2xl sm:text-4xl lg:text-[42px] leading-[1.12] uppercase [text-wrap:balance]">
              KIDDWAVE
              <span className="block text-base sm:text-xl lg:text-2xl font-bold tracking-[0.26em] sm:tracking-[0.32em] text-zinc-600 dark:text-zinc-200 mt-1.5">
                GLOBAL STUDIO
              </span>
            </h1>

            {/* Crisp Signature Underline Rule */}
            <div
              aria-hidden="true"
              className="w-44 sm:w-64 h-[1.5px] bg-gradient-to-r from-zinc-900/60 via-zinc-400/60 to-transparent dark:from-white/85 dark:via-[#EF4444]/85 dark:to-transparent mt-4 mb-3.5"
            />

            <p className="text-xs sm:text-sm text-zinc-600 dark:text-zinc-300 leading-relaxed max-w-md">
              Stream Today&apos;s Top Hits, curated country scenes, and studio-equalized audio seamlessly across web and mobile.
            </p>

            {/* Primary Play CTA + Secondary Charts Link */}
            <div className="mt-5 flex items-center gap-4 flex-wrap">
              <button
                type="button"
                onClick={() => {
                  const target = spotlightList[0] || activeHeroTrack;
                  if (target) {
                    onPlayToggleTrack(target, spotlightList.length > 0 ? spotlightList : [target]);
                  }
                }}
                className="group inline-flex items-center gap-3 pr-5 pl-1.5 min-h-[44px] rounded-full bg-zinc-900 hover:bg-zinc-800 dark:bg-black/75 dark:hover:bg-black border border-zinc-900 dark:border-[#EF4444]/55 dark:hover:border-[#EF4444] text-white text-xs sm:text-sm font-bold shadow-[0_10px_24px_rgba(15,23,42,0.18)] dark:shadow-[0_10px_28px_rgba(239,68,68,0.28)] transition-all active:scale-95 cursor-pointer whitespace-nowrap shrink-0"
              >
                <span className="w-8 h-8 rounded-full bg-white/15 dark:bg-[#EF4444]/25 border border-white/25 dark:border-[#EF4444]/70 flex items-center justify-center shrink-0">
                  <span className="w-5 h-5 rounded-full bg-white text-zinc-950 dark:bg-[#EF4444] dark:text-white flex items-center justify-center">
                    {isDailyActivePlaying ? (
                      <Pause className="w-3 h-3 fill-current" />
                    ) : (
                      <Play className="w-3 h-3 fill-current translate-x-[0.5px]" />
                    )}
                  </span>
                </span>
                <span>{isDailyActivePlaying ? 'Pause Daily Hits' : "Play Today's Hits"}</span>
              </button>

              <button
                type="button"
                onClick={onOpenDailyChart}
                className="text-xs sm:text-sm font-semibold text-zinc-800 hover:text-zinc-950 dark:text-zinc-200 dark:hover:text-white underline underline-offset-4 decoration-zinc-400 hover:decoration-zinc-900 dark:decoration-[#EF4444]/70 dark:hover:decoration-[#EF4444] transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                Explore Daily Chart
              </button>
            </div>
          </div>

          {/* Right Vertical Studio Utility Rail */}
          <div className="hidden sm:flex flex-col items-center gap-2.5 shrink-0">
            {onOpenAudioSettings && (
              <button
                type="button"
                onClick={onOpenAudioSettings}
                aria-label="Open Studio Equalizer"
                title="Studio Equalizer"
                className="w-9 h-9 rounded-full bg-white/90 hover:bg-zinc-900 dark:bg-black/55 dark:hover:bg-[#EF4444] border border-zinc-900/12 dark:border-white/15 text-zinc-700 hover:text-white dark:text-zinc-200 dark:hover:text-white flex items-center justify-center transition-colors cursor-pointer shadow-sm"
              >
                <SlidersHorizontal className="w-4 h-4" />
              </button>
            )}
            {onOpenLyrics && (
              <button
                type="button"
                onClick={onOpenLyrics}
                disabled={!currentTrack}
                aria-label="Open Live Lyrics"
                title="Synced Lyrics"
                className="w-9 h-9 rounded-full bg-white/90 hover:bg-zinc-900 dark:bg-black/55 dark:hover:bg-[#EF4444] border border-zinc-900/12 dark:border-white/15 text-zinc-700 hover:text-white dark:text-zinc-200 dark:hover:text-white disabled:opacity-40 flex items-center justify-center transition-colors cursor-pointer shadow-sm"
              >
                <Mic2 className="w-4 h-4" />
              </button>
            )}
            <button
              type="button"
              onClick={onOpenOfflineVault}
              aria-label="Open Offline Vault"
              title="Offline Vault"
              className="w-9 h-9 rounded-full bg-white/90 hover:bg-zinc-900 dark:bg-black/55 dark:hover:bg-[#EF4444] border border-zinc-900/12 dark:border-white/15 text-zinc-700 hover:text-white dark:text-zinc-200 dark:hover:text-white flex items-center justify-center transition-colors cursor-pointer shadow-sm"
            >
              <HardDriveDownload className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => onNavigatePage('countries')}
              aria-label="Explore World Countries"
              title="Country Scenes"
              className="w-9 h-9 rounded-full bg-white/90 hover:bg-zinc-900 dark:bg-black/55 dark:hover:bg-[#EF4444] border border-zinc-900/12 dark:border-white/15 text-zinc-700 hover:text-white dark:text-zinc-200 dark:hover:text-white flex items-center justify-center transition-colors cursor-pointer shadow-sm"
            >
              <Globe2 className="w-4 h-4" />
            </button>

            <span aria-hidden="true" className="w-px h-4 bg-zinc-900/15 dark:bg-white/25 my-0.5" />

            <button
              type="button"
              onClick={onScrollToCharts}
              aria-label="Scroll down to Today's Top Hits"
              title="Scroll to Daily Hits"
              className="w-8 h-8 rounded-full bg-white/80 hover:bg-zinc-200 dark:bg-white/[0.06] dark:hover:bg-white/[0.16] border border-zinc-900/12 dark:border-white/15 text-zinc-700 hover:text-zinc-950 dark:text-zinc-300 dark:hover:text-white flex items-center justify-center transition-colors cursor-pointer"
            >
              <ArrowDown className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Bottom Integrated Track Showcase Strip */}
      {activeHeroTrack && (
        <div className="relative z-10 mx-3.5 sm:mx-7 mb-3.5 sm:mb-5 rounded-xl border border-zinc-900/12 dark:border-[#EF4444]/45 bg-zinc-50/95 dark:bg-[#0C0809]/92 px-3.5 sm:px-5 py-3 shadow-[0_8px_22px_-10px_rgba(15,23,42,0.14)] dark:shadow-[0_12px_28px_rgba(0,0,0,0.75)]">
          <div className="flex items-center gap-3 sm:gap-4">
            <button
              type="button"
              onClick={() =>
                onInspectTrack(
                  activeHeroTrack,
                  spotlightList.length > 0 ? spotlightList : [activeHeroTrack]
                )
              }
              aria-label={`Open ${activeHeroTrack.title}`}
              className="relative w-12 h-12 sm:w-14 sm:h-14 rounded-lg overflow-hidden border border-zinc-900/12 dark:border-[#EF4444]/65 bg-zinc-200 dark:bg-zinc-900 shrink-0 cursor-pointer group active:scale-95 transition-transform"
            >
              <CoverImage
                src={activeHeroTrack.thumbnail}
                alt={activeHeroTrack.title}
                youtubeId={activeHeroTrack.youtubeId}
                loading="eager"
                className="w-full h-full object-cover group-hover:scale-105 transition-transform"
              />
            </button>

            <div className="min-w-0 flex-1 space-y-1.5">
              <div className="flex items-baseline justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-xs sm:text-sm font-bold text-zinc-950 dark:text-white truncate">
                    {activeHeroTrack.title}
                  </div>
                  <div className="text-[11px] font-semibold text-zinc-600 dark:text-[#FF5A52] truncate">
                    {activeHeroTrack.artist}
                  </div>
                </div>
                <span className="text-[11px] font-mono tabular-nums text-zinc-500 dark:text-zinc-400 shrink-0">
                  {formatDuration(elapsedSeconds)}/{totalSeconds > 0 ? formatDuration(totalSeconds) : activeHeroTrack.durationFormatted}
                </span>
              </div>

              {/* Clean Track Progress Line */}
              <div className="relative w-full h-1 rounded-full bg-zinc-900/12 dark:bg-white/20 overflow-hidden">
                <div
                  className="h-full bg-zinc-900 dark:bg-gradient-to-r dark:from-white dark:via-[#FF6B63] dark:to-[#EF4444] rounded-full transition-[width] duration-200"
                  style={{ width: `${Math.max(elapsedSeconds > 0 ? progressPercent : 14, 0)}%` }}
                />
              </div>

              {/* Transport & Quick Actions Row */}
              <div className="flex items-center justify-between gap-2 pt-0.5">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      if (currentTrack && onPrevious) {
                        onPrevious();
                      } else if (spotlightList.length > 0) {
                        onPlayToggleTrack(spotlightList[spotlightList.length - 1], spotlightList);
                      }
                    }}
                    aria-label="Previous featured track"
                    className="p-1 text-zinc-600 hover:text-zinc-950 dark:text-zinc-300 dark:hover:text-white active:scale-90 transition-all cursor-pointer"
                  >
                    <SkipBack className="w-4 h-4 fill-current" />
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      onPlayToggleTrack(
                        activeHeroTrack,
                        spotlightList.length > 0 ? spotlightList : [activeHeroTrack]
                      )
                    }
                    aria-label={isHeroTrackPlaying ? `Pause ${activeHeroTrack.title}` : `Play ${activeHeroTrack.title}`}
                    className="w-7 h-7 rounded-full bg-zinc-900 hover:bg-zinc-800 dark:bg-white/10 dark:hover:bg-[#EF4444] text-white active:scale-90 flex items-center justify-center transition-all cursor-pointer"
                  >
                    {isHeroTrackPlaying ? (
                      <Pause className="w-3.5 h-3.5 fill-current" />
                    ) : (
                      <Play className="w-3.5 h-3.5 fill-current translate-x-[0.5px]" />
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      if (currentTrack && onNext) {
                        onNext();
                      } else if (spotlightList.length > 1) {
                        onPlayToggleTrack(spotlightList[1], spotlightList);
                      }
                    }}
                    aria-label="Next featured track"
                    className="p-1 text-zinc-600 hover:text-zinc-950 dark:text-zinc-300 dark:hover:text-white active:scale-90 transition-all cursor-pointer"
                  >
                    <SkipForward className="w-4 h-4 fill-current" />
                  </button>
                </div>

                <div className="flex items-center gap-1.5">
                  {onSaveOffline && !isOfflineMode && (
                    <button
                      type="button"
                      onClick={() => onSaveOffline(activeHeroTrack)}
                      aria-label={isSavedOffline ? 'Téléchargé — options de téléchargement' : 'Télécharger le titre'}
                      title={isSavedOffline ? 'Téléchargé (cliquer pour options)' : 'Télécharger (MP3 / MP4)'}
                      className={`p-1.5 rounded-md active:scale-90 transition-all cursor-pointer ${
                        isSavedOffline
                          ? 'text-emerald-600 dark:text-[#22C55E] hover:text-emerald-500'
                          : 'text-zinc-600 hover:text-zinc-950 hover:bg-zinc-900/[0.06] dark:text-zinc-300 dark:hover:text-white dark:hover:bg-white/[0.08]'
                      }`}
                    >
                      {isSavedOffline ? (
                        <CheckCircle2 className="w-4 h-4" />
                      ) : (
                        <Download className="w-4 h-4" />
                      )}
                    </button>
                  )}

                  {onOpenLyrics && (
                    <button
                      type="button"
                      onClick={onOpenLyrics}
                      disabled={!currentTrack}
                      aria-label="Open track lyrics"
                      title="Open live synced lyrics"
                      className="p-1.5 rounded-md text-zinc-600 hover:text-zinc-950 hover:bg-zinc-900/[0.06] dark:text-zinc-300 dark:hover:text-white dark:hover:bg-white/[0.08] disabled:opacity-35 active:scale-90 transition-all cursor-pointer"
                    >
                      <Mic2 className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </section>
  );
});
