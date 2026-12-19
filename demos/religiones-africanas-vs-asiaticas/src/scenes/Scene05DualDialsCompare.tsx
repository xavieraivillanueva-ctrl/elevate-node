import React from 'react';
import { Easing, interpolate, spring, useCurrentFrame, useVideoConfig } from 'remotion';
import { COLORS, FONT_DISPLAY, FONT_MONO } from '../designTokens';
import { WhipPanWrapper } from '../components/WhipPanWrapper';

interface SceneProps {
  durationInFrames: number;
}

const TICKS = 24;

interface DialProps {
  percent: number;
  color: string;
  label: string;
  delay: number;
}

const AnimatedDial: React.FC<DialProps> = ({ percent, color, label, delay }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const progress = spring({
    frame: frame - delay,
    fps,
    config: { damping: 14, stiffness: 70, mass: 1.1 },
  });
  const clamped = Math.max(0, Math.min(1, progress));
  // Needle sweeps from -135 deg to target angle inside [-135, +135]
  const angle = -135 + 270 * (percent / 100) * clamped;
  const displayPct = Math.round(percent * clamped);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12 }}>
      <div style={{ position: 'relative', width: 220, height: 220 }}>
        <svg width={220} height={220} viewBox="0 0 220 220">
          {/* Outer radial ticks */}
          {Array.from({ length: TICKS }).map((_, i) => {
            const frac = i / (TICKS - 1);
            const deg = -135 + frac * 270;
            const lit = frac * 100 <= displayPct;
            return (
              <line
                key={i}
                x1={110}
                y1={14}
                x2={110}
                y2={lit ? 30 : 25}
                stroke={lit ? color : 'rgba(255,255,255,0.16)'}
                strokeWidth={lit ? 4 : 2.5}
                strokeLinecap="round"
                transform={`rotate(${deg} 110 110)`}
              />
            );
          })}
          {/* Dial body */}
          <circle
            cx={110}
            cy={110}
            r={68}
            fill="#141418"
            stroke="rgba(255,255,255,0.12)"
            strokeWidth={2}
          />
          <circle
            cx={110}
            cy={110}
            r={58}
            fill="none"
            stroke={color}
            strokeWidth={1.5}
            opacity={0.35}
          />
          {/* Rotating needle */}
          <g transform={`rotate(${angle} 110 110)`}>
            <line
              x1={110}
              y1={110}
              x2={110}
              y2={56}
              stroke={color}
              strokeWidth={5}
              strokeLinecap="round"
            />
          </g>
          <circle cx={110} cy={110} r={9} fill={color} />
        </svg>
        <div
          style={{
            position: 'absolute',
            bottom: 8,
            left: 0,
            right: 0,
            textAlign: 'center',
            fontFamily: FONT_MONO,
            fontSize: 30,
            fontWeight: 700,
            color,
          }}
        >
          {displayPct}%
        </div>
      </div>
      <div
        style={{
          fontFamily: FONT_MONO,
          fontSize: 16,
          fontWeight: 700,
          letterSpacing: '0.16em',
          color: COLORS.ink,
          textTransform: 'uppercase',
        }}
      >
        {label}
      </div>
    </div>
  );
};

interface BarProps {
  label: string;
  pct: number;
  color: string;
  delay: number;
}

const MetricBar: React.FC<BarProps> = ({ label, pct, color, delay }) => {
  const frame = useCurrentFrame();
  const w = interpolate(frame, [delay, delay + 40], [0, pct], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: Easing.out(Easing.cubic),
  });
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10, width: '100%' }}>
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          fontFamily: FONT_DISPLAY,
          fontSize: 23,
          fontWeight: 600,
          color: COLORS.ink,
        }}
      >
        <span>{label}</span>
        <span style={{ fontFamily: FONT_MONO, color, fontWeight: 700 }}>{Math.round(w)}%</span>
      </div>
      <div
        style={{
          height: 12,
          borderRadius: 6,
          backgroundColor: 'rgba(255,255,255,0.08)',
          overflow: 'hidden',
        }}
      >
        <div
          style={{
            width: `${w}%`,
            height: '100%',
            borderRadius: 6,
            backgroundColor: color,
            boxShadow: `0 0 18px ${color}88`,
          }}
        />
      </div>
    </div>
  );
};

