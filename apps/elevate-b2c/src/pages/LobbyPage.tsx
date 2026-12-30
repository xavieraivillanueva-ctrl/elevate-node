import React, { useState, useMemo, useRef, useEffect } from 'react'
import { ElevateLogo } from '../components/ElevateLogo'
import { CategoryIcon } from '../components/CategoryIcon'
import { Search, MapPin, Star, Clock, ChevronRight, Store, X } from 'lucide-react'
import { CATEGORIES } from '../data/businesses'
import { useLiveBusinesses } from '../hooks/useLiveBusinesses'
import type { VerticalKey } from '../types'

interface LobbyPageProps {
  onSelectBusiness: (id: string) => void
}

function formatLocation(address?: string, city?: string): string {
  const addr = (address || '').trim()
  const c = (city || '').trim()
  if (!c) return addr
  if (addr.toLowerCase().includes(c.toLowerCase())) return addr
  return `${addr} · ${c}`
}

export const LobbyPage: React.FC<LobbyPageProps> = ({ onSelectBusiness }) => {
  const [activeCategory, setActiveCategory] = useState<VerticalKey | 'all'>('all')
  const [search, setSearch] = useState('')
  const [searchOpen, setSearchOpen] = useState(false)
  const searchBoxRef = useRef<HTMLDivElement>(null)
  const { businesses, loading } = useLiveBusinesses()

  useEffect(() => {
    const onOutside = (e: MouseEvent) => {
      if (searchBoxRef.current && !searchBoxRef.current.contains(e.target as Node)) {
        setSearchOpen(false)
      }
    }
    document.addEventListener('mousedown', onOutside)
    return () => document.removeEventListener('mousedown', onOutside)
  }, [])

  const visibleCategories = useMemo(() => {
    const present = new Set(businesses.map(b => b.verticalKey || b.category))
    return CATEGORIES.filter(c => present.has(c.id) || present.has(c.dbCategory))
  }, [businesses])

  const filtered = businesses.filter(b => {
    const bizVertical = (b.verticalKey || b.category) as VerticalKey
    const matchCat =
      activeCategory === 'all' ||
      bizVertical === activeCategory ||
      b.category === activeCategory
    const q = search.trim().toLowerCase()
    const matchSearch =
      !q ||
      b.name.toLowerCase().includes(q) ||
      (b.address || '').toLowerCase().includes(q) ||
      (b.city || '').toLowerCase().includes(q) ||
      (b.services || []).some(s =>
        (s.name || '').toLowerCase().includes(q) ||
        (s.category || '').toLowerCase().includes(q)
      )
    return matchCat && matchSearch
  })

  const suggestions = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return []
    return businesses
      .map(b => {
        const matchedService = (b.services || []).find(
          s => (s.name || '').toLowerCase().includes(q) || (s.category || '').toLowerCase().includes(q)
        )
        const nameHit = b.name.toLowerCase().includes(q)
        const locHit = (b.address || '').toLowerCase().includes(q) || (b.city || '').toLowerCase().includes(q)
        if (!nameHit && !locHit && !matchedService) return null
        return { biz: b, matchedService: !nameHit ? matchedService?.name : undefined }
      })
      .filter((x): x is { biz: typeof businesses[number]; matchedService: string | undefined } => Boolean(x))
      .slice(0, 6)
  }, [businesses, search])

  return (
    <div className="min-h-screen pearl-bg flex flex-col">
      {/* Header Glass */}
      <header className="glass-header-light px-5 pt-5 pb-4 sticky top-0 z-30">
        <div className="max-w-5xl mx-auto">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <ElevateLogo variant="light" size="md" showTagline tagline="RESERVA EN TUS NEGOCIOS FAVORITOS" />

            <div ref={searchBoxRef} className="relative w-full sm:max-w-xs">
              <div className="flex items-center gap-2.5 glass-input-light rounded-2xl px-4 py-2.5 w-full">
                <Search className="w-4 h-4 text-[#5C6D85] shrink-0" />
                <input
                  type="text"
                  placeholder="Buscar negocio, servicio o zona..."
                  value={search}
                  onFocus={() => setSearchOpen(true)}
                  onChange={e => {
                    setSearch(e.target.value)
                    setSearchOpen(true)
                  }}
                  className="bg-transparent text-sm text-[#0A1628] outline-none w-full placeholder:text-[#8E9DB3]"
                />
                {search && (
                  <button
                    type="button"
                    onClick={() => setSearch('')}
                    className="text-[#8E9DB3] hover:text-[#0A1628] cursor-pointer shrink-0"
                    aria-label="Limpiar búsqueda"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              {searchOpen && search.trim().length > 0 && (
                <div className="absolute left-0 right-0 mt-2 bg-white/95 backdrop-blur-xl border border-[#0A1628]/12 rounded-2xl shadow-2xl overflow-hidden z-50">
                  {suggestions.length === 0 ? (
                    <div className="px-4 py-3 text-xs text-[#5C6D85]">
                      Sin coincidencias para "{search.trim()}"
                    </div>
                  ) : (
                    <div className="divide-y divide-[#0A1628]/[0.06] max-h-72 overflow-y-auto">
                      {suggestions.map(({ biz, matchedService }) => {
                        const cat = CATEGORIES.find(c => c.id === (biz.verticalKey || biz.category) || c.dbCategory === biz.category)
                        return (
                          <button
                            key={biz.id}
                            type="button"
                            onClick={() => {
                              setSearchOpen(false)
                              onSelectBusiness(biz.slug || biz.id)
                            }}
                            className="w-full px-3.5 py-2.5 text-left hover:bg-[#0A1628]/[0.04] flex items-center gap-3 transition cursor-pointer"
                          >
                            <div className="w-9 h-9 rounded-xl bg-[#0A1628]/[0.06] overflow-hidden flex items-center justify-center shrink-0">
                              {biz.logoUrl ? (
                                <img src={biz.logoUrl} alt={biz.name} className="w-full h-full object-cover" />
                              ) : (
                                <CategoryIcon iconKey={cat?.iconKey || 'store'} className="w-4 h-4 text-[#0A1628]" />
                              )}
                            </div>
                            <div className="min-w-0 flex-1">
                              <p className="text-xs font-bold text-[#0A1628] truncate">{biz.name}</p>
                              <p className="text-[10px] text-[#5C6D85] truncate">
                                {formatLocation(biz.address, biz.city)}
                              </p>
                              {matchedService && (
                                <span className="inline-block mt-0.5 text-[9px] font-semibold px-1.5 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200">
                                  Servicio: {matchedService}
                                </span>
                              )}
                            </div>
                            <ChevronRight className="w-3.5 h-3.5 text-[#8E9DB3] shrink-0" />
                          </button>
                        )
                      })}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-5xl mx-auto w-full px-5 py-6 space-y-6 pb-28">
        {/* Categorías */}
        {visibleCategories.length > 0 && (
          <section>
            <h2 className="text-xs font-bold text-[#132238] uppercase tracking-wider mb-3">
              Explorar por categoría
            </h2>

            <div className="flex gap-2 overflow-x-auto pb-2 scrollbar-none snap-x">
              <button
                onClick={() => setActiveCategory('all')}
                className={`snap-start shrink-0 flex items-center gap-2 px-4 py-2.5 rounded-2xl border text-xs font-semibold transition whitespace-nowrap cursor-pointer ${
                  activeCategory === 'all'
                    ? 'bg-[#0A1628] text-[#F4D584] border-[#0A1628] shadow-md'
                    : 'glass-card-light text-[#132238] hover:border-[#0A1628]/25'
                }`}
              >
                <Store className="w-3.5 h-3.5" />
                <span>Todos</span>
              </button>

              {visibleCategories.map(cat => (
                <button
                  key={cat.id}
                  onClick={() => setActiveCategory(cat.id)}
                  className={`snap-start shrink-0 flex items-center gap-2 px-4 py-2.5 rounded-2xl border text-xs font-semibold transition whitespace-nowrap cursor-pointer ${
                    activeCategory === cat.id
                      ? 'bg-[#0A1628] text-[#F4D584] border-[#0A1628] shadow-md'
                      : 'glass-card-light text-[#132238] hover:border-[#0A1628]/25'
                  }`}
                >
                  <CategoryIcon iconKey={cat.iconKey} className="w-3.5 h-3.5" />
                  <span>{cat.label}</span>
                </button>
              ))}
            </div>
          </section>
        )}

        {/* Lista de negocios */}
        <section>
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-xs font-bold text-[#132238] uppercase tracking-wider">
              {activeCategory === 'all'
                ? 'Negocios disponibles'
                : CATEGORIES.find(c => c.id === activeCategory)?.label}
            </h2>
            <span className="text-xs text-[#5C6D85] font-medium tabular-nums">
              {filtered.length} {filtered.length === 1 ? 'negocio' : 'negocios'}
            </span>
          </div>

          {loading ? (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
              {[0, 1].map(i => (
                <div key={i} className="glass-card-light rounded-2xl p-4 flex items-center gap-4">
                  <div className="fx-skeleton-light w-16 h-16 rounded-2xl shrink-0" />
                  <div className="flex-1 space-y-2.5">
                    <div className="fx-skeleton-light h-4 rounded-lg w-2/3" />
                    <div className="fx-skeleton-light h-3 rounded-lg w-4/5" />
                    <div className="fx-skeleton-light h-3 rounded-lg w-1/2" />
                  </div>
                </div>
              ))}
            </div>
          ) : filtered.length === 0 ? (
            <div className="glass-card-light rounded-3xl text-center py-12 px-6 text-[#5C6D85]">
              <Search className="w-8 h-8 text-[#9AB0CA] mx-auto mb-2" />
              <p className="text-sm font-bold text-[#0A1628]">Sin resultados</p>
              <p className="text-xs mt-1">Prueba buscando con otro nombre o categoría</p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
              {filtered.map(biz => {
                const cat = CATEGORIES.find(c => c.id === (biz.verticalKey || biz.category) || c.dbCategory === biz.category)
                const locationText = formatLocation(biz.address, biz.city)
                return (
                  <button
                    key={biz.id}
                    onClick={() => onSelectBusiness(biz.slug || biz.id)}
                    className="card-hover glass-card-light w-full rounded-2xl p-4 text-left flex items-center gap-4 cursor-pointer"
                  >
                    <div
                      className="w-16 h-16 rounded-2xl flex items-center justify-center shrink-0 overflow-hidden shadow-inner"
                      style={{
                        background: `linear-gradient(135deg, ${biz.primaryColor}14, ${biz.accentColor}26)`,
                        border: `1px solid ${biz.primaryColor}20`,
                      }}
                    >
                      {biz.logoUrl ? (
                        <img src={biz.logoUrl} alt={biz.name} className="w-full h-full object-cover" />
                      ) : biz.bannerUrl && biz.bannerMediaType !== 'video' ? (
                        <img src={biz.bannerUrl} alt={biz.name} className="w-full h-full object-cover" />
                      ) : (
                        <CategoryIcon iconKey={cat?.iconKey || 'store'} className="w-6 h-6 text-[#0A1628]" />
                      )}
                    </div>

                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 mb-0.5">
                        <h3 className="text-sm font-bold text-[#0A1628] truncate">{biz.name}</h3>
                        {biz.isOpen && (
                          <span className="shrink-0 inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
                            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                            Abierto
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-1 text-[11px] text-[#5C6D85] mb-1.5">
                        <MapPin className="w-3 h-3 shrink-0 text-[#C89624]" />
                        <span className="truncate">{locationText}</span>
                      </div>

                      <div className="flex items-center gap-3 text-[11px]">
                        {biz.reviewCount > 0 && biz.rating > 0 ? (
                          <span className="flex items-center gap-1 font-bold text-[#9E7312] tabular-nums">
                            <Star className="w-3 h-3 fill-[#D8B25A] text-[#D8B25A]" />
                            {biz.rating.toFixed(1).replace('.', ',')} · {Math.round((Math.min(5, Math.max(0, biz.rating)) / 5) * 100)}%{' '}
                            <span className="text-[#7D8DA3] font-normal">({biz.reviewCount})</span>
                          </span>
                        ) : (
                          <span className="text-[10px] font-semibold text-[#5C6D85] bg-[#0A1628]/[0.05] px-2 py-0.5 rounded-full">
                            {cat?.label || 'Negocio'}
                          </span>
                        )}

                        <span className="flex items-center gap-1 text-[#5C6D85] truncate">
                          <Clock className="w-3 h-3 shrink-0" />
                          <span className="truncate">{biz.schedule.replace('Abierto Hoy: ', '')}</span>
                        </span>
                      </div>
                    </div>

                    <ChevronRight className="w-4 h-4 text-[#8E9DB3] shrink-0" />
                  </button>
                )
              })}
            </div>
          )}
        </section>

        <div className="text-center pt-4 border-t border-[#0A1628]/8">
          <p className="text-[11px] text-[#7D8DA3]">
            Elevate Node
          </p>
        </div>
      </main>
    </div>
  )
}
