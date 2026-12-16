import React from 'react'
import {
  Scissors, Eye, Sparkles, Leaf, Palette, Stethoscope,
  Smile, Dumbbell, PawPrint, Briefcase, Car, Store,
} from 'lucide-react'
import type { CategoryIconKey } from '../types'

interface CategoryIconProps {
  iconKey?: CategoryIconKey | string
  className?: string
}

export const CategoryIcon: React.FC<CategoryIconProps> = ({ iconKey, className = 'w-4 h-4' }) => {
  switch (iconKey) {
    case 'scissors':
      return <Scissors className={className} />
    case 'eye':
      return <Eye className={className} />
    case 'sparkles':
      return <Sparkles className={className} />
    case 'leaf':
      return <Leaf className={className} />
    case 'palette':
      return <Palette className={className} />
    case 'stethoscope':
      return <Stethoscope className={className} />
    case 'smile':
      return <Smile className={className} />
    case 'dumbbell':
      return <Dumbbell className={className} />
    case 'paw':
      return <PawPrint className={className} />
    case 'briefcase':
      return <Briefcase className={className} />
    case 'car':
      return <Car className={className} />
    default:
      return <Store className={className} />
  }
}
