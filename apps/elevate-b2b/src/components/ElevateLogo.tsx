import React from 'react'

interface ElevateLogoProps {
  variant?: 'light' | 'dark'
  size?: 'sm' | 'md' | 'lg' | 'xl'
  showTagline?: boolean
  tagline?: string
  className?: string
  layout?: 'horizontal' | 'stacked' | 'emblem-only'
}

const sizes = {
  sm: { iconPx: 26, text: 'text-sm',   sub: 'text-[9px]' },
  md: { iconPx: 34, text: 'text-base', sub: 'text-[10px]' },
  lg: { iconPx: 44, text: 'text-xl',   sub: 'text-[11px]' },
  xl: { iconPx: 54, text: 'text-2xl',  sub: 'text-xs' },
}

const OfficialEmblemSvg: React.FC<{ isDark: boolean; height: number; className?: string }> = ({
  isDark,
  height,
  className = '',
}) => {
  const primaryStroke = isDark ? '#F1F5FB' : '#0A1E3E'
  const goldStroke = '#D8B25A'
  return (
    <svg
      viewBox="0 0 120 90"
      style={{ height, width: 'auto', flexShrink: 0 }}
      className={className}
      fill="none"
      aria-hidden="true"
    >
      {/* Upper rising arch + diagonal stem */}
      <path
        d="M14 78 L46 46 C55 37 68 37 76 46 L94 24"
        stroke={primaryStroke}
        strokeWidth="6.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {/* Central diagonal bridge */}
      <path
        d="M44 74 L58 60 C63 55 71 55 76 48 L96 22"
        stroke={primaryStroke}
        strokeWidth="6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {/* Lower gold rising U-branch */}
      <path
        d="M36 78 L47 67 C56 79 70 79 79 68 L87 58"
        stroke={goldStroke}
        strokeWidth="6.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {/* Upper right node terminal */}
      <circle cx="101" cy="18" r="10.5" fill={primaryStroke} />
      <circle cx="101" cy="18" r="5" fill={goldStroke} />
      {/* Lower right gold ring terminal */}
      <circle cx="92" cy="53" r="8" stroke={goldStroke} strokeWidth="5.5" fill="none" />
    </svg>
  )
}

export const ElevateLogo: React.FC<ElevateLogoProps> = ({
  variant = 'light',
  size = 'md',
  showTagline = false,
  tagline = '',
  className = '',
  layout = 'horizontal',
}) => {
  const s = sizes[size]
  const isDark = variant === 'dark'

  if (layout === 'emblem-only') {
    return <OfficialEmblemSvg isDark={isDark} height={s.iconPx} className={className} />
  }

  if (layout === 'stacked') {
    return (
      <div className={`inline-flex flex-col items-center select-none ${className}`}>
        <OfficialEmblemSvg isDark={isDark} height={Math.round(s.iconPx * 1.35)} />
        <div className="mt-2 flex items-baseline gap-1.5 uppercase tracking-[0.14em] leading-none">
          <span className={`font-extrabold ${s.text} ${isDark ? 'text-white' : 'text-[#0A1E3E]'}`}>
            ELEVATE
          </span>
          <span className={`font-normal ${s.text} ${isDark ? 'text-[#CBD7E8]' : 'text-[#283E61]'}`}>
            NODE
          </span>
        </div>
        {showTagline && tagline && (
          <span className={`font-semibold tracking-[0.16em] uppercase mt-1.5 ${s.sub} text-[#D8B25A]`}>
            {tagline}
          </span>
        )}
      </div>
    )
  }

  return (
    <div className={`inline-flex items-center gap-3 select-none ${className}`}>
      <OfficialEmblemSvg isDark={isDark} height={s.iconPx} />
      <div className="flex flex-col justify-center text-left">
        <div className="flex items-baseline gap-1.5 uppercase tracking-[0.1em] leading-none">
          <span className={`font-extrabold ${s.text} ${isDark ? 'text-white' : 'text-[#0A1E3E]'}`}>
            ELEVATE
          </span>
          <span className={`font-normal ${s.text} ${isDark ? 'text-[#CBD7E8]' : 'text-[#283E61]'}`}>
            NODE
          </span>
        </div>
        {showTagline && tagline && (
          <span className={`font-semibold tracking-[0.14em] uppercase leading-tight mt-1 ${s.sub} text-[#D8B25A]`}>
            {tagline}
          </span>
        )}
      </div>
    </div>
  )
}
