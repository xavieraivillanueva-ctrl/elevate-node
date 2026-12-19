import React from 'react';
import {
  Easing,
  Img,
  interpolate,
  spring,
  staticFile,
  useCurrentFrame,
  useVideoConfig,
} from 'remotion';
import { COLORS, FONT_DISPLAY, FONT_MONO } from '../designTokens';
import { WhipPanWrapper } from '../components/WhipPanWrapper';

interface SceneProps {
  durationInFrames: number;
}

const PATHS = [
  {
    name: 'Hinduismo',
    sub: 'Dharma y ciclo del karma',
    d: 'M 0 110 C 110 110, 120 260, 260 260',
    len: 360,
  },
  {
    name: 'Budismo',
    sub: 'Nirvana y despertar interior',
    d: 'M 0 260 C 120 260, 130 260, 260 260',
    len: 280,
  },
  {
    name: 'Taoísmo',
    sub: 'Armonía natural con el Tao',
    d: 'M 0 410 C 110 410, 120 260, 260 260',
    len: 360,
  },
];

export const Scene04AsianBezierFlow: React.FC<SceneProps> = ({ durationInFrames }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const headerSpring = spring({ frame: frame - 6, fps, config: { damping: 16, stiffness: 120 } });
  const third = durationInFrames * 0.25;
  const imgScale = interpolate(frame, [0, durationInFrames], [1.0, 1.09], {
    extrapolateRight: 'clamp',
  });

  return (
    <WhipPanWrapper
      id="s04"
      durationInFrames={durationInFrames}
      glowColor={COLORS.accentSecondary}
      glowPosition="70% 56%"
      glowOpacity={0.22}
    >
      <div
        style={{
          width: '100%',
          height: '100%',
          padding: '98px 82px 86px 82px',
          boxSizing: 'border-box',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
        }}
      >
        {/* Header top-left */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div
            style={{
              fontFamily: FONT_MONO,
              fontSize: 16,
              fontWeight: 700,
              letterSpacing: '0.18em',
              color: COLORS.accentSecondary,
              textTransform: 'uppercase',
              opacity: headerSpring,
            }}
          >
            BLOQUE 02 / ASIA · ORDEN CÓSMICO
          </div>
          <h2
            style={{
              margin: 0,
              fontFamily: FONT_DISPLAY,
              fontSize: 66,
              fontWeight: 800,
              lineHeight: 1.05,
              letterSpacing: '-0.03em',
              color: COLORS.ink,
              opacity: headerSpring,
              transform: `translate3d(0, ${(1 - headerSpring) * 20}px, 0)`,
            }}
          >
            Rutas hacia <span style={{ color: COLORS.accentSecondary }}>el despertar</span>
          </h2>
        </div>

        {/* Main 3-part diagram: Pills -> Animated SVG Bezier curves -> 3D Pagoda Glass Panel */}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: '430px 260px 1fr',
            alignItems: 'center',
            height: 520,
            marginTop: 18,
          }}
        >
          {/* Left pills */}
          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'space-between',
              height: 410,
            }}
          >
            {PATHS.map((p, idx) => {
              const startF = Math.round(18 + idx * third);
              const activeP = interpolate(frame, [startF, startF + 24], [0, 1], {
                extrapolateLeft: 'clamp',
                extrapolateRight: 'clamp',
                easing: Easing.out(Easing.cubic),
              });
              const isLit = frame >= startF;

              return (
                <div
                  key={p.name}
                  style={{
                    padding: '22px 26px',
                    borderRadius: 12,
                    backgroundColor: isLit ? COLORS.cardBgActiveJade : COLORS.cardBg,
                    border: isLit
                      ? `1.5px solid ${COLORS.accentSecondary}`
                      : `1px solid ${COLORS.cardBorderSoft}`,
                    boxShadow: isLit
                      ? `0 0 28px rgba(45,212,191,0.18)`
                      : 'none',
                    opacity: 0.34 + activeP * 0.66,
                    transform: `translate3d(${(1 - activeP) * -10}px, 0, 0)`,
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                    <span
                      style={{
                        width: 10,
                        height: 10,
                        borderRadius: '50%',
                        backgroundColor: isLit ? COLORS.accentSecondary : COLORS.inkDim,
                        boxShadow: isLit ? `0 0 12px ${COLORS.accentSecondary}` : 'none',
                        display: 'inline-block',
                      }}
                    />
                    <span
                      style={{
                        fontFamily: FONT_DISPLAY,
                        fontSize: 28,
                        fontWeight: 800,
                        color: COLORS.ink,
                      }}
                    >
                      {p.name}
                    </span>
                  </div>
                  <div
                    style={{
                      fontFamily: FONT_DISPLAY,
                      fontSize: 20,
                      color: COLORS.inkMuted,
                      marginTop: 6,
                      paddingLeft: 22,
                    }}
                  >
                    {p.sub}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Center SVG Bezier connectors */}
          <svg
            width={260}
            height={520}
            viewBox="0 0 260 520"
            style={{ overflow: 'visible' }}
          >
            <defs>
              <filter
                id="jade-glow"
                filterUnits="userSpaceOnUse"
                x="-40"
                y="0"
                width="340"
                height="520"
              >
                <feGaussianBlur stdDeviation="4" result="blur" />
                <feMerge>
                  <feMergeNode in="blur" />
                  <feMergeNode in="SourceGraphic" />
                </feMerge>
              </filter>
            </defs>
            {PATHS.map((p, idx) => {
              const startF = Math.round(24 + idx * third);
              const draw = interpolate(frame, [startF, startF + 34], [0, 1], {
                extrapolateLeft: 'clamp',
                extrapolateRight: 'clamp',
                easing: Easing.out(Easing.cubic),
              });
              const dashOffset = p.len * (1 - draw);
              return (
                <g key={p.name}>
                  {/* Subtle guide track */}
                  <path
                    d={p.d}
                    fill="none"
                    stroke="rgba(255,255,255,0.08)"
                    strokeWidth={2}
                  />
                  {/* Live animated jade stroke */}
                  <path
                    d={p.d}
                    fill="none"
                    stroke={COLORS.accentSecondary}
                    strokeWidth={3.5}
                    strokeLinecap="round"
                    strokeDasharray={p.len}
                    strokeDashoffset={dashOffset}
                    filter="url(#jade-glow)"
                    opacity={draw > 0.01 ? 1 : 0}
                  />
                </g>
              );
            })}
            {/* Convergence node */}
            <circle
              cx={260}
              cy={260}
              r={8}
              fill={COLORS.accentSecondary}
              filter="url(#jade-glow)"
            />
          </svg>

          {/* Right dark glass 3D viewer window */}
          <div
            style={{
              height: 492,
              borderRadius: 18,
              overflow: 'hidden',
              backgroundColor: COLORS.cardBg,
              border: `1.5px solid rgba(45,212,191,0.34)`,
              boxShadow: '0 30px 90px rgba(0,0,0,0.7), 0 0 48px rgba(45,212,191,0.14)',
              display: 'flex',
              flexDirection: 'column',
            }}
          >
            {/* Window header bar */}
            <div
              style={{
                padding: '14px 20px',
                borderBottom: `1px solid ${COLORS.cardBorder}`,
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                fontFamily: FONT_MONO,
                fontSize: 13,
                letterSpacing: '0.12em',
                color: COLORS.inkMuted,
                backgroundColor: 'rgba(255,255,255,0.02)',
              }}
            >
              <div style={{ display: 'flex', gap: 8 }}>
                <span style={{ width: 10, height: 10, borderRadius: '50%', backgroundColor: 'rgba(255,255,255,0.18)' }} />
                <span style={{ width: 10, height: 10, borderRadius: '50%', backgroundColor: 'rgba(255,255,255,0.18)' }} />
                <span style={{ width: 10, height: 10, borderRadius: '50%', backgroundColor: COLORS.accentSecondary }} />
              </div>
              <span style={{ color: COLORS.accentSecondary }}>SÍNTESIS_COSMICA.3D</span>
            </div>

            <div style={{ position: 'relative', flex: 1, overflow: 'hidden' }}>
              <Img
                src={staticFile('assets/hero_asian_3d.jpg')}
                style={{
                  width: '100%',
                  height: '100%',
                  objectFit: 'cover',
                  transform: `scale(${imgScale})`,
                }}
              />
              <div
                style={{
                  position: 'absolute',
                  left: 0,
                  right: 0,
                  bottom: 0,
                  padding: '20px 24px',
                  background: 'linear-gradient(180deg, transparent 0%, rgba(8,8,10,0.92) 100%)',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  fontFamily: FONT_MONO,
                  fontSize: 14,
                  letterSpacing: '0.14em',
                  color: COLORS.ink,
                }}
              >
                <span>DISCIPLINA INTERIOR · TRASCENDENCIA</span>
                <span style={{ color: COLORS.accentSecondary, fontWeight: 700 }}>● ACTIVO</span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </WhipPanWrapper>
  );
};
