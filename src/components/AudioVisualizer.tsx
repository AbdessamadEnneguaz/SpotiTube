import React, { useEffect, useMemo, useRef } from 'react';
import { EqualizerSettings } from '../types/music';
import {
  CURVE_SAMPLE_FREQUENCIES,
  EQ_BANDS,
  computeEqCurvePoints,
} from '../utils/audioSettings';
import { sharedAudioEngine } from '../utils/audioEngine';

interface AudioVisualizerProps {
  equalizer: EqualizerSettings;
  normalizationEnabled: boolean;
  isLiveAudioActive: boolean;
}

const BAND_X_FRACTIONS = [0.09, 0.28, 0.5, 0.72, 0.91];

export const AudioVisualizer: React.FC<AudioVisualizerProps> = ({
  equalizer,
  normalizationEnabled,
  isLiveAudioActive,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const curvePoints = useMemo(() => computeEqCurvePoints(equalizer), [equalizer]);
  const curveRef = useRef<number[]>(curvePoints);
  curveRef.current = curvePoints;
  const eqRef = useRef<EqualizerSettings>(equalizer);
  eqRef.current = equalizer;
  const normRef = useRef<boolean>(normalizationEnabled);
  normRef.current = normalizationEnabled;

  const drawLoopRef = useRef<() => void>(() => {});

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let rafId = 0;
    let isDisposed = false;
    const smoothBars = new Float32Array(28);
    let lastDrawTime = 0;

    const renderFrame = (timestamp: number) => {
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const rect = canvas.getBoundingClientRect();
      const width = Math.max(240, Math.round(rect.width));
      const height = Math.max(96, Math.round(rect.height));

      if (canvas.width !== width * dpr || canvas.height !== height * dpr) {
        canvas.width = width * dpr;
        canvas.height = height * dpr;
      }

      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, width, height);

      const isDarkTheme =
        typeof document !== 'undefined'
          ? document.documentElement.classList.contains('dark')
          : true;

      // Subtle background grid lines (+12dB, +6dB, 0dB, -6dB, -12dB)
      const padX = 14;
      const padY = 16;
      const plotW = width - padX * 2;
      const plotH = height - padY * 2;
      const midY = padY + plotH / 2;

      [-12, -6, 0, 6, 12].forEach((db) => {
        const y = midY - (db / 14) * (plotH / 2);
        ctx.beginPath();
        ctx.strokeStyle =
          db === 0
            ? isDarkTheme
              ? 'rgba(255, 255, 255, 0.16)'
              : 'rgba(24, 16, 18, 0.18)'
            : isDarkTheme
              ? 'rgba(255, 255, 255, 0.05)'
              : 'rgba(24, 16, 18, 0.06)';
        ctx.lineWidth = db === 0 ? 1 : 0.75;
        if (db === 0) ctx.setLineDash([4, 4]);
        else ctx.setLineDash([]);
        ctx.moveTo(padX, y);
        ctx.lineTo(width - padX, y);
        ctx.stroke();
      });
      ctx.setLineDash([]);

      // Read real Web Audio spectrum when running
      const liveSpectrum = sharedAudioEngine.getFrequencySpectrum(28);
      const hasSignal = Boolean(
        liveSpectrum && liveSpectrum.some((val) => val > 0.025)
      );

      const barGap = 4;
      const barWidth = Math.max(3, (plotW - barGap * 27) / 28);
      const eqBoostScale = normRef.current ? 1.08 : 1.0;
      let maxEnergy = 0;

      for (let i = 0; i < 28; i += 1) {
        const freqIdx = Math.min(
          curveRef.current.length - 1,
          Math.floor((i / 28) * curveRef.current.length)
        );
        const curveBias = Math.max(0.15, 1 + (curveRef.current[freqIdx] || 0) / 18);

        let target = 0.035;
        if (hasSignal && liveSpectrum) {
          target = Math.min(1, liveSpectrum[i] * curveBias * eqBoostScale);
        } else if (isLiveAudioActive) {
          // Subtle living presence line while track buffers/plays outside Web Audio (e.g. IFrame / Android)
          const wave =
            0.12 +
            0.09 * Math.sin(timestamp * 0.004 + i * 0.55) +
            0.05 * Math.cos(timestamp * 0.007 - i * 0.35);
          target = Math.max(0.05, Math.min(0.42, wave * curveBias));
        }

        smoothBars[i] += (target - smoothBars[i]) * 0.28;
        if (smoothBars[i] > maxEnergy) maxEnergy = smoothBars[i];
        const barH = Math.max(2, smoothBars[i] * (plotH * 0.88));
        const x = padX + i * (barWidth + barGap);
        const y = height - padY - barH;

        const barGrad = ctx.createLinearGradient(0, y, 0, height - padY);
        barGrad.addColorStop(0, hasSignal ? 'rgba(239, 68, 68, 0.72)' : 'rgba(239, 68, 68, 0.35)');
        barGrad.addColorStop(1, 'rgba(239, 68, 68, 0.05)');
        ctx.fillStyle = barGrad;
        ctx.beginPath();
        ctx.roundRect(x, y, barWidth, barH, 2);
        ctx.fill();
      }

      // Draw smooth EQ Frequency Response Curve
      const pts = curveRef.current;
      const coords = pts.map((db, idx) => {
        const t = idx / Math.max(1, CURVE_SAMPLE_FREQUENCIES.length - 1);
        const x = padX + t * plotW;
        const y = midY - (db / 14) * (plotH / 2);
        return { x, y };
      });

      if (coords.length > 1) {
        // Fill under curve relative to 0 dB line
        ctx.beginPath();
        ctx.moveTo(coords[0].x, midY);
        ctx.lineTo(coords[0].x, coords[0].y);
        for (let i = 0; i < coords.length - 1; i += 1) {
          const xc = (coords[i].x + coords[i + 1].x) / 2;
          const yc = (coords[i].y + coords[i + 1].y) / 2;
          ctx.quadraticCurveTo(coords[i].x, coords[i].y, xc, yc);
        }
        const last = coords[coords.length - 1];
        ctx.lineTo(last.x, last.y);
        ctx.lineTo(last.x, midY);
        ctx.closePath();

        const areaGrad = ctx.createLinearGradient(0, padY, 0, height - padY);
        areaGrad.addColorStop(0, 'rgba(239, 68, 68, 0.28)');
        areaGrad.addColorStop(0.5, 'rgba(239, 68, 68, 0.08)');
        areaGrad.addColorStop(1, 'rgba(239, 68, 68, 0.18)');
        ctx.fillStyle = areaGrad;
        ctx.fill();

        const traceCurve = () => {
          ctx.beginPath();
          ctx.moveTo(coords[0].x, coords[0].y);
          for (let i = 0; i < coords.length - 1; i += 1) {
            const xc = (coords[i].x + coords[i + 1].x) / 2;
            const yc = (coords[i].y + coords[i + 1].y) / 2;
            ctx.quadraticCurveTo(coords[i].x, coords[i].y, xc, yc);
          }
          ctx.lineTo(last.x, last.y);
        };

        // Soft crimson outer aura + crisp core stroke (GPU/CPU friendly without shadowBlur)
        traceCurve();
        ctx.strokeStyle = 'rgba(239, 68, 68, 0.26)';
        ctx.lineWidth = 5.5;
        ctx.stroke();

        traceCurve();
        ctx.strokeStyle = '#EF4444';
        ctx.lineWidth = 2.2;
        ctx.stroke();
      }

      // Draw 5 EQ band control anchor nodes
      EQ_BANDS.forEach((band, idx) => {
        const db = eqRef.current[band.key] ?? 0;
        const x = padX + BAND_X_FRACTIONS[idx] * plotW;
        const y = midY - (db / 14) * (plotH / 2);

        ctx.beginPath();
        ctx.arc(x, y, 4.2, 0, Math.PI * 2);
        ctx.fillStyle = db === 0 ? (isDarkTheme ? '#E4E4E7' : '#52525B') : '#EF4444';
        ctx.fill();
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = isDarkTheme ? '#0D0A0B' : '#FFFFFF';
        ctx.stroke();
      });

      ctx.restore();
      return hasSignal || isLiveAudioActive || maxEnergy > 0.05;
    };

    const tick = (timestamp: number) => {
      if (isDisposed) return;
      if (timestamp - lastDrawTime >= 32) {
        lastDrawTime = timestamp;
        const keepAnimating = renderFrame(timestamp);
        if (!keepAnimating) {
          rafId = 0;
          return;
        }
      }
      rafId = requestAnimationFrame(tick);
    };

    const ensureLoop = () => {
      renderFrame(performance.now());
      if (!rafId && (isLiveAudioActive || sharedAudioEngine.getContextState() === 'running')) {
        rafId = requestAnimationFrame(tick);
      }
    };

    const themeObserver =
      typeof MutationObserver !== 'undefined' && typeof document !== 'undefined'
        ? new MutationObserver(() => renderFrame(performance.now()))
        : null;
    themeObserver?.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['class'],
    });

    drawLoopRef.current = ensureLoop;
    ensureLoop();

    return () => {
      isDisposed = true;
      themeObserver?.disconnect();
      if (rafId) cancelAnimationFrame(rafId);
      drawLoopRef.current = () => {};
    };
  }, [isLiveAudioActive]);

  useEffect(() => {
    drawLoopRef.current();
  }, [curvePoints, normalizationEnabled]);

  return (
    <div className="relative rounded-2xl bg-zinc-100/90 dark:bg-[#0A0809] border border-zinc-900/10 dark:border-white/[0.08] overflow-hidden shadow-[inset_0_1px_10px_rgba(0,0,0,0.06)] dark:shadow-[inset_0_1px_12px_rgba(0,0,0,0.8)]">
      <div className="flex items-center justify-between px-3.5 pt-2 text-[10px] font-mono uppercase tracking-wider text-zinc-500 dark:text-[#8C8688]">
        <span>Frequency Curve &amp; Live Spectrum</span>
        <span>+12 / 0 / -12 dB</span>
      </div>
      <canvas
        ref={canvasRef}
        aria-label="Real-time equalizer frequency response and audio spectrum visualizer"
        className="w-full h-[96px] sm:h-[104px] block"
      />
    </div>
  );
};
