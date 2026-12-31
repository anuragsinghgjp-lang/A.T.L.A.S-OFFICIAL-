import { useMemo } from 'react';
import type { VoiceState } from '../types';

interface AtlasOrbProps {
  state: VoiceState;
  audioLevel?: number;
  size?: 'xs' | 'sm' | 'md' | 'lg';
  onClick?: () => void;
  ariaLabel?: string;
  showCaption?: boolean;
}

const SIZE_MAP = {
  xs: 40,
  sm: 112,
  md: 192,
  lg: 276,
};

const STATE_META: Record<
  VoiceState,
  { ring: string; secondary: string; glow: string; label: string; core: string; statusText: string }
> = {
  IDLE: {
    ring: '#C81E2B',
    secondary: 'rgba(255, 255, 255, 0.16)',
    glow: 'rgba(200, 30, 43, 0.24)',
    label: 'STANDBY',
    core: '#E32636',
    statusText: 'Ready',
  },
  LISTENING: {
    ring: '#FF3B4D',
    secondary: 'rgba(255, 90, 104, 0.45)',
    glow: 'rgba(227, 38, 54, 0.52)',
    label: 'LISTENING',
    core: '#FF4757',
    statusText: 'Receiving voice',
  },
  THINKING: {
    ring: '#E32636',
    secondary: 'rgba(255, 255, 255, 0.55)',
    glow: 'rgba(227, 38, 54, 0.38)',
    label: 'PROCESSING',
    core: '#F5F6F8',
    statusText: 'Synthesizing reply',
  },
  SPEAKING: {
    ring: '#FF3B4D',
    secondary: 'rgba(255, 110, 122, 0.45)',
    glow: 'rgba(227, 38, 54, 0.48)',
    label: 'SPEAKING',
    core: '#FF5A68',
    statusText: 'Streaming audio',
  },
  ERROR: {
    ring: '#9A9EA8',
    secondary: 'rgba(227, 38, 54, 0.3)',
    glow: 'rgba(154, 158, 168, 0.2)',
    label: 'ATTENTION',
    core: '#C81E2B',
    statusText: 'Check microphone or connection',
  },
};

