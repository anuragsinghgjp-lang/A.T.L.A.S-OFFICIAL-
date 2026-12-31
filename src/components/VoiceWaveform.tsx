import { useEffect, useRef } from 'react';
import type { VoiceState } from '../types';

interface VoiceWaveformProps {
  state: VoiceState;
  audioLevel: number;
}

export function VoiceWaveform({ state, audioLevel }: VoiceWaveformProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stateRef = useRef(state);
  const levelRef = useRef(audioLevel);

  stateRef.current = state;
  levelRef.current = audioLevel;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const bars = 48;
    const heights = new Float32Array(bars);
    let rafId = 0;
    let phase = 0;

    const render = () => {
      const dpr = window.devicePixelRatio || 1;
      const width = canvas.clientWidth || 360;
      const height = canvas.clientHeight || 68;
      if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) {
        canvas.width = Math.round(width * dpr);
        canvas.height = Math.round(height * dpr);
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);

      const s = stateRef.current;
      const lvl = levelRef.current;
      const gap = width / bars;
      const midY = height / 2;

      phase += s === 'THINKING' ? 0.11 : s === 'SPEAKING' ? 0.16 : s === 'LISTENING' ? 0.14 : 0.032;

      // Subtle graphite horizon axis
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.06)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, midY);
      ctx.lineTo(width, midY);
      ctx.stroke();

      for (let i = 0; i < bars; i++) {
        const norm = i / (bars - 1);
        const envelope = Math.pow(Math.sin(norm * Math.PI), 1.15);
        let target = 0.08;

        if (s === 'LISTENING') {
          target =
            Math.max(0.14, Math.min(0.98, 0.2 + lvl * 0.92)) *
            (0.62 + 0.38 * Math.sin(phase * 1.1 + i * 0.42));
        } else if (s === 'SPEAKING') {
          target =
            (0.32 + 0.44 * Math.abs(Math.sin(phase * 1.2 + i * 0.46))) *
            (0.68 + 0.32 * Math.cos(phase * 0.65 - i * 0.22));
        } else if (s === 'THINKING') {
          target = 0.18 + 0.34 * (0.5 + 0.5 * Math.sin(phase * 1.65 - i * 0.36));
        } else if (s === 'ERROR') {
          target = 0.1;
        } else {
          target = 0.07 + 0.055 * Math.sin(phase + i * 0.28);
        }

        // Smooth spring damping
        heights[i] += (target - heights[i]) * 0.24;
        const barH = Math.max(3, heights[i] * envelope * (height - 10));
        const x = i * gap + gap * 0.28;
        const barW = Math.max(2, gap * 0.44);

        const grad = ctx.createLinearGradient(0, midY - barH / 2, 0, midY + barH / 2);
        if (s === 'ERROR') {
          grad.addColorStop(0, 'rgba(154, 158, 168, 0.25)');
          grad.addColorStop(0.5, 'rgba(154, 158, 168, 0.65)');
          grad.addColorStop(1, 'rgba(154, 158, 168, 0.25)');
        } else if (s === 'THINKING') {
          grad.addColorStop(0, 'rgba(227, 38, 54, 0.28)');
          grad.addColorStop(0.5, `rgba(245, 246, 248, ${0.4 + envelope * 0.52})`);
          grad.addColorStop(1, 'rgba(227, 38, 54, 0.28)');
        } else if (s === 'LISTENING' || s === 'SPEAKING') {
          grad.addColorStop(0, `rgba(255, 71, 87, ${0.35 + envelope * 0.45})`);
          grad.addColorStop(0.5, `rgba(255, 230, 232, ${0.5 + envelope * 0.45})`);
          grad.addColorStop(1, `rgba(185, 28, 40, ${0.35 + envelope * 0.45})`);
        } else {
          grad.addColorStop(0, `rgba(185, 28, 40, ${0.14 + envelope * 0.24})`);
          grad.addColorStop(0.5, `rgba(227, 38, 54, ${0.26 + envelope * 0.34})`);
          grad.addColorStop(1, `rgba(185, 28, 40, ${0.14 + envelope * 0.24})`);
        }

        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.roundRect(x, midY - barH / 2, barW, barH, 999);
        ctx.fill();
      }

      rafId = requestAnimationFrame(render);
    };

    rafId = requestAnimationFrame(render);
    return () => cancelAnimationFrame(rafId);
  }, []);

  return (
    <canvas
      ref={canvasRef}
      className="h-16 w-full max-w-md"
      aria-label={`Audio waveform (${state})`}
    />
  );
}
