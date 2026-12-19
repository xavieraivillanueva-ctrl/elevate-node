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

export const Scene01Hook3D: React.FC<SceneProps> = ({ durationInFrames }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const imgScale = interpolate(frame, [0, durationInFrames], [1.0, 1.095], {
    extrapolateRight: 'clamp',
  });
  const imgX = interpolate(frame, [0, durationInFrames], [0, -28], {
    extrapolateRight: 'clamp',
  });

  const eyebrowOp = interpolate(frame, [4, 18], [0, 1], { extrapolateRight: 'clamp' });
  const titleSpring = spring({
    frame: frame - 8,
    fps,
    config: { damping: 16, stiffness: 110, mass: 0.9 },
  });
  const subOp = interpolate(frame, [26, 46], [0, 1], { extrapolateRight: 'clamp' });
  const subY = interpolate(frame, [26, 46], [18, 0], { extrapolateRight: 'clamp' });

  const badge1 = spring({ frame: frame - 42, fps, config: { damping: 14, stiffness: 130 } });
  const badge2 = spring({ frame: frame - 58, fps, config: { damping: 14, stiffness: 130 } });

  // Secondary focus pulse halfway through narration
  const midStart = Math.floor(durationInFrames * 0.52);
  const portalHighlight = interpolate(frame, [midStart, midStart + 35], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });

  return (
    <WhipPanWrapper
      id="s01"
      durationInFrames={durationInFrames}
      enableIn={false}
      enableOut={true}
      glowColor={COLORS.accent}
      glowPosition="66% 50%"
      glowOpacity={0.18 + portalHighlight * 0.08}
    >
      {/* Full-bleed 3D backplate with continuous dolly-in */}
      <AbsoluteFill style={{ overflow: 'hidden' }}>
        <Img
          src={staticFile('assets/hero_portal_duality_3d.jpg')}
          style={{
            width: '100%',
            height: '100%',
            objectFit: 'cover',
            transform: `translate3d(${imgX}px, 0, 0) scale(${imgScale})`,
          }}
        />
        {/* Crisp left editorial scrim so typography pops effortlessly */}
        <AbsoluteFill
          style={{
            background:
              'linear-gradient(90deg, rgba(8,8,10,0.94) 0%, rgba(8,8,10,0.82) 36%, rgba(8,8,10,0.22) 66%, rgba(8,8,10,0.35) 100%)',
          }}
        />
        {/* Soft top/bottom fades for HUD */}
        <AbsoluteFill
          style={{
            background:
              'linear-gradient(180deg, rgba(8,8,10,0.68) 0%, transparent 16%, transparent 82%, rgba(8,8,10,0.78) 100%)',
          }}
        />
      </AbsoluteFill>

      {/* Left-third editorial hero copy */}
      <div
        style={{
          position: 'absolute',
          left: 88,
          top: 0,
          bottom: 0,
          width: 820,
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'center',
          gap: 26,
        }}
      >
        <div
          style={{
            fontFamily: FONT_MONO,
            fontSize: 18,
            fontWeight: 700,
            letterSpacing: '0.18em',
            color: COLORS.accent,
            textTransform: 'uppercase',
            opacity: eyebrowOp,
            display: 'flex',
            alignItems: 'center',
            gap: 12,
          }}
        >
          <span
            style={{
              width: 28,
              height: 2,
              backgroundColor: COLORS.accent,
              display: 'inline-block',
            }}
          />
          <span>ESTUDIO COMPARADO / DOS CONTINENTES</span>
        </div>

        <h1
          style={{
            margin: 0,
            fontFamily: FONT_DISPLAY,
            fontSize: 88,
            fontWeight: 800,
            lineHeight: 1.03,
            letterSpacing: '-0.03em',
            color: COLORS.ink,
            opacity: titleSpring,
            transform: `translate3d(0, ${(1 - titleSpring) * 32}px, 0)`,
          }}
        >
          Dos caminos hacia{' '}
          <span style={{ color: COLORS.accent }}>lo sagrado</span>
        </h1>

        <p
          style={{
            margin: 0,
            fontFamily: FONT_DISPLAY,
            fontSize: 28,
            fontWeight: 500,
            lineHeight: 1.4,
            color: COLORS.inkMuted,
            maxWidth: 660,
            opacity: subOp,
            transform: `translate3d(0, ${subY}px, 0)`,
          }}
        >
          África y Asia no solo rezan distinto: ven el universo con ojos opuestos.
        </p>

        {/* Minimalist dual badges */}
        <div style={{ display: 'flex', gap: 18, marginTop: 12, flexWrap: 'wrap' }}>
          <div
            style={{
              fontFamily: FONT_MONO,
              fontSize: 15,
              fontWeight: 600,
              letterSpacing: '0.09em',
              color: COLORS.ink,
              padding: '13px 20px',
              borderRadius: 10,
              backgroundColor: 'rgba(17,17,20,0.82)',
              border: `1.5px solid rgba(255,77,28,0.68)`,
              boxShadow: `0 0 24px rgba(255,77,28,0.18)`,
              display: 'flex',
              alignItems: 'center',
              gap: 10,
              opacity: badge1,
              transform: `translate3d(0, ${(1 - badge1) * 18}px, 0) scale(${0.94 + badge1 * 0.06})`,
            }}
          >
            <span
              style={{
                width: 9,
                height: 9,
                borderRadius: '50%',
                backgroundColor: COLORS.accent,
                display: 'inline-block',
              }}
            />
            <span>ÁFRICA · COMUNIDAD Y ANCESTROS</span>
          </div>

          <div
            style={{
              fontFamily: FONT_MONO,
              fontSize: 15,
              fontWeight: 600,
              letterSpacing: '0.09em',
              color: COLORS.ink,
              padding: '13px 20px',
              borderRadius: 10,
              backgroundColor: 'rgba(17,17,20,0.82)',
              border: `1.5px solid rgba(45,212,191,0.68)`,
              boxShadow: `0 0 24px rgba(45,212,191,0.16)`,
              display: 'flex',
              alignItems: 'center',
              gap: 10,
              opacity: badge2,
              transform: `translate3d(0, ${(1 - badge2) * 18}px, 0) scale(${0.94 + badge2 * 0.06})`,
            }}
          >
            <span
              style={{
                width: 9,
                height: 9,
                borderRadius: '50%',
                backgroundColor: COLORS.accentSecondary,
                display: 'inline-block',
              }}
            />
            <span>ASIA · COSMOS Y LIBERACIÓN</span>
          </div>
        </div>
      </div>

      {/* Subtle corner chapter preview badge bottom-right of portal */}
      <div
        style={{
          position: 'absolute',
          right: 88,
          bottom: 102,
          fontFamily: FONT_MONO,
          fontSize: 15,
          letterSpacing: '0.14em',
          color: 'rgba(248,250,252,0.72)',
          textTransform: 'uppercase',
          opacity: portalHighlight,
          transform: `translate3d(0, ${(1 - portalHighlight) * 12}px, 0)`,
          display: 'flex',
          alignItems: 'center',
          gap: 10,
        }}
      >
        <span style={{ color: COLORS.accentSecondary }}>●</span>
        <span>04 BLOQUES · ANÁLISIS VISUAL</span>
      </div>
    </WhipPanWrapper>
  );
};
