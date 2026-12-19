import React from 'react';
import { Easing, interpolate, spring, useCurrentFrame, useVideoConfig } from 'remotion';
import { COLORS, FONT_DISPLAY, FONT_MONO } from '../designTokens';
import { WhipPanWrapper } from '../components/WhipPanWrapper';

interface SceneProps {
  durationInFrames: number;
}

const NODES = [
  {
    title: 'Naturaleza sagrada',
    sub: 'La tierra como organismo vivo',
    icon: (color: string) => (
      <svg width="52" height="52" viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
        <path d="M11 20A7 7 0 0 1 9.8 6.1C15.5 5 17 4.48 19 2c1 2 2 4.18 2 8 0 5.5-4.78 10-10 10Z" />
        <path d="M2 21c0-3 1.85-5.36 5.08-6C9.5 14.52 12 13 13 12" />
      </svg>
    ),
  },
  {
    title: 'Tiempo cíclico',
    sub: 'Retorno, estaciones y renacimiento',
    icon: (color: string) => (
      <svg width="52" height="52" viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
        <path d="M3 12a9 9 0 0 1 15.5-6.3L21 8" />
        <path d="M21 3v5h-5" />
        <path d="M21 12a9 9 0 0 1-15.5 6.3L3 16" />
        <path d="M8 16H3v5" />
      </svg>
    ),
  },
  {
    title: 'Ética y armonía',
    sub: 'Equilibrio con el todo y el otro',
    icon: (color: string) => (
      <svg width="52" height="52" viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="12" cy="12" r="9" />
        <circle cx="12" cy="12" r="3" />
        <line x1="12" y1="3" x2="12" y2="9" />
        <line x1="12" y1="15" x2="12" y2="21" />
        <line x1="3" y1="12" x2="9" y2="12" />
        <line x1="15" y1="12" x2="21" y2="12" />
      </svg>
    ),
  },
];

export const Scene06ConvergenceNodes: React.FC<SceneProps> = ({ durationInFrames }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const headerSpring = spring({ frame: frame - 6, fps, config: { damping: 16, stiffness: 120 } });
  const t1 = Math.floor(durationInFrames * 0.22);
  const t2 = Math.floor(durationInFrames * 0.48);
  const t3 = Math.floor(durationInFrames * 0.72);
  const triggers = [t1, t2, t3];
  const allLit = frame >= t3 + 22;

  const lineProgress = interpolate(frame, [t1, t3], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: Easing.inOut(Easing.cubic),
  });

  return (
    <WhipPanWrapper
      id="s06"
      durationInFrames={durationInFrames}
      glowColor={allLit ? COLORS.accent : COLORS.accentSecondary}
      glowPosition="50% 56%"
      glowOpacity={0.18}
    >
      <div
        style={{
          width: '100%',
          height: '100%',
          padding: '110px 100px 96px 100px',
          boxSizing: 'border-box',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 92,
        }}
      >
        {/* Header */}
        <div style={{ textAlign: 'center', display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div
            style={{
              fontFamily: FONT_MONO,
              fontSize: 16,
              fontWeight: 700,
              letterSpacing: '0.18em',
              color: COLORS.accent,
              textTransform: 'uppercase',
              opacity: headerSpring,
            }}
          >
            BLOQUE 04 / CONVERGENCIA
          </div>
          <h2
            style={{
              margin: 0,
              fontFamily: FONT_DISPLAY,
              fontSize: 72,
              fontWeight: 800,
              letterSpacing: '-0.03em',
              color: COLORS.ink,
              opacity: headerSpring,
              transform: `translate3d(0, ${(1 - headerSpring) * 18}px, 0)`,
            }}
          >
            Tres verdades <span style={{ color: COLORS.accent }}>en común</span>
          </h2>
        </div>

        {/* Sequential horizontal node flow */}
        <div
          style={{
            position: 'relative',
            width: '100%',
            maxWidth: 1460,
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'flex-start',
          }}
        >
          {/* Base rail between node 1 and node 3 */}
          <div
            style={{
              position: 'absolute',
              top: 64,
              left: 190,
              right: 190,
              height: 4,
              backgroundColor: 'rgba(255,255,255,0.1)',
              zIndex: 0,
            }}
          >
            <div
              style={{
                width: `${lineProgress * 100}%`,
                height: '100%',
                background: `linear-gradient(90deg, ${COLORS.accent} 0%, ${COLORS.accentSecondary} 100%)`,
                boxShadow: `0 0 18px ${COLORS.accent}AA`,
              }}
            />
          </div>

          {NODES.map((node, idx) => {
            const lit = frame >= triggers[idx];
            const pop = spring({
              frame: frame - triggers[idx],
              fps,
              config: { damping: 12, stiffness: 150 },
            });
            const nodeColor =
              idx === 0 ? COLORS.accent : idx === 1 ? '#F59E0B' : COLORS.accentSecondary;

            return (
              <div
                key={node.title}
                style={{
                  width: 380,
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  textAlign: 'center',
                  gap: 24,
                  zIndex: 2,
                  opacity: lit ? 1 : 0.28,
                  transform: `scale(${lit ? 0.96 + pop * 0.04 : 0.94})`,
                }}
              >
                <div
                  style={{
                    width: 128,
                    height: 128,
                    borderRadius: 24,
                    backgroundColor: lit ? '#161414' : COLORS.cardBg,
                    border: lit
                      ? `2px solid ${nodeColor}`
                      : `1.5px solid ${COLORS.cardBorder}`,
                    boxShadow: lit
                      ? `0 0 44px ${nodeColor}55, inset 0 0 24px ${nodeColor}22`
                      : 'none',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  {node.icon(lit ? nodeColor : 'rgba(248,250,252,0.4)')}
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  <div
                    style={{
                      fontFamily: FONT_MONO,
                      fontSize: 15,
                      fontWeight: 700,
                      letterSpacing: '0.16em',
                      color: lit ? nodeColor : COLORS.inkDim,
                    }}
                  >
                    PILAR 0{idx + 1}
                  </div>
                  <div
                    style={{
                      fontFamily: FONT_DISPLAY,
                      fontSize: 36,
                      fontWeight: 800,
                      color: COLORS.ink,
                      letterSpacing: '-0.02em',
                    }}
                  >
                    {node.title}
                  </div>
                  <div
                    style={{
                      fontFamily: FONT_DISPLAY,
                      fontSize: 22,
                      fontWeight: 500,
                      color: COLORS.inkMuted,
                    }}
                  >
                    {node.sub}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </WhipPanWrapper>
  );
};