export const Scene05DualDialsCompare: React.FC<SceneProps> = ({ durationInFrames }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const headerSpring = spring({ frame: frame - 6, fps, config: { damping: 16, stiffness: 120 } });
  const leftCard = spring({ frame: frame - 14, fps, config: { damping: 15, stiffness: 110 } });
  const rightCard = spring({ frame: frame - 26, fps, config: { damping: 15, stiffness: 110 } });

  return (
    <WhipPanWrapper
      id="s05"
      durationInFrames={durationInFrames}
      glowColor={COLORS.accent}
      glowPosition="50% 54%"
      glowOpacity={0.14}
    >
      <div
        style={{
          width: '100%',
          height: '100%',
          padding: '98px 86px 86px 86px',
          boxSizing: 'border-box',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'space-between',
        }}
      >
        {/* Header */}
        <div style={{ textAlign: 'center', display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div
            style={{
              fontFamily: FONT_MONO,
              fontSize: 16,
              fontWeight: 700,
              letterSpacing: '0.18em',
              color: COLORS.inkMuted,
              textTransform: 'uppercase',
              opacity: headerSpring,
            }}
          >
            BLOQUE 03 / CONTRASTE ESTRUCTURAL
          </div>
          <h2
            style={{
              margin: 0,
              fontFamily: FONT_DISPLAY,
              fontSize: 68,
              fontWeight: 800,
              letterSpacing: '-0.03em',
              color: COLORS.ink,
              opacity: headerSpring,
              transform: `translate3d(0, ${(1 - headerSpring) * 18}px, 0)`,
            }}
          >
            Dos ejes <span style={{ color: COLORS.accent }}>distintos</span>
          </h2>
        </div>

        {/* Two confronting metric panels */}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: '1fr 1fr',
            gap: 48,
            width: '100%',
            maxWidth: 1660,
            marginTop: 18,
          }}
        >
          {/* AFRICA PANEL */}
          <div
            style={{
              padding: '44px 48px',
              borderRadius: 20,
              backgroundColor: COLORS.cardBgActive,
              border: `1.5px solid rgba(255,77,28,0.45)`,
              boxShadow: '0 24px 70px rgba(0,0,0,0.6), 0 0 40px rgba(255,77,28,0.12)',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              gap: 32,
              opacity: leftCard,
              transform: `translate3d(${(1 - leftCard) * -28}px, 0, 0)`,
            }}
          >
            <div
              style={{
                fontFamily: FONT_DISPLAY,
                fontSize: 38,
                fontWeight: 800,
                color: COLORS.ink,
                display: 'flex',
                alignItems: 'center',
                gap: 12,
              }}
            >
              <span
                style={{
                  width: 14,
                  height: 14,
                  borderRadius: '50%',
                  backgroundColor: COLORS.accent,
                  boxShadow: `0 0 14px ${COLORS.accent}`,
                }}
              />
              <span>África</span>
            </div>

            <AnimatedDial
              percent={92}
              color={COLORS.accent}
              label="ORALIDAD Y COMUNIDAD"
              delay={20}
            />

            <div style={{ display: 'flex', flexDirection: 'column', gap: 22, width: '100%' }}>
              <MetricBar label="Transmisión oral" pct={95} color={COLORS.accent} delay={40} />
              <MetricBar label="Ritual colectivo" pct={90} color={COLORS.accent} delay={56} />
            </div>
          </div>

          {/* ASIA PANEL */}
          <div
            style={{
              padding: '44px 48px',
              borderRadius: 20,
              backgroundColor: COLORS.cardBgActiveJade,
              border: `1.5px solid rgba(45,212,191,0.45)`,
              boxShadow: '0 24px 70px rgba(0,0,0,0.6), 0 0 40px rgba(45,212,191,0.12)',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              gap: 32,
              opacity: rightCard,
              transform: `translate3d(${(1 - rightCard) * 28}px, 0, 0)`,
            }}
          >
            <div
              style={{
                fontFamily: FONT_DISPLAY,
                fontSize: 38,
                fontWeight: 800,
                color: COLORS.ink,
                display: 'flex',
                alignItems: 'center',
                gap: 12,
              }}
            >
              <span
                style={{
                  width: 14,
                  height: 14,
                  borderRadius: '50%',
                  backgroundColor: COLORS.accentSecondary,
                  boxShadow: `0 0 14px ${COLORS.accentSecondary}`,
                }}
              />
              <span>Asia</span>
            </div>

            <AnimatedDial
              percent={90}
              color={COLORS.accentSecondary}
              label="TEXTO Y CONTEMPLACIÓN"
              delay={75}
            />

            <div style={{ display: 'flex', flexDirection: 'column', gap: 22, width: '100%' }}>
              <MetricBar
                label="Escrituras sagradas"
                pct={94}
                color={COLORS.accentSecondary}
                delay={95}
              />
              <MetricBar
                label="Práctica meditativa"
                pct={88}
                color={COLORS.accentSecondary}
                delay={112}
              />
            </div>
          </div>
        </div>
      </div>
    </WhipPanWrapper>
  );
};