export function AtlasOrb({
  state,
  audioLevel = 0,
  size = 'md',
  onClick,
  ariaLabel,
  showCaption = true,
}: AtlasOrbProps) {
  const px = SIZE_MAP[size];
  const meta = STATE_META[state];

  // Precision radial ticks for the original ATLAS reactor housing
  const ticks = useMemo(() => {
    const items: Array<{ x1: number; y1: number; x2: number; y2: number; major: boolean }> = [];
    const total = 48;
    for (let i = 0; i < total; i++) {
      const angle = (i / total) * Math.PI * 2;
      const major = i % 4 === 0;
      const rOuter = 114;
      const rInner = major ? 105 : 109.5;
      items.push({
        x1: 120 + Math.cos(angle) * rInner,
        y1: 120 + Math.sin(angle) * rInner,
        x2: 120 + Math.cos(angle) * rOuter,
        y2: 120 + Math.sin(angle) * rOuter,
        major,
      });
    }
    return items;
  }, []);

  // Radial core filaments inside the reactor iris
  const spokes = useMemo(() => {
    const items: Array<{ x1: number; y1: number; x2: number; y2: number }> = [];
    const total = 12;
    for (let i = 0; i < total; i++) {
      const angle = (i / total) * Math.PI * 2;
      items.push({
        x1: 120 + Math.cos(angle) * 34,
        y1: 120 + Math.sin(angle) * 34,
        x2: 120 + Math.cos(angle) * 58,
        y2: 120 + Math.sin(angle) * 58,
      });
    }
    return items;
  }, []);

  const reactiveBoost =
    state === 'LISTENING'
      ? Math.min(0.24, audioLevel * 0.28)
      : state === 'SPEAKING'
        ? 0.06 + Math.min(0.14, audioLevel * 0.16)
        : 0;

  const coreScale = 1 + reactiveBoost;
  const isActive = state === 'LISTENING' || state === 'SPEAKING' || state === 'THINKING';

  const interactive = Boolean(onClick);
  const Wrapper = interactive ? 'button' : 'div';

  const outerDuration =
    state === 'THINKING' ? '3.4s' : state === 'LISTENING' ? '10s' : state === 'SPEAKING' ? '12s' : '32s';
  const innerDuration =
    state === 'THINKING' ? '2.2s' : state === 'SPEAKING' ? '6s' : state === 'LISTENING' ? '8s' : '22s';

  return (
    <div className="flex flex-col items-center gap-4 select-none">
      <Wrapper
        type={interactive ? 'button' : undefined}
        onClick={onClick}
        aria-label={ariaLabel || `A.T.L.A.S. reactor core (${meta.statusText})`}
        className={`relative flex items-center justify-center rounded-full focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#E32636] ${
          interactive ? 'cursor-pointer transition-transform duration-200 hover:scale-[1.03] active:scale-[0.97]' : ''
        }`}
        style={{
          width: px,
          height: px,
          boxShadow: `0 0 ${Math.round(px * (isActive ? 0.44 : 0.3))}px ${meta.glow}`,
        }}
      >
        {/* Expanding pulse wave during Listening / Speaking */}
        {(state === 'LISTENING' || state === 'SPEAKING') && size !== 'xs' && (
          <div
            className="pointer-events-none absolute inset-0 rounded-full border border-[#E32636]/50 animate-atlas-halo-ring"
            style={{ animationDuration: state === 'LISTENING' ? '1.8s' : '2.2s' }}
          />
        )}

        {/* Ambient graphite chassis disc */}
        <div
          className="absolute inset-0 rounded-full"
          style={{
            background:
              'radial-gradient(circle at 50% 42%, rgba(28, 30, 36, 0.72) 0%, rgba(12, 13, 16, 0.88) 58%, rgba(6, 6, 7, 0.96) 100%)',
            border: '1px solid rgba(255, 255, 255, 0.08)',
          }}
        />

        {/* Layer 1: Outer calibrated compass dial */}
        <svg viewBox="0 0 240 240" className="absolute inset-0 h-full w-full">
          {size !== 'xs' &&
            ticks.map((t, i) => (
              <line
                key={i}
                x1={t.x1}
                y1={t.y1}
                x2={t.x2}
                y2={t.y2}
                stroke={t.major ? (isActive ? '#E32636' : 'rgba(255,255,255,0.28)') : 'rgba(255,255,255,0.1)'}
                strokeWidth={t.major ? 1.5 : 0.8}
                strokeLinecap="round"
              />
            ))}
          <circle
            cx="120"
            cy="120"
            r="101"
            fill="none"
            stroke="rgba(255,255,255,0.06)"
            strokeWidth="1"
          />
        </svg>

        {/* Layer 2: Rotating segmented tactical armor arcs */}
        <svg
          viewBox="0 0 240 240"
          className="absolute inset-0 h-full w-full animate-atlas-spin-slow"
          style={{ animationDuration: outerDuration }}
        >
          <circle
            cx="120"
            cy="120"
            r="93"
            fill="none"
            stroke={meta.ring}
            strokeWidth={size === 'xs' ? 4.5 : isActive ? 2.6 : 1.8}
            strokeDasharray="84 44 24 38 62 40"
            strokeLinecap="round"
            opacity={state === 'IDLE' ? 0.72 : 0.96}
          />
          <circle
            cx="120"
            cy="120"
            r="84"
            fill="none"
            stroke={meta.secondary}
            strokeWidth={size === 'xs' ? 2.5 : 1.1}
            strokeDasharray="12 18"
          />
        </svg>

        {/* Layer 3: Counter-rotating harmonic containment ring */}
        <svg
          viewBox="0 0 240 240"
          className="absolute inset-0 h-full w-full animate-atlas-spin-reverse"
          style={{ animationDuration: innerDuration }}
        >
          <circle
            cx="120"
            cy="120"
            r="72"
            fill="none"
            stroke={state === 'THINKING' ? '#F5F6F8' : meta.ring}
            strokeWidth={size === 'xs' ? 3 : 1.4}
            strokeDasharray="44 28 12 24"
            strokeLinecap="round"
            opacity={state === 'IDLE' ? 0.5 : 0.9}
          />
          {size !== 'xs' &&
            spokes.map((s, idx) => (
              <line
                key={idx}
                x1={s.x1}
                y1={s.y1}
                x2={s.x2}
                y2={s.y2}
                stroke={state === 'THINKING' ? 'rgba(255,255,255,0.28)' : 'rgba(227,38,54,0.24)'}
                strokeWidth="1.2"
                strokeLinecap="round"
              />
            ))}
          {/* Cardinal triangulation markers */}
          <polygon points="120,44 123,51 117,51" fill={meta.ring} opacity="0.85" />
          <polygon points="120,196 123,189 117,189" fill={meta.ring} opacity="0.85" />
        </svg>

        {/* Layer 4: Obsidian glass housing & crystalline audio-reactive core */}
        <div
          className={`relative flex items-center justify-center rounded-full border transition-transform duration-100 ${
            state === 'THINKING'
              ? 'animate-atlas-core-pulse border-white/25'
              : state === 'IDLE'
                ? 'animate-atlas-breathe border-white/12'
                : 'border-[#FF3B4D]/45'
          }`}
          style={{
            width: Math.round(px * 0.43),
            height: Math.round(px * 0.43),
            transform: `scale(${coreScale})`,
            background: 'radial-gradient(circle at 38% 34%, #1f222a 0%, #0d0e12 68%, #070709 100%)',
            boxShadow: `inset 0 0 ${Math.round(px * 0.14)}px rgba(227, 38, 54, ${
              isActive ? 0.58 : 0.28
            }), 0 0 ${Math.round(px * 0.18)}px ${meta.glow}`,
          }}
        >
          {/* Inner precision ring */}
          <div
            className="absolute rounded-full border border-white/12"
            style={{
              width: Math.round(px * 0.31),
              height: Math.round(px * 0.31),
            }}
          />
          {/* Glowing focal emitter */}
          <div
            className="rounded-full transition-transform duration-100"
            style={{
              width: Math.round(px * 0.19),
              height: Math.round(px * 0.19),
              transform: `scale(${1 + reactiveBoost * 0.6})`,
              background: `radial-gradient(circle, #FFFFFF 0%, ${meta.core} 44%, rgba(185, 28, 40, 0.18) 100%)`,
              boxShadow: `0 0 ${Math.round(px * 0.14)}px ${meta.core}`,
            }}
          />
        </div>
      </Wrapper>

      {showCaption && size !== 'sm' && size !== 'xs' && (
        <div className="flex items-center gap-2.5 text-xs">
          <span
            className={`h-1.5 w-1.5 rounded-full ${
              isActive ? 'bg-[#E32636] animate-pulse' : state === 'ERROR' ? 'bg-[#9A9EA8]' : 'bg-[#B91C28]'
            }`}
          />
          <span className="font-mono text-[11px] uppercase tracking-[0.24em] text-white/90">
            {meta.label}
          </span>
          <span className="text-white/25" aria-hidden="true">
            ·
          </span>
          <span className="text-[#9A9EA8]">{meta.statusText}</span>
        </div>
      )}
    </div>
  );
}
