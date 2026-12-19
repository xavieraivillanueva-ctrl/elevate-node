import React from 'react';
import {
  AbsoluteFill,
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

export const Scene07GhostThesis: React.FC<SceneProps> = ({ durationInFrames }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const imgScale = interpolate(frame, [0, durationInFrames], [1.0, 1.12], {
    extrapolateRight: 'clamp',
  });
  const ghostScale = interpolate(frame, [0, durationInFrames], [0.96, 1.04], {
    extrapolateRight: 'clamp',
  });

  const pillSpring = spring({ frame: frame - 8, fps, config: { damping: 14, stiffness: 150 } });
  const titleSpring = spring({ frame: frame - 16, fps, config: { damping: 16, stiffness: 110 } });
  const subOp = interpolate(frame, [40, 62], [0, 1], { extrapolateRight: 'clamp' });

  return (
    <WhipPanWrapper
      id="s07"
      durationInFrames={durationInFrames}
      enableIn={true}
      enableOut={false}
      glowColor={COLORS.accent}
      glowPosition="50% 50%"
      glowOpacity={0.2}
    >
      {/* Subtle 3D celestial astrolabe backplate */}
      <AbsoluteFill style={{ overflow: 'hidden' }}>
        <Img
          src={staticFile('assets/hero_synthesis_3d.jpg')}
          style={{
            width: '100%',
            height: '100%',
            objectFit: 'cover',
            opacity: 0.3,
            transform: `scale(${imgScale})`,
          }}
        />
        <AbsoluteFill
          style={{
            background:
              'radial-gradient(ellipse 68% 64% at 50% 50%, rgba(8,8,10,0.42) 0%, rgba(8,8,10,0.92) 85%)',
          }}
        />
      </AbsoluteFill>

      {/* Giant low-opacity ghost word above thesis (matches reference VERDAD layout) */}
      <AbsoluteFill
        style={{
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'flex-start',
          paddingTop: 120,
          pointerEvents: 'none',
        }}
      >
        <div
          style={{
            fontFamily: FONT_DISPLAY,
            fontSize: 272,
            fontWeight: 800,
            letterSpacing: '0.07em',
            color: 'rgba(255,255,255,0.065)',
            transform: `scale(${ghostScale})`,
            userSelect: 'none',
          }}
        >
          SAGRADO
        </div>
      </AbsoluteFill>

      {/* Centered thesis lockup */}
      <AbsoluteFill
        style={{
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 30,
          padding: '0 120px',
          textAlign: 'center',
        }}
      >
        <div
          style={{
            fontFamily: FONT_MONO,
            fontSize: 16,
            fontWeight: 700,
            letterSpacing: '0.2em',
            color: '#08080A',
            backgroundColor: COLORS.accent,
            padding: '10px 22px',
            borderRadius: 6,
            boxShadow: `0 0 28px ${COLORS.accent}66`,
            opacity: pillSpring,
            transform: `scale(${0.88 + pillSpring * 0.12})`,
          }}
        >
          LA IDEA CENTRAL
        </div>

        <h1
          style={{
            margin: 0,
            fontFamily: FONT_DISPLAY,
            fontSize: 78,
            fontWeight: 800,
            lineHeight: 1.08,
            letterSpacing: '-0.03em',
            color: COLORS.ink,
            opacity: titleSpring,
            transform: `translate3d(0, ${(1 - titleSpring) * 26}px, 0)`,
          }}
        >
          Distintos rituales.{' '}
          <span style={{ color: COLORS.accent }}>La misma búsqueda.</span>
        </h1>

        <p
          style={{
            margin: 0,
            fontFamily: FONT_DISPLAY,
            fontSize: 29,
            fontWeight: 500,
            color: 'rgba(248,250,252,0.72)',
            maxWidth: 920,
            lineHeight: 1.4,
            opacity: subOp,
            transform: `translate3d(0, ${(1 - subOp) * 14}px, 0)`,
          }}
        >
          África y Asia: dos lenguajes para responder cuál es nuestro lugar en el universo.
        </p>
      </AbsoluteFill>
    </WhipPanWrapper>
  );
};
