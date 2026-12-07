import { useEffect, useRef, useState } from 'react';
import { computeInterpolatedPlaybackTime } from './lyricsSync';

/**
 * Provides a high-precision (~33ms) frame-interpolated playback clock anchored to the
 * latest player `currentTime` sample so synced lyrics highlight at exact timestamps
 * without timer jitter or 150ms polling lag.
 */
export function useSyncedPlaybackTime(
  currentTime: number,
  isPlaying: boolean,
  isSeeking: boolean,
  trackKey?: string | null
): number {
  const anchorRef = useRef<{ trackTime: number; perfMs: number }>({
    trackTime: currentTime,
    perfMs: typeof performance !== 'undefined' ? performance.now() : Date.now(),
  });
  const [smoothTime, setSmoothTime] = useState<number>(currentTime);

  const nowMs = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

  // Re-anchor whenever player reports a new sample, track changes, or seeking starts/ends
  useEffect(() => {
    anchorRef.current = {
      trackTime: currentTime,
      perfMs: nowMs(),
    };
    setSmoothTime(currentTime);
  }, [currentTime, isSeeking, trackKey]);

  useEffect(() => {
    if (!isPlaying || isSeeking) {
      setSmoothTime(currentTime);
      return;
    }

    let rafId = 0;
    let lastEmitMs = 0;

    const tick = () => {
      const now = nowMs();
      if (now - lastEmitMs >= 32) {
        lastEmitMs = now;
        const interpolated = computeInterpolatedPlaybackTime({
          anchorTrackTimeSec: anchorRef.current.trackTime,
          anchorPerfMs: anchorRef.current.perfMs,
          nowPerfMs: now,
          isPlaying: true,
          isSeeking: false,
        });
        setSmoothTime(interpolated);
      }
      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [isPlaying, isSeeking, trackKey]);

  return isPlaying && !isSeeking ? smoothTime : currentTime;
}
