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
      className="relative rounded-2xl overflow-hidden bg-[#070506] border border-white/[0.08] shadow-[0_24px_60px_-20px_rgba(0,0,0,0.95)]"
    >
      {/* Background Stage Stage Lighting, Dot-Matrix Corners & Female Artist Portrait */}
      <div className="relative min-h-[340px] sm:min-h-[390px] lg:min-h-[420px] flex flex-col justify-between overflow-hidden">
        {/* Ambient Crimson Stage Glow */}
        <div
          aria-hidden="true"
          className="absolute inset-0 bg-[radial-gradient(ellipse_60%_75%_at_76%_42%,rgba(185,28,28,0.42)_0%,rgba(69,10,15,0.22)_46%,rgba(7,5,6,0.98)_88%)] pointer-events-none"
        />

        {/* Editorial Dot-Matrix Texture on Outer Stage Corners */}
        <div
          aria-hidden="true"
          className="hidden sm:block absolute top-3 left-3 w-32 h-40 editorial-dot-matrix opacity-70 pointer-events-none"
        />
        <div
          aria-hidden="true"
          className="hidden sm:block absolute top-3 right-3 w-28 h-48 editorial-dot-matrix opacity-70 pointer-events-none"
        />

        {/* Right-Aligned Low-Key Female Artist Portrait Backdrop */}
        {!portraitFailed && (
          <img
            src={heroArtistBackdrop}
            alt="Kiddwave featured vocalist studio portrait"
            referrerPolicy="no-referrer"
            loading="eager"
            onError={() => setPortraitFailed(true)}
            className="absolute inset-y-0 right-0 w-full sm:w-[74%] lg:w-[68%] h-full object-cover object-[74%_18%] sm:object-[64%_16%] opacity-80 sm:opacity-95 pointer-events-none select-none"
          />
        )}

        {/* Measured Contrast Scrims (Left-to-Right & Bottom Fade so left text is crisp >=7:1) */}
        <div
          aria-hidden="true"
          className="absolute inset-0 bg-gradient-to-r from-[#070506] via-[#070506]/88 sm:via-[#070506]/78 to-transparent pointer-events-none"
        />
        <div
          aria-hidden="true"
          className="absolute inset-0 bg-gradient-to-t from-[#070506] via-transparent to-[#070506]/65 pointer-events-none"
        />

        {/* Top Row: Ornate Calligraphy Signature + Clean Unboxed Editorial Navigation */}
        <div className="relative z-10 flex items-center justify-between gap-3 px-4 sm:px-7 pt-4 sm:pt-5">
          <div className="flex items-baseline gap-2.5 min-w-0 shrink-0">
            <span className="font-script text-[30px] sm:text-[42px] leading-none text-white drop-shadow-[0_2px_14px_rgba(0,0,0,0.9)] select-none">
              Kiddwave
            </span>
          </div>

          <nav
            aria-label="Featured collections"
            className="flex items-center gap-3.5 sm:gap-6 text-xs sm:text-[13px] font-semibold text-zinc-300"
          >
            <button
              type="button"
              onClick={onScrollToCharts}
              className="text-white border-b-2 border-[#EF4444] pb-1 whitespace-nowrap shrink-0 cursor-pointer"
            >
              Daily Hits
            </button>
            <button
              type="button"
              onClick={onOpenDailyChart}
              className="hover:text-white pb-1 border-b-2 border-transparent hover:border-white/40 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Charts
            </button>
            <button
              type="button"
              onClick={() => onNavigatePage('mixes')}
              className="hover:text-white pb-1 border-b-2 border-transparent hover:border-white/40 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <span className="sm:hidden">Mixes</span>
              <span className="hidden sm:inline">World Mixes</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigatePage('countries')}
              className="hidden sm:inline-block hover:text-white pb-1 border-b-2 border-transparent hover:border-white/40 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Countries
            </button>
          </nav>
        </div>

        {/* Main Hero Split: Editorial Typography Left + Studio Action Rail Right */}
        <div className="relative z-10 flex items-end sm:items-center justify-between gap-4 px-4 sm:px-7 py-5 sm:py-7">
          <div className="max-w-xl min-w-0">
            <div className="flex items-baseline gap-3 flex-wrap mb-1.5">
              <span className="font-script text-[28px] sm:text-[36px] text-[#FF6B63] leading-none drop-shadow-[0_2px_10px_rgba(0,0,0,0.85)]">
                Sound &amp; Rhythm
              </span>
              <span className="text-[11px] font-mono tabular-nums text-zinc-400">
                {dailyDateLabel}
              </span>
            </div>

            <h1 className="font-display font-extrabold text-white tracking-[0.2em] sm:tracking-[0.26em] text-2xl sm:text-4xl lg:text-[42px] leading-[1.12] uppercase [text-wrap:balance]">
              KIDDWAVE
              <span className="block text-base sm:text-xl lg:text-2xl font-bold tracking-[0.26em] sm:tracking-[0.32em] text-zinc-200 mt-1.5">
                GLOBAL STUDIO
              </span>
            </h1>

            {/* Crisp Signature Underline Rule */}
            <div
              aria-hidden="true"
              className="w-44 sm:w-64 h-[1.5px] bg-gradient-to-r from-white/85 via-[#EF4444]/85 to-transparent mt-4 mb-3.5"
            />

            <p className="text-xs sm:text-sm text-zinc-300 leading-relaxed max-w-md">
              Stream Today&apos;s Top Hits, curated country scenes, and studio-equalized audio seamlessly across web and mobile.
            </p>

            {/* Primary Crimson-Ringed Play CTA + Secondary Charts Link */}
            <div className="mt-5 flex items-center gap-4 flex-wrap">
              <button
                type="button"
                onClick={() => {
                  const target = spotlightList[0] || activeHeroTrack;
                  if (target) {
                    onPlayToggleTrack(target, spotlightList.length > 0 ? spotlightList : [target]);
                  }
                }}
                className="group inline-flex items-center gap-3 pr-5 pl-1.5 min-h-[44px] rounded-full bg-black/75 hover:bg-black border border-[#EF4444]/55 hover:border-[#EF4444] text-white text-xs sm:text-sm font-bold shadow-[0_10px_28px_rgba(239,68,68,0.28)] transition-all active:scale-95 cursor-pointer whitespace-nowrap shrink-0"
              >
                <span className="w-8 h-8 rounded-full bg-[#EF4444]/25 border border-[#EF4444]/70 flex items-center justify-center shrink-0">
                  <span className="w-5 h-5 rounded-full bg-[#EF4444] text-white flex items-center justify-center">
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
                className="text-xs sm:text-sm font-semibold text-zinc-200 hover:text-white underline underline-offset-4 decoration-[#EF4444]/70 hover:decoration-[#EF4444] transition-colors cursor-pointer whitespace-nowrap shrink-0"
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
                className="w-9 h-9 rounded-full bg-black/55 hover:bg-[#EF4444] border border-white/15 text-zinc-200 hover:text-white flex items-center justify-center transition-colors cursor-pointer backdrop-blur-sm"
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
                className="w-9 h-9 rounded-full bg-black/55 hover:bg-[#EF4444] border border-white/15 text-zinc-200 hover:text-white disabled:opacity-40 flex items-center justify-center transition-colors cursor-pointer backdrop-blur-sm"
              >
                <Mic2 className="w-4 h-4" />
              </button>
            )}
            <button
              type="button"
              onClick={onOpenOfflineVault}
              aria-label="Open Offline Vault"
              title="Offline Vault"
              className="w-9 h-9 rounded-full bg-black/55 hover:bg-[#EF4444] border border-white/15 text-zinc-200 hover:text-white flex items-center justify-center transition-colors cursor-pointer backdrop-blur-sm"
            >
              <HardDriveDownload className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => onNavigatePage('countries')}
              aria-label="Explore World Countries"
              title="Country Scenes"
              className="w-9 h-9 rounded-full bg-black/55 hover:bg-[#EF4444] border border-white/15 text-zinc-200 hover:text-white flex items-center justify-center transition-colors cursor-pointer backdrop-blur-sm"
            >
              <Globe2 className="w-4 h-4" />
            </button>

            <span aria-hidden="true" className="w-px h-4 bg-white/25 my-0.5" />

            <button
              type="button"
              onClick={onScrollToCharts}
              aria-label="Scroll down to Today's Top Hits"
              title="Scroll to Daily Hits"
              className="w-8 h-8 rounded-full bg-white/[0.06] hover:bg-white/[0.16] border border-white/15 text-zinc-300 hover:text-white flex items-center justify-center transition-colors cursor-pointer"
            >
              <ArrowDown className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Bottom Integrated Crimson-Framed Track Showcase Strip (Matches Reference Footer Bar) */}
      {activeHeroTrack && (
        <div className="relative z-10 mx-3.5 sm:mx-7 mb-3.5 sm:mb-5 rounded-lg border border-[#EF4444]/45 bg-[#0C0809]/92 backdrop-blur-md px-3.5 sm:px-5 py-3 shadow-[0_12px_28px_rgba(0,0,0,0.75)]">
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
              className="relative w-12 h-12 sm:w-14 sm:h-14 rounded-md overflow-hidden border border-[#EF4444]/65 bg-zinc-900 shrink-0 cursor-pointer group"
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
                  <div className="text-xs sm:text-sm font-bold text-white truncate">
                    {activeHeroTrack.title}
                  </div>
                  <div className="text-[11px] font-semibold text-[#FF5A52] truncate">
                    {activeHeroTrack.artist}
                  </div>
                </div>
                <span className="text-[11px] font-mono tabular-nums text-zinc-400 shrink-0">
                  {formatDuration(elapsedSeconds)}/{totalSeconds > 0 ? formatDuration(totalSeconds) : activeHeroTrack.durationFormatted}
                </span>
              </div>

              {/* Clean Track Progress Line */}
              <div className="relative w-full h-1 rounded-full bg-white/20 overflow-hidden">
                <div
                  className="h-full bg-gradient-to-r from-white via-[#FF6B63] to-[#EF4444] rounded-full transition-[width] duration-200"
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
                    className="p-1 text-zinc-300 hover:text-white transition-colors cursor-pointer"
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
                    className="w-7 h-7 rounded-full bg-white/10 hover:bg-[#EF4444] text-white flex items-center justify-center transition-colors cursor-pointer"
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
                    className="p-1 text-zinc-300 hover:text-white transition-colors cursor-pointer"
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
                      className={`p-1.5 rounded-md transition-colors cursor-pointer ${
                        isSavedOffline
                          ? 'text-[#22C55E] hover:text-[#4ADE80]'
                          : 'text-zinc-300 hover:text-white hover:bg-white/[0.08]'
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
                      className="p-1.5 rounded-md text-zinc-300 hover:text-white hover:bg-white/[0.08] disabled:opacity-35 transition-colors cursor-pointer"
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
