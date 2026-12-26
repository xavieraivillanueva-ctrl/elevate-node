import React from 'react'
import { User, Users, ShieldCheck } from 'lucide-react'
import { ElevateLogo } from './ElevateLogo'
import { CategoryIcon } from './CategoryIcon'
import type { Business } from '../types'

interface BookingModeSelectorProps {
  business: Business
  locationText: string
  categoryIconKey: string
  primaryCol: string
  accentCol: string
  accentTextCol: string
  onSelectIndividual: () => void
  onSelectGroup: () => void
}

export const BookingModeSelector: React.FC<BookingModeSelectorProps> = ({
  business,
  locationText,
  categoryIconKey,
  primaryCol,
  accentCol,
  accentTextCol,
  onSelectIndividual,
  onSelectGroup,
}) => {
  const thumbUrl = business.logoUrl || business.bannerUrl || business.banners?.[0]?.imageUrl

  return (
    <div className="space-y-6 pt-2">
      <h2 className="text-2xl sm:text-3xl font-bold text-[#0A1628] tracking-tight">
        Seleccionar una opción
      </h2>

      {/* Compact business card */}
      <div className="flex items-center gap-3.5">
        {thumbUrl ? (
          <img
            src={thumbUrl}
            alt={business.name}
            className="w-16 h-16 rounded-2xl object-cover bg-white border border-[#0A1628]/10 shadow-sm shrink-0"
          />
        ) : (
          <div
            className="w-16 h-16 rounded-2xl flex items-center justify-center shadow-sm shrink-0"
            style={{ backgroundColor: primaryCol, color: accentCol }}
          >
            <CategoryIcon iconKey={categoryIconKey} className="w-7 h-7" />
          </div>
        )}
        <div className="min-w-0">
          <p className="text-base font-bold text-[#0A1628] leading-snug truncate">
            {business.name}
          </p>
          {locationText && (
            <p className="text-sm text-[#5C6D85] truncate mt-0.5">{locationText}</p>
          )}
        </div>
      </div>

      {/* Mode cards */}
      <div className="space-y-3.5">
        <button
          type="button"
          onClick={onSelectIndividual}
          className="card-hover w-full rounded-2xl bg-white border border-[#0A1628]/12 hover:border-[#0A1628]/35 px-5 py-5 flex items-center justify-between gap-4 text-left shadow-sm transition active:scale-[0.99] cursor-pointer"
        >
          <div className="min-w-0">
            <p className="text-base font-bold text-[#0A1628]">Reservar una cita</p>
            <p className="text-sm text-[#5C6D85] mt-0.5">Programa tus servicios</p>
          </div>
          <div
            className="w-11 h-11 rounded-2xl flex items-center justify-center shrink-0 bg-[#0A1628]/[0.05] text-[#0A1628]"
          >
            <User className="w-5 h-5" />
          </div>
        </button>

        <button
          type="button"
          onClick={onSelectGroup}
          className="card-hover w-full rounded-2xl bg-white border border-[#0A1628]/12 hover:border-[#0A1628]/35 px-5 py-5 flex items-center justify-between gap-4 text-left shadow-sm transition active:scale-[0.99] cursor-pointer"
        >
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <p className="text-base font-bold text-[#0A1628]">Reservar cita de grupo</p>
              <span
                className="px-2 py-0.5 rounded-full text-[10px] font-bold"
                style={{ backgroundColor: accentCol, color: accentTextCol }}
              >
                2 a 6 personas
              </span>
            </div>
            <p className="text-sm text-[#5C6D85] mt-0.5">Para ti y para otros</p>
          </div>
          <div
            className="w-11 h-11 rounded-2xl flex items-center justify-center shrink-0 bg-[#0A1628]/[0.05] text-[#0A1628]"
          >
            <Users className="w-5 h-5" />
          </div>
        </button>
      </div>

      {/* Trust footer */}
      <div className="pt-8 space-y-4 text-center">
        <div className="flex items-center gap-3 text-[#CBD5E1]">
          <div className="flex-1 h-px bg-[#0A1628]/10" />
          <ShieldCheck className="w-5 h-5 text-[#7D8DA3]" />
          <div className="flex-1 h-px bg-[#0A1628]/10" />
        </div>
        <p className="text-xs text-[#64748B] max-w-xs mx-auto leading-relaxed">
          {business.name} acepta de forma segura reservas online con
        </p>
        <div className="flex justify-center opacity-80">
          <ElevateLogo variant="light" size="sm" showTagline={false} />
        </div>
      </div>
    </div>
  )
}
