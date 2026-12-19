import React from 'react';
import { AbsoluteFill, Easing, interpolate, useCurrentFrame } from 'remotion';
import { COLORS, seeded01 } from '../designTokens';

interface WhipPanWrapperProps {
  id: string;
  durationInFrames: number;
  children: React.ReactNode;
  enableIn?: boolean;
  enableOut?: boolean;
  glowColor?: string;
  glowPosition?: string;
  glowOpacity?: number;
  showParticles?: boolean;
  bgOverride?: string;
}

const DUST_COUNT = 26;

export const WhipPanWrapper: React.FC<WhipPanWrapperProps> = ({
  id,
  durationInFrames,
  children,
  enableIn = true,
  enableOut = true,
  glowColor = COLORS.accent,
  glowPosition = '72% 45%',
  glowOpacity = 0.19,
  showParticles = true,
  bgOverride,
}) => {
  const frame = useCurrentFrame();

  const inFrames = 6;
  const outFrames = 5;

  const enterT = enableIn
    ? interpolate(frame, [0, inFrames], [0, 1], {
        extrapolateLeft: 'clamp',
        extrapolateRight: 'clamp',
        easing: Easing.out(Easing.cubic),
      })
    : 1;

  const exitT = enableOut
    ? interpolate(frame, [durationInFrames - outFrames, durationInFrames - 1], [0, 1], {
        extrapolateLeft: 'clamp',
        extrapolateRight: 'clamp',
        easing: Easing.in(Easing.cubic),
      })
    : 0;

  const translateX = (1 - enterT) * 145 - exitT * 145;
  const scaleX = 1 + (1 - enterT) * 0.045 + exitT * 0.045;
  const blurX = (1 - enterT) * 34 + exitT * 34;
  const filterId = `whip-blur-${id}`;
  const isBlurring = blurX > 0.6;

  return (
    <AbsoluteFill
      style={{
        backgroundColor: bgOverride ?? COLORS.bg,
        overflow: 'hidden',
      }}
    >
      {/* SVG directional horizontal motion-blur filter */}
      {isBlurring && (
        <svg width="0" height="0" style={{ position: 'absolute' }}>
          <defs>
            <filter id={filterId} x="-20%" y="-10%" width="140%" height="120%">
              <feGaussianBlur in="SourceGraphic" stdDeviation={`${blurX.toFixed(1)} 0`} />
            </filter>
          </defs>
        </svg>
      )}

      {/* Atmospheric radial glow — avoids H.264 banding */}
      {!bgOverride && (
        <AbsoluteFill
          style={{
            background: `radial-gradient(ellipse 60% 58% at ${glowPosition}, ${glowColor} 0%, transparent 72%)`,
            opacity: glowOpacity,
            pointerEvents: 'none',
          }}
        />
      )}

      {/* Subtle architectural grid texture */}
      {!bgOverride && (
        <AbsoluteFill
          style={{
            backgroundImage:
              'linear-gradient(rgba(255,255,255,0.022) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,0.022) 1px, transparent 1px)',
            backgroundSize: '96px 96px',
            maskImage: 'radial-gradient(ellipse 80% 75% at 50% 50%, black 20%, transparent 90%)',
            WebkitMaskImage: 'radial-gradient(ellipse 80% 75% at 50% 50%, black 20%, transparent 90%)',
            pointerEvents: 'none',
          }}
        />
      )}

      {/* Deterministic floating ambient dust motes */}
      {showParticles && !bgOverride && (
        <AbsoluteFill style={{ pointerEvents: 'none' }}>
          {Array.from({ length: DUST_COUNT }).map((_, i) => {
            const baseX = seeded01(i * 13 + 7) * 100;
            const baseY = seeded01(i * 29 + 11) * 100;
            const speed = 0.04 + seeded01(i * 41 + 3) * 0.07;
            const size = 2 + seeded01(i * 53 + 17) * 2.5;
            const op = 0.12 + seeded01(i * 71 + 19) * 0.25;
            const driftX = Math.sin(frame * 0.015 + i * 2.1) * 14;
            const y = ((baseY - frame * speed) % 100 + 100) % 100;
            const col = i % 3 === 0 ? glowColor : '#FFFFFF';
            return (
              <div
                key={i}
                style={{
                  position: 'absolute',
                  left: `${baseX}%`,
                  top: `${y}%`,
                  width: size,
                  height: size,
                  borderRadius: '50%',
                  backgroundColor: col,
                  opacity: op,
                  transform: `translate3d(${driftX}px, 0, 0)`,
                }}
              />
            );
          })}
        </AbsoluteFill>
      )}

      {/* Scene content with whip-pan motion blur */}
      <AbsoluteFill
        style={{
          transform: `translate3d(${translateX}px, 0, 0) scaleX(${scaleX})`,
          transformOrigin: 'center center',
          filter: isBlurring ? `url(#${filterId})` : undefined,
        }}
      >
        {children}
      </AbsoluteFill>

      {/* Subtle corner vignette */}
      {!bgOverride && (
        <AbsoluteFill
          style={{
            background:
              'radial-gradient(ellipse 92% 90% at 50% 50%, transparent 55%, rgba(0,0,0,0.52) 100%)',
            pointerEvents: 'none',
          }}
        />
      )}
    </AbsoluteFill>
  );
};
