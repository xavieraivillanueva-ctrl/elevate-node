import React from 'react';
import { AbsoluteFill, interpolate, spring, useCurrentFrame, useVideoConfig } from 'remotion';
import { COLORS, FONT_DISPLAY, FONT_MONO } from '../designTokens';
import { WhipPanWrapper } from '../components/WhipPanWrapper';

interface SceneProps {
  durationInFrames: number;
}

const ROWS = [0, 1, 2, 3, 4];
const PHRASE = 'COSMOVISIÓN + COSMOVISIÓN + COSMOVISIÓN + COSMOVISIÓN + ';

export const Scene02ChapterMarquee: React.FC<SceneProps> = ({ durationInFrames }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const pop = spring({
    frame: frame - 3,
    fps,
    config: { damping: 14, stiffness: 150, mass: 0.7 },
  });

  const subOp = interpolate(frame, [16, 30], [0, 1], { extrapolateRight: 'clamp' });

  return (
    <WhipPanWrapper
      id="s02"
      durationInFrames={durationInFrames}
      enableIn={true}
      enableOut={true}
      bgOverride={COLORS.accentSolid}
      showParticles={false}
    >
      {/* Subtle radial depth inside orange divider */}
      <AbsoluteFill
        style={{
          background:
            'radial-gradient(ellipse 68% 65% at 50% 50%, rgba(255,140,80,0.32) 0%, rgba(204,48,10,0.22) 100%)',
        }}
      />

      {/* Full-bleed alternating kinetic marquee background */}
      <AbsoluteFill
        style={{
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          padding: '68px 0',
          overflow: 'hidden',
        }}
      >
        {ROWS.map((rowIdx) => {
          const dir = rowIdx % 2 === 0 ? -1 : 1;
          const baseOffset = rowIdx % 2 === 0 ? 0 : -460;
          const x = baseOffset + dir * frame * (2.4 + rowIdx * 0.28);
          return (
            <div
              key={rowIdx}
              style={{
                whiteSpace: 'nowrap',
                fontFamily: FONT_DISPLAY,
                fontSize: 122,
                fontWeight: 800,
                letterSpacing: '0.04em',
                lineHeight: 0.92,
                color: 'rgba(8,8,10,0.12)',
                transform: `translate3d(${x}px, 0, 0)`,
              }}
            >
              {PHRASE}
              {PHRASE}
            </div>
          );
        })}
      </AbsoluteFill>

      {/* Center hero chapter stamp */}
      <AbsoluteFill
        style={{
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 14,
        }}
      >
        <div
          style={{
            fontFamily: FONT_MONO,
            fontSize: 20,
            fontWeight: 700,
            letterSpacing: '0.26em',
            color: '#08080A',
            padding: '7px 18px',
            borderRadius: 6,
            border: '2px solid rgba(8,8,10,0.32)',
            opacity: pop,
          }}
        >
          01 / 04
        </div>

        <div
          style={{
            fontFamily: FONT_DISPLAY,
            fontSize: 174,
            fontWeight: 800,
            lineHeight: 0.96,
            letterSpacing: '-0.04em',
            color: '#08080A',
            transform: `scale(${0.86 + pop * 0.14})`,
            opacity: pop,
          }}
        >
          ORIGEN
        </div>

        <div
          style={{
            fontFamily: FONT_MONO,
            fontSize: 22,
            fontWeight: 700,
            letterSpacing: '0.22em',
            color: 'rgba(8,8,10,0.84)',
            textTransform: 'uppercase',
            opacity: subOp,
            transform: `translate3d(0, ${(1 - subOp) * 14}px, 0)`,
          }}
        >
          PRESENCIA DE LO DIVINO
        </div>
      </AbsoluteFill>
    </WhipPanWrapper>
  );
};
