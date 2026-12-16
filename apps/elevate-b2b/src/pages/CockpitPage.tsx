import React, { useState, useEffect, useRef, Suspense, lazy } from 'react'
import { ElevateLogo } from '../components/ElevateLogo'
import {
  TrendingUp, AlertTriangle, Zap, Power, BarChart2, Users, ShoppingCart, Settings,
  LogOut, Bell, DollarSign, Clock, ChevronRight, Check, Save, Loader2, Smartphone,
  Pencil, Upload, Scissors, Plus, Globe, PauseCircle, Rocket, Camera, Sparkles, X,
  Store, Palette, Image, MousePointerClick, Calendar, Copy, Crown, UserCheck, Menu, User, Landmark
} from 'lucide-react'
import { CATEGORY_PRESETS } from '../data/categoryPresets'
import { useRealtimeStaff } from '../hooks/useRealtimeStaff'
import { useBusinessConfig, PromoBanner } from '../hooks/useBusinessConfig'
import { useManageStaff } from '../hooks/useManageStaff'
import { useManageServices } from '../hooks/useManageServices'
import { useStorageUpload } from '../hooks/useStorageUpload'
import { useBusinessAnalytics } from '../hooks/useBusinessAnalytics'
import { useManageInventory } from '../hooks/useManageInventory'
import { useManageClients, isClientDueForRetouch } from '../hooks/useManageClients'
import { DEFAULT_WORKING_HOURS, type DayKey, type DepositType, type MediaType, type ServiceKind, type WorkingHours } from '../types'

const AppPreviewModal = lazy(() => import('../components/AppPreviewModal').then(m => ({ default: m.AppPreviewModal })))
const AgendaSection = lazy(() => import('../components/AgendaSection').then(m => ({ default: m.AgendaSection })))
const InventorySection = lazy(() => import('../components/InventorySection').then(m => ({ default: m.InventorySection })))
const ClientsSection = lazy(() => import('../components/ClientsSection').then(m => ({ default: m.ClientsSection })))
const PromotionsSection = lazy(() => import('../components/PromotionsSection').then(m => ({ default: m.PromotionsSection })))
const PartnerProfileSection = lazy(() => import('../components/PartnerProfileSection').then(m => ({ default: m.PartnerProfileSection })))
const B2BNotificationCenter = lazy(() => import('../components/B2BNotificationCenter').then(m => ({ default: m.B2BNotificationCenter })))

type Section = 'cockpit' | 'agenda' | 'clientas' | 'escaparate' | 'servicios' | 'staff' | 'contabilidad' | 'inventario' | 'perfil' | 'ajustes'

const DAY_LABELS: { key: DayKey; label: string }[] = [
  { key: 'mon', label: 'Lunes' },
  { key: 'tue', label: 'Martes' },
  { key: 'wed', label: 'Miércoles' },
  { key: 'thu', label: 'Jueves' },
  { key: 'fri', label: 'Viernes' },
  { key: 'sat', label: 'Sábado' },
  { key: 'sun', label: 'Domingo' },
]

const statusConfig = {
  disponible: { label: 'Disponible', cellClass: 'cell-libre', color: '#00D4AA' },
  ocupado:    { label: 'En Cita',    cellClass: 'cell-servicio', color: '#EF5350' },
  descanso:   { label: 'Descanso',   cellClass: 'cell-descanso', color: '#F59E0B' },
}

const stateCell = {
  libre:       'cell-libre',
  en_servicio: 'cell-servicio',
  descanso:    'cell-descanso',
}

const stateLabel = {
  libre:       'Libre',
  en_servicio: 'En Servicio',
  descanso:    'Descanso',
}

interface CockpitProps {
  partnerName: string
  partnerBusiness?: string
  partnerType?: string
  onLogout: () => void
  initialSection?: Section
  isDemoMode?: boolean
}

