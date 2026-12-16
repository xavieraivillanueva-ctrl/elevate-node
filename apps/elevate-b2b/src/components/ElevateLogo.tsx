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
  sm: { iconH: 'h-7',  text: 'text-sm',   sub: 'text-[9px]' },
  md: { iconH: 'h-9',  text: 'text-base', sub: 'text-[10px]' },
  lg: { iconH: 'h-12', text: 'text-xl',   sub: 'text-xs' },
  xl: { iconH: 'h-14', text: 'text-2xl',  sub: 'text-sm' },
}

/**
 * Logotipo Oficial de Elevate Node.
 * Utiliza exclusivamente los activos oficiales PNG sin alterar la gráfica de marca.
 */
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
    return (
      <img
        src="/elevate-node-emblem.png"
        alt="Elevate Node"
        className={`${s.iconH} w-auto object-contain shrink-0 ${className}`}
      />
    )
  }

  if (layout === 'stacked') {
    return (
      <div className={`inline-flex flex-col items-center select-none ${className}`}>
        <img
          src={isDark ? '/elevate-node-logo-white.png' : '/elevate-node-logo.png'}
          alt="Elevate Node"
          className={`${s.iconH} w-auto object-contain shrink-0`}
        />
        {showTagline && tagline && (
          <span className={`font-semibold tracking-[0.16em] uppercase mt-1.5 ${s.sub} text-[#818CF8]`}>
            {tagline}
          </span>
        )}
      </div>
    )
  }

  return (
    <div className={`inline-flex items-center gap-2.5 select-none ${className}`}>
      <img
        src="/elevate-node-emblem.png"
        alt="Elevate Node"
        className={`${s.iconH} w-auto object-contain shrink-0 drop-shadow-sm`}
      />
      <div className="flex flex-col justify-center text-left min-w-0">
        <div className="flex items-baseline gap-1.5 uppercase tracking-[0.08em] leading-none">
          <span className={`font-extrabold ${s.text} ${isDark ? 'text-white' : 'text-[#0A1E3E]'}`}>
            ELEVATE
          </span>
          <span className={`font-normal ${s.text} ${isDark ? 'text-[#CBD7E8]' : 'text-[#283E61]'}`}>
            NODE
          </span>
        </div>
        {showTagline && tagline && (
          <span className={`font-semibold tracking-[0.14em] uppercase leading-tight mt-1 truncate ${s.sub} text-[#818CF8]`}>
            {tagline}
          </span>
        )}
      </div>
    </div>
  )
}
