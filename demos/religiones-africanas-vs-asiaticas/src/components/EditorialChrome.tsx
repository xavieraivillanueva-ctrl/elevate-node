import React from 'react';
import { AbsoluteFill, useCurrentFrame, useVideoConfig } from 'remotion';
import { COLORS, FONT_MONO } from '../designTokens';

interface EditorialChromeProps {
  topRightTag: string;
  bottomLeftLabel: string;
  inverted?: boolean;
  progressOverride?: number;
}

export const EditorialChrome: React.FC<EditorialChromeProps> = ({
  topRightTag,
  bottomLeftLabel,
  inverted = false,
}) => {
  const frame = useCurrentFrame();
  const { durationInFrames } = useVideoConfig();
  const progress = Math.min(1, Math.max(0, frame / Math.max(1, durationInFrames - 1)));

  const inkColor = inverted ? 'rgba(8,8,10,0.68)' : 'rgba(248,250,252,0.46)';
  const strongColor = inverted ? '#08080A' : 'rgba(248,250,252,0.82)';
  const ruleColor = inverted ? 'rgba(8,8,10,0.16)' : 'rgba(255,255,255,0.08)';
  const barTrack = inverted ? 'rgba(8,8,10,0.22)' : 'rgba(255,255,255,0.08)';
  const barFill = inverted ? '#08080A' : COLORS.accent;

  return (
    <AbsoluteFill style={{ pointerEvents: 'none', zIndex: 50 }}>
      {/* Top micro-bar */}
      <div
        style={{
          position: 'absolute',
          top: 26,
          left: 48,
          right: 48,
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          fontFamily: FONT_MONO,
          fontSize: 13,
          letterSpacing: '0.14em',
          textTransform: 'uppercase',
          color: inkColor,
          paddingBottom: 12,
          borderBottom: `1px solid ${ruleColor}`,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <span style={{ color: strongColor, fontWeight: 700 }}>ELEVATE STUDIO</span>
          <span style={{ opacity: 0.5 }}>·</span>
          <span>RELIGIONES COMPARADAS</span>
          <span style={{ opacity: 0.5 }}>·</span>
          <span>ES</span>
        </div>
        <div style={{ color: inverted ? '#08080A' : 'rgba(248,250,252,0.58)', fontWeight: 600 }}>
          {topRightTag}
        </div>
      </div>

      {/* Bottom micro-bar */}
      <div
        style={{
          position: 'absolute',
          bottom: 24,
          left: 48,
          right: 48,
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          fontFamily: FONT_MONO,
          fontSize: 13,
          letterSpacing: '0.13em',
          textTransform: 'uppercase',
          color: inkColor,
          paddingTop: 12,
          borderTop: `1px solid ${ruleColor}`,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <span
            style={{
              width: 7,
              height: 7,
              borderRadius: '50%',
              backgroundColor: inverted ? '#08080A' : COLORS.accent,
              boxShadow: inverted ? 'none' : `0 0 10px ${COLORS.accent}`,
              display: 'inline-block',
            }}
          />
          <span style={{ color: strongColor, fontWeight: 600 }}>{bottomLeftLabel}</span>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span
            style={{
              display: 'inline-flex',
              width: 18,
              height: 18,
              borderRadius: 4,
              backgroundColor: inverted ? '#08080A' : COLORS.accent,
              color: inverted ? COLORS.accent : '#08080A',
              fontSize: 11,
              fontWeight: 800,
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            E
          </span>
          <span style={{ color: strongColor, fontWeight: 600, letterSpacing: '0.06em', textTransform: 'none' }}>
            @ElevateStudio
          </span>
        </div>
      </div>

      {/* Persistent bottom progress rail */}
      <div
        style={{
          position: 'absolute',
          bottom: 0,
          left: 0,
          right: 0,
          height: 4,
          backgroundColor: barTrack,
        }}
      >
        <div
          style={{
            height: '100%',
            width: `${progress * 100}%`,
            backgroundColor: barFill,
            boxShadow: inverted ? 'none' : `0 0 14px ${COLORS.accent}`,
          }}
        />
      </div>
    </AbsoluteFill>
  );
};