export const CockpitPage: React.FC<CockpitProps> = ({
  partnerName,
  partnerBusiness,
  partnerType,
  onLogout,
  initialSection = 'cockpit',
  isDemoMode = false,
}) => {
  const [section, setSection] = useState<Section>(initialSection)
  const [mobileMoreOpen, setMobileMoreOpen] = useState(false)
  const [selectedClientPhone, setSelectedClientPhone] = useState<string | null>(null)
  const [showPreviewModal, setShowPreviewModal] = useState(false)
  const [notifOpen, setNotifOpen] = useState(false)
  const [notifUnread, setNotifUnread] = useState(0)

  // 1. Motor Multi-tenant y Configuración del Negocio con Fallback Inmediato de Onboarding
  const {
    business,
    saving: savingConfig,
    error: configError,
    toggleBusinessOpen,
    updateBusinessProfile,
    updateWorkingHours,
    toggleAllowPayAtVenue,
    updateBookingPolicies,
    updateClabePayout,
    updateBankAndSpeiDetails,
    updateBookingRules,
    updateBannerUrl,
    updateStorefrontConfig,
  } = useBusinessConfig(undefined, partnerBusiness ? {
    name: partnerBusiness,
    type: partnerType || 'barberia',
  } : undefined)
  const isBusinessOpen = business ? business.isOpen : false

  // Preset dinámico por giro de negocio (Multimodalidad)
  const currentCategoryKey = (business?.type || 'barberia').toLowerCase()
  const categoryPreset = CATEGORY_PRESETS[currentCategoryKey] || CATEGORY_PRESETS['barberia']

  // 1.1 Estado del Escaparate B2C (Storefront Studio)
  const [storefrontPrimaryColor, setStorefrontPrimaryColor] = useState(business?.primaryColor || categoryPreset.primaryColor)
  const [storefrontAccentColor, setStorefrontAccentColor]   = useState(business?.accentColor || categoryPreset.accentColor)
  const [storefrontCtaText, setStorefrontCtaText]           = useState(business?.ctaText || categoryPreset.defaultCtaText)
  const [storefrontLogoUrl, setStorefrontLogoUrl]           = useState(business?.logoUrl || '')
  const [storefrontBanners, setStorefrontBanners]           = useState<PromoBanner[]>(business?.promoBanners && business.promoBanners.length > 0 ? business.promoBanners : categoryPreset.defaultBanners.map((b, i) => ({ id: `b-${i}`, ...b })))
  const [storefrontSaved, setStorefrontSaved]               = useState(false)
  
  // Nuevo banner modal o inputs
  const [showAddBanner, setShowAddBanner]                   = useState(false)
  const [newBannerTitle, setNewBannerTitle]                 = useState('')
  const [newBannerSubtitle, setNewBannerSubtitle]           = useState('')
  const [newBannerTag, setNewBannerTag]                     = useState('')
  const [newBannerPrice, setNewBannerPrice]                 = useState('')
  const [newBannerMediaUrl, setNewBannerMediaUrl]           = useState('')
  const [newBannerMediaType, setNewBannerMediaType]         = useState<MediaType>('image')
  const newBannerFileRef = useRef<HTMLInputElement>(null)

  // 2. Motor de Staff en Vivo (Base de Datos + Mutaciones)
  const {
    staff: dbStaff,
    toggleStaffStatus,
    updateStaffAvatar,
    addStaffMember,
    saving: savingStaff,
  } = useManageStaff(business?.id)
  
  // 3. Motor de Servicios (Base de Datos + Mutaciones)
  const {
    services: dbServices,
    updateServicePrice,
    updateServiceOptions,
    toggleServiceActive,
    createService,
    saving: savingServices,
  } = useManageServices(business?.id)

  // 4. Hook para Subida de Multimedia WebP/Video a Supabase Storage (elevate-media <= 20 MB)
  const { uploadMedia, uploadRichMedia, uploading: uploadingMedia, error: uploadError } = useStorageUpload()

  // 5. Realtime staff para alertas en vivo + Analítica real + Inventario real + CRM real (C1.2 cero mocks)
  const { liveCount } = useRealtimeStaff([], business?.id)
  const { analytics, loading: loadingAnalytics } = useBusinessAnalytics(business?.id, 30)
  const {
    items: inventoryItems,
    loading: loadingInventory,
    saving: savingInventory,
    error: inventoryError,
    createItem: createInventoryItem,
    updateItem: updateInventoryItem,
    adjustStock,
    deleteItem: deleteInventoryItem,
  } = useManageInventory(business?.id)
  const {
    clients,
    loading: loadingClients,
    saving: savingClients,
    error: clientsError,
    upsertClient,
    updateClientNotes,
    fetchClientHistory,
  } = useManageClients(business?.id)

  const retouchDueCount = clients.filter(isClientDueForRetouch).length

  // 6. Formulario de Ajustes del Negocio, Operación y Políticas (C1.1 + C1.2)
  const [editName, setEditName]               = useState('')
  const [editAddress, setEditAddress]         = useState('')
  const [editSubtitle, setEditSubtitle]       = useState('')
  const [editWhatsapp, setEditWhatsapp]       = useState('')
  const [editWorkingHours, setEditWorkingHours] = useState<WorkingHours>(DEFAULT_WORKING_HOURS)
  const [editDepositType, setEditDepositType] = useState<DepositType>('none')
  const [editDepositValue, setEditDepositValue] = useState('0')
  const [editCancelHours, setEditCancelHours] = useState('12')
  const [policiesSaved, setPoliciesSaved]     = useState(false)
  const [hoursSaved, setHoursSaved]           = useState(false)
  const [profileSaved, setProfileSaved]       = useState(false)
  const [copiedAgendaLink, setCopiedAgendaLink] = useState(false)

  // 7. Edición explícita de Finanzas / CLABE
  const [editingClabe, setEditingClabe] = useState(false)
  const [clabeInput, setClabeInput]     = useState('')
  const [clabeSaved, setClabeSaved]     = useState(false)

  // 8. Edición de Precios de Servicios
  const [editingPriceId, setEditingPriceId] = useState<string | null>(null)
  const [tempPrice, setTempPrice]           = useState<number>(0)
  const [showAddService, setShowAddService] = useState(false)
  const [newSvcName, setNewSvcName]         = useState('')
  const [newSvcPrice, setNewSvcPrice]       = useState('')
  const [newSvcCategory, setNewSvcCategory] = useState(currentCategoryKey === 'spa' ? 'Masajes' : currentCategoryKey === 'nails' ? 'Uñas' : 'Corte')
  const [newSvcDuration, setNewSvcDuration] = useState('45')
  const [newSvcBuffer, setNewSvcBuffer]     = useState('10')
  const [newSvcVip, setNewSvcVip]           = useState(false)
  const [newSvcKind, setNewSvcKind]         = useState<ServiceKind>('base')
  const [newSvcParentId, setNewSvcParentId] = useState('')
  const [newSvcRenewalDays, setNewSvcRenewalDays] = useState('90')
  const [newSvcMediaUrl, setNewSvcMediaUrl] = useState('')
  const [newSvcMediaType, setNewSvcMediaType] = useState<MediaType>('image')
  const svcNewFileRef = useRef<HTMLInputElement>(null)
  const svcCardFileRefs = useRef<{ [key: string]: HTMLInputElement | null }>({})

  // 9. Edición / Añadir Staff
  const [showAddStaff, setShowAddStaff]     = useState(false)
  const [newStaffName, setNewStaffName]     = useState('')
  const [newStaffRole, setNewStaffRole]     = useState(currentCategoryKey === 'spa' ? 'Terapeuta' : currentCategoryKey === 'nails' ? 'Nail Artist' : 'Master Barber')
  const [newStaffAvatar, setNewStaffAvatar] = useState('')

  // 10. Referencias para subir archivos
  const bannerFileRef = useRef<HTMLInputElement>(null)
  const logoFileRef = useRef<HTMLInputElement>(null)
  const avatarFileRefs = useRef<{ [key: string]: HTMLInputElement | null }>({})
  const [bannerSuccess, setBannerSuccess] = useState(false)
  const [logoSuccess, setLogoSuccess] = useState(false)

  useEffect(() => {
    if (business) {
      setEditName(business.name || 'Mi Negocio')
      setEditAddress(business.address || '')
      setEditSubtitle(business.subtitle || '')
      setEditWhatsapp(business.whatsappPhone || '')
      setEditWorkingHours(business.workingHours || DEFAULT_WORKING_HOURS)
      setEditDepositType(business.depositType || 'none')
      setEditDepositValue(String(business.depositValue ?? 0))
      setEditCancelHours(String(business.cancellationWindowHours ?? 12))
      setClabeInput(business.clabePayout || '')

      if (business.primaryColor) setStorefrontPrimaryColor(business.primaryColor)
      else setStorefrontPrimaryColor(categoryPreset.primaryColor)

      if (business.accentColor) setStorefrontAccentColor(business.accentColor)
      else setStorefrontAccentColor(categoryPreset.accentColor)

      if (business.ctaText) setStorefrontCtaText(business.ctaText)
      else setStorefrontCtaText(categoryPreset.defaultCtaText)

      if (business.logoUrl) setStorefrontLogoUrl(business.logoUrl)
      if (business.promoBanners && business.promoBanners.length > 0) {
        setStorefrontBanners(business.promoBanners)
      } else {
        setStorefrontBanners(categoryPreset.defaultBanners.map((b, i) => ({ id: `b-${i}`, ...b })))
      }
    }
  }, [business, currentCategoryKey])

  const handleSaveStorefront = async () => {
    const ok = await updateStorefrontConfig({
      primaryColor: storefrontPrimaryColor,
      accentColor: storefrontAccentColor,
      ctaText: storefrontCtaText,
      logoUrl: storefrontLogoUrl,
      promoBanners: storefrontBanners,
    })
    if (ok) {
      setStorefrontSaved(true)
      setTimeout(() => setStorefrontSaved(false), 3000)
    }
  }

  const handleLogoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    const publicUrl = await uploadMedia(file, 'banners')
    if (publicUrl) {
      setStorefrontLogoUrl(publicUrl)
      await updateStorefrontConfig({ logoUrl: publicUrl })
      setLogoSuccess(true)
      setTimeout(() => setLogoSuccess(false), 3000)
    }
  }

  const handleAddCustomBanner = () => {
    if (!newBannerTitle.trim()) return
    const newB: PromoBanner = {
      id: `banner-${Date.now()}`,
      title: newBannerTitle.trim(),
      subtitle: newBannerSubtitle.trim() || 'Promoción especial',
      tag: newBannerTag.trim() || 'Especial',
      price: newBannerPrice.trim() || undefined,
      imageUrl: newBannerMediaUrl || undefined,
      mediaType: newBannerMediaType,
      bgStyle: 'teal',
    }
    const updated = [...storefrontBanners, newB]
    setStorefrontBanners(updated)
    setNewBannerTitle('')
    setNewBannerSubtitle('')
    setNewBannerTag('')
    setNewBannerPrice('')
    setNewBannerMediaUrl('')
    setNewBannerMediaType('image')
    setShowAddBanner(false)
  }

  const handleNewBannerMediaUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    const res = await uploadRichMedia(file, 'banners')
    if (res) {
      setNewBannerMediaUrl(res.url)
      setNewBannerMediaType(res.mediaType)
    }
  }

  const handleRemoveBanner = (id: string) => {
    setStorefrontBanners(prev => prev.filter(b => b.id !== id))
  }

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault()
    const ok = await updateBusinessProfile({
      name: editName,
      address: editAddress,
      subtitle: editSubtitle,
      whatsappPhone: editWhatsapp,
    })
    if (ok) {
      setProfileSaved(true)
      setTimeout(() => setProfileSaved(false), 3000)
    }
  }

  const handleSaveWorkingHours = async () => {
    const ok = await updateWorkingHours(editWorkingHours)
    if (ok) {
      setHoursSaved(true)
      setTimeout(() => setHoursSaved(false), 3000)
    }
  }

  const handleSaveBookingPolicies = async () => {
    const ok = await updateBookingPolicies({
      depositType: editDepositType,
      depositValue: Number(editDepositValue) || 0,
      cancellationWindowHours: Number(editCancelHours) || 0,
    })
    if (ok) {
      setPoliciesSaved(true)
      setTimeout(() => setPoliciesSaved(false), 3000)
    }
  }

  const handleCopyDirectLink = async () => {
    const url = `https://elevate-b2c.vercel.app/?b=${encodeURIComponent(business?.slug || 'urban-barberia')}`
    try {
      await navigator.clipboard.writeText(url)
      setCopiedAgendaLink(true)
      setTimeout(() => setCopiedAgendaLink(false), 2500)
    } catch {
      window.prompt('Copia tu enlace directo de agenda:', url)
    }
  }

  const handleSaveClabe = async () => {
    if (!clabeInput.trim()) return
    const ok = await updateClabePayout(clabeInput.trim())
    if (ok) {
      setEditingClabe(false)
      setClabeSaved(true)
      setTimeout(() => setClabeSaved(false), 3000)
    }
  }

  const handleBannerUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    const res = await uploadRichMedia(file, 'banners')
    if (res) {
      await updateBannerUrl(res.url, res.mediaType)
      setBannerSuccess(true)
      setTimeout(() => setBannerSuccess(false), 3500)
    }
  }

  const handleNewServiceMediaUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    const res = await uploadRichMedia(file, 'services')
    if (res) {
      setNewSvcMediaUrl(res.url)
      setNewSvcMediaType(res.mediaType)
    }
  }

  const handleExistingServiceMediaUpload = async (serviceId: string, e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    const res = await uploadRichMedia(file, 'services')
    if (res) {
      await updateServiceOptions(serviceId, { mediaUrl: res.url, mediaType: res.mediaType })
    }
  }

  const handleStaffAvatarUpload = async (staffId: string, e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    const publicUrl = await uploadMedia(file, 'avatars')
    if (publicUrl) {
      await updateStaffAvatar(staffId, publicUrl)
    }
  }

  const handleCreateNewService = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!business?.id || !newSvcName.trim()) return
    const ok = await createService({
      businessId: business.id,
      name: newSvcName.trim(),
      price: Number(newSvcPrice) || 200,
      category: newSvcCategory,
      durationMinutes: Number(newSvcDuration) || 45,
      bufferMinutes: Number(newSvcBuffer) || 10,
      isVip: newSvcVip,
      serviceKind: newSvcKind,
      parentServiceId: newSvcKind === 'retouch_2w' || newSvcKind === 'retouch_3w' ? (newSvcParentId || null) : null,
      renewalCycleDays: Number(newSvcRenewalDays) || 90,
      mediaUrl: newSvcMediaUrl || undefined,
      mediaType: newSvcMediaType,
    })
    if (ok) {
      setNewSvcName('')
      setNewSvcPrice('')
      setNewSvcBuffer('10')
      setNewSvcVip(false)
      setNewSvcKind('base')
      setNewSvcParentId('')
      setNewSvcMediaUrl('')
      setNewSvcMediaType('image')
      setShowAddService(false)
    }
  }

  const handleCreateNewStaff = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!business?.id || !newStaffName.trim()) return
    const ok = await addStaffMember({
      businessId: business.id,
      name: newStaffName.trim(),
      role: newStaffRole.trim() || 'Especialista',
      avatarUrl: newStaffAvatar.trim() || 'https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?w=80&auto=format&fit=crop',
    })
    if (ok) {
      setNewStaffName('')
      setNewStaffRole('Especialista')
      setNewStaffAvatar('')
      setShowAddStaff(false)
    }
  }

  const nav = [
    { id: 'cockpit',       icon: <BarChart2 className="w-4 h-4" />,    label: 'Cockpit' },
    { id: 'agenda',        icon: <Calendar className="w-4 h-4 text-[#00F0FF]" />, label: 'Agenda' },
    { id: 'clientas',      icon: <UserCheck className="w-4 h-4 text-[#00F0FF]" />, label: 'Clientas' },
    { id: 'escaparate',    icon: <Store className="w-4 h-4 text-[#00F0FF]" />, label: 'Escaparate' },
    { id: 'servicios',     icon: <Scissors className="w-4 h-4" />,     label: 'Servicios' },
    { id: 'staff',         icon: <Users className="w-4 h-4" />,        label: 'Staff' },
    { id: 'contabilidad',  icon: <DollarSign className="w-4 h-4" />,   label: 'Finanzas' },
    { id: 'inventario',    icon: <ShoppingCart className="w-4 h-4" />, label: 'Inventario' },
    { id: 'perfil',        icon: <User className="w-4 h-4 text-[#00F0FF]" />, label: 'Mi Perfil' },
    { id: 'ajustes',       icon: <Settings className="w-4 h-4" />,     label: 'Ajustes' },
  ] as const

  // Datos reales para el simulador de App
  const activeStaffList = dbStaff.map(s => ({
    id: s.id,
    name: s.name,
    role: s.role,
    status: s.status,
    avatarUrl: s.avatarUrl,
  }))

  const activeServicesList = dbServices

  return (
    <div className="min-h-screen bg-[#070E1A] flex flex-col md:flex-row">

      {/* ── Sidebar (desktop) / Bottom nav (mobile) ─────────── */}
      <aside className="hidden md:flex flex-col w-56 bg-[#0D1B2E] border-r border-[#1C2F4A] shrink-0">
        <div className="p-5 border-b border-[#1C2F4A]">
          <ElevateLogo variant="dark" size="sm" showTagline tagline={business?.name || 'Mi Negocio'} />
        </div>
        <nav className="flex-1 p-3 space-y-1">
          {nav.map(n => (
            <button
              key={n.id}
              onClick={() => setSection(n.id as Section)}
              className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-bold transition cursor-pointer ${
                section === n.id
                  ? 'bg-[#111D35] text-[#00F0FF] border border-[#1C2F4A]'
                  : 'text-[#8CA4C0] hover:text-white hover:bg-[#111D35]'
              }`}
            >
              {n.icon} {n.label}
            </button>
          ))}
        </nav>
        <button
          onClick={onLogout}
          className="m-3 flex items-center gap-2 px-3 py-2.5 rounded-xl text-sm font-bold text-[#E53935] hover:bg-[#E53935]/10 transition cursor-pointer"
        >
          <LogOut className="w-4 h-4" /> Cerrar Sesión
        </button>
      </aside>

      {/* ── Main content ─────────────────────────────────────── */}
      <div className="flex-1 flex flex-col min-w-0">

        {/* Top bar con Botón WOW de Vista Previa */}
        <header className="bg-[#0D1B2E] border-b border-[#1C2F4A] px-3 sm:px-4 md:px-6 py-3 flex items-center justify-between shrink-0 gap-2">
          <div className="flex items-center gap-2 md:hidden shrink-0 max-w-[145px] overflow-hidden">
            <ElevateLogo variant="dark" size="sm" showTagline={false} />
          </div>

          {/* Estado de Publicación: Borrador vs Publicado */}
          <div className="hidden md:flex items-center gap-2.5">
            <div className={`w-2.5 h-2.5 rounded-full ${isBusinessOpen ? 'bg-[#00F0FF] animate-pulse' : 'bg-amber-400'}`} />
            <div className="flex flex-col">
              <span className={`text-xs font-black uppercase tracking-wider ${isBusinessOpen ? 'text-[#00F0FF]' : 'text-amber-400'}`}>
                {isBusinessOpen ? 'Publicado & En Vivo en App B2C' : 'Modo Borrador (Offline)'}
              </span>
              <span className="text-[10px] text-[#8CA4C0]">
                {isBusinessOpen ? 'Recibiendo reservas de clientes' : 'Catálogo oculto mientras editas'}
              </span>
            </div>
          </div>

          {/* Acciones Superiores: Enlace directo + Simulador WOW + Usuario */}
          <div className="flex items-center gap-1.5 sm:gap-3 ml-auto shrink-0">
            <button
              onClick={handleCopyDirectLink}
              className="flex items-center gap-1.5 p-2 sm:px-3 sm:py-2 rounded-xl bg-emerald-500/15 border border-emerald-500/40 text-emerald-300 text-xs font-black hover:bg-emerald-500/25 transition cursor-pointer shrink-0"
              title="Copiar enlace directo de tu agenda para WhatsApp Business"
            >
              {copiedAgendaLink ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              <span className="hidden lg:inline">{copiedAgendaLink ? '¡Enlace copiado!' : 'Copiar enlace de agenda'}</span>
            </button>

            {/* FASE 3: BOTÓN DESTACADO DE VISTA PREVIA DE APP */}
            <button
              onClick={() => setShowPreviewModal(true)}
              className="flex items-center gap-1.5 px-2.5 sm:px-3.5 py-2 rounded-xl bg-gradient-to-r from-[#00F0FF]/15 via-[#00D4AA]/20 to-[#00F0FF]/15 border border-[#00F0FF]/60 text-[#00F0FF] text-[11px] sm:text-xs font-black uppercase tracking-wider hover:bg-[#00F0FF]/25 hover:shadow-[0_0_20px_rgba(0,240,255,0.4)] transition cursor-pointer shrink-0"
            >
              <Smartphone className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
              <span className="hidden sm:inline">Vista Previa de App</span>
              <span className="sm:hidden">Preview</span>
            </button>

            <button
              type="button"
              onClick={() => setNotifOpen(true)}
              className="relative text-[#8CA4C0] hover:text-white p-2 rounded-xl hover:bg-[#111D35] transition cursor-pointer shrink-0"
              title="Notificaciones en vivo"
            >
              <Bell className="w-4 h-4" />
              {notifUnread > 0 && (
                <span className="absolute -top-0.5 -right-0.5 min-w-[16px] h-4 px-1 rounded-full bg-[#00F0FF] text-[#070E1A] text-[9px] font-black flex items-center justify-center">
                  {notifUnread}
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={() => setSection('perfil')}
              className="flex items-center gap-2 pl-1 border-l border-[#1C2F4A] shrink-0 cursor-pointer hover:opacity-90"
              title="Mi Perfil, CLABE SPEI y Reglas"
            >
              <div className="w-8 h-8 rounded-full bg-[#1C2F4A] border border-[#00F0FF]/40 flex items-center justify-center text-xs font-bold text-[#00F0FF] uppercase">
                {partnerName[0]}
              </div>
              <span className="text-sm font-bold text-white hidden lg:block">{partnerName}</span>
            </button>
          </div>
        </header>

        {isDemoMode && (
          <div className="bg-amber-500/15 border-b border-amber-500/30 px-4 py-2 text-[11px] text-amber-200 flex items-center justify-between gap-2 shrink-0">
            <span>
              <strong>Modo Demo (Solo lectura):</strong> Estás explorando datos públicos. Inicia sesión o registra tu negocio para guardar cambios en la nube.
            </span>
            <button
              type="button"
              onClick={onLogout}
              className="px-2.5 py-1 rounded-lg bg-amber-400 text-[#070E1A] font-black text-[10px] uppercase shrink-0 cursor-pointer"
            >
              Iniciar Sesión
            </button>
          </div>
        )}

        {/* ─────────────────── AGENDA / CITAS / BLOQUEOS / WAITLIST (C1.1 + C1.2) ─────────────────────── */}
        {section === 'agenda' && (
          <main className="flex-1 p-4 md:p-6 pb-24 md:pb-6 overflow-auto">
            <Suspense fallback={<div className="py-12 text-center text-xs text-[#8CA4C0]">Cargando Agenda...</div>}>
              <AgendaSection
                businessId={business?.id}
                businessName={business?.name || 'Mi Negocio'}
                businessSlug={business?.slug || 'urban-barberia'}
                staff={dbStaff}
                onOpenClient={(phone) => {
                  setSelectedClientPhone(phone)
                  setSection('clientas')
                }}
              />
            </Suspense>
          </main>
        )}

        {/* ─────────────────── CLIENTAS CRM (C1.2) ─────────────────────── */}
        {section === 'clientas' && (
          <main className="flex-1 p-4 md:p-6 pb-24 md:pb-6 overflow-auto">
            <Suspense fallback={<div className="py-12 text-center text-xs text-[#8CA4C0]">Cargando Clientas CRM...</div>}>
              <ClientsSection
                clients={clients}
                loading={loadingClients}
                saving={savingClients}
                error={clientsError}
                businessName={business?.name || 'Mi Negocio'}
                businessSlug={business?.slug || 'urban-barberia'}
                initialSelectedPhone={selectedClientPhone}
                onClearInitialPhone={() => setSelectedClientPhone(null)}
                onUpsertClient={upsertClient}
                onUpdateNotes={updateClientNotes}
                onFetchHistory={fetchClientHistory}
              />
            </Suspense>
          </main>
        )}

        {/* ─────────────────── COCKPIT (100% ANALÍTICA REAL) ─────────────────────── */}
        {section === 'cockpit' && (
          <main className="flex-1 p-4 md:p-6 pb-24 md:pb-6 overflow-auto space-y-6">

            {/* Metrics cards reales desde get_business_analytics */}
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              {[
                {
                  label: 'Ocupación Hoy',
                  value: `${analytics.occupancy_rate}%`,
                  sub: `${dbStaff.length} especialista${dbStaff.length === 1 ? '' : 's'} activo${dbStaff.length === 1 ? '' : 's'}`,
                  color: '#00F0FF',
                },
                {
                  label: 'Ingreso Hoy',
                  value: `$${analytics.today_revenue.toLocaleString()} MXN`,
                  sub: `30d: $${analytics.total_revenue.toLocaleString()} MXN`,
                  color: '#00D4AA',
                },
                {
                  label: 'Citas Hoy',
                  value: `${analytics.today_appointments}`,
                  sub: `${analytics.confirmed_count} confirmadas · ${analytics.completed_count} completadas`,
                  color: '#E5A93C',
                },
                {
                  label: 'Retención CRM',
                  value: `${analytics.retention_rate}%`,
                  sub: `Ticket prom: $${analytics.avg_ticket.toLocaleString()} MXN`,
                  color: '#8CA4C0',
                },
              ].map(m => (
                <div key={m.label} className="bg-[#0D1B2E] border border-[#1C2F4A] rounded-2xl p-4">
                  <p className="text-[11px] font-bold text-[#8CA4C0] uppercase tracking-wider">{m.label}</p>
                  <p className="text-2xl font-black mt-1" style={{ color: m.color }}>
                    {loadingAnalytics ? '...' : m.value}
                  </p>
                  <p className="text-[10px] text-[#8CA4C0] mt-1">{m.sub}</p>
                </div>
              ))}
            </div>

            {/* Estado real del Equipo en Vivo */}
            <div className="bg-[#0D1B2E] border border-[#1C2F4A] rounded-2xl p-4 overflow-x-auto">
              <div className="flex items-center gap-2 mb-4">
                <div className="w-2 h-2 rounded-full bg-[#00F0FF] animate-pulse" />
                <h3 className="text-sm font-black text-white">Especialistas en Vivo</h3>
                <span className="ml-auto text-xs text-[#8CA4C0]">Supabase Realtime activo</span>
                {liveCount > 0 && (
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-[#00F0FF]/20 text-[#00F0FF] border border-[#00F0FF]/40">
                    +{liveCount} cita{liveCount > 1 ? 's' : ''} en vivo
                  </span>
                )}
              </div>

              {dbStaff.length === 0 ? (
                <div className="py-4 text-center space-y-2">
                  <p className="text-xs text-[#8CA4C0]">Aún no has registrado especialistas en tu equipo.</p>
                  <button
                    type="button"
                    onClick={() => setSection('staff')}
                    className="px-3.5 py-2 rounded-xl bg-[#00F0FF]/15 border border-[#00F0FF]/40 text-[#00F0FF] text-xs font-bold cursor-pointer"
                  >
                    + Agregar Especialistas
                  </button>
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3">
                  {dbStaff.map(sp => (
                    <div key={sp.id} className="bg-[#111D35] border border-[#1C2F4A] rounded-xl p-3 flex items-center gap-3">
                      <img
                        src={sp.avatarUrl || 'https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?w=80&auto=format&fit=crop'}
                        alt={sp.name}
                        className="w-10 h-10 rounded-full object-cover border border-[#1C2F4A]"
                      />
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-black text-white truncate">{sp.name}</p>
                        <p className="text-[10px] text-[#8CA4C0] truncate">{sp.role}</p>
                      </div>
                      <span
                        className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${statusConfig[sp.status].cellClass}`}
                        style={{ color: statusConfig[sp.status].color }}
                      >
                        {statusConfig[sp.status].label}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Bottom grid: Alertas Reales de Inventario + Acción Inteligente de Retoque */}
            <div className="grid md:grid-cols-2 gap-4">

              {/* Alertas reales de stock desde public.inventory_stock */}
              <div className="bg-[#0D1B2E] border border-[#1C2F4A] rounded-2xl p-4">
                <div className="flex items-center justify-between mb-3">
                  <div className="flex items-center gap-2">
                    <AlertTriangle className="w-4 h-4 text-[#F59E0B]" />
                    <h4 className="text-sm font-black text-white">Alertas de Insumos ({categoryPreset.label})</h4>
                  </div>
                  <button
                    type="button"
                    onClick={() => setSection('inventario')}
                    className="text-[10px] text-[#00F0FF] font-bold hover:underline cursor-pointer"
                  >
                    Gestionar →
                  </button>
                </div>
                {inventoryItems.length === 0 ? (
                  <p className="text-xs text-[#8CA4C0]">
                    Sin insumos registrados. Agrega tus insumos en Inventario para monitorear stock mínimo.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {inventoryItems.filter(a => a.currentStock <= a.minStock).slice(0, 4).map(a => (
                      <div key={a.id} className="flex items-center justify-between text-xs">
                        <div className="flex items-center gap-2">
                          <AlertTriangle className="w-3 h-3 text-[#E53935] shrink-0" />
                          <span className="text-[#E8EDF5] font-semibold">{a.itemName}</span>
                        </div>
                        <span className="text-red-400 font-black">{a.currentStock}/{a.minStock}</span>
                      </div>
                    ))}
                    {inventoryItems.filter(a => a.currentStock <= a.minStock).length === 0 && (
                      <p className="text-xs text-emerald-400 font-semibold">
                        ✓ Todos tus insumos ({inventoryItems.length}) están por encima del mínimo.
                      </p>
                    )}
                  </div>
                )}
              </div>

              {/* Recomendación Operativa Real (Retoques / Agenda) */}
              <div className="bg-[#0D1B2E] border border-[#E5A93C]/40 rounded-2xl p-4 flex flex-col justify-between">
                <div>
                  <div className="flex items-center gap-2 mb-3">
                    <Zap className="w-4 h-4 text-[#E5A93C]" />
                    <h4 className="text-sm font-black text-white">Pulso Operativo & Retoques</h4>
                  </div>
                  <div className="bg-[#111D35] border border-[#E5A93C]/20 rounded-xl p-3 mb-3">
                    <p className="text-[10px] font-black text-[#E5A93C] uppercase tracking-wider">
                      {retouchDueCount > 0
                        ? `${retouchDueCount} CLIENTA${retouchDueCount > 1 ? 'S' : ''} POR RETOCAR`
                        : 'AGENDA ACTIVA AL DÍA'}
                    </p>
                    <p className="text-xs font-bold text-white mt-1">
                      {retouchDueCount > 0
                        ? 'Invita a tus clientas a agendar su retoque en 1 clic por WhatsApp'
                        : `${analytics.confirmed_count} citas confirmadas · ${analytics.in_progress_count} en curso`}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setSection(retouchDueCount > 0 ? 'clientas' : 'agenda')}
                  className="w-full py-2.5 rounded-xl text-xs font-black text-[#E5A93C] border border-[#E5A93C]
                    hover:bg-[#E5A93C]/10 transition uppercase tracking-wider cursor-pointer"
                >
                  {retouchDueCount > 0 ? 'Ir a Clientas Por Retocar →' : 'Ver Agenda en Vivo →'}
                </button>
              </div>

              {/* ────────────────── FASE 4: EL BOTÓN DE PUBLICACIÓN (BORRADOR VS PUBLICADO) ── */}
              <div className="bg-[#0D1B2E] border border-[#1C2F4A] rounded-2xl p-4 flex flex-col justify-between">
                <div>
                  <div className="flex items-center justify-between mb-3">
                    <div className="flex items-center gap-2">
                      {isBusinessOpen ? (
                        <Globe className="w-4 h-4 text-[#00F0FF]" />
                      ) : (
                        <Power className="w-4 h-4 text-amber-400" />
                      )}
                      <h4 className="text-sm font-black text-white">Estado en App B2C</h4>
                    </div>
                    <span className={`text-[10px] font-black px-2.5 py-0.5 rounded-full uppercase tracking-wider ${
                      isBusinessOpen
                        ? 'bg-[#00F0FF]/20 text-[#00F0FF] border border-[#00F0FF]/40'
                        : 'bg-amber-500/20 text-amber-400 border border-amber-500/40'
                    }`}>
                      {isBusinessOpen ? '● Publicado' : '● Borrador'}
                    </span>
                  </div>

                  <p className="text-xs text-[#8CA4C0] leading-relaxed mb-4">
                    {isBusinessOpen
                      ? 'Tu negocio está recibiendo reservas y visible para clientes en tiempo real.'
                      : 'Modo Borrador activo. Personaliza servicios, staff y portada con privacidad total antes de salir en vivo.'}
                  </p>
                </div>

                <div>
                  {isBusinessOpen ? (
                    <button
                      disabled={savingConfig}
                      onClick={async () => await toggleBusinessOpen(false)}
                      className="w-full py-3.5 px-4 rounded-xl flex items-center justify-center gap-2 font-black text-xs uppercase tracking-wider border border-amber-500/50 bg-amber-500/10 text-amber-400 hover:bg-amber-500/20 transition cursor-pointer disabled:opacity-50"
                    >
                      {savingConfig ? (
                        <Loader2 className="w-4 h-4 animate-spin text-amber-400" />
                      ) : (
                        <PauseCircle className="w-4 h-4 text-amber-400" />
                      )}
                      <span>Pausar Reservas</span>
                    </button>
                  ) : (
                    <button
                      disabled={savingConfig}
                      onClick={async () => await toggleBusinessOpen(true)}
                      className="w-full py-3.5 px-4 rounded-xl flex items-center justify-center gap-2 font-black text-xs uppercase tracking-wider bg-gradient-to-r from-[#00F0FF] to-[#00D4AA] text-[#070E1A] shadow-[0_0_20px_rgba(0,240,255,0.4)] hover:shadow-[0_0_30px_rgba(0,240,255,0.6)] transition cursor-pointer disabled:opacity-50"
                    >
                      {savingConfig ? (
                        <Loader2 className="w-4 h-4 animate-spin text-[#070E1A]" />
                      ) : (
                        <Rocket className="w-4 h-4 text-[#070E1A]" />
                      )}
                      <span>Guardar y Publicar en la App</span>
                    </button>
                  )}
                </div>
              </div>

            </div>
          </main>
        )}

        {/* ─────────────────── STOREFRONT STUDIO: MI ESCAPARATE B2C ────────────────── */}
        {section === 'escaparate' && (
          <main className="flex-1 p-4 md:p-6 pb-24 md:pb-6 overflow-auto space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-xl">{categoryPreset.icon}</span>
                  <h2 className="text-lg font-black text-white">Mi Escaparate B2C (Storefront Studio)</h2>
                </div>
                <p className="text-xs text-[#8CA4C0] mt-0.5">
                  Personaliza exactamente cómo verán los clientes tu negocio en la app ({categoryPreset.label})
                </p>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowPreviewModal(true)}
                  className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#111D35] border border-[#00F0FF]/40 text-[#00F0FF] text-xs font-black uppercase tracking-wider hover:bg-[#00F0FF]/10 transition cursor-pointer"
                >
                  <Smartphone className="w-3.5 h-3.5" />
                  <span>Simular Móvil</span>
                </button>
                <button
                  type="button"
                  disabled={savingConfig}
                  onClick={handleSaveStorefront}
                  className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#00F0FF] text-[#070E1A] text-xs font-black uppercase tracking-wider hover:shadow-[0_0_15px_rgba(0,240,255,0.4)] transition cursor-pointer disabled:opacity-50"
                >
                  {savingConfig ? <Loader2 className="w-4 h-4 animate-spin" /> : storefrontSaved ? <Check className="w-4 h-4" /> : <Save className="w-4 h-4" />}
                  <span>{storefrontSaved ? 'Guardado' : 'Guardar Escaparate'}</span>
                </button>
              </div>
            </div>

            {storefrontSaved && (
              <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-400 text-xs font-bold flex items-center gap-2">
                <Check className="w-4 h-4" /> Los cambios del escaparate se guardaron y sincronizaron con la nube de Elevate Node.
              </div>
            )}

            {/* Grid de Personalización */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">

              {/* Card 1: Paleta de Colores de Marca */}
              <div className="bg-[#0D1B2E] border border-[#1C2F4A] rounded-2xl p-5 space-y-4">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Palette className="w-4 h-4 text-[#00F0FF]" />
                    <h3 className="text-sm font-black text-white">Identidad Visual & Colores</h3>
                  </div>
                  <span className="text-[10px] text-[#8CA4C0] uppercase tracking-wider font-semibold">Giro: {categoryPreset.label}</span>
                </div>

                <div className="space-y-3">
                  <div>
                    <label className="text-xs font-bold text-[#8CA4C0] uppercase block mb-1.5">Color Primario (Encabezados y Fondo)</label>
                    <div className="flex items-center gap-3">
                      <input
                        type="color"
                        value={storefrontPrimaryColor}
                        onChange={e => setStorefrontPrimaryColor(e.target.value)}
                        className="w-10 h-10 rounded-xl cursor-pointer bg-transparent border-0"
                      />
                      <input
                        type="text"
                        value={storefrontPrimaryColor}
                        onChange={e => setStorefrontPrimaryColor(e.target.value)}
                        className="bg-[#111D35] border border-[#1C2F4A] rounded-xl px-3 py-2 text-xs font-mono text-white flex-1 outline-none focus:border-[#00F0FF]"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="text-xs font-bold text-[#8CA4C0] uppercase block mb-1.5">Color de Acento (Botones y Badges)</label>
                    <div className="flex items-center gap-3">
                      <input
                        type="color"
                        value={storefrontAccentColor}
                        onChange={e => setStorefrontAccentColor(e.target.value)}
                        className="w-10 h-10 rounded-xl cursor-pointer bg-transparent border-0"
                      />
                      <input
                        type="text"
                        value={storefrontAccentColor}
                        onChange={e => setStorefrontAccentColor(e.target.value)}
                        className="bg-[#111D35] border border-[#1C2F4A] rounded-xl px-3 py-2 text-xs font-mono text-white flex-1 outline-none focus:border-[#00F0FF]"
                      />
                    </div>
                  </div>

                  {/* Paleta sugerida con 1 clic */}
                  <div className="pt-2">
                    <p className="text-[10px] font-bold text-[#8CA4C0] uppercase mb-1.5">Paleta recomendada para {categoryPreset.label}:</p>
                    <button
                      type="button"
                      onClick={() => {
                        setStorefrontPrimaryColor(categoryPreset.primaryColor)
                        setStorefrontAccentColor(categoryPreset.accentColor)
                      }}
                      className="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-[#111D35] border border-[#1C2F4A] hover:border-[#00F0FF] text-xs text-white transition cursor-pointer"
                    >
                      <span className="w-3 h-3 rounded-full" style={{ backgroundColor: categoryPreset.primaryColor }} />
                      <span className="w-3 h-3 rounded-full" style={{ backgroundColor: categoryPreset.accentColor }} />
                      <span>Restaurar recomendación ({categoryPreset.label})</span>
                    </button>
                  </div>
                </div>
              </div>

              {/* Card 2: Logotipo y Botón de Acción Principal (CTA) */}
              <div className="bg-[#0D1B2E] border border-[#1C2F4A] rounded-2xl p-5 space-y-4">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <MousePointerClick className="w-4 h-4 text-[#E5A93C]" />
                    <h3 className="text-sm font-black text-white">Botón de Reserva (CTA)</h3>
                  </div>
                  <span className="text-[10px] text-[#00F0FF] font-semibold flex items-center gap-1">
                    <Pencil className="w-3 h-3" /> Editable
                  </span>
                </div>

                <div>
                  <label className="text-xs font-bold text-[#8CA4C0] uppercase block mb-1.5">Texto del Botón en la App B2C</label>
                  <input
                    type="text"
                    value={storefrontCtaText}
                    onChange={e => setStorefrontCtaText(e.target.value)}
                    placeholder="ej. ✦ RESERVAR SESIÓN DE SPA"
                    className="w-full bg-[#111D35] border border-[#1C2F4A] rounded-xl px-3.5 py-2.5 text-xs text-white outline-none focus:border-[#00F0FF]"
                  />
                  <p className="text-[10px] text-[#8CA4C0] mt-1">Este texto aparecerá en el botón principal flotante que presiona el cliente para agendar.</p>
                </div>

                {/* Subida de Logotipo Oficial */}
                <div className="pt-2 border-t border-[#1C2F4A]">
                  <label className="text-xs font-bold text-[#8CA4C0] uppercase block mb-1.5">Logotipo del Negocio</label>
                  <div className="flex items-center gap-3">
                    <div className="w-12 h-12 rounded-xl bg-[#111D35] border border-[#1C2F4A] flex items-center justify-center overflow-hidden shrink-0">
                      {storefrontLogoUrl ? (
                        <img src={storefrontLogoUrl} alt="Logo" className="w-full h-full object-contain" />
                      ) : (
                        <Store className="w-5 h-5 text-[#8CA4C0]" />
                      )}
                    </div>

                    <input
                      type="file"
                      accept="image/*"
                      ref={logoFileRef}
                      onChange={handleLogoUpload}
                      className="hidden"
                    />
                    <button
                      type="button"
                      onClick={() => logoFileRef.current?.click()}
                      disabled={uploadingMedia}
                      className="px-3 py-2 rounded-xl border border-[#1C2F4A] text-xs font-bold text-[#00F0FF] hover:bg-[#00F0FF]/10 transition flex items-center gap-1.5 cursor-pointer"
                    >
                      {uploadingMedia ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />}
                      <span>{storefrontLogoUrl ? 'Cambiar Logo' : 'Subir Logotipo'}</span>
                    </button>
                    {logoSuccess && <span className="text-[10px] text-emerald-400 font-bold">✓ Subido</span>}
                  </div>
                </div>
              </div>

            </div>

            {/* Card 3: Creador y Gestor de Banners Promocionales */}
            <div className="bg-[#0D1B2E] border border-[#1C2F4A] rounded-2xl p-5 space-y-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Image className="w-4 h-4 text-[#00D4AA]" />
                  <h3 className="text-sm font-black text-white">Banners Promocionales en Portada</h3>
                </div>
                <button
                  type="button"
                  onClick={() => setShowAddBanner(!showAddBanner)}
                  className="flex items-center gap-1 px-3 py-1.5 rounded-xl bg-[#00F0FF]/10 border border-[#00F0FF]/30 text-xs font-bold text-[#00F0FF] hover:bg-[#00F0FF]/20 transition cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Nuevo Banner</span>
                </button>
              </div>

              {showAddBanner && (
                <div className="bg-[#111D35] border border-[#00F0FF]/30 rounded-xl p-4 space-y-3 animate-in fade-in duration-150">
                  <h4 className="text-xs font-bold text-white uppercase tracking-wider">Crear Nuevo Banner</h4>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="text-[10px] font-bold text-[#8CA4C0] uppercase block mb-1">Título</label>
                      <input
                        type="text"
                        placeholder="ej. 2x1 en Masaje de Espalda"
                        value={newBannerTitle}
                        onChange={e => setNewBannerTitle(e.target.value)}
                        className="w-full bg-[#0D1B2E] border border-[#1C2F4A] rounded-lg px-2.5 py-1.5 text-xs text-white outline-none focus:border-[#00F0FF]"
                      />
                    </div>
                    <div>
                      <label className="text-[10px] font-bold text-[#8CA4C0] uppercase block mb-1">Subtítulo</label>
                      <input
                        type="text"
                        placeholder="ej. Solo martes y miércoles"
                        value={newBannerSubtitle}
                        onChange={e => setNewBannerSubtitle(e.target.value)}
                        className="w-full bg-[#0D1B2E] border border-[#1C2F4A] rounded-lg px-2.5 py-1.5 text-xs text-white outline-none focus:border-[#00F0FF]"
                      />
                    </div>
                    <div>
                      <label className="text-[10px] font-bold text-[#8CA4C0] uppercase block mb-1">Etiqueta (Tag)</label>
                      <input
                        type="text"
                        placeholder="ej. Promo Spa / Más Vendido"
                        value={newBannerTag}
                        onChange={e => setNewBannerTag(e.target.value)}
                        className="w-full bg-[#0D1B2E] border border-[#1C2F4A] rounded-lg px-2.5 py-1.5 text-xs text-white outline-none focus:border-[#00F0FF]"
                      />
                    </div>
                    <div>
                      <label className="text-[10px] font-bold text-[#8CA4C0] uppercase block mb-1">Precio Promocional (Opcional)</label>
                      <input
                        type="text"
                        placeholder="ej. $450 MXN"
                        value={newBannerPrice}
                        onChange={e => setNewBannerPrice(e.target.value)}
                        className="w-full bg-[#0D1B2E] border border-[#1C2F4A] rounded-lg px-2.5 py-1.5 text-xs text-white outline-none focus:border-[#00F0FF]"
                      />
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-3 pt-1">
                    <input
                      ref={newBannerFileRef}
                      type="file"
                      accept="image/*,video/mp4,video/webm"
                      onChange={handleNewBannerMediaUpload}
                      className="hidden"
                    />
                    <button
                      type="button"
                      disabled={uploadingMedia}
                      onClick={() => newBannerFileRef.current?.click()}
                      className="px-3 py-1.5 rounded-lg bg-[#0D1B2E] border border-[#1C2F4A] text-[11px] font-bold text-[#00F0FF] flex items-center gap-1.5 cursor-pointer"
                    >
                      <Upload className="w-3.5 h-3.5" />
                      <span>{uploadingMedia ? 'Subiendo...' : 'Subir Foto WebP / Video (≤20 MB)'}</span>
                    </button>
                    {newBannerMediaUrl && (
                      <span className="text-[11px] text-emerald-400 font-bold">✓ Media lista ({newBannerMediaType.toUpperCase()})</span>
                    )}
                  </div>
                  <div className="flex justify-end gap-2 pt-2">
                    <button
                      type="button"
                      onClick={() => setShowAddBanner(false)}
                      className="px-3 py-1.5 rounded-lg text-xs font-bold text-[#8CA4C0] hover:text-white"
                    >
                      Cancelar
                    </button>
                    <button
                      type="button"
                      onClick={handleAddCustomBanner}
                      className="px-3.5 py-1.5 rounded-lg bg-[#00F0FF] text-[#070E1A] text-xs font-black uppercase cursor-pointer"
                    >
                      Añadir Banner
                    </button>
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {storefrontBanners.map(b => (
                  <div
                    key={b.id}
                    className="p-3.5 rounded-xl border border-[#1C2F4A] bg-[#111D35] flex items-center justify-between gap-3 relative"
                  >
                    <div className="min-w-0 flex-1">
                      {b.tag && (
                        <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-[#00F0FF]/15 text-[#00F0FF] uppercase mb-1 inline-block">
                          {b.tag}
                        </span>
                      )}
                      <p className="text-xs font-black text-white truncate">{b.title}</p>
                      <p className="text-[10px] text-[#8CA4C0] truncate">{b.subtitle}</p>
                      {b.price && <p className="text-xs font-black text-[#E5A93C] mt-0.5">{b.price}</p>}
                    </div>

                    <button
                      type="button"
                      onClick={() => handleRemoveBanner(b.id)}
                      className="p-1.5 rounded-lg bg-[#1C2F4A]/60 text-[#8CA4C0] hover:text-[#E53935] transition cursor-pointer shrink-0"
                      title="Eliminar Banner"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            </div>

            {/* Card 4: Módulo CRUD Promociones (public.promotions) */}
            <Suspense fallback={<div className="p-6 text-center text-xs text-[#8CA4C0]">Cargando promociones...</div>}>
              <PromotionsSection businessId={business?.id} />
            </Suspense>

          </main>
        )}

        {/* ─────────────────── FASE 2: GESTIÓN DE SERVICIOS (EDICIÓN EXPLÍCITA) ──────── */}
        {section === 'servicios' && (
          <main className="flex-1 p-4 md:p-6 pb-24 md:pb-6 overflow-auto space-y-5">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-lg font-black text-white">Catálogo de Servicios</h2>
                <p className="text-xs text-[#8CA4C0] mt-0.5">Define precios, duración y visibilidad en tiempo real para clientes</p>
              </div>
              <button
                onClick={() => setShowAddService(!showAddService)}
                className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#00F0FF] text-[#070E1A] text-xs font-black uppercase tracking-wider hover:shadow-[0_0_15px_rgba(0,240,255,0.4)] transition cursor-pointer"
              >
                <Plus className="w-4 h-4" /> Nuevo Servicio
              </button>
            </div>

            {/* Formulario para nuevo servicio */}
            {showAddService && (
              <form onSubmit={handleCreateNewService} className="bg-[#0D1B2E] border border-[#00F0FF]/40 rounded-2xl p-4 grid grid-cols-1 sm:grid-cols-4 gap-3 animate-in fade-in duration-150">
                <div className="sm:col-span-2">
                  <label className="text-[10px] font-bold text-[#8CA4C0] uppercase block mb-1">Nombre del Servicio</label>
                  <input
                    type="text"
                    required
                    placeholder="ej. Corte Fade & Barba"
                    value={newSvcName}
                    onChange={e => setNewSvcName(e.target.value)}
                    className="w-full bg-[#111D35] border border-[#1C2F4A] rounded-xl px-3 py-2 text-xs text-white outline-none focus:border-[#00F0FF]"
                  />
                </div>
                <div>
                  <label className="text-[10px] font-bold text-[#8CA4C0] uppercase block mb-1">Precio (MXN)</label>
                  <input
                    type="number"
                    required
                    placeholder="350"
                    value={newSvcPrice}
                    onChange={e => setNewSvcPrice(e.target.value)}
                    className="w-full bg-[#111D35] border border-[#1C2F4A] rounded-xl px-3 py-2 text-xs text-white outline-none focus:border-[#00F0FF]"
                  />
                </div>
                <div>
                  <label className="text-[10px] font-bold text-[#8CA4C0] uppercase block mb-1">Duración / Buffer (min)</label>
                  <div className="flex gap-1.5">
                    <input
                      type="number"
                      placeholder="45"
                      value={newSvcDuration}
                      onChange={e => setNewSvcDuration(e.target.value)}
                      className="w-1/2 bg-[#111D35] border border-[#1C2F4A] rounded-xl px-2.5 py-2 text-xs text-white outline-none focus:border-[#00F0FF]"
                      title="Duración en minutos"
                    />
                    <input
                      type="number"
                      placeholder="15"
                      value={newSvcBuffer}
                      onChange={e => setNewSvcBuffer(e.target.value)}
                      className="w-1/2 bg-[#111D35] border border-[#1C2F4A] rounded-xl px-2.5 py-2 text-xs text-white outline-none focus:border-[#00F0FF]"
                      title="Buffer entre citas (min)"
                    />
                  </div>
                </div>
                <div className="sm:col-span-2 flex items-center gap-2">
                  <label className="flex items-center gap-2 text-xs text-amber-300 font-bold cursor-pointer">
                    <input
                      type="checkbox"
                      checked={newSvcVip}
                      onChange={e => setNewSvcVip(e.target.checked)}
                      className="accent-amber-400"
                    />
                    <Crown className="w-3.5 h-3.5" />
                    <span>Marcar como Servicio VIP / Urgencia</span>
                  </label>
                </div>
                <div>
                  <label className="text-[10px] font-bold text-[#8CA4C0] uppercase block mb-1">Tipo de Servicio</label>
                  <select
                    value={newSvcKind}
                    onChange={e => setNewSvcKind(e.target.value as ServiceKind)}
                    className="w-full bg-[#111D35] border border-[#1C2F4A] rounded-xl px-3 py-2 text-xs text-white outline-none"
                  >
                    <option value="base">Servicio Base</option>
                    <option value="retouch_2w">Retoque 2 semanas</option>
                    <option value="retouch_3w">Retoque 3 semanas</option>
                    <option value="renewal">Renovación</option>
                  </select>
                </div>
                <div>
                  <label className="text-[10px] font-bold text-[#8CA4C0] uppercase block mb-1">
                    {(newSvcKind === 'retouch_2w' || newSvcKind === 'retouch_3w') ? 'Servicio Base Padre' : 'Ciclo Renovación (días)'}
                  </label>
                  {(newSvcKind === 'retouch_2w' || newSvcKind === 'retouch_3w') ? (
                    <select
                      value={newSvcParentId}
                      onChange={e => setNewSvcParentId(e.target.value)}
                      required
                      className="w-full bg-[#111D35] border border-[#1C2F4A] rounded-xl px-3 py-2 text-xs text-white outline-none"
                    >
                      <option value="">Selecciona servicio base...</option>
                      {dbServices.filter(s => s.serviceKind === 'base').map(base => (
                        <option key={base.id} value={base.id}>{base.name}</option>
                      ))}
                    </select>
                  ) : (
                    <input
                      type="number"
                      min={1}
                      value={newSvcRenewalDays}
                      onChange={e => setNewSvcRenewalDays(e.target.value)}
                      className="w-full bg-[#111D35] border border-[#1C2F4A] rounded-xl px-3 py-2 text-xs text-white outline-none"
                    />
                  )}
                </div>
                <div className="sm:col-span-2 flex items-center gap-2">
                  <input
                    ref={svcNewFileRef}
                    type="file"
                    accept="image/*,video/mp4,video/webm"
                    onChange={handleNewServiceMediaUpload}
                    className="hidden"
                  />
                  <button
                    type="button"
                    disabled={uploadingMedia}
                    onClick={() => svcNewFileRef.current?.click()}
                    className="px-3 py-2 rounded-xl border border-[#1C2F4A] bg-[#111D35] text-xs font-bold text-[#00F0FF] flex items-center gap-1.5 cursor-pointer"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    <span>{newSvcMediaUrl ? `Media (${newSvcMediaType})` : 'Foto / Video servicio'}</span>
                  </button>
                </div>
                <div className="sm:col-span-2 flex items-end gap-2">
                  <button
                    type="submit"
                    disabled={savingServices}
                    className="flex-1 py-2 rounded-xl bg-[#00F0FF] text-[#070E1A] text-xs font-black uppercase tracking-wider cursor-pointer"
                  >
                    {savingServices ? 'Guardando...' : 'Crear'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowAddService(false)}
                    className="p-2 rounded-xl border border-[#1C2F4A] text-[#8CA4C0] hover:text-white cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </form>
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {(dbServices.length > 0 ? dbServices : activeServicesList).map(svc => (
                <div key={svc.id} className="bg-[#0D1B2E] border border-[#1C2F4A] rounded-2xl p-4 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    {(svc as any).mediaUrl ? (
                      (svc as any).mediaType === 'video' ? (
                        <video src={(svc as any).mediaUrl} autoPlay muted loop playsInline controls={false} className="w-10 h-10 rounded-xl object-cover shrink-0 border border-[#1C2F4A]" />
                      ) : (
                        <img src={(svc as any).mediaUrl} alt={svc.name} className="w-10 h-10 rounded-xl object-cover shrink-0 border border-[#1C2F4A]" />
                      )
                    ) : (
                      <div className="w-10 h-10 rounded-xl bg-[#111D35] border border-[#1C2F4A] flex items-center justify-center text-lg shrink-0">
                        {(svc as any).serviceKind === 'retouch_2w' || (svc as any).serviceKind === 'retouch_3w' ? '🔄' : '✨'}
                      </div>
                    )}
                    <div className="min-w-0">
                      <p className="text-sm font-black text-white truncate flex items-center gap-1.5">
                        <span>{svc.name}</span>
                        {(svc as any).serviceKind && (svc as any).serviceKind !== 'base' && (
                          <span className="px-1.5 py-0.5 rounded-full text-[9px] font-black bg-cyan-500/15 text-[#00F0FF] border border-cyan-500/30">
                            {(svc as any).serviceKind === 'retouch_2w' ? 'Retoque 2s' : (svc as any).serviceKind === 'retouch_3w' ? 'Retoque 3s' : 'Renovación'}
                          </span>
                        )}
                        {(svc as any).isVip && (
                          <span className="px-1.5 py-0.5 rounded-full text-[9px] font-black bg-amber-400/20 text-amber-300 border border-amber-400/40">
                            VIP
                          </span>
                        )}
                      </p>
                      <p className="text-xs text-[#8CA4C0]">
                        {svc.durationMinutes} min · +{(svc as any).bufferMinutes ?? 10}m buffer · {svc.category || 'General'}
                      </p>
                    </div>
                  </div>

                  {/* Edición explícita de Precio */}
                  <div className="flex items-center gap-2 shrink-0">
                    {editingPriceId === svc.id ? (
                      <div className="flex items-center gap-1">
                        <input
                          type="number"
                          value={tempPrice}
                          onChange={e => setTempPrice(Number(e.target.value))}
                          className="w-20 bg-[#111D35] border border-[#00F0FF] rounded-lg px-2 py-1 text-xs text-white outline-none"
                        />
                        <button
                          onClick={async () => {
                            await updateServicePrice(svc.id, tempPrice)
                            setEditingPriceId(null)
                          }}
                          className="p-1 rounded bg-[#00F0FF] text-[#070E1A] hover:opacity-90 cursor-pointer"
                          title="Confirmar precio"
                        >
                          <Check className="w-3.5 h-3.5" />
                        </button>
                        <button
                          onClick={() => setEditingPriceId(null)}
                          className="p-1 rounded bg-[#1C2F4A] text-white hover:opacity-90 cursor-pointer"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ) : (
                      <div className="flex items-center gap-1.5">
                        <span className="text-sm font-black text-[#E5A93C]">${svc.price.toLocaleString()} MXN</span>
                        <button
                          onClick={() => {
                            setEditingPriceId(svc.id)
                            setTempPrice(svc.price)
                          }}
                          className="p-1.5 rounded-lg bg-[#111D35] text-[#8CA4C0] hover:text-[#00F0FF] border border-[#1C2F4A] hover:border-[#00F0FF] transition cursor-pointer"
                          title="Editar Precio"
                        >
                          <Pencil className="w-3 h-3" />
                        </button>
                      </div>
                    )}

                    <input
                      type="file"
                      accept="image/*,video/mp4,video/webm"
                      ref={el => { svcCardFileRefs.current[svc.id] = el }}
                      onChange={e => handleExistingServiceMediaUpload(svc.id, e)}
                      className="hidden"
                    />
                    <button
                      type="button"
                      onClick={() => svcCardFileRefs.current[svc.id]?.click()}
                      disabled={uploadingMedia}
                      className="p-1.5 rounded-lg bg-[#111D35] text-[#8CA4C0] hover:text-[#00F0FF] border border-[#1C2F4A] transition cursor-pointer"
                      title="Subir foto/video"
                    >
                      <Camera className="w-3.5 h-3.5" />
                    </button>

                    {/* Toggle VIP */}
                    <button
                      onClick={() => updateServiceOptions(svc.id, { isVip: !(svc as any).isVip })}
                      className={`text-[10px] font-bold px-2 py-1 rounded-lg border transition cursor-pointer ${
                        (svc as any).isVip
                          ? 'bg-amber-400/20 text-amber-300 border-amber-400/40'
                          : 'bg-[#111D35] text-[#8CA4C0] border-[#1C2F4A]'
                      }`}
                      title="Marcar/Desmarcar Servicio VIP"
                    >
                      VIP
                    </button>

                    {/* Toggle activo */}
                    <button
                      onClick={() => toggleServiceActive(svc.id, !svc.isActive)}
                      className={`text-[10px] font-bold px-2 py-1 rounded-lg border transition cursor-pointer ${
                        svc.isActive !== false
                          ? 'bg-[#00D4AA]/15 text-[#00D4AA] border-[#00D4AA]/40'
                          : 'bg-red-500/15 text-red-400 border-red-500/40'
                      }`}
                    >
                      {svc.isActive !== false ? 'Activo' : 'Pausado'}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </main>
        )}

        {/* ─────────────────── FASE 2: GESTIÓN DE STAFF & SUBIDA DE AVATARES ──────── */}
        {section === 'staff' && (
          <main className="flex-1 p-4 md:p-6 pb-24 md:pb-6 overflow-auto space-y-5">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-lg font-black text-white">Gestión de Especialistas & Avatares</h2>
                <p className="text-xs text-[#8CA4C0] mt-0.5">Actualiza turnos, edita roles y sube fotos directamente a elevate-media</p>
              </div>
              <button
                onClick={() => setShowAddStaff(!showAddStaff)}
                className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#00F0FF] text-[#070E1A] text-xs font-black uppercase tracking-wider hover:shadow-[0_0_15px_rgba(0,240,255,0.4)] transition cursor-pointer"
              >
                <Plus className="w-4 h-4" /> Añadir Especialista
              </button>
            </div>

            {/* Formulario para añadir miembro de staff */}
            {showAddStaff && (
              <form onSubmit={handleCreateNewStaff} className="bg-[#0D1B2E] border border-[#00F0FF]/40 rounded-2xl p-4 grid grid-cols-1 sm:grid-cols-3 gap-3 animate-in fade-in duration-150">
                <div>
                  <label className="text-[10px] font-bold text-[#8CA4C0] uppercase block mb-1">Nombre Completo</label>
                  <input
                    type="text"
                    required
                    placeholder="ej. Mariana Torres"
                    value={newStaffName}
                    onChange={e => setNewStaffName(e.target.value)}
                    className="w-full bg-[#111D35] border border-[#1C2F4A] rounded-xl px-3 py-2 text-xs text-white outline-none focus:border-[#00F0FF]"
                  />
                </div>
                <div>
                  <label className="text-[10px] font-bold text-[#8CA4C0] uppercase block mb-1">Puesto / Rol</label>
                  <input
                    type="text"
                    required
                    placeholder="ej. Estilista Senior"
                    value={newStaffRole}
                    onChange={e => setNewStaffRole(e.target.value)}
                    className="w-full bg-[#111D35] border border-[#1C2F4A] rounded-xl px-3 py-2 text-xs text-white outline-none focus:border-[#00F0FF]"
                  />
                </div>
                <div className="flex items-end gap-2">
                  <button
                    type="submit"
                    disabled={savingStaff}
                    className="flex-1 py-2 rounded-xl bg-[#00F0FF] text-[#070E1A] text-xs font-black uppercase tracking-wider cursor-pointer"
                  >
                    {savingStaff ? 'Guardando...' : 'Añadir'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowAddStaff(false)}
                    className="p-2 rounded-xl border border-[#1C2F4A] text-[#8CA4C0] hover:text-white cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </form>
            )}
            
            <div className="space-y-3">
              {dbStaff.length === 0 ? (
                <div className="bg-[#0D1B2E] border border-[#1C2F4A] rounded-2xl p-8 text-center text-xs text-[#8CA4C0]">
                  Aún no hay especialistas registrados. Usa "+ Nuevo Especialista" para agregar tu equipo.
                </div>
              ) : dbStaff.map(sp => {
                const currentStatus = sp.status as 'disponible' | 'ocupado' | 'descanso'
                return (
                  <div key={sp.id} className="bg-[#0D1B2E] border border-[#1C2F4A] rounded-2xl p-4 flex flex-col md:flex-row md:items-center gap-4">
                    
                    {/* Avatar con botón visual de Subir Imagen */}
                    <div className="relative group shrink-0">
                      <img
                        src={sp.avatarUrl || 'https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?w=80&auto=format&fit=crop'}
                        alt={sp.name}
                        className="w-14 h-14 rounded-full object-cover border-2 border-[#1C2F4A]"
                      />
                      
                      {/* Input file oculto */}
                      <input
                        type="file"
                        accept="image/*"
                        ref={el => { avatarFileRefs.current[sp.id] = el }}
                        onChange={e => handleStaffAvatarUpload(sp.id, e)}
                        className="hidden"
                      />

                      {/* Botón visual de subida de imagen */}
                      <button
                        type="button"
                        onClick={() => avatarFileRefs.current[sp.id]?.click()}
                        disabled={uploadingMedia}
                        className="absolute inset-0 bg-black/60 rounded-full flex flex-col items-center justify-center opacity-0 group-hover:opacity-100 transition text-[9px] font-bold text-white cursor-pointer"
                        title="Subir nueva foto"
                      >
                        {uploadingMedia ? <Loader2 className="w-4 h-4 animate-spin text-[#00F0FF]" /> : <Camera className="w-4 h-4" />}
                        <span>Foto</span>
                      </button>
                    </div>
                    
                    <div className="flex-1">
                      <div className="flex items-center gap-2 mb-1">
                        <p className="text-sm font-black text-white">{sp.name}</p>
                        <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${statusConfig[currentStatus].cellClass}`}>
                          {statusConfig[currentStatus].label}
                        </span>
                        
                        {/* Botón visual de Editar Staff */}
                        <button
                          type="button"
                          onClick={() => avatarFileRefs.current[sp.id]?.click()}
                          className="flex items-center gap-1 text-[10px] text-[#00F0FF] bg-[#00F0FF]/10 hover:bg-[#00F0FF]/20 px-2 py-0.5 rounded-lg border border-[#00F0FF]/30 transition cursor-pointer"
                        >
                          <Pencil className="w-2.5 h-2.5" />
                          <span>Editar Foto</span>
                        </button>
                      </div>
                      <p className="text-xs text-[#8CA4C0]">{sp.role}</p>
                    </div>

                    {/* Selector de disponibilidad directa */}
                    <div className="flex items-center gap-1.5 bg-[#111D35] p-1 rounded-xl border border-[#1C2F4A]">
                      {(['disponible', 'ocupado', 'descanso'] as const).map(st => (
                        <button
                          key={st}
                          disabled={savingStaff}
                          onClick={async () => {
                            await toggleStaffStatus(sp.id, st)
                          }}
                          className={`text-[11px] font-bold px-2.5 py-1.5 rounded-lg transition capitalize cursor-pointer ${
                            currentStatus === st
                              ? 'bg-[#00F0FF] text-[#070E1A] shadow'
                              : 'text-[#8CA4C0] hover:text-white hover:bg-[#1C2F4A]'
                          }`}
                        >
                          {st}
                        </button>
                      ))}
                    </div>

                    <div className="text-right shrink-0">
                      <p className="text-xs text-[#8CA4C0]">Retención</p>
                      <p className="text-base font-black text-[#00F0FF]">{sp.retentionRate}%</p>
                      <p className="text-[10px] text-[#8CA4C0]">{sp.avgDurationMinutes}m / servicio</p>
                    </div>
                  </div>
                )
              })}
            </div>
          </main>
        )}

        {/* ─────────────────── CONTABILIDAD & CLABE EDITABLE (100% REAL) ────────────────── */}
        {section === 'contabilidad' && (
          <main className="flex-1 p-4 md:p-6 pb-24 md:pb-6 overflow-auto space-y-5">
            <h2 className="text-lg font-black text-white">Contabilidad & Desglose Real (30 días)</h2>
            
            {/* Card CLABE con edición explícita */}
            <div className="bg-[#0D1B2E] border border-[#1C2F4A] rounded-2xl p-5">
              <div className="flex items-center justify-between mb-3">
                <div>
                  <p className="text-sm font-black text-white">Cuenta de Dispersión Automática (CLABE)</p>
                  <p className="text-xs text-[#8CA4C0]">Los ingresos de reservas en línea se depositan a esta cuenta</p>
                </div>
                {!editingClabe ? (
                  <button
                    onClick={() => setEditingClabe(true)}
                    className="flex items-center gap-1 px-3 py-1.5 rounded-xl bg-[#111D35] border border-[#1C2F4A] text-xs font-bold text-[#00F0FF] hover:border-[#00F0FF] transition cursor-pointer"
                  >
                    <Pencil className="w-3.5 h-3.5" /> Editar CLABE
                  </button>
                ) : null}
              </div>

              {editingClabe ? (
                <div className="flex items-center gap-3 bg-[#111D35] p-3 rounded-xl border border-[#00F0FF]">
                  <input
                    type="text"
                    value={clabeInput}
                    onChange={e => setClabeInput(e.target.value)}
                    placeholder="Ingresa los 18 dígitos de tu CLABE"
                    className="bg-transparent text-sm font-mono text-white outline-none flex-1"
                  />
                  <button
                    onClick={handleSaveClabe}
                    disabled={savingConfig}
                    className="px-3 py-1.5 rounded-lg bg-[#00F0FF] text-[#070E1A] text-xs font-bold uppercase cursor-pointer"
                  >
                    Guardar
                  </button>
                  <button
                    onClick={() => setEditingClabe(false)}
                    className="px-3 py-1.5 rounded-lg bg-[#1C2F4A] text-white text-xs font-bold cursor-pointer"
                  >
                    Cancelar
                  </button>
                </div>
              ) : (
                <div className="bg-[#111D35] p-3 rounded-xl border border-[#1C2F4A] flex items-center justify-between">
                  <span className="font-mono text-white text-sm tracking-wider">
                    {business?.clabePayout || 'Sin CLABE configurada'}
                  </span>
                  {clabeSaved && <span className="text-xs text-emerald-400 font-bold">✓ Actualizado</span>}
                </div>
              )}
            </div>

            {/* Barra de Progreso "Tu App Propia ($2,500 MXN)" + Esquema $160 -> $185 */}
            <div className="bg-[#0D1B2E] border border-[#00F0FF]/35 rounded-2xl p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-[10px] font-black text-[#00F0FF] uppercase tracking-wider">
                    Financiamiento de Construcción · Plan {analytics.maintenance_plan === 'fixed' ? 'Fijo' : 'Flexible ($0/mes)'}
                  </p>
                  <h3 className="text-base font-black text-white">
                    Tu App Propia (${Number(analytics.setup_total_amount ?? 2500).toLocaleString()} MXN)
                  </h3>
                </div>
                <span className="px-3 py-1 rounded-full text-xs font-black bg-[#00F0FF]/15 text-[#00F0FF] border border-[#00F0FF]/40">
                  {Number(analytics.setup_progress_pct ?? 0)}% cubierto
                </span>
              </div>

              <div className="h-3 rounded-full bg-[#111D35] border border-[#1C2F4A] overflow-hidden">
                <div
                  className="h-full bg-gradient-to-r from-[#00F0FF] to-[#00D4AA] transition-all duration-500"
                  style={{ width: `${Math.min(100, Number(analytics.setup_progress_pct ?? 0))}%` }}
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                <div className="bg-[#111D35] border border-[#1C2F4A] rounded-xl p-3">
                  <p className="text-[#8CA4C0]">Abonado ($25/cita)</p>
                  <p className="text-base font-black text-emerald-400 mt-0.5">
                    ${Number(analytics.setup_paid_amount ?? 0).toLocaleString()} MXN
                  </p>
                </div>
                <div className="bg-[#111D35] border border-[#1C2F4A] rounded-xl p-3">
                  <p className="text-[#8CA4C0]">Saldo pendiente de app</p>
                  <p className="text-base font-black text-[#E5A93C] mt-0.5">
                    ${Math.max(0, Number(analytics.setup_total_amount ?? 2500) - Number(analytics.setup_paid_amount ?? 0)).toLocaleString()} MXN
                  </p>
                </div>
                <div className="bg-[#111D35] border border-[#1C2F4A] rounded-xl p-3">
                  <p className="text-[#8CA4C0]">Neto actual al estudio por anticipo</p>
                  <p className="text-base font-black text-[#00F0FF] mt-0.5">
                    ${Number(analytics.current_net_per_deposit ?? 160).toLocaleString()} MXN
                    <span className="text-[10px] text-[#8CA4C0] font-normal ml-1">
                      {Number(analytics.setup_paid_amount ?? 0) >= Number(analytics.setup_total_amount ?? 2500)
                        ? '(Etapa 2 liquidada)'
                        : '(→ $185 al liquidar)'}
                    </span>
                  </p>
                </div>
              </div>
            </div>

            {/* Indicador de Saldo a cuenta por citas SPEI (platform_balance_due) */}
            <div className="bg-[#0D1B2E] border border-amber-500/35 rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center shrink-0">
                  <Landmark className="w-5 h-5 text-amber-400" />
                </div>
                <div>
                  <p className="text-[10px] font-black text-amber-300 uppercase tracking-wider">
                    Compensación de Citas SPEI Directas
                  </p>
                  <h3 className="text-sm font-black text-white">
                    Saldo a cuenta por citas SPEI: ${Number(analytics.platform_balance_due ?? business?.platformBalanceDue ?? 0).toLocaleString()} MXN
                  </h3>
                  <p className="text-xs text-[#8CA4C0] mt-0.5 leading-snug">
                    Cuando tus clientas pagan por SPEI directo a tu CLABE (sin comisión Stripe), la cuota de mantenimiento ($15) + abono a tu app ($25) se compensa automáticamente en tus siguientes anticipos con tarjeta.
                  </p>
                </div>
              </div>
              <div className="text-left sm:text-right shrink-0">
                <span className="text-[10px] font-bold text-[#8CA4C0] uppercase block">SPEI por validar</span>
                <span className="text-base font-black text-[#00F0FF]">{analytics.pending_spei_count ?? 0} citas</span>
              </div>
            </div>

            <div className="bg-[#0D1B2E] border border-[#1C2F4A] rounded-2xl p-5 mb-4">
              <div className="flex items-center justify-between mb-4">
                <p className="text-sm font-black text-white">Balance Financiero Real (Últimos {analytics.period_days} días)</p>
                <span className="px-3 py-1 rounded-full text-xs font-bold bg-[#00D4AA]/20 text-[#00D4AA] border border-[#00D4AA]/40">
                  En vivo Supabase
                </span>
              </div>
              {[
                { label: 'Ingresos Brutos Totales (no canceladas)', value: `$${analytics.total_revenue.toLocaleString()} MXN`, color: '#00F0FF' },
                { label: 'Anticipos Brutos Recibidos ($200/cita)',  value: `$${Number(analytics.gross_deposits ?? analytics.deposits_received).toLocaleString()} MXN`, color: '#00D4AA' },
                { label: 'Retención Mantenimiento ($15/cita)',     value: `-$${Number(analytics.total_maintenance_fees ?? 0).toLocaleString()} MXN`, color: '#F59E0B' },
                { label: 'Abonos Construcción App ($25/cita)',     value: `-$${Number(analytics.total_setup_installments ?? 0).toLocaleString()} MXN`, color: '#E5A93C' },
                { label: 'Neto Real para el Estudio (Anticipos)',   value: `$${Number(analytics.net_business_deposits ?? 0).toLocaleString()} MXN`, color: '#00D4AA' },
                { label: 'Saldo Restante por Cobrar en Estudio',   value: `$${analytics.remaining_receivable.toLocaleString()} MXN`, color: '#FFFFFF' },
                { label: 'Ticket Promedio',                        value: `$${analytics.avg_ticket.toLocaleString()} MXN`, color: '#FFFFFF' },
                { label: 'Completadas / Canceladas / No-Show',     value: `${analytics.completed_count} comp. · ${analytics.cancelled_count} canc. · ${analytics.no_show_count ?? 0} no-show`, color: '#8CA4C0' },
              ].map(r => (
                <div key={r.label} className="flex items-center justify-between py-3 border-b border-[#1C2F4A] last:border-0">
                  <span className="text-sm text-[#8CA4C0]">{r.label}</span>
                  <span className="text-sm font-black" style={{ color: r.color }}>{r.value}</span>
                </div>
              ))}
            </div>
          </main>
        )}

        {/* ─────────────────── INVENTARIO REAL (public.inventory_stock) ──────────────────── */}
        {section === 'inventario' && (
          <main className="flex-1 p-4 md:p-6 pb-24 md:pb-6 overflow-auto">
            <Suspense fallback={<div className="py-12 text-center text-xs text-[#8CA4C0]">Cargando Inventario...</div>}>
              <InventorySection
                items={inventoryItems}
                loading={loadingInventory}
                saving={savingInventory}
                error={inventoryError}
                categoryLabel={categoryPreset.label}
                categoryIcon={categoryPreset.icon}
                onCreateItem={createInventoryItem}
                onUpdateItem={updateInventoryItem}
                onAdjustStock={adjustStock}
                onDeleteItem={deleteInventoryItem}
              />
            </Suspense>
          </main>
        )}

        {/* ─────────────────── MI PERFIL, DATOS BANCARIOS SPEI Y REGLAS (C1.4) ────────────────── */}
        {section === 'perfil' && (
          <main className="flex-1 p-4 md:p-6 pb-24 md:pb-6 overflow-auto">
            <Suspense fallback={<div className="py-12 text-center text-xs text-[#8CA4C0]">Cargando Perfil...</div>}>
              <PartnerProfileSection
                partnerName={partnerName}
                business={business}
                saving={savingConfig}
                configError={configError}
                onSaveBankAndSpei={updateBankAndSpeiDetails}
                onSaveBookingRules={updateBookingRules}
              />
            </Suspense>
          </main>
        )}

        {/* ─────────────────── FASE 2: AJUSTES & SUBIDA DE BANNER / PORTADA ───── */}
        {section === 'ajustes' && (
          <main className="flex-1 p-4 md:p-6 pb-24 md:pb-6 overflow-auto space-y-6">
            <h2 className="text-lg font-black text-white">Ajustes del Negocio & Portada B2C</h2>

            {/* Card Visual de Banner y Portada con useStorageUpload */}
            <div className="bg-[#0D1B2E] border border-[#1C2F4A] rounded-2xl p-5 space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-black text-white">Imagen de Portada & Banner</h3>
                  <p className="text-xs text-[#8CA4C0]">Esta imagen aparecerá en el encabezado de tu negocio en la app de clientes</p>
                </div>
                
                {/* Botón visual de Subir Imagen */}
                <input
                  type="file"
                  accept="image/*"
                  ref={bannerFileRef}
                  onChange={handleBannerUpload}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => bannerFileRef.current?.click()}
                  disabled={uploadingMedia}
                  className="flex items-center gap-2 px-3.5 py-2 rounded-xl bg-gradient-to-r from-[#00F0FF] to-[#00D4AA] text-[#070E1A] text-xs font-black uppercase tracking-wider hover:shadow-[0_0_15px_rgba(0,240,255,0.4)] transition cursor-pointer disabled:opacity-50"
                >
                  {uploadingMedia ? (
                    <Loader2 className="w-4 h-4 animate-spin text-[#070E1A]" />
                  ) : (
                    <Upload className="w-4 h-4" />
                  )}
                  <span>Subir Imagen</span>
                </button>
              </div>

              {bannerSuccess && (
                <div className="p-2.5 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-400 text-xs font-bold flex items-center gap-2">
                  <Check className="w-4 h-4" /> Portada actualizada y sincronizada en Supabase
                </div>
              )}

              {/* Vista previa del banner */}
              <div className="relative h-44 rounded-2xl overflow-hidden border border-[#1C2F4A] bg-gradient-to-r from-[#0A1628] via-[#11233E] to-[#0D1B2E] flex flex-col justify-end p-5">
                {business?.bannerUrl ? (
                  <img src={business.bannerUrl} alt="Portada" className="absolute inset-0 w-full h-full object-cover opacity-60" />
                ) : (
                  <div className="absolute inset-0 opacity-20 bg-[radial-gradient(#00F0FF_1px,transparent_1px)] [background-size:16px_16px]" />
                )}
                <div className="absolute inset-0 bg-gradient-to-t from-[#070E1A] via-transparent to-transparent opacity-90" />
                <div className="relative z-10">
                  <span className="inline-block px-2 py-0.5 rounded-full bg-[#E5A93C] text-[#070E1A] text-[9px] font-black uppercase mb-1">
                    Vista Previa de Banner
                  </span>
                  <p className="text-white font-black text-lg">{editName || 'Tu Negocio'}</p>
                  <p className="text-[#8CA4C0] text-xs">{editSubtitle || 'Slogan de tu negocio'}</p>
                </div>
              </div>
            </div>
            
            {/* Formulario de información general con indicadores de edición */}
            <form onSubmit={handleSaveProfile} className="bg-[#0D1B2E] border border-[#1C2F4A] rounded-2xl p-5 space-y-5">
              
              {/* Nombre */}
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="text-xs font-bold text-[#8CA4C0] uppercase tracking-wider block">
                    Nombre del Negocio (Visible en App B2C)
                  </label>
                  <span className="text-[10px] text-[#00F0FF] flex items-center gap-1 font-semibold">
                    <Pencil className="w-2.5 h-2.5" /> Campo editable
                  </span>
                </div>
                <input
                  type="text"
                  value={editName}
                  onChange={e => setEditName(e.target.value)}
                  required
                  className="w-full bg-[#111D35] border border-[#1C2F4A] rounded-xl px-4 py-3 text-sm text-white focus:border-[#00F0FF] outline-none transition"
                />
              </div>

              {/* Subtítulo / Slogan */}
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="text-xs font-bold text-[#8CA4C0] uppercase tracking-wider block">
                    Slogan o Especialidad
                  </label>
                  <span className="text-[10px] text-[#00F0FF] flex items-center gap-1 font-semibold">
                    <Pencil className="w-2.5 h-2.5" /> Campo editable
                  </span>
                </div>
                <input
                  type="text"
                  value={editSubtitle}
                  onChange={e => setEditSubtitle(e.target.value)}
                  placeholder="ej. Cortes Urbanos y Grooming Profesional"
                  className="w-full bg-[#111D35] border border-[#1C2F4A] rounded-xl px-4 py-3 text-sm text-white focus:border-[#00F0FF] outline-none transition"
                />
              </div>

              {/* Dirección */}
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="text-xs font-bold text-[#8CA4C0] uppercase tracking-wider block">
                    Dirección Física
                  </label>
                  <span className="text-[10px] text-[#00F0FF] flex items-center gap-1 font-semibold">
                    <Pencil className="w-2.5 h-2.5" /> Campo editable
                  </span>
                </div>
                <input
                  type="text"
                  value={editAddress}
                  onChange={e => setEditAddress(e.target.value)}
                  required
                  className="w-full bg-[#111D35] border border-[#1C2F4A] rounded-xl px-4 py-3 text-sm text-white focus:border-[#00F0FF] outline-none transition"
                />
              </div>

              {/* WhatsApp del Negocio */}
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="text-xs font-bold text-[#8CA4C0] uppercase tracking-wider block">
                    WhatsApp de Confirmaciones (10 dígitos o con lada)
                  </label>
                  <span className="text-[10px] text-[#00F0FF] flex items-center gap-1 font-semibold">
                    <Pencil className="w-2.5 h-2.5" /> Para botón de confirmación B2C
                  </span>
                </div>
                <input
                  type="tel"
                  value={editWhatsapp}
                  onChange={e => setEditWhatsapp(e.target.value)}
                  placeholder="ej. 5215512345678"
                  className="w-full bg-[#111D35] border border-[#1C2F4A] rounded-xl px-4 py-3 text-sm text-white focus:border-[#00F0FF] outline-none transition"
                />
              </div>

              {/* Botón Guardar */}
              <div className="pt-2 flex items-center gap-3">
                <button
                  type="submit"
                  disabled={savingConfig}
                  className="flex-1 py-3.5 rounded-xl text-sm font-black flex items-center justify-center gap-2
                    bg-[#00F0FF] text-[#070E1A] hover:shadow-[0_0_20px_rgba(0,240,255,0.4)] transition disabled:opacity-50 cursor-pointer"
                >
                  {savingConfig ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : profileSaved ? (
                    <>
                      <Check className="w-4 h-4" /> Cambios Guardados en la Nube
                    </>
                  ) : (
                    <>
                      <Save className="w-4 h-4" /> Guardar Perfil del Negocio
                    </>
                  )}
                </button>
              </div>

              <div className="h-px bg-[#1C2F4A] my-4" />

              {/* Switch: Permitir apartar y pagar en local (C1.1) */}
              <div className="flex items-center justify-between p-4 rounded-xl bg-[#111D35] border border-[#1C2F4A]">
                <div>
                  <p className="text-sm font-black text-white">Permitir apartar y pagar en local</p>
                  <p className="text-xs text-[#8CA4C0] mt-0.5">
                    Tus clientas podrán agendar sin tarjeta desde WhatsApp y liquidar en tu local.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={savingConfig}
                  onClick={() => toggleAllowPayAtVenue(!(business?.allowPayAtVenue !== false))}
                  className={`px-3.5 py-2 rounded-xl text-xs font-black border transition cursor-pointer ${
                    business?.allowPayAtVenue !== false
                      ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                      : 'bg-red-500/15 text-red-300 border-red-500/30'
                  }`}
                >
                  {business?.allowPayAtVenue !== false ? 'Activado ✓' : 'Solo Stripe'}
                </button>
              </div>

              {/* Panel de Políticas de Anticipo y Cancelación (C1.2) */}
              <div className="p-4 rounded-xl bg-[#111D35] border border-[#1C2F4A] space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <p className="text-sm font-black text-white">Políticas de Anticipo y Cancelación</p>
                    <p className="text-xs text-[#8CA4C0]">Configura cobro de anticipo en Stripe y ventana mínima de autogestión</p>
                  </div>
                  <button
                    type="button"
                    disabled={savingConfig}
                    onClick={handleSaveBookingPolicies}
                    className="px-3.5 py-2 rounded-xl bg-[#00F0FF] text-[#070E1A] text-xs font-black cursor-pointer shrink-0"
                  >
                    {policiesSaved ? '¡Guardado!' : 'Guardar Políticas'}
                  </button>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="text-[10px] font-bold text-[#8CA4C0] uppercase block mb-1">Tipo de Anticipo</label>
                    <select
                      value={editDepositType}
                      onChange={e => setEditDepositType(e.target.value as DepositType)}
                      className="w-full bg-[#070E1A] border border-white/15 rounded-lg px-3 py-2 text-xs text-white outline-none"
                    >
                      <option value="none">Sin anticipo</option>
                      <option value="fixed">Monto fijo (MXN)</option>
                      <option value="percent">Porcentaje (%)</option>
                    </select>
                  </div>
                  <div>
                    <label className="text-[10px] font-bold text-[#8CA4C0] uppercase block mb-1">
                      {editDepositType === 'percent' ? 'Porcentaje (%)' : 'Monto Anticipo (MXN)'}
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={editDepositType === 'percent' ? 100 : undefined}
                      disabled={editDepositType === 'none'}
                      value={editDepositValue}
                      onChange={e => setEditDepositValue(e.target.value)}
                      className="w-full bg-[#070E1A] border border-white/15 rounded-lg px-3 py-2 text-xs text-white outline-none disabled:opacity-40"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] font-bold text-[#8CA4C0] uppercase block mb-1">
                      Ventana cancelación (horas antes)
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={168}
                      value={editCancelHours}
                      onChange={e => setEditCancelHours(e.target.value)}
                      className="w-full bg-[#070E1A] border border-white/15 rounded-lg px-3 py-2 text-xs text-white outline-none"
                    />
                  </div>
                </div>
              </div>

              {/* Configuración de Horarios Laborales (working_hours) */}
              <div className="p-4 rounded-xl bg-[#111D35] border border-[#1C2F4A] space-y-3">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-sm font-black text-white">Horarios Laborales (Motor de Agenda)</p>
                    <p className="text-xs text-[#8CA4C0]">Define qué días y horas se muestran disponibles en tu agenda B2C</p>
                  </div>
                  <button
                    type="button"
                    disabled={savingConfig}
                    onClick={handleSaveWorkingHours}
                    className="px-3.5 py-2 rounded-xl bg-[#00F0FF] text-[#070E1A] text-xs font-black cursor-pointer"
                  >
                    {hoursSaved ? '¡Guardado!' : 'Guardar Horarios'}
                  </button>
                </div>
                <div className="space-y-2">
                  {DAY_LABELS.map(({ key, label }) => {
                    const dayCfg = editWorkingHours[key] || DEFAULT_WORKING_HOURS[key]
                    return (
                      <div key={key} className="flex flex-wrap items-center justify-between gap-2 py-1.5 border-b border-white/5 last:border-0">
                        <label className="flex items-center gap-2 text-xs font-bold text-white w-28 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={dayCfg.active}
                            onChange={e => setEditWorkingHours(prev => ({
                              ...prev,
                              [key]: { ...dayCfg, active: e.target.checked },
                            }))}
                            className="accent-[#00F0FF]"
                          />
                          <span>{label}</span>
                        </label>
                        {dayCfg.active ? (
                          <div className="flex items-center gap-2">
                            <input
                              type="time"
                              value={dayCfg.start}
                              onChange={e => setEditWorkingHours(prev => ({
                                ...prev,
                                [key]: { ...dayCfg, start: e.target.value },
                              }))}
                              className="bg-[#070E1A] border border-white/15 rounded-lg px-2 py-1 text-xs text-white outline-none"
                            />
                            <span className="text-xs text-[#8CA4C0]">a</span>
                            <input
                              type="time"
                              value={dayCfg.end}
                              onChange={e => setEditWorkingHours(prev => ({
                                ...prev,
                                [key]: { ...dayCfg, end: e.target.value },
                              }))}
                              className="bg-[#070E1A] border border-white/15 rounded-lg px-2 py-1 text-xs text-white outline-none"
                            />
                          </div>
                        ) : (
                          <span className="text-xs text-[#8CA4C0] italic">Cerrado</span>
                        )}
                      </div>
                    )
                  })}
                </div>
              </div>

              <button
                type="button"
                onClick={onLogout}
                className="w-full py-3 rounded-xl border border-[#E53935]/40 text-[#E53935] text-sm font-bold hover:bg-[#E53935]/10 transition flex items-center justify-center gap-2 cursor-pointer"
              >
                <LogOut className="w-4 h-4" /> Cerrar Sesión del Socio
              </button>
            </form>
          </main>
        )}

        {/* Drawer móvil "Más" (Servicios, Staff, Finanzas, Inventario, Ajustes) */}
        {mobileMoreOpen && (
          <div className="md:hidden fixed inset-0 z-40 bg-black/60 backdrop-blur-xs flex flex-col justify-end" onClick={() => setMobileMoreOpen(false)}>
            <div className="bg-[#0D1B2E] border-t border-[#1C2F4A] rounded-t-3xl p-4 pb-20 space-y-2" onClick={e => e.stopPropagation()}>
              <div className="flex items-center justify-between px-1 pb-2 border-b border-[#1C2F4A]">
                <span className="text-xs font-black text-[#00F0FF] uppercase tracking-wider">Más Módulos</span>
                <button type="button" onClick={() => setMobileMoreOpen(false)} className="p-1 text-[#8CA4C0] hover:text-white">
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="grid grid-cols-2 gap-2">
                {nav.filter(n => ['servicios', 'staff', 'contabilidad', 'inventario', 'perfil', 'ajustes'].includes(n.id)).map(n => (
                  <button
                    key={n.id}
                    type="button"
                    onClick={() => {
                      setSection(n.id as Section)
                      setMobileMoreOpen(false)
                    }}
                    className={`flex items-center gap-2.5 px-3.5 py-3 rounded-xl text-xs font-bold border transition cursor-pointer ${
                      section === n.id
                        ? 'bg-[#111D35] text-[#00F0FF] border-[#00F0FF]/50'
                        : 'bg-[#070E1A]/60 text-[#8CA4C0] border-[#1C2F4A]'
                    }`}
                  >
                    {n.icon}
                    <span>{n.label}</span>
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => { setMobileMoreOpen(false); onLogout() }}
                  className="flex items-center gap-2.5 px-3.5 py-3 rounded-xl text-xs font-bold border border-[#E53935]/30 bg-[#E53935]/10 text-[#E53935] cursor-pointer"
                >
                  <LogOut className="w-4 h-4" />
                  <span>Cerrar Sesión</span>
                </button>
              </div>
            </div>
          </div>
        )}

        {/* ── Bottom nav (mobile only: 4 principales + Más para evitar overflow) ──────────────────────── */}
        <nav className="md:hidden fixed bottom-0 inset-x-0 z-40 bg-[#0D1B2E] border-t border-[#1C2F4A] flex shrink-0">
          {nav.filter(n => ['cockpit', 'agenda', 'clientas', 'escaparate'].includes(n.id)).map(n => (
            <button
              key={n.id}
              type="button"
              onClick={() => { setSection(n.id as Section); setMobileMoreOpen(false) }}
              className={`flex-1 min-w-0 flex flex-col items-center gap-1 py-2.5 px-1 transition cursor-pointer ${
                section === n.id ? 'text-[#00F0FF]' : 'text-[#8CA4C0]'
              }`}
            >
              {n.icon}
              <span className="text-[10px] font-bold truncate max-w-full">{n.label}</span>
            </button>
          ))}
          <button
            type="button"
            onClick={() => setMobileMoreOpen(v => !v)}
            className={`flex-1 min-w-0 flex flex-col items-center gap-1 py-2.5 px-1 transition cursor-pointer ${
              mobileMoreOpen || ['servicios', 'staff', 'contabilidad', 'inventario', 'perfil', 'ajustes'].includes(section)
                ? 'text-[#00F0FF]'
                : 'text-[#8CA4C0]'
            }`}
          >
            <Menu className="w-4 h-4" />
            <span className="text-[10px] font-bold">Más</span>
          </button>
        </nav>
      </div>

      {/* Notificaciones Realtime + Pop-up en vivo + Panel B2B */}
      <Suspense fallback={null}>
        <B2BNotificationCenter
          businessId={business?.id}
          isOpen={notifOpen}
          onClose={() => setNotifOpen(false)}
          onUnreadChange={setNotifUnread}
          onNavigateToAgenda={() => setSection('agenda')}
        />
      </Suspense>

      {/* ── FASE 3: SIMULADOR DE VISTA PREVIA (MODAL WOW DE IPHONE) ── */}
      {showPreviewModal && (
        <Suspense fallback={null}>
          <AppPreviewModal
            isOpen={showPreviewModal}
            onClose={() => setShowPreviewModal(false)}
            business={{
              name: editName || business?.name || 'Mi Negocio',
              subtitle: editSubtitle || business?.subtitle,
              address: editAddress || business?.address || '',
              schedule: business?.schedule || 'Lun a Sáb: 10:00 – 20:00',
              isOpen: isBusinessOpen,
              bannerUrl: business?.bannerUrl,
              logoUrl: storefrontLogoUrl,
              type: categoryPreset.label || business?.type || 'Barbería',
              primaryColor: storefrontPrimaryColor,
              accentColor: storefrontAccentColor,
              ctaText: storefrontCtaText,
              promoBanners: storefrontBanners,
            }}
            services={activeServicesList}
            staff={activeStaffList}
          />
        </Suspense>
      )}
    </div>
  )
}

