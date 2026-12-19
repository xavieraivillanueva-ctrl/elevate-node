import React from 'react';
import {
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

const ITEMS = [
  {
    num: '1',
    title: 'Ancestros vivos',
    desc: 'Vínculo activo entre generaciones presentes y pasadas',
  },
  {
    num: '2',
    title: 'Comunidad y ritmo',
    desc: 'Música, danza y ritual que unen al colectivo',
  },
  {
    num: '3',
    title: 'Espíritus en la naturaleza',
    desc: 'Ríos, bosques y montañas con fuerza espiritual viva',
  },
];

export const Scene03AfricanFocusList: React.FC<SceneProps> = ({ durationInFrames }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const third = durationInFrames / 3;
  // Active card index (0, 1, 2) strictly synced across narration thirds
  const activeIdx =
    frame < third ? 0 : frame < third * 2 ? 1 : 2;

  const imgScale = interpolate(frame, [0, durationInFrames], [1.0, 1.09], {
    extrapolateRight: 'clamp',
  });
  const headerSpring = spring({ frame: frame - 6, fps, config: { damping: 16, stiffness: 120 } });

  return (
    <WhipPanWrapper
      id="s03"
      durationInFrames={durationInFrames}
      glowColor={COLORS.accent}
      glowPosition="26% 58%"
      glowOpacity={0.22}
    >
      <div
        style={{
          width: '100%',
          height: '100%',
          padding: '104px 82px 92px 82px',
          boxSizing: 'border-box',
          display: 'grid',
          gridTemplateColumns: '46% 54%',
          gap: 56,
          alignItems: 'center',
        }}
      >
        {/* LEFT COLUMN: Eyebrow + Headline + 3D African Mask Viewer */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 22 }}>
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
            BLOQUE 01 / ÁFRICA · YORUBA Y ZULÚ
          </div>

          <h2
            style={{
              margin: 0,
              fontFamily: FONT_DISPLAY,
              fontSize: 64,
              fontWeight: 800,
              lineHeight: 1.05,
              letterSpacing: '-0.03em',
              color: COLORS.ink,
              opacity: headerSpring,
              transform: `translate3d(0, ${(1 - headerSpring) * 20}px, 0)`,
            }}
          >
            Tradiciones <span style={{ color: COLORS.accent }}>Africanas</span>
          </h2>

          {/* 3D perspective glass frame */}
          <div
            style={{
              marginTop: 10,
              borderRadius: 18,
              overflow: 'hidden',
              border: '1px solid rgba(255,77,28,0.28)',
              boxShadow: '0 28px 80px rgba(0,0,0,0.68), 0 0 42px rgba(255,77,28,0.12)',
              backgroundColor: COLORS.cardBg,
              transform: 'perspective(1200px) rotateY(4deg)',
              transformOrigin: 'left center',
              position: 'relative',
              height: 460,
            }}
          >
            <Img
              src={staticFile('assets/hero_african_3d.jpg')}
              style={{
                width: '100%',
                height: '100%',
                objectFit: 'cover',
                objectPosition: 'center 25%',
                transform: `scale(${imgScale})`,
              }}
            />
            <div
              style={{
                position: 'absolute',
                left: 0,
                right: 0,
                bottom: 0,
                padding: '16px 22px',
                background: 'linear-gradient(180deg, transparent 0%, rgba(8,8,10,0.92) 100%)',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                fontFamily: FONT_MONO,
                fontSize: 13,
                letterSpacing: '0.14em',
                color: 'rgba(248,250,252,0.78)',
              }}
            >
              <span>LO SAGRADO HABITA AQUÍ Y AHORA</span>
              <span style={{ color: COLORS.accent, fontWeight: 700 }}>● VIVE</span>
            </div>
          </div>
        </div>

        {/* RIGHT COLUMN: Dim-to-Lit Progressive Focus List */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 22, paddingLeft: 10 }}>
          {ITEMS.map((item, idx) => {
            const isActive = idx === activeIdx;
            const localStart = idx * third;
            const focusSpring = spring({
              frame: frame - localStart,
              fps,
              config: { damping: 16, stiffness: 140 },
            });
            const entryOp = spring({
              frame: frame - (10 + idx * 6),
              fps,
              config: { damping: 18, stiffness: 120 },
            });
            const op = (isActive ? 1 : 0.27) * entryOp;
            const translateX = isActive ? interpolate(focusSpring, [0, 1], [-12, 0]) : 0;

            return (
              <div
                key={item.num}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 28,
                  padding: '32px 34px',
                  borderRadius: 14,
                  backgroundColor: isActive ? COLORS.cardBgActive : COLORS.cardBg,
                  border: isActive
                    ? `1.5px solid ${COLORS.accent}`
                    : `1px solid ${COLORS.cardBorderSoft}`,
                  boxShadow: isActive
                    ? '0 0 36px rgba(255,77,28,0.22), inset 0 0 24px rgba(255,77,28,0.06)'
                    : 'none',
                  opacity: op,
                  transform: `translate3d(${translateX}px, 0, 0) scale(${isActive ? 1.02 : 0.99})`,
                }}
              >
                <div
                  style={{
                    fontFamily: FONT_MONO,
                    fontSize: 54,
                    fontWeight: 700,
                    lineHeight: 1,
                    color: isActive ? COLORS.accent : COLORS.inkMuted,
                    minWidth: 46,
                    textAlign: 'center',
                  }}
                >
                  {item.num}
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <div
                    style={{
                      fontFamily: FONT_DISPLAY,
                      fontSize: 34,
                      fontWeight: 800,
                      letterSpacing: '-0.02em',
                      color: COLORS.ink,
                    }}
                  >
                    {item.title}
                  </div>
                  <div
                    style={{
                      fontFamily: FONT_DISPLAY,
                      fontSize: 22,
                      fontWeight: 500,
                      color: isActive ? 'rgba(248,250,252,0.78)' : COLORS.inkMuted,
                      lineHeight: 1.32,
                    }}
                  >
                    {item.desc}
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
