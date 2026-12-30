import React, { useState, useEffect, useRef, useMemo, useCallback, Suspense, lazy } from 'react'
import { supabase } from '../lib/supabase'
import { ElevateLogo } from '../components/ElevateLogo'
import { CategoryIcon } from '../components/CategoryIcon'
import {
  LayoutDashboard, Calendar, UserCheck, Briefcase, Users, Package, Store,
  Wallet, User, Settings, LogOut, Bell, BellOff, AlertTriangle, Check, Save, Loader2,
  Smartphone, Pencil, Upload, Plus, Globe, PauseCircle, Rocket, Camera, X,
  Palette, Image as ImageIcon, MousePointerClick, Copy, Crown, Menu, Landmark,
  TrendingUp, Activity, Building2, ArrowRight, Lock, Unlock, QrCode, Navigation,
  Trash2, ShieldCheck, Sparkles, Tag, CalendarClock, CalendarSync, LifeBuoy, CheckCircle2, Crop, MapPin
} from 'lucide-react'
import { extractPaletteFromFile, extractPaletteFromUrl, type ExtractedPalette } from '../lib/colorExtractor'
import { isVideoFile } from '../lib/mediaUtils'
import { isValidCoords } from '../lib/locationParser'
import { QRCodeCanvas } from 'qrcode.react'
import {
  B2B_THEMES,
  applyB2BTheme,
  getStoredB2BTheme,
  isValidB2BTheme,
  type B2BThemeId,
} from '../data/b2bThemes'
import { getVerticalPersonality, VERTICAL_LIST, MODULE_META } from '../data/verticalPersonalities'
import { CATEGORY_PRESETS } from '../data/categoryPresets'
import { useBusinessConfig, PromoBanner } from '../hooks/useBusinessConfig'
import { LEGAL_VERSION_B2B } from '../lib/legalConstants'
import { reportElevateEvent } from '../lib/elevateTelemetry'
import {
  getBusinessPushStatus,
  subscribeBusinessWebPush,
  unsubscribeBusinessWebPush,
  B2B_PUSH_PREF_EVENT,
  type BusinessPushStatus,
} from '../lib/pushSubscription'
import { SupportModal } from '../components/SupportModal'
import { LivePhonePreview } from '../components/LivePhonePreview'
import { VerifiedLocationPicker } from '../components/VerifiedLocationPicker'
import { ImageCropEditorModal, type CropBackgroundMode } from '../components/ImageCropEditorModal'
import { useManageStaff, type StaffSpecialist } from '../hooks/useManageStaff'
import { useManageServices } from '../hooks/useManageServices'
import { useStorageUpload } from '../hooks/useStorageUpload'
import { useBusinessAnalytics } from '../hooks/useBusinessAnalytics'
import { useManageInventory } from '../hooks/useManageInventory'
import { useManageClients, isClientDueForRetouch } from '../hooks/useManageClients'
import { useManagePromotions } from '../hooks/useManagePromotions'
import { DEFAULT_WORKING_HOURS, getDefaultVerticalModules, type DayKey, type DepositType, type MediaType, type ServiceKind, type ServiceMediaItem, type VerticalKey, type VerticalModulesConfig, type WorkingHours } from '../types'

import { lazyWithRetry } from '../lib/chunkRecovery'

const AppPreviewModal = lazyWithRetry(() => import('../components/AppPreviewModal').then(m => ({ default: m.AppPreviewModal })))
const AgendaSection = lazyWithRetry(() => import('../components/AgendaSection').then(m => ({ default: m.AgendaSection })))
const InventorySection = lazyWithRetry(() => import('../components/InventorySection').then(m => ({ default: m.InventorySection })))
const ClientsSection = lazyWithRetry(() => import('../components/ClientsSection').then(m => ({ default: m.ClientsSection })))
const PromotionsSection = lazyWithRetry(() => import('../components/PromotionsSection').then(m => ({ default: m.PromotionsSection })))
const PartnerProfileSection = lazyWithRetry(() => import('../components/PartnerProfileSection').then(m => ({ default: m.PartnerProfileSection })))
const B2BNotificationCenter = lazyWithRetry(() => import('../components/B2BNotificationCenter').then(m => ({ default: m.B2BNotificationCenter })))
const BranchesSection = lazyWithRetry(() => import('../components/BranchesSection').then(m => ({ default: m.BranchesSection })))
const OwnerPinModal = lazyWithRetry(() => import('../components/OwnerPinModal').then(m => ({ default: m.OwnerPinModal })))
const FinanceAccountingSection = lazyWithRetry(() => import('../components/FinanceAccountingSection').then(m => ({ default: m.FinanceAccountingSection })))
const StaffScheduleModal = lazyWithRetry(() => import('../components/StaffScheduleModal').then(m => ({ default: m.StaffScheduleModal })))
const StaffCalendarSyncModal = lazyWithRetry(() => import('../components/StaffCalendarSyncModal').then(m => ({ default: m.StaffCalendarSyncModal })))
const UpgradeProModal = lazyWithRetry(() => import('../components/UpgradeProModal').then(m => ({ default: m.UpgradeProModal })))
const ComplianceSection = lazyWithRetry(() => import('../components/ComplianceSection').then(m => ({ default: m.ComplianceSection })))
const CockpitTrendChart = lazyWithRetry(() => import('../components/CockpitTrendChart').then(m => ({ default: m.CockpitTrendChart })))

type Section = 'cockpit' | 'agenda' | 'clientas' | 'escaparate' | 'servicios' | 'staff' | 'contabilidad' | 'inventario' | 'cumplimiento' | 'sucursales' | 'perfil' | 'ajustes'

const OWNER_PROTECTED_SECTIONS: Section[] = ['contabilidad', 'clientas', 'staff', 'sucursales', 'ajustes', 'perfil']

function getStaffInitials(name?: string | null): string {
  const parts = (name || '').trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return 'ES'
  return parts.slice(0, 2).map(p => p[0]?.toUpperCase() || '').join('')
}

const AnimatedNumber: React.FC<{ value: number; prefix?: string; suffix?: string }> = ({
  value,
  prefix = '',
  suffix = '',
}) => {
  const [display, setDisplay] = useState(value)
  const prevRef = useRef(value)

  useEffect(() => {
    const startVal = prevRef.current === value ? 0 : prevRef.current
    prevRef.current = value
    const duration = 650
    const startTime = performance.now()
    let raf = 0
    const step = (now: number) => {
      const t = Math.min(1, (now - startTime) / duration)
      const eased = 1 - Math.pow(1 - t, 3)
      setDisplay(Math.round(startVal + (value - startVal) * eased))
      if (t < 1) raf = requestAnimationFrame(step)
    }
    raf = requestAnimationFrame(step)
    return () => cancelAnimationFrame(raf)
  }, [value])

  return <>{`${prefix}${display.toLocaleString('es-MX')}${suffix}`}</>
}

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
  disponible: { label: 'Disponible', cellClass: 'cell-libre' },
  ocupado:    { label: 'En atención', cellClass: 'cell-servicio' },
  descanso:   { label: 'Descanso',   cellClass: 'cell-descanso' },
}

interface CockpitProps {
  partnerName: string
  partnerAvatarUrl?: string | null
  onLogout: () => void
  initialSection?: Section
  isDemoMode?: boolean
}

export const CockpitPage: React.FC<CockpitProps> = ({
  partnerName,
  partnerAvatarUrl,
  onLogout,
  initialSection = 'cockpit',
  isDemoMode = false,
}) => {
  const [teamLockEnabled, setTeamLockEnabled] = useState<boolean>(() => {
    try { return localStorage.getItem('elevate_b2b_team_lock') === '1' } catch { return false }
  })
  const [ownerSessionUnlocked, setOwnerSessionUnlocked] = useState<boolean>(() => {
    try { return sessionStorage.getItem('elevate_b2b_owner_unlocked') === '1' } catch { return false }
  })
  const isTeamLockedNow = teamLockEnabled && !ownerSessionUnlocked && !isDemoMode
  const safeInitialSection: Section =
    isTeamLockedNow && OWNER_PROTECTED_SECTIONS.includes(initialSection)
      ? 'agenda'
      : initialSection
  const [section, setSection] = useState<Section>(safeInitialSection)
  const [b2bPushStatus, setB2bPushStatus] = useState<BusinessPushStatus>(() => getBusinessPushStatus())
  const [b2bPushBusy, setB2bPushBusy] = useState(false)
  const [b2bPushMsg, setB2bPushMsg] = useState<string | null>(null)
  const [mobileMoreOpen, setMobileMoreOpen] = useState(false)
  const [selectedClientPhone, setSelectedClientPhone] = useState<string | null>(null)
  const [showPreviewModal, setShowPreviewModal] = useState(false)
  const [notifOpen, setNotifOpen] = useState(false)
  const [notifUnread, setNotifUnread] = useState(0)
  const [periodDays, setPeriodDays] = useState<7 | 30 | 90>(30)
  const [cockpitTab, setCockpitTab] = useState<'resumen' | 'grafica'>('resumen')
  const [demoNotice, setDemoNotice] = useState<string | null>(null)
  const handleNavigateToAgenda = useCallback(() => setSection('agenda'), [])
  const [pinModalOpen, setPinModalOpen] = useState(false)
  const [pinModalMode, setPinModalMode] = useState<'auto' | 'setup' | 'verify'>('auto')
  const [pendingTeamLock, setPendingTeamLock] = useState(false)
  const [pendingSection, setPendingSection] = useState<Section | null>(null)
  const [qrModalStaff, setQrModalStaff] = useState<StaffSpecialist | null>(null)
  const [scheduleModalStaff, setScheduleModalStaff] = useState<StaffSpecialist | null>(null)
  const [calendarModalStaff, setCalendarModalStaff] = useState<StaffSpecialist | null>(null)
  const [showUpgradeProModal, setShowUpgradeProModal] = useState(false)
  const [qrCopied, setQrCopied] = useState(false)
  const [editingStaffId, setEditingStaffId] = useState<string | null>(null)
  const [editStaffName, setEditStaffName] = useState('')
  const [editStaffRole, setEditStaffRole] = useState('')
  const [editStaffPin, setEditStaffPin] = useState('')
  const [newStaffPin, setNewStaffPin] = useState('1234')
  const newStaffFileRef = useRef<HTMLInputElement>(null)

  const prevSectionRef = useRef<Section>(initialSection)
  const b2bSnapRef = useRef({ section: initialSection, showPreviewModal: false, mobileMoreOpen: false, notifOpen: false })
  b2bSnapRef.current = { section, showPreviewModal, mobileMoreOpen, notifOpen }

  useEffect(() => {
    window.scrollTo(0, 0)
    if (section !== 'cockpit' && section !== prevSectionRef.current) {
      try {
        window.history.pushState({ elevateB2bSection: section }, '', window.location.href)
      } catch {
        // ignore
      }
    }
    prevSectionRef.current = section
  }, [section])

  useEffect(() => {
    const onPopState = () => {
      const s = b2bSnapRef.current
      if (s.showPreviewModal) {
        setShowPreviewModal(false)
        return
      }
      if (s.notifOpen) {
        setNotifOpen(false)
        return
      }
      if (s.mobileMoreOpen) {
        setMobileMoreOpen(false)
        return
      }
      if (s.section !== 'cockpit') {
        setSection('cockpit')
      }
    }
    window.addEventListener('popstate', onPopState)
    return () => window.removeEventListener('popstate', onPopState)
  }, [])

  // Setup state for real accounts without a linked business yet
  const [setupBizName, setSetupBizName] = useState('')
  const [setupVerticalKey, setSetupVerticalKey] = useState<VerticalKey>('general')
  const [setupLegalAccepted, setSetupLegalAccepted] = useState(false)
  const [legalModalOpen, setLegalModalOpen] = useState(false)
  const [legalModalAccepted, setLegalModalAccepted] = useState(false)
  const [supportOpen, setSupportOpen] = useState(false)
  const [pilotRequestPhone, setPilotRequestPhone] = useState('')
  const [pilotRequestNote, setPilotRequestNote] = useState('')
  const [pilotSending, setPilotSending] = useState(false)
  const [pilotSentMsg, setPilotSentMsg] = useState<string | null>(null)

  const {
    business,
    linkedBusinesses,
    selectBusiness,
    needsSetup,
    sessionExpired,
    createInitialBusiness,
    acceptLegalTerms,
    upgradeToPro,
    updateGoogleReviewsUrl,
    createBranch,
    archiveBranch,
    updateEnabledModules,
    updateLocationDetails,
    loading: loadingConfig,
    saving: savingConfig,
    error: configError,
    clearError,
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
    updateAutoReturnReminders,
    refetch: refetchConfig,
  } = useBusinessConfig(undefined, { isDemoMode })

  const isBusinessOpen = business ? business.isOpen : false
  const personality = getVerticalPersonality(business?.type, business?.verticalKey)
  const activeModules: VerticalModulesConfig = {
    ...getDefaultVerticalModules(business?.verticalKey || personality.id),
    ...(business?.enabledModules || {}),
  }
  const retouchCyclesEnabled = activeModules.retouchCycles
  const categoryPreset = CATEGORY_PRESETS[personality.id] || CATEGORY_PRESETS.general

  const isBarberVertical = personality.id === 'barberia'
  const standardReminderPresets = isBarberVertical
    ? [10, 15, 21, 30]
    : (retouchCyclesEnabled ? [14, 15, 21, 30] : [15, 21, 30, 45])
  const defaultStandardReminderDays = isBarberVertical
    ? 15
    : (retouchCyclesEnabled ? 21 : 30)
  const effectiveStandardReminderDays = (business?.defaultReturnReminderDays && business.defaultReturnReminderDays > 0)
    ? business.defaultReturnReminderDays
    : defaultStandardReminderDays
  const [autoReminderDaysInput, setAutoReminderDaysInput] = useState<string>(String(defaultStandardReminderDays))
  const [autoReminderSaved, setAutoReminderSaved] = useState<string | null>(null)

  useEffect(() => {
    setAutoReminderDaysInput(String(effectiveStandardReminderDays))
  }, [effectiveStandardReminderDays, business?.id])

  const [storefrontPrimaryColor, setStorefrontPrimaryColor] = useState(personality.primaryColor)
  const [storefrontAccentColor, setStorefrontAccentColor] = useState(personality.accentColor)
  const [storefrontCtaText, setStorefrontCtaText] = useState(personality.defaultCtaText)
  const [storefrontLogoUrl, setStorefrontLogoUrl] = useState('')
  const [storefrontBanners, setStorefrontBanners] = useState<PromoBanner[]>([])
  const [storefrontSaved, setStorefrontSaved] = useState(false)
  const [storefrontTab, setStorefrontTab] = useState<'marca' | 'portada' | 'promociones'>('marca')
  const [logoPalette, setLogoPalette] = useState<ExtractedPalette | null>(null)
  const [paletteAppliedMsg, setPaletteAppliedMsg] = useState(false)

  useEffect(() => {
    if (storefrontTab === 'marca' && storefrontLogoUrl && !logoPalette) {
      let active = true
      extractPaletteFromUrl(storefrontLogoUrl).then(p => {
        if (active && p) setLogoPalette(p)
      })
      return () => { active = false }
    }
  }, [storefrontTab, storefrontLogoUrl, logoPalette])

  const [showAddBanner, setShowAddBanner] = useState(false)
  const [newBannerTitle, setNewBannerTitle] = useState('')
  const [newBannerSubtitle, setNewBannerSubtitle] = useState('')
  const [newBannerTag, setNewBannerTag] = useState('')
  const [newBannerPrice, setNewBannerPrice] = useState('')
  const [newBannerLinkedPromoId, setNewBannerLinkedPromoId] = useState('')
  const [newBannerMediaUrl, setNewBannerMediaUrl] = useState('')
  const [newBannerMediaType, setNewBannerMediaType] = useState<MediaType>('image')
  const newBannerFileRef = useRef<HTMLInputElement>(null)

  const {
    staff: dbStaff,
    toggleStaffStatus,
    updateStaffAvatar,
    addStaffMember,
    updateStaffMember,
    updateStaffSchedule,
    saveCalendarSync,
    syncCalendarNow,
    rotateCalendarToken,
    deactivateStaffMember,
    regenerateStaffQr,
    endStaffShiftByManager,
    saving: savingStaff,
  } = useManageStaff(business?.id)

  const {
    services: dbServices,
    updateServicePrice,
    updateServiceOptions,
    toggleServiceActive,
    createService,
    deleteService,
    error: servicesError,
    saving: savingServices,
  } = useManageServices(business?.id)

  const { promotions, refetch: refetchPromotions } = useManagePromotions(business?.id)
  const { uploadMedia, uploadRichMedia, uploading: uploadingMedia, error: uploadError } = useStorageUpload()
  const { analytics, loading: loadingAnalytics } = useBusinessAnalytics(business?.id, periodDays)

  const {
    items: inventoryItems,
    recipes: inventoryRecipes,
    movements: inventoryMovements,
    loading: loadingInventory,
    saving: savingInventory,
    error: inventoryError,
    createItem: createInventoryItem,
    updateItem: updateInventoryItem,
    adjustStock,
    deleteItem: deleteInventoryItem,
    upsertRecipeItem,
    deleteRecipeItem,
  } = useManageInventory(business?.id)

  const {
    clients,
    loading: loadingClients,
    saving: savingClients,
    error: clientsError,
    upsertClient,
    updateClientNotes,
    toggleFrequentClient,
    fetchClientHistory,
  } = useManageClients(business?.id)

  const retouchDueCount = retouchCyclesEnabled ? clients.filter(isClientDueForRetouch).length : 0

  const [editName, setEditName] = useState('')
  const [editAddress, setEditAddress] = useState('')
  const [editCity, setEditCity] = useState('')
  const [editLat, setEditLat] = useState('')
  const [editLng, setEditLng] = useState('')
  const [editMapsUrl, setEditMapsUrl] = useState('')
  const [editLocationVerified, setEditLocationVerified] = useState(false)
  const [locationVerifyError, setLocationVerifyError] = useState<string | null>(null)
  const [locSaved, setLocSaved] = useState(false)
  const [cropSession, setCropSession] = useState<{
    sources: Array<File | string>
    index: number
    title: string
    defaultAspect: number
    allowAspectSwitch?: boolean
    shape?: 'rect' | 'rounded' | 'circle'
    outputWidth: number
    defaultBackground?: CropBackgroundMode
    onEachConfirm: (editedFile: File) => Promise<void>
    onEachSkip?: (originalFile: File) => Promise<void>
  } | null>(null)
  const [editSubtitle, setEditSubtitle] = useState('')
  const [editWhatsapp, setEditWhatsapp] = useState('')
  const [editVerticalKey, setEditVerticalKey] = useState<VerticalKey>('general')
  const [editWorkingHours, setEditWorkingHours] = useState<WorkingHours>(DEFAULT_WORKING_HOURS)
  const [editDepositType, setEditDepositType] = useState<DepositType>('none')
  const [editDepositValue, setEditDepositValue] = useState('0')
  const [editCancelHours, setEditCancelHours] = useState('12')
  const [policiesSaved, setPoliciesSaved] = useState(false)
  const [hoursSaved, setHoursSaved] = useState(false)
  const [profileSaved, setProfileSaved] = useState(false)
  const [copiedAgendaLink, setCopiedAgendaLink] = useState(false)

  const [editingClabe, setEditingClabe] = useState(false)
  const [clabeInput, setClabeInput] = useState('')
  const [clabeSaved, setClabeSaved] = useState(false)

  const [editingPriceId, setEditingPriceId] = useState<string | null>(null)
  const [tempPrice, setTempPrice] = useState<number>(0)
  const [editingServiceId, setEditingServiceId] = useState<string | null>(null)
  const [editSvcName, setEditSvcName] = useState('')
  const [editSvcDescription, setEditSvcDescription] = useState('')
  const [editSvcPrice, setEditSvcPrice] = useState('')
  const [editSvcDuration, setEditSvcDuration] = useState('30')
  const [editSvcBuffer, setEditSvcBuffer] = useState('10')
  const [editSvcReturnReminderDays, setEditSvcReturnReminderDays] = useState('')
  const [editSvcCategory, setEditSvcCategory] = useState('')
  const [serviceFeedback, setServiceFeedback] = useState<{ type: 'ok' | 'warn'; text: string } | null>(null)
  const [editingBannerId, setEditingBannerId] = useState<string | null>(null)
  const [editBannerTitle, setEditBannerTitle] = useState('')
  const [editBannerSubtitle, setEditBannerSubtitle] = useState('')
  const [editBannerTag, setEditBannerTag] = useState('')
  const [editBannerPrice, setEditBannerPrice] = useState('')
  const [editBannerLinkedPromoId, setEditBannerLinkedPromoId] = useState('')
  const [selectedSvcCategoryFilter, setSelectedSvcCategoryFilter] = useState<string>('all')
  const [editingCategoryId, setEditingCategoryId] = useState<string | null>(null)
  const [tempCategory, setTempCategory] = useState<string>('')
  const [showNewCategoryInput, setShowNewCategoryInput] = useState(false)
  const newSvcCatInputRef = useRef<HTMLInputElement>(null)
  const addSvcFormRef = useRef<HTMLFormElement>(null)
  const [showAddService, setShowAddService] = useState(false)
  const [newSvcName, setNewSvcName] = useState('')
  const [newSvcDescription, setNewSvcDescription] = useState('')
  const [newSvcPrice, setNewSvcPrice] = useState('')
  const [newSvcCategory, setNewSvcCategory] = useState(personality.defaultServiceCategory)
  const [newSvcDuration, setNewSvcDuration] = useState('45')
  const [newSvcBuffer, setNewSvcBuffer] = useState('10')
  const [newSvcReturnReminderDays, setNewSvcReturnReminderDays] = useState('')
  const [newSvcVip, setNewSvcVip] = useState(false)
  const [newSvcKind, setNewSvcKind] = useState<ServiceKind>('base')
  const [newSvcParentId, setNewSvcParentId] = useState('')
  const [newSvcRenewalDays, setNewSvcRenewalDays] = useState('90')
  const [newSvcGallery, setNewSvcGallery] = useState<ServiceMediaItem[]>([])
  const svcNewFileRef = useRef<HTMLInputElement>(null)
  const svcCardFileRefs = useRef<{ [key: string]: HTMLInputElement | null }>({})

  const [showAddStaff, setShowAddStaff] = useState(false)
  const [newStaffName, setNewStaffName] = useState('')
  const [newStaffRole, setNewStaffRole] = useState(personality.defaultStaffRole)
  const [newStaffAvatar, setNewStaffAvatar] = useState('')

  const bannerFileRef = useRef<HTMLInputElement>(null)
  const bannerItemFileRefs = useRef<{ [key: string]: HTMLInputElement | null }>({})
  const logoFileRef = useRef<HTMLInputElement>(null)
  const avatarFileRefs = useRef<{ [key: string]: HTMLInputElement | null }>({})
  const [bannerSuccess, setBannerSuccess] = useState(false)
  const [logoSuccess, setLogoSuccess] = useState(false)
  const [activeB2BTheme, setActiveB2BTheme] = useState<B2BThemeId>(() =>
    getStoredB2BTheme(isDemoMode ? 'demo' : business?.id)
  )
  const [themeSavedMsg, setThemeSavedMsg] = useState(false)

  useEffect(() => {
    const scopeId = isDemoMode ? 'demo' : business?.id
    if (!scopeId) return
    if (!isDemoMode && business?.b2bTheme && isValidB2BTheme(business.b2bTheme)) {
      setActiveB2BTheme(business.b2bTheme)
      applyB2BTheme(business.b2bTheme, { persistLocal: true, businessId: scopeId })
    } else {
      const scopedTheme = getStoredB2BTheme(scopeId)
      setActiveB2BTheme(scopedTheme)
      applyB2BTheme(scopedTheme, { persistLocal: true, businessId: scopeId })
    }
  }, [business?.id, business?.b2bTheme, isDemoMode])

  const handleSelectB2BTheme = async (themeId: B2BThemeId) => {
    const scopeId = isDemoMode ? 'demo' : business?.id
    setActiveB2BTheme(themeId)
    applyB2BTheme(themeId, { persistLocal: Boolean(scopeId), businessId: scopeId })
    if (!isDemoMode && business?.id) {
      const ok = await updateStorefrontConfig({ b2bTheme: themeId })
      if (ok) {
        setThemeSavedMsg(true)
        window.setTimeout(() => setThemeSavedMsg(false), 2400)
      }
    } else {
      setThemeSavedMsg(true)
      window.setTimeout(() => setThemeSavedMsg(false), 2400)
    }
  }

  useEffect(() => {
    if (business) {
      const p = getVerticalPersonality(business.type, business.verticalKey)
      setEditName(business.name || '')
      setEditAddress(business.address || '')
      setEditCity(business.city || '')
      setEditLat(business.latitude !== null && business.latitude !== undefined ? String(business.latitude) : '')
      setEditLng(business.longitude !== null && business.longitude !== undefined ? String(business.longitude) : '')
      setEditMapsUrl(business.mapsUrl || '')
      setEditLocationVerified(Boolean(business.locationVerified))
      setLocationVerifyError(null)
      setEditSubtitle(business.subtitle || '')
      setEditWhatsapp(business.whatsappPhone || '')
      setEditVerticalKey(p.id)
      setEditWorkingHours(business.workingHours || DEFAULT_WORKING_HOURS)
      setEditDepositType(business.depositType || 'none')
      setEditDepositValue(String(business.depositValue ?? 0))
      setEditCancelHours(String(business.cancellationWindowHours ?? 12))
      setClabeInput(business.speiClabe || business.clabePayout || '')

      setStorefrontPrimaryColor(business.primaryColor || p.primaryColor)
      setStorefrontAccentColor(business.accentColor || p.accentColor)
      setStorefrontCtaText((business.ctaText || p.defaultCtaText).replace(/^✦\s*/, ''))
      setStorefrontLogoUrl(business.logoUrl || '')
      setStorefrontBanners(Array.isArray(business.promoBanners) ? business.promoBanners : [])
      setNewSvcCategory(p.defaultServiceCategory)
      setNewStaffRole(p.defaultStaffRole)
    }
  }, [business])

  const guardDemo = () => {
    if (!isDemoMode) return false
    setDemoNotice('Estás explorando una demostración. Inicia sesión o registra tu negocio para guardar cambios.')
    setTimeout(() => setDemoNotice(null), 4000)
    return true
  }

  const handleSaveStorefront = async () => {
    if (guardDemo()) return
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

  const applyLogoFile = async (file: File) => {
    const [extracted, publicUrl] = await Promise.all([
      extractPaletteFromFile(file),
      uploadMedia(file, 'banners'),
    ])
    if (extracted) {
      setLogoPalette(extracted)
    }
    if (publicUrl) {
      setStorefrontLogoUrl(publicUrl)
      await updateStorefrontConfig({ logoUrl: publicUrl })
      setLogoSuccess(true)
      setTimeout(() => setLogoSuccess(false), 3000)
    }
  }

  const handleLogoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (guardDemo()) return
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    setCropSession({
      sources: [file],
      index: 0,
      title: 'Encuadrar logotipo',
      defaultAspect: 1,
      shape: 'rounded',
      outputWidth: 640,
      defaultBackground: 'transparent',
      onEachConfirm: applyLogoFile,
      onEachSkip: applyLogoFile,
    })
  }

  const handleApplyLogoPalette = async () => {
    if (!logoPalette) return
    setStorefrontPrimaryColor(logoPalette.primaryColor)
    setStorefrontAccentColor(logoPalette.accentColor)
    if (!isDemoMode) {
      await updateStorefrontConfig({
        primaryColor: logoPalette.primaryColor,
        accentColor: logoPalette.accentColor,
      })
    }
    setPaletteAppliedMsg(true)
    setTimeout(() => setPaletteAppliedMsg(false), 3500)
  }

  const handleAddCustomBanner = async () => {
    if (!newBannerTitle.trim()) return
    const newB: PromoBanner = {
      id: `banner-${Date.now()}`,
      title: newBannerTitle.trim(),
      subtitle: newBannerSubtitle.trim() || 'Promoción especial',
      tag: newBannerTag.trim() || 'Destacado',
      price: newBannerPrice.trim() || undefined,
      imageUrl: newBannerMediaUrl || undefined,
      mediaType: newBannerMediaType,
      bgStyle: 'gold',
      linkedPromotionId: newBannerLinkedPromoId || null,
    }
    const next = [...storefrontBanners, newB]
    setStorefrontBanners(next)
    setNewBannerTitle('')
    setNewBannerSubtitle('')
    setNewBannerTag('')
    setNewBannerPrice('')
    setNewBannerLinkedPromoId('')
    setNewBannerMediaUrl('')
    setNewBannerMediaType('image')
    setShowAddBanner(false)
    if (!isDemoMode) {
      await updateStorefrontConfig({ promoBanners: next })
    }
  }

  const startEditBanner = (b: PromoBanner) => {
    setEditingBannerId(b.id)
    setEditBannerTitle(b.title || '')
    setEditBannerSubtitle(b.subtitle || '')
    setEditBannerTag(b.tag || '')
    setEditBannerPrice(b.price || '')
    setEditBannerLinkedPromoId(b.linkedPromotionId || '')
  }

  const handleSaveEditBanner = async () => {
    if (!editingBannerId || !editBannerTitle.trim()) return
    if (guardDemo()) return
    const next = storefrontBanners.map(b =>
      b.id === editingBannerId
        ? {
            ...b,
            title: editBannerTitle.trim(),
            subtitle: editBannerSubtitle.trim(),
            tag: editBannerTag.trim() || undefined,
            price: editBannerPrice.trim() || undefined,
            linkedPromotionId: editBannerLinkedPromoId || null,
          }
        : b
    )
    setStorefrontBanners(next)
    setEditingBannerId(null)
    await updateStorefrontConfig({ promoBanners: next })
  }

  const applyBannerMediaForItem = async (bannerId: string, file: File) => {
    const res = await uploadRichMedia(file, 'banners')
    if (res) {
      const next = storefrontBanners.map(b =>
        b.id === bannerId ? { ...b, imageUrl: res.url, mediaType: res.mediaType } : b
      )
      setStorefrontBanners(next)
      await updateStorefrontConfig({ promoBanners: next })
    }
  }

  const handleExistingBannerMediaUpload = async (bannerId: string, e: React.ChangeEvent<HTMLInputElement>) => {
    if (guardDemo()) return
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    if (isVideoFile(file)) {
      await applyBannerMediaForItem(bannerId, file)
      return
    }
    setCropSession({
      sources: [file],
      index: 0,
      title: 'Encuadrar imagen del aviso',
      defaultAspect: 16 / 9,
      allowAspectSwitch: true,
      outputWidth: 1440,
      onEachConfirm: f => applyBannerMediaForItem(bannerId, f),
      onEachSkip: f => applyBannerMediaForItem(bannerId, f),
    })
  }

  const applyNewBannerMedia = async (file: File) => {
    const res = await uploadRichMedia(file, 'banners')
    if (res) {
      setNewBannerMediaUrl(res.url)
      setNewBannerMediaType(res.mediaType)
    }
  }

  const handleNewBannerMediaUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (guardDemo()) return
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    if (isVideoFile(file)) {
      await applyNewBannerMedia(file)
      return
    }
    setCropSession({
      sources: [file],
      index: 0,
      title: 'Encuadrar imagen del aviso',
      defaultAspect: 16 / 9,
      allowAspectSwitch: true,
      outputWidth: 1440,
      onEachConfirm: applyNewBannerMedia,
      onEachSkip: applyNewBannerMedia,
    })
  }

  const handleRemoveBanner = async (id: string) => {
    if (guardDemo()) return
    const next = storefrontBanners.filter(b => b.id !== id)
    setStorefrontBanners(next)
    if (editingBannerId === id) setEditingBannerId(null)
    await updateStorefrontConfig({ promoBanners: next })
  }

  const goToLocationVerification = () => {
    navigateToSection('ajustes')
    window.setTimeout(() => {
      document.getElementById('verified-location-section')?.scrollIntoView({ behavior: 'smooth', block: 'center' })
    }, 120)
  }

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault()
    if (guardDemo()) return
    const trimmedAddress = editAddress.trim()
    const requiresPin = trimmedAddress.length > 0 && trimmedAddress.toLowerCase() !== 'dirección por configurar'
    const parsedLat = editLat.trim() ? Number(editLat) : null
    const parsedLng = editLng.trim() ? Number(editLng) : null
    const validPin = isValidCoords(parsedLat, parsedLng)

    if (requiresPin && (!validPin || !editLocationVerified)) {
      setLocationVerifyError('Para guardar tu dirección debes verificar el pin exacto en el mapa y marcar la casilla de confirmación.')
      document.getElementById('verified-location-section')?.scrollIntoView({ behavior: 'smooth', block: 'center' })
      return
    }
    setLocationVerifyError(null)

    const [okProfile, okLoc] = await Promise.all([
      updateBusinessProfile({
        name: editName,
        subtitle: editSubtitle,
        whatsappPhone: editWhatsapp,
        verticalKey: editVerticalKey,
      }),
      updateLocationDetails({
        address: trimmedAddress,
        city: editCity,
        latitude: requiresPin && validPin ? parsedLat : null,
        longitude: requiresPin && validPin ? parsedLng : null,
        mapsUrl: editMapsUrl,
        locationVerified: requiresPin && validPin && editLocationVerified,
      }),
    ])
    if (okProfile && okLoc) {
      setProfileSaved(true)
      setLocSaved(true)
      setTimeout(() => { setProfileSaved(false); setLocSaved(false) }, 3000)
    }
  }

  useEffect(() => {
    const refreshPush = () => setB2bPushStatus(getBusinessPushStatus())
    refreshPush()
    const onVisibility = () => {
      if (document.visibilityState === 'visible') refreshPush()
    }
    window.addEventListener(B2B_PUSH_PREF_EVENT, refreshPush)
    window.addEventListener('focus', refreshPush)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      window.removeEventListener(B2B_PUSH_PREF_EVENT, refreshPush)
      window.removeEventListener('focus', refreshPush)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [])

  const handleToggleSettingsPush = async () => {
    setB2bPushBusy(true)
    setB2bPushMsg(null)
    try {
      const res = b2bPushStatus === 'active'
        ? await unsubscribeBusinessWebPush(business?.id, isDemoMode)
        : await subscribeBusinessWebPush(business?.id, isDemoMode)
      setB2bPushStatus(getBusinessPushStatus())
      setB2bPushMsg(res.message)
    } finally {
      setB2bPushBusy(false)
    }
  }

  const handleLogoutSafe = useCallback(() => {
    try { sessionStorage.removeItem('elevate_b2b_owner_unlocked') } catch {}
    setOwnerSessionUnlocked(false)
    onLogout()
  }, [onLogout])

  const navigateToSection = (target: Section) => {
    if (isTeamLockedNow && OWNER_PROTECTED_SECTIONS.includes(target)) {
      setPendingSection(target)
      setPendingTeamLock(false)
      setPinModalMode('auto')
      setPinModalOpen(true)
      return
    }
    setSection(target)
  }

  const toggleTeamLock = async () => {
    if (!isTeamLockedNow) {
      if (!isDemoMode && business?.id) {
        const { data } = await supabase.rpc('get_owner_pin_status', { p_business_id: business.id })
        if (data?.ok && data.is_owner !== false && !data.is_configured) {
          setPendingSection(null)
          setPendingTeamLock(true)
          setPinModalMode('setup')
          setPinModalOpen(true)
          return
        }
      }
      setOwnerSessionUnlocked(false)
      try { sessionStorage.removeItem('elevate_b2b_owner_unlocked') } catch {}
      setTeamLockEnabled(true)
      try { localStorage.setItem('elevate_b2b_team_lock', '1') } catch {}
      if (OWNER_PROTECTED_SECTIONS.includes(section)) setSection('agenda')
    } else {
      setPendingSection(null)
      setPendingTeamLock(false)
      setPinModalMode('auto')
      setPinModalOpen(true)
    }
  }

  const handleSaveWorkingHours = async () => {
    if (guardDemo()) return
    const ok = await updateWorkingHours(editWorkingHours)
    if (ok) {
      setHoursSaved(true)
      setTimeout(() => setHoursSaved(false), 3000)
    }
  }

  const handleSaveBookingPolicies = async () => {
    if (guardDemo()) return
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
    const slug = business?.slug
    const url = slug ? `https://elevate-b2c.vercel.app/?b=${encodeURIComponent(slug)}` : 'https://elevate-b2c.vercel.app'
    try {
      await navigator.clipboard.writeText(url)
      setCopiedAgendaLink(true)
      setTimeout(() => setCopiedAgendaLink(false), 2500)
    } catch {
      window.prompt('Copia tu enlace directo de reservas:', url)
    }
  }

  const handleSaveClabe = async () => {
    if (guardDemo()) return
    const ok = await updateClabePayout(clabeInput)
    if (ok) {
      setEditingClabe(false)
      setClabeSaved(true)
      setTimeout(() => setClabeSaved(false), 3000)
    }
  }

  const applyHeroBannerFile = async (file: File) => {
    const res = await uploadRichMedia(file, 'banners')
    if (res) {
      const ok = await updateBannerUrl(res.url, res.mediaType)
      if (ok) {
        setBannerSuccess(true)
        setTimeout(() => setBannerSuccess(false), 3000)
      }
    }
  }

  const handleBannerUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (guardDemo()) return
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    if (isVideoFile(file)) {
      await applyHeroBannerFile(file)
      return
    }
    setCropSession({
      sources: [file],
      index: 0,
      title: 'Encuadrar portada principal',
      defaultAspect: 16 / 9,
      shape: 'rect',
      outputWidth: 1600,
      onEachConfirm: applyHeroBannerFile,
      onEachSkip: applyHeroBannerFile,
    })
  }

  const applyStaffAvatarFile = async (staffId: string, file: File) => {
    const publicUrl = await uploadMedia(file, 'avatars')
    if (publicUrl) {
      await updateStaffAvatar(staffId, publicUrl)
    }
  }

  const handleStaffAvatarUpload = async (staffId: string, e: React.ChangeEvent<HTMLInputElement>) => {
    if (guardDemo()) return
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    setCropSession({
      sources: [file],
      index: 0,
      title: 'Encuadrar foto de perfil',
      defaultAspect: 1,
      shape: 'circle',
      outputWidth: 640,
      onEachConfirm: f => applyStaffAvatarFile(staffId, f),
      onEachSkip: f => applyStaffAvatarFile(staffId, f),
    })
  }

  const handleNewServiceMediaUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (guardDemo()) return
    const files = Array.from(e.target.files || [])
    e.target.value = ''
    if (files.length === 0) return
    const remaining = Math.max(0, 8 - newSvcGallery.length)
    const slice = files.slice(0, remaining)
    const videoFiles = slice.filter(isVideoFile)
    const imageFiles = slice.filter(f => !isVideoFile(f))

    if (videoFiles.length > 0) {
      const uploaded: ServiceMediaItem[] = []
      for (const file of videoFiles) {
        const res = await uploadRichMedia(file, 'services')
        if (res) uploaded.push({ url: res.url, mediaType: res.mediaType })
      }
      if (uploaded.length > 0) {
        setNewSvcGallery(prev => [...prev, ...uploaded].slice(0, 8))
      }
    }

    if (imageFiles.length > 0) {
      const uploadOne = async (file: File) => {
        const res = await uploadRichMedia(file, 'services')
        if (res) {
          setNewSvcGallery(prev => [...prev, { url: res.url, mediaType: res.mediaType }].slice(0, 8))
        }
      }
      setCropSession({
        sources: imageFiles,
        index: 0,
        title: 'Encuadrar foto de servicio',
        defaultAspect: 4 / 3,
        allowAspectSwitch: true,
        outputWidth: 1200,
        onEachConfirm: uploadOne,
        onEachSkip: uploadOne,
      })
    }
  }

  const handleExistingServiceMediaUpload = async (serviceId: string, e: React.ChangeEvent<HTMLInputElement>) => {
    if (guardDemo()) return
    const files = Array.from(e.target.files || [])
    e.target.value = ''
    if (files.length === 0) return
    const currentSvc = dbServices.find(s => s.id === serviceId)
    const existingGallery: ServiceMediaItem[] = Array.isArray(currentSvc?.galleryUrls) && currentSvc!.galleryUrls!.length > 0
      ? currentSvc!.galleryUrls!
      : (currentSvc?.mediaUrl ? [{ url: currentSvc.mediaUrl, mediaType: currentSvc.mediaType || 'image' }] : [])
    const remaining = Math.max(0, 8 - existingGallery.length)
    if (remaining === 0) return
    const slice = files.slice(0, remaining)
    const videoFiles = slice.filter(isVideoFile)
    const imageFiles = slice.filter(f => !isVideoFile(f))

    let workingGallery = [...existingGallery]
    if (videoFiles.length > 0) {
      for (const file of videoFiles) {
        const res = await uploadRichMedia(file, 'services')
        if (res) workingGallery = [...workingGallery, { url: res.url, mediaType: res.mediaType }].slice(0, 8)
      }
      await updateServiceOptions(serviceId, { galleryUrls: workingGallery })
    }

    if (imageFiles.length > 0) {
      const uploadOne = async (file: File) => {
        const res = await uploadRichMedia(file, 'services')
        if (res) {
          workingGallery = [...workingGallery, { url: res.url, mediaType: res.mediaType }].slice(0, 8)
          await updateServiceOptions(serviceId, { galleryUrls: workingGallery })
        }
      }
      setCropSession({
        sources: imageFiles,
        index: 0,
        title: 'Encuadrar foto de servicio',
        defaultAspect: 4 / 3,
        allowAspectSwitch: true,
        outputWidth: 1200,
        onEachConfirm: uploadOne,
        onEachSkip: uploadOne,
      })
    }
  }

  const handleRecropExistingServicePhoto = (serviceId: string, idx: number, url: string) => {
    if (guardDemo()) return
    setCropSession({
      sources: [url],
      index: 0,
      title: 'Re-encuadrar foto del servicio',
      defaultAspect: 4 / 3,
      allowAspectSwitch: true,
      outputWidth: 1200,
      onEachConfirm: async file => {
        const res = await uploadRichMedia(file, 'services')
        if (!res) return
        const currentSvc = dbServices.find(s => s.id === serviceId)
        const existingGallery: ServiceMediaItem[] = Array.isArray(currentSvc?.galleryUrls) ? [...currentSvc!.galleryUrls!] : []
        if (existingGallery[idx]) {
          existingGallery[idx] = { ...existingGallery[idx], url: res.url, mediaType: res.mediaType }
          await updateServiceOptions(serviceId, { galleryUrls: existingGallery })
        }
      },
    })
  }

  const handleRemoveServicePhoto = async (serviceId: string, idx: number) => {
    if (guardDemo()) return
    const currentSvc = dbServices.find(s => s.id === serviceId)
    const existingGallery = currentSvc?.galleryUrls || []
    const next = existingGallery.filter((_, i) => i !== idx)
    await updateServiceOptions(serviceId, { galleryUrls: next })
  }

  const handleSetServiceCoverPhoto = async (serviceId: string, idx: number) => {
    if (guardDemo() || idx <= 0) return
    const currentSvc = dbServices.find(s => s.id === serviceId)
    const existingGallery = currentSvc?.galleryUrls || []
    if (!existingGallery[idx]) return
    const chosen = existingGallery[idx]
    const next = [chosen, ...existingGallery.filter((_, i) => i !== idx)]
    await updateServiceOptions(serviceId, { galleryUrls: next })
  }

  const existingServiceCategories = useMemo(() => {
    const counts = new Map<string, number>()
    for (const svc of dbServices) {
      const cat = (svc.category || 'General').trim() || 'General'
      counts.set(cat, (counts.get(cat) || 0) + 1)
    }
    return Array.from(counts.entries()).map(([name, count]) => ({ name, count }))
  }, [dbServices])

  useEffect(() => {
    if (
      selectedSvcCategoryFilter !== 'all' &&
      !existingServiceCategories.some(c => c.name === selectedSvcCategoryFilter)
    ) {
      setSelectedSvcCategoryFilter('all')
    }
  }, [existingServiceCategories, selectedSvcCategoryFilter])

  const groupedDbServices = useMemo(() => {
    const kindOrder: Record<string, number> = { base: 0, renewal: 1, retouch_2w: 2, retouch_3w: 3 }
    const map = new Map<string, typeof dbServices>()
    for (const svc of dbServices) {
      const cat = (svc.category || 'General').trim() || 'General'
      if (selectedSvcCategoryFilter !== 'all' && cat !== selectedSvcCategoryFilter) continue
      const list = map.get(cat) || []
      list.push(svc)
      map.set(cat, list)
    }
    return Array.from(map.entries()).map(([category, items]) => ({
      category,
      items: items.slice().sort((a, b) => {
        const ka = kindOrder[a.serviceKind] ?? 0
        const kb = kindOrder[b.serviceKind] ?? 0
        if (ka !== kb) return ka - kb
        return a.price - b.price
      }),
    }))
  }, [dbServices, selectedSvcCategoryFilter])

  const openAddServiceInCategory = (category?: string) => {
    setNewSvcCategory(category || (selectedSvcCategoryFilter !== 'all' ? selectedSvcCategoryFilter : (existingServiceCategories[0]?.name || personality.defaultServiceCategory)))
    setShowNewCategoryInput(false)
    setShowAddService(true)
    window.setTimeout(() => {
      addSvcFormRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })
    }, 60)
  }

  const parseReturnReminderDays = (raw: string): number | null => {
    const trimmed = raw.trim()
    if (!trimmed) return null
    const parsed = Number(trimmed)
    return Number.isFinite(parsed) ? Math.max(0, Math.round(parsed)) : null
  }

  const handleCreateNewService = async (e: React.FormEvent) => {
    e.preventDefault()
    if (guardDemo() || !business?.id || !newSvcName.trim() || !newSvcPrice) return
    const parsedReminderDays = parseReturnReminderDays(newSvcReturnReminderDays)
    const ok = await createService({
      businessId: business.id,
      name: newSvcName.trim(),
      description: newSvcDescription.trim(),
      price: Number(newSvcPrice),
      category: newSvcCategory.trim() || personality.defaultServiceCategory,
      durationMinutes: Number(newSvcDuration) || 45,
      bufferMinutes: Math.max(0, Number(newSvcBuffer) || 0),
      isVip: newSvcVip,
      serviceKind: retouchCyclesEnabled ? newSvcKind : 'base',
      parentServiceId: (newSvcKind === 'retouch_2w' || newSvcKind === 'retouch_3w') ? (newSvcParentId || null) : null,
      renewalCycleDays: Math.max(1, Number(newSvcRenewalDays) || 90),
      returnReminderDays: parsedReminderDays,
      mediaUrl: newSvcGallery[0]?.url || undefined,
      mediaType: newSvcGallery[0]?.mediaType || 'image',
      galleryUrls: newSvcGallery,
    })
    if (ok) {
      if (parsedReminderDays !== null && parsedReminderDays > 0 && !business?.autoReturnRemindersEnabled) {
        await updateAutoReturnReminders(true, effectiveStandardReminderDays)
      }
      setNewSvcName('')
      setNewSvcDescription('')
      setNewSvcPrice('')
      setNewSvcReturnReminderDays('')
      setNewSvcVip(false)
      setNewSvcKind('base')
      setNewSvcParentId('')
      setNewSvcGallery([])
      setShowNewCategoryInput(false)
      setShowAddService(false)
    }
  }

  const handleCreateNewStaff = async (e: React.FormEvent) => {
    e.preventDefault()
    if (guardDemo() || !business?.id || !newStaffName.trim()) return
    const ok = await addStaffMember({
      businessId: business.id,
      name: newStaffName.trim(),
      role: newStaffRole.trim() || personality.defaultStaffRole,
      avatarUrl: newStaffAvatar.trim() || '',
      pin: newStaffPin.replace(/\D/g, '').slice(0, 4) || '1234',
    })
    if (ok) {
      setNewStaffName('')
      setNewStaffRole(personality.defaultStaffRole)
      setNewStaffAvatar('')
      setNewStaffPin('1234')
      setShowAddStaff(false)
    }
  }

  const applyNewStaffAvatarFile = async (file: File) => {
    const url = await uploadMedia(file, 'avatars')
    if (url) setNewStaffAvatar(url)
  }

  const handleNewStaffPhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (guardDemo()) return
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    setCropSession({
      sources: [file],
      index: 0,
      title: 'Encuadrar foto de perfil',
      defaultAspect: 1,
      shape: 'circle',
      outputWidth: 640,
      onEachConfirm: applyNewStaffAvatarFile,
      onEachSkip: applyNewStaffAvatarFile,
    })
  }

  const buildStaffQrUrl = (sp: StaffSpecialist) => {
    const base = typeof window !== 'undefined' ? window.location.origin : 'https://elevate-b2b-nine.vercel.app'
    return `${base}/?staff_id=${encodeURIComponent(sp.id)}&biz=${encodeURIComponent(sp.businessId)}&qr_token=${encodeURIComponent(sp.qrPairingToken || '')}`
  }

  // Ordered Navigation Groups (dinámico según módulos del giro)
  const navGroups: Array<{
    title: string
    items: Array<{ id: Section; label: string; icon: React.ReactNode }>
  }> = [
    {
      title: 'Operación',
      items: [
        { id: 'cockpit',  label: 'Inicio',                 icon: <LayoutDashboard className="w-4 h-4" /> },
        { id: 'agenda',   label: 'Agenda',                 icon: <Calendar className="w-4 h-4" /> },
        { id: 'clientas', label: personality.clientPlural, icon: <UserCheck className="w-4 h-4" /> },
      ],
    },
    {
      title: 'Tu negocio',
      items: [
        { id: 'servicios',  label: 'Servicios',      icon: <Briefcase className="w-4 h-4" /> },
        ...(activeModules.staffPortal ? [{ id: 'staff' as Section, label: 'Equipo', icon: <Users className="w-4 h-4" /> }] : []),
        ...(activeModules.inventoryBom ? [{ id: 'inventario' as Section, label: 'Inventario', icon: <Package className="w-4 h-4" /> }] : []),
        ...(business?.modulesEnabled?.compliance_checklists === true ? [{ id: 'cumplimiento' as Section, label: 'Sanidad COFEPRIS', icon: <ShieldCheck className="w-4 h-4" /> }] : []),
        { id: 'escaparate', label: 'Página Pública', icon: <Store className="w-4 h-4" /> },
      ],
    },
    {
      title: 'Administración',
      items: [
        { id: 'contabilidad', label: 'Finanzas',   icon: <Wallet className="w-4 h-4" /> },
        { id: 'sucursales',   label: 'Sucursales', icon: <Building2 className="w-4 h-4" /> },
        { id: 'perfil',       label: 'Mi Perfil',  icon: <User className="w-4 h-4" /> },
        { id: 'ajustes',      label: 'Ajustes',    icon: <Settings className="w-4 h-4" /> },
      ],
    },
  ]

  const allNavItems = navGroups.flatMap(g => g.items)

  // Loading state
  if (loadingConfig && !business) {
    return (
      <div className="min-h-screen obsidian-bg flex items-center justify-center">
        <div className="glass-card rounded-2xl px-6 py-4 flex items-center gap-3">
          <Loader2 className="w-5 h-5 animate-spin text-[#D8B25A]" />
          <span className="text-sm font-medium text-white">Cargando tu negocio...</span>
        </div>
      </div>
    )
  }

  // Real authenticated user whose business could NOT be loaded due to expired JWT / transient network error
  // (NEVER show "Vincula tu primer negocio" for an error — only when needsSetup is explicitly confirmed true)
  if (!isDemoMode && !business && !needsSetup) {
    return (
      <div className="min-h-screen obsidian-bg flex flex-col items-center justify-center px-4 py-10">
        <div className="mb-6">
          <ElevateLogo variant="dark" size="md" showTagline tagline="RECONECTANDO TU PANEL" />
        </div>
        <div className="w-full max-w-md glass-card rounded-3xl p-6 sm:p-8 space-y-5 text-center">
          <div className="w-12 h-12 rounded-2xl bg-amber-500/15 border border-amber-400/35 text-amber-300 flex items-center justify-center mx-auto">
            <AlertTriangle className="w-6 h-6" />
          </div>
          <div className="space-y-1.5">
            <h1 className="text-xl font-bold text-white">
              {sessionExpired ? 'Tu sesión expiró' : 'Reconectando con tu negocio'}
            </h1>
            <p className="text-xs text-[#9AA3B8] leading-relaxed">
              {sessionExpired
                ? 'Por seguridad cerramos tu sesión tras inactividad. Vuelve a iniciar sesión para entrar directo a tu panel.'
                : (configError || 'Hubo una interrupción momentánea de conexión o actualización. Tu negocio sigue seguro.')}
            </p>
          </div>
          <div className="space-y-2.5 pt-1">
            {!sessionExpired && (
              <button
                type="button"
                onClick={() => void refetchConfig()}
                className="w-full py-3.5 rounded-xl btn-gold text-xs uppercase tracking-wider cursor-pointer"
              >
                Reintentar conexión
              </button>
            )}
            <button
              type="button"
              onClick={async () => {
                try { await supabase.auth.signOut() } catch {}
              }}
              className={`w-full py-3.5 rounded-xl text-xs uppercase tracking-wider cursor-pointer transition ${
                sessionExpired
                  ? 'btn-gold'
                  : 'glass-subcard text-[#E8EDF5] hover:border-white/30'
              }`}
            >
              Volver a iniciar sesión
            </button>
          </div>
        </div>
      </div>
    )
  }

  // Real authenticated user confirmed without any linked business yet
  if (!isDemoMode && needsSetup && !business) {
    const selectedSetupVertical = getVerticalPersonality(setupVerticalKey, setupVerticalKey)
    const isAssistedPilotVertical = selectedSetupVertical.availability === 'assisted_pilot'
    return (
      <div className="min-h-screen obsidian-bg flex flex-col items-center justify-center px-4 py-10">
        <div className="mb-6">
          <ElevateLogo variant="dark" size="md" showTagline tagline="CONFIGURA TU NEGOCIO" />
        </div>
        <form
          onSubmit={async (e) => {
            e.preventDefault()
            if (isAssistedPilotVertical || !setupLegalAccepted) return
            await createInitialBusiness({
              name: setupBizName,
              verticalKey: setupVerticalKey,
              legalAcceptedVersion: LEGAL_VERSION_B2B,
            })
          }}
          className="w-full max-w-xl glass-card rounded-3xl p-6 sm:p-8 space-y-5"
        >
          <div>
            <h1 className="text-xl font-bold text-white">Vincula tu primer negocio</h1>
            <p className="text-xs text-[#8B93A7] mt-1">
              Tu cuenta se creará en <strong>modo borrador privado</strong> para que configures servicios, horarios y CLABE antes de hacerla visible al público.
            </p>
          </div>

          {configError && (
            <div className="p-3 rounded-xl bg-amber-500/12 border border-amber-400/30 text-xs text-amber-200 flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
              <span>{configError}</span>
            </div>
          )}

          <div>
            <label className="text-xs font-semibold text-[#B8C7DC] mb-1.5 block">Nombre comercial</label>
            <div className="flex items-center gap-2.5 glass-input rounded-xl px-3.5 py-3">
              <Building2 className="w-4 h-4 text-[#8B93A7] shrink-0" />
              <input
                type="text"
                required
                placeholder="ej. Barbería Central o Estudio Aura"
                value={setupBizName}
                onChange={e => setSetupBizName(e.target.value)}
                className="bg-transparent text-sm text-white outline-none w-full placeholder:text-[#5B728F]"
              />
            </div>
          </div>

          <div>
            <label className="text-xs font-semibold text-[#B8C7DC] mb-2 block">Giro del negocio</label>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 max-h-60 overflow-y-auto pr-1">
              {VERTICAL_LIST.map(vt => {
                const selected = setupVerticalKey === vt.id
                const isPilot = vt.availability === 'assisted_pilot'
                return (
                  <button
                    key={vt.id}
                    type="button"
                    onClick={() => {
                      setSetupVerticalKey(vt.id)
                      setPilotSentMsg(null)
                    }}
                    className={`p-3 rounded-2xl border text-left transition flex flex-col gap-1.5 cursor-pointer ${
                      selected
                        ? isPilot
                          ? 'bg-amber-500/15 border-amber-400/60'
                          : 'bg-[#D8B25A]/15 border-[#D8B25A]'
                        : 'glass-subcard hover:border-white/25'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <CategoryIcon iconKey={vt.iconKey} className={`w-4 h-4 ${selected ? (isPilot ? 'text-amber-300' : 'text-[#D8B25A]') : 'text-[#9AA3B8]'}`} />
                      {isPilot && (
                        <span className="px-1.5 py-0.5 rounded-full text-[9px] font-bold bg-amber-500/20 text-amber-200 border border-amber-400/35">
                          Piloto asistido
                        </span>
                      )}
                    </div>
                    <span className="text-xs font-bold text-white leading-tight">{vt.label}</span>
                  </button>
                )
              })}
            </div>

            {isAssistedPilotVertical ? (
              <div className="mt-3 p-4 rounded-2xl bg-amber-500/10 border border-amber-400/35 space-y-3">
                <div className="space-y-1">
                  <p className="text-xs font-bold text-amber-200">
                    Próximamente · Piloto asistido para {selectedSetupVertical.label}
                  </p>
                  <p className="text-[11px] text-[#D6E1F0] leading-relaxed">
                    Este giro requiere flujos especializados que configuramos contigo directamente. Déjanos tu contacto para abrir tu piloto asistido o inicia hoy con <strong>Otro Negocio (Citas 1-a-1)</strong> en borrador.
                  </p>
                </div>
                {pilotSentMsg ? (
                  <div className="p-3 rounded-xl bg-emerald-500/15 border border-emerald-400/35 text-xs text-emerald-200 flex items-center gap-2">
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                    <span>{pilotSentMsg}</span>
                  </div>
                ) : (
                  <div className="space-y-2">
                    <input
                      type="tel"
                      value={pilotRequestPhone}
                      onChange={e => setPilotRequestPhone(e.target.value)}
                      placeholder="Tu WhatsApp o teléfono (10 dígitos)"
                      className="w-full glass-input rounded-xl px-3 py-2 text-xs"
                    />
                    <textarea
                      rows={2}
                      value={pilotRequestNote}
                      onChange={e => setPilotRequestNote(e.target.value)}
                      placeholder="Cuéntanos brevemente qué necesitas (ej. expedientes, cupos grupales, placas...)"
                      className="w-full glass-input rounded-xl px-3 py-2 text-xs resize-none"
                    />
                  </div>
                )}
                <div className="flex flex-col sm:flex-row gap-2">
                  <button
                    type="button"
                    disabled={pilotSending || Boolean(pilotSentMsg)}
                    onClick={async () => {
                      setPilotSending(true)
                      const res = await reportElevateEvent({
                        eventType: 'pilot_request',
                        severity: 'info',
                        sourceApp: 'b2b',
                        businessName: setupBizName.trim() || selectedSetupVertical.label,
                        verticalKey: selectedSetupVertical.id,
                        reporterPhone: pilotRequestPhone.trim() || null,
                        section: 'onboarding',
                        subject: `Solicitud piloto asistido: ${selectedSetupVertical.label}`,
                        message: `Negocio: ${setupBizName.trim() || 'Por definir'}\nGiro: ${selectedSetupVertical.label}\nTel: ${pilotRequestPhone.trim() || 'No proporcionado'}\nNota: ${pilotRequestNote.trim() || 'Sin nota adicional'}`,
                      })
                      setPilotSending(false)
                      if (res.ok) {
                        setPilotSentMsg('Solicitud enviada. El equipo de Elevate Node te contactará para co-diseñar tu piloto.')
                      }
                    }}
                    className="flex-1 py-2.5 px-3 rounded-xl bg-amber-400 hover:bg-amber-300 text-[#0B0C10] text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
                  >
                    {pilotSending ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
                    <span>{pilotSentMsg ? 'Solicitud enviada' : 'Solicitar piloto asistido'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSetupVerticalKey('general')
                      setPilotSentMsg(null)
                    }}
                    className="py-2.5 px-3 rounded-xl btn-glass text-xs font-semibold text-white cursor-pointer"
                  >
                    Usar Otro Negocio (Citas 1-a-1)
                  </button>
                </div>
              </div>
            ) : (
              <div className="mt-3 p-3 rounded-xl bg-white/[0.04] border border-white/[0.08] space-y-1.5">
                <p className="text-[11px] font-bold text-[#D8B25A]">
                  Módulos activos para {selectedSetupVertical.label}
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {MODULE_META.map(m => {
                    const enabled = getDefaultVerticalModules(setupVerticalKey)[m.key]
                    return (
                      <span
                        key={m.key}
                        className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                          enabled ? 'bg-emerald-500/15 text-emerald-300' : 'bg-white/[0.05] text-[#6E778B] line-through'
                        }`}
                      >
                        {m.label}
                      </span>
                    )
                  })}
                </div>
              </div>
            )}
          </div>

          {!isAssistedPilotVertical && (
            <label className="flex items-start gap-2.5 p-3 rounded-xl bg-white/[0.03] border border-white/[0.09] text-[11px] text-[#B8C7DC] leading-snug cursor-pointer">
              <input
                type="checkbox"
                checked={setupLegalAccepted}
                onChange={e => setSetupLegalAccepted(e.target.checked)}
                className="mt-0.5 accent-[#D8B25A] rounded shrink-0"
              />
              <span>
                Acepto el{' '}
                <a href="/contrato-b2b" target="_blank" rel="noopener noreferrer" className="text-[#E8C875] underline hover:text-white">
                  Contrato SaaS B2B y Anexo DPA
                </a>
                , los{' '}
                <a href="/terminos" target="_blank" rel="noopener noreferrer" className="text-[#E8C875] underline hover:text-white">
                  Términos de Uso
                </a>{' '}
                y el{' '}
                <a href="/privacidad" target="_blank" rel="noopener noreferrer" className="text-[#E8C875] underline hover:text-white">
                  Aviso de Privacidad (LFPDPPP)
                </a>
                .
              </span>
            </label>
          )}

          <div className="flex flex-col sm:flex-row gap-2.5 pt-2">
            {!isAssistedPilotVertical && (
              <button
                type="submit"
                disabled={savingConfig || !setupBizName.trim() || !setupLegalAccepted}
                className="flex-1 py-3 rounded-xl btn-gold text-xs flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
              >
                {savingConfig ? <Loader2 className="w-4 h-4 animate-spin" /> : <ArrowRight className="w-4 h-4" />}
                <span>Crear negocio en borrador</span>
              </button>
            )}
            <button
              type="button"
              onClick={handleLogoutSafe}
              className="px-4 py-3 rounded-xl btn-glass text-xs font-semibold text-[#C7CFDF] cursor-pointer"
            >
              Cerrar sesión
            </button>
          </div>

          <button
            type="button"
            onClick={() => setSupportOpen(true)}
            className="w-full pt-1 text-center text-[11px] font-semibold text-[#9AA3B8] hover:text-[#D8B25A] inline-flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <LifeBuoy className="w-3.5 h-3.5" />
            <span>¿Necesitas ayuda? Contactar a soporte</span>
          </button>
        </form>

        <SupportModal
          isOpen={supportOpen}
          onClose={() => setSupportOpen(false)}
          businessName={setupBizName.trim() || null}
          verticalKey={setupVerticalKey}
          currentSection="onboarding"
          defaultCategory="Activar borrador / Piloto"
        />
      </div>
    )
  }

  const activeStaffList = dbStaff.map(s => ({
    id: s.id,
    name: s.name,
    role: s.role,
    status: s.status,
    avatarUrl: s.avatarUrl,
  }))

  // Live preview objects (reflect unsaved edits instantly in 0ms)
  const draftBannerId = '__draft_new_banner__'
  const livePreviewBanners: PromoBanner[] = [
    ...storefrontBanners.map(b =>
      editingBannerId === b.id
        ? {
            ...b,
            title: editBannerTitle || b.title,
            subtitle: editBannerSubtitle,
            tag: editBannerTag || undefined,
            price: editBannerPrice || undefined,
          }
        : b
    ),
    ...(showAddBanner && (newBannerTitle.trim() || newBannerSubtitle.trim() || newBannerMediaUrl)
      ? [{
          id: draftBannerId,
          title: newBannerTitle.trim() || editName || business?.name || 'Nuevo aviso',
          subtitle: newBannerSubtitle.trim() || 'Promoción especial',
          tag: newBannerTag.trim() || 'Borrador',
          price: newBannerPrice.trim() || undefined,
          imageUrl: newBannerMediaUrl || undefined,
          mediaType: newBannerMediaType,
          bgStyle: 'gold' as const,
        }]
      : []),
  ]
  const activeBannerFocusId = editingBannerId
    ? editingBannerId
    : (showAddBanner && (newBannerTitle.trim() || newBannerSubtitle.trim() || newBannerMediaUrl) ? draftBannerId : null)

  const livePreviewServices = dbServices.map(s =>
    editingServiceId === s.id
      ? {
          ...s,
          name: editSvcName || s.name,
          description: editSvcDescription,
          price: editSvcPrice !== '' && Number.isFinite(Number(editSvcPrice)) ? Number(editSvcPrice) : s.price,
          durationMinutes: editSvcDuration !== '' && Number.isFinite(Number(editSvcDuration)) ? Number(editSvcDuration) : s.durationMinutes,
          category: editSvcCategory || s.category,
        }
      : s
  )

  const livePreviewStaff = activeStaffList.map(sp =>
    editingStaffId === sp.id
      ? {
          ...sp,
          name: editStaffName || sp.name,
          role: editStaffRole || sp.role,
        }
      : sp
  )

  const livePreviewBusiness = {
    name: editName || business?.name || 'Mi negocio',
    slug: business?.slug,
    subtitle: editSubtitle || business?.subtitle,
    address: editAddress || business?.address || '',
    city: editCity || business?.city || undefined,
    schedule: business?.schedule || 'Lun a Sáb: 10:00 – 20:00',
    isOpen: isBusinessOpen,
    rating: business?.rating,
    reviewCount: business?.reviewCount,
    bannerUrl: business?.bannerUrl,
    bannerMediaType: business?.bannerMediaType,
    logoUrl: storefrontLogoUrl,
    type: personality.label,
    primaryColor: storefrontPrimaryColor,
    accentColor: storefrontAccentColor,
    ctaText: storefrontCtaText,
    retouchCyclesEnabled,
    locationVerified: business?.locationVerified,
    promoBanners: livePreviewBanners,
  }

  // Metrics computations
  const totalOutcomeCount = (analytics.completed_count || 0) + (analytics.cancelled_count || 0) + (analytics.no_show_count || 0)
  const attendanceRate = totalOutcomeCount > 0
    ? `${Math.round((analytics.completed_count / totalOutcomeCount) * 100)}%`
    : 'Sin datos'
  const effectiveLiveCount = analytics.in_progress_count || 0
  const totalApptsBar = Math.max(
    1,
    (analytics.confirmed_count || 0) +
      (analytics.in_progress_count || 0) +
      (analytics.completed_count || 0) +
      (analytics.cancelled_count || 0) +
      (analytics.no_show_count || 0)
  )
  const maxMoneyBar = Math.max(
    1,
    analytics.total_revenue || 0,
    analytics.net_business_deposits || 0,
    analytics.remaining_receivable || 0
  )

  return (
    <div className="min-h-screen obsidian-bg flex flex-col md:flex-row overflow-x-hidden">
      {/* ── Sidebar Izquierdo (Desktop) ─────────────────────── */}
      <aside className="hidden md:flex md:flex-col w-60 shrink-0 glass-sidebar sticky top-0 h-screen z-30">
        <div className="px-3.5 py-3 border-b border-[#222631] space-y-2">
          {business?.logoUrl ? (
            <div className="flex items-center gap-2.5">
              <img
                src={business.logoUrl}
                alt={business.name}
                className="w-10 h-10 rounded-xl object-cover bg-white p-0.5 border border-[#D8B25A]/40 shrink-0"
              />
              <div className="min-w-0">
                <p className="text-sm font-bold text-white truncate leading-tight">{business.name}</p>
                <p className="text-[10px] font-semibold text-[#D8B25A] truncate">{personality.label}</p>
                {business.clientFolio && (
                  <p className="text-[10px] font-mono text-[#8B93A7] truncate mt-0.5">Folio {business.clientFolio}</p>
                )}
              </div>
            </div>
          ) : (
            <div className="space-y-1.5">
              <ElevateLogo variant="dark" size="sm" showTagline tagline={business?.name || 'Mi negocio'} />
              {business?.clientFolio && (
                <p className="text-[10px] font-mono text-[#8B93A7] px-1">Folio {business.clientFolio}</p>
              )}
            </div>
          )}
          {linkedBusinesses.length > 1 && (
            <select
              value={business?.id || ''}
              onChange={e => selectBusiness(e.target.value)}
              className="w-full glass-input rounded-lg px-2.5 py-1.5 text-xs font-medium"
            >
              {linkedBusinesses.map(b => (
                <option key={b.id} value={b.id} className="bg-[#12141A]">{b.clientFolio ? `[${b.clientFolio}] ` : ''}{b.name}</option>
              ))}
            </select>
          )}
        </div>

        <nav className="flex-1 overflow-y-auto px-2.5 py-2.5 space-y-3">
          {navGroups.map(group => (
            <div key={group.title} className="space-y-0.5">
              <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#6B7387] px-2.5 pb-0.5">
                {group.title}
              </p>
              {group.items.map(n => {
                const isActive = section === n.id
                return (
                  <button
                    key={n.id}
                    type="button"
                    onClick={() => navigateToSection(n.id)}
                    className={`w-full flex items-center gap-2.5 px-2.5 py-1.5 rounded-xl text-[13px] font-semibold transition cursor-pointer ${
                      isActive
                        ? 'bg-[#D8B25A]/15 text-[#E8C875] border border-[#D8B25A]/35 shadow-sm'
                        : 'text-[#8B93A7] hover:text-[#F1F5F9] hover:bg-white/[0.04] border border-transparent'
                    }`}
                  >
                    <span className={isActive ? 'text-[#D8B25A]' : 'text-[#6B7387]'}>{n.icon}</span>
                    <span className="truncate flex-1 text-left">{n.label}</span>
                    {isTeamLockedNow && OWNER_PROTECTED_SECTIONS.includes(n.id) && (
                      <Lock className="w-3 h-3 text-amber-400/80 shrink-0" />
                    )}
                  </button>
                )
              })}
            </div>
          ))}
        </nav>

        <div className="p-2.5 border-t border-[#222631] space-y-1.5">
          <button
            type="button"
            onClick={() => setSupportOpen(true)}
            className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-xs font-semibold text-[#E8C875] bg-[#D8B25A]/10 hover:bg-[#D8B25A]/20 border border-[#D8B25A]/25 transition cursor-pointer"
          >
            <LifeBuoy className="w-4 h-4" />
            <span>Soporte Elevate Node</span>
          </button>
          <button
            type="button"
            onClick={handleLogoutSafe}
            className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-xs font-semibold text-[#8B93A7] hover:text-rose-300 hover:bg-rose-500/10 transition cursor-pointer"
          >
            <LogOut className="w-4 h-4" />
            <span>Cerrar sesión</span>
          </button>
          <p className="px-2 text-[10px] text-[#6B7387] flex items-center flex-wrap gap-x-1.5 gap-y-0.5">
            <a href="/privacidad" target="_blank" rel="noopener noreferrer" className="hover:text-[#D8B25A] underline">Privacidad</a>
            <span>·</span>
            <a href="/terminos" target="_blank" rel="noopener noreferrer" className="hover:text-[#D8B25A] underline">Términos</a>
            <span>·</span>
            <a href="/contrato-b2b" target="_blank" rel="noopener noreferrer" className="hover:text-[#D8B25A] underline">Contrato B2B</a>
          </p>
        </div>
      </aside>

      {/* ── Columna Principal (Topbar + Contenido) ───────────── */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* ── Topbar (Desktop & Móvil) ────────────────────────── */}
        <header className="glass-header sticky top-0 z-20 shrink-0">
          <div className="max-w-[1440px] w-full mx-auto px-3 sm:px-5 md:px-6 py-2.5 flex items-center justify-between gap-2 sm:gap-3">
            {/* Identidad Móvil */}
            <div className="flex items-center gap-2 md:hidden min-w-0">
              {business?.logoUrl ? (
                <img
                  src={business.logoUrl}
                  alt={business.name}
                  className="w-8 h-8 rounded-lg object-cover bg-white p-0.5 border border-[#D8B25A]/40 shrink-0"
                />
              ) : (
                <ElevateLogo variant="dark" size="sm" layout="emblem-only" className="shrink-0" />
              )}
              <div className="min-w-0 leading-tight">
                <div className="text-[11px] font-extrabold tracking-[0.07em] text-white uppercase truncate">
                  {business?.name || <>ELEVATE <span className="font-normal text-[#CBD7E8]">NODE</span></>}
                </div>
                <div className="text-[9px] font-semibold tracking-[0.08em] text-[#D8B25A] uppercase truncate">
                  {business?.name ? personality.label : 'Panel Socio'}
                </div>
              </div>
            </div>

            {/* Estado Desktop */}
            <div className="hidden md:flex items-center gap-2.5 min-w-0">
              <span className="relative flex h-2.5 w-2.5 shrink-0">
                {isBusinessOpen && <span className="fx-live-ring absolute inline-flex h-full w-full rounded-full bg-emerald-400" />}
                <span className={`relative inline-flex rounded-full h-2.5 w-2.5 ${isBusinessOpen ? 'bg-emerald-400' : 'bg-amber-400'}`} />
              </span>
              <div className="flex items-center gap-1.5 text-xs truncate">
                <span className={`font-semibold ${isBusinessOpen ? 'text-[#F1F5F9]' : 'text-amber-300'}`}>
                  {isBusinessOpen ? 'Reservas activas en línea' : 'Borrador (no visible)'}
                </span>
                <span className="text-[#6B7387]">·</span>
                <span className="text-[#8B93A7] truncate">{personality.label}</span>
              </div>
            </div>

            {/* Acciones globales */}
            <div className="flex items-center gap-1.5 sm:gap-2 ml-auto shrink-0">
              <button
                type="button"
                onClick={toggleTeamLock}
                className={`flex items-center gap-1.5 p-2 sm:px-2.5 sm:py-1.5 rounded-lg border text-xs font-semibold cursor-pointer shrink-0 transition ${
                  isTeamLockedNow
                    ? 'bg-amber-500/15 border-amber-400/40 text-amber-300'
                    : 'btn-glass text-[#9AA3B8] hover:text-white border-transparent'
                }`}
                title={isTeamLockedNow ? 'Modo Equipo activo (secciones sensibles protegidas con PIN)' : 'Activar Modo Equipo (bloquear finanzas y ajustes con PIN)'}
              >
                {isTeamLockedNow ? <Lock className="w-3.5 h-3.5" /> : <Unlock className="w-3.5 h-3.5" />}
                <span className="hidden lg:inline">{isTeamLockedNow ? 'Modo Equipo' : 'Bloquear PIN'}</span>
              </button>

              <button
                onClick={handleCopyDirectLink}
                className="flex items-center gap-1.5 p-2 sm:px-2.5 sm:py-1.5 rounded-lg btn-glass text-emerald-300 text-xs font-medium cursor-pointer shrink-0"
                title="Copiar enlace directo de reservas"
              >
                {copiedAgendaLink ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                <span className="hidden lg:inline">{copiedAgendaLink ? 'Enlace copiado' : 'Copiar enlace'}</span>
              </button>

              <button
                type="button"
                onClick={() => setNotifOpen(true)}
                className="relative text-[#9AA3B8] hover:text-white p-1.5 sm:p-2 rounded-lg btn-glass cursor-pointer shrink-0"
                title="Avisos recientes"
              >
                <Bell className="w-4 h-4" />
                {notifUnread > 0 && (
                  <span className="absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full bg-[#D8B25A] text-[#0B0C10] text-[10px] font-bold flex items-center justify-center">
                    {notifUnread}
                  </span>
                )}
              </button>

              <button
                type="button"
                onClick={() => { setMobileMoreOpen(false); navigateToSection('perfil') }}
                aria-label="Mi Perfil"
                className={`flex items-center gap-2 pl-1.5 sm:pl-2 border-l border-[#222631] shrink-0 cursor-pointer hover:opacity-90 min-h-[40px] touch-manipulation ${
                  section === 'perfil' ? 'opacity-100' : ''
                }`}
                title="Mi perfil y pagos"
              >
                {partnerAvatarUrl ? (
                  <img
                    src={partnerAvatarUrl}
                    alt={partnerName}
                    className={`w-8 h-8 rounded-full object-cover border transition ${
                      section === 'perfil' ? 'border-[#D8B25A]' : 'border-[#D8B25A]/50'
                    }`}
                  />
                ) : (
                  <div className={`w-8 h-8 rounded-full glass-subcard flex items-center justify-center text-xs font-bold uppercase transition ${
                    section === 'perfil'
                      ? 'border-[#D8B25A] bg-[#D8B25A]/20 text-[#F4D584]'
                      : 'border-[#D8B25A]/40 text-[#E8C875]'
                  }`}>
                    {partnerName[0]}
                  </div>
                )}
                <span className={`text-xs font-medium hidden xl:block ${section === 'perfil' ? 'text-[#E8C875]' : 'text-[#F1F5F9]'}`}>{partnerName}</span>
              </button>
            </div>
          </div>
        </header>

        {/* ── Main Content ─────────────────────────────────────── */}
        <div className="flex-1 flex flex-col min-w-0 max-w-[1440px] w-full mx-auto">

        {isDemoMode && (
          <div className="bg-[#D8B25A]/12 border-b border-[#D8B25A]/25 px-4 py-2 text-xs text-[#F4D584] flex items-center justify-between gap-3 shrink-0">
            <span>
              <strong>Demostración interactiva ({business?.name}):</strong> Estás viendo datos ficticios de ejemplo. Inicia sesión para administrar tu propio negocio.
            </span>
            <button
              type="button"
              onClick={handleLogoutSafe}
              className="px-3 py-1 rounded-lg btn-gold text-[11px] shrink-0 cursor-pointer"
            >
              Iniciar sesión
            </button>
          </div>
        )}

        {!isDemoMode && business && !business.isOpen && (
          <div className="mx-4 md:mx-6 mt-4 p-4 rounded-2xl bg-amber-500/10 border border-amber-400/35 text-xs space-y-2.5">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
              <div className="space-y-0.5">
                <p className="font-bold text-amber-200 flex items-center gap-2">
                  <PauseCircle className="w-4 h-4 text-amber-300 shrink-0" />
                  <span>Modo borrador · Tu negocio aún no es visible al público</span>
                </p>
                <p className="text-[11px] text-[#C7CFDF]">
                  Completa estos pasos rápidos antes de abrir tu enlace de reservas:
                </p>
              </div>
              <div className="flex items-center gap-2 flex-wrap shrink-0">
                <button
                  type="button"
                  onClick={() => navigateToSection('escaparate')}
                  className="px-3 py-1.5 rounded-lg btn-gold text-[11px] font-bold cursor-pointer"
                >
                  Ir a Mi negocio / Publicar
                </button>
                <button
                  type="button"
                  onClick={() => navigateToSection('perfil')}
                  className="px-3 py-1.5 rounded-lg btn-glass text-[11px] font-semibold text-white cursor-pointer"
                >
                  Configurar CLABE
                </button>
                <button
                  type="button"
                  onClick={() => setSupportOpen(true)}
                  className="px-3 py-1.5 rounded-lg btn-glass text-[11px] font-semibold text-[#E8C875] cursor-pointer"
                >
                  Pedir apoyo
                </button>
              </div>
            </div>
            <div className="flex flex-wrap gap-2 text-[10px] font-semibold">
              <button
                type="button"
                onClick={() => navigateToSection('servicios')}
                className={`px-2.5 py-1 rounded-full border transition cursor-pointer hover:brightness-110 ${dbServices.length > 0 ? 'bg-emerald-500/15 text-emerald-300 border-emerald-400/30' : 'bg-white/[0.04] text-[#C7CFDF] border-white/15'}`}
              >
                {dbServices.length > 0 ? '✓' : '○'} Servicios ({dbServices.length})
              </button>
              <button
                type="button"
                onClick={() => navigateToSection('perfil')}
                className={`px-2.5 py-1 rounded-full border transition cursor-pointer hover:brightness-110 ${(business.speiClabe || business.clabePayout || '').replace(/\D/g, '').length === 18 ? 'bg-emerald-500/15 text-emerald-300 border-emerald-400/30' : 'bg-amber-500/15 text-amber-200 border-amber-400/30'}`}
              >
                {(business.speiClabe || business.clabePayout || '').replace(/\D/g, '').length === 18 ? '✓' : '○'} CLABE 18 dígitos (SPEI)
              </button>
              <button
                type="button"
                onClick={goToLocationVerification}
                className={`px-2.5 py-1 rounded-full border transition cursor-pointer hover:brightness-110 ${business.locationVerified ? 'bg-emerald-500/15 text-emerald-300 border-emerald-400/30' : 'bg-amber-500/15 text-amber-200 border-amber-400/30'}`}
              >
                {business.locationVerified ? '✓' : '○'} Ubicación verificada en mapa
              </button>
              <button
                type="button"
                onClick={() => navigateToSection('escaparate')}
                className="px-2.5 py-1 rounded-full border bg-white/[0.04] text-[#C7CFDF] border-white/15 transition cursor-pointer hover:border-[#D8B25A]/50"
              >
                ○ Publicar negocio
              </button>
            </div>
          </div>
        )}

        {!isDemoMode && business && business.isOpen && !business.locationVerified && (
          <div className="mx-4 md:mx-6 mt-4 p-3.5 rounded-xl bg-amber-500/12 border border-amber-400/35 text-xs text-amber-100 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
            <span className="flex items-start sm:items-center gap-2">
              <MapPin className="w-4 h-4 text-amber-300 shrink-0 mt-0.5 sm:mt-0" />
              <span className="leading-snug">
                <strong>Tu ubicación en mapas aún no está verificada:</strong> el botón «Cómo llegar» podría llevar a tus clientes al lugar equivocado hasta que confirmes el pin exacto de tu local.
              </span>
            </span>
            <button
              type="button"
              onClick={goToLocationVerification}
              className="px-3.5 py-1.5 rounded-lg bg-[#D8B25A] hover:bg-[#E8C875] text-[#0B0C10] text-[11px] font-bold whitespace-nowrap shrink-0 cursor-pointer"
            >
              Verificar ubicación ahora →
            </button>
          </div>
        )}

        {!isDemoMode && business && !business.legalAcceptedAt && (
          <div className="mx-4 md:mx-6 mt-4 p-3.5 rounded-xl bg-[#D8B25A]/12 border border-[#D8B25A]/35 text-xs text-[#F4D584] flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
            <span className="flex items-start sm:items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-[#D8B25A] shrink-0 mt-0.5 sm:mt-0" />
              <span className="leading-snug">
                Actualización legal LFPDPPP y Contrato SaaS B2B ({LEGAL_VERSION_B2B}) disponible. Revísalo y registra tu aceptación digital sin interrumpir tu operación.
              </span>
            </span>
            <button
              type="button"
              onClick={() => { setLegalModalAccepted(false); setLegalModalOpen(true) }}
              className="px-3 py-1.5 rounded-lg btn-gold text-[11px] font-bold whitespace-nowrap shrink-0 cursor-pointer"
            >
              Revisar y aceptar
            </button>
          </div>
        )}

        {(configError || uploadError || demoNotice) && (
          <div className="mx-4 md:mx-6 mt-4 p-3.5 rounded-xl bg-amber-500/12 border border-amber-400/30 text-xs text-amber-200 flex items-center justify-between gap-3">
            <span className="flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
              <span>{demoNotice || configError || uploadError}</span>
            </span>
            {configError && (
              <button type="button" onClick={clearError} aria-label="Cerrar" className="text-amber-300 hover:text-white cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
        )}

        {/* ── AGENDA ──────────────────────────────────────────── */}
        {section === 'agenda' && (
          <main className="flex-1 p-4 md:p-6 pb-32 md:pb-8 overflow-auto">
            <Suspense fallback={<div className="py-12 text-center text-xs text-[#8B93A7]">Cargando agenda...</div>}>
              <AgendaSection
                businessId={business?.id}
                businessName={business?.name || 'Mi negocio'}
                businessSlug={business?.slug || ''}
                staff={dbStaff}
                services={dbServices}
                walkInsEnabled={business?.modulesEnabled?.walk_ins === true}
                massContingencyEnabled={business?.modulesEnabled?.mass_contingency_alert === true}
                personality={personality}
                workingHours={business?.workingHours}
                maxAdvanceBookingDays={business?.maxAdvanceBookingDays}
                isDemoMode={isDemoMode}
                onOpenClient={(phone) => {
                  setSelectedClientPhone(phone)
                  navigateToSection('clientas')
                }}
              />
            </Suspense>
          </main>
        )}

        {/* ── CLIENTES ────────────────────────────────────────── */}
        {section === 'clientas' && (
          <main className="flex-1 p-4 md:p-6 pb-32 md:pb-8 overflow-auto">
            <Suspense fallback={<div className="py-12 text-center text-xs text-[#8B93A7]">Cargando directorio...</div>}>
              <ClientsSection
                clients={clients}
                loading={loadingClients}
                saving={savingClients}
                error={clientsError}
                businessName={business?.name || 'Mi negocio'}
                businessSlug={business?.slug || ''}
                personality={personality}
                retouchCyclesEnabled={retouchCyclesEnabled}
                depositNewClientsOnly={Boolean(business?.depositNewClientsOnly)}
                isDemoMode={isDemoMode}
                initialSelectedPhone={selectedClientPhone}
                onClearInitialPhone={() => setSelectedClientPhone(null)}
                onUpsertClient={upsertClient}
                onUpdateNotes={updateClientNotes}
                onToggleFrequent={toggleFrequentClient}
                onFetchHistory={fetchClientHistory}
              />
            </Suspense>
          </main>
        )}

        {/* ── INICIO / MÉTRICAS AL SOCIO ──────────────────────── */}
        {section === 'cockpit' && (
          <main className="flex-1 p-4 md:p-6 pb-32 md:pb-8 overflow-auto space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <h1 className="text-xl font-bold text-white">Resumen de {business?.name}</h1>
                  {business?.clientFolio && (
                    <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-mono font-bold bg-white/[0.06] text-[#C7CFDF] border border-white/15">
                      Cliente {business.clientFolio}
                    </span>
                  )}
                  {business?.planTier === 'pro' ? (
                    <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-[#D8B25A]/20 text-[#F4D584] border border-[#D8B25A]/40">
                      <Crown className="w-3 h-3" /> Plan Pro
                    </span>
                  ) : null}
                </div>
                <p className="text-xs text-[#8B93A7] mt-0.5">
                  Indicadores reales de ocupación, ingresos y atención para tu {personality.venueNoun}.
                </p>
              </div>
              <div className="flex items-center gap-2 flex-wrap">
                {business?.planTier !== 'pro' && (
                  <button
                    type="button"
                    onClick={() => setShowUpgradeProModal(true)}
                    className="px-3.5 py-2 rounded-xl btn-gold text-xs font-bold flex items-center gap-1.5 cursor-pointer shadow-lg"
                  >
                    <Crown className="w-3.5 h-3.5" />
                    <span>Subir a Nivel Pro</span>
                  </button>
                )}
                <div className="relative grid grid-cols-3 glass-subcard p-1 rounded-xl w-fit">
                <div
                  aria-hidden="true"
                  className="absolute top-1 bottom-1 left-1 rounded-lg bg-[#D8B25A] shadow-sm transition-transform duration-300"
                  style={{
                    width: 'calc((100% - 8px) / 3)',
                    transform: `translateX(${([7, 30, 90] as const).indexOf(periodDays) * 100}%)`,
                    transitionTimingFunction: 'cubic-bezier(0.34, 1.35, 0.64, 1)',
                  }}
                />
                {([7, 30, 90] as const).map(d => (
                  <button
                    key={d}
                    type="button"
                    onClick={() => setPeriodDays(d)}
                    className={`relative z-10 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                      periodDays === d
                        ? 'text-[#0B0C10]'
                        : 'text-[#8B93A7] hover:text-white'
                    }`}
                  >
                    {d} días
                  </button>
                ))}
                </div>
              </div>
            </div>

            {/* Pestañas de Inicio: Resumen | Gráfica */}
            <div className="inline-flex glass-subcard p-1 rounded-xl w-fit">
              <button
                type="button"
                onClick={() => setCockpitTab('resumen')}
                className={`px-3.5 py-2 rounded-lg text-xs font-bold transition cursor-pointer flex items-center gap-1.5 ${
                  cockpitTab === 'resumen'
                    ? 'bg-[#D8B25A] text-[#0B0C10] shadow-sm'
                    : 'text-[#8B93A7] hover:text-white'
                }`}
              >
                <LayoutDashboard className="w-3.5 h-3.5" />
                <span>Resumen</span>
              </button>
              <button
                type="button"
                onClick={() => setCockpitTab('grafica')}
                className={`px-3.5 py-2 rounded-lg text-xs font-bold transition cursor-pointer flex items-center gap-1.5 ${
                  cockpitTab === 'grafica'
                    ? 'bg-[#D8B25A] text-[#0B0C10] shadow-sm'
                    : 'text-[#8B93A7] hover:text-white'
                }`}
              >
                <TrendingUp className="w-3.5 h-3.5" />
                <span>Gráfica</span>
              </button>
            </div>

            {cockpitTab === 'grafica' ? (
              <Suspense fallback={<div className="py-12 text-center text-xs text-[#8B93A7]">Cargando gráfica...</div>}>
                <CockpitTrendChart
                  businessId={business?.id}
                  periodDays={periodDays}
                  isDemoMode={isDemoMode}
                />
              </Suspense>
            ) : (
            <>
            {/* Fila 1: 4 KPIs */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
              <div className="glass-card rounded-2xl p-4">
                <p className="text-xs font-medium text-[#8B93A7]">Ingresos ({periodDays} días)</p>
                <p className="text-xl sm:text-2xl font-bold text-emerald-400 mt-1.5 tabular-nums whitespace-nowrap">
                  {loadingAnalytics ? '...' : (
                    <>
                      <AnimatedNumber value={analytics.total_revenue} prefix="$" />{' '}
                      <span className="text-xs sm:text-sm font-semibold opacity-80">MXN</span>
                    </>
                  )}
                </p>
                <p className="text-[11px] text-[#9AA3B8] mt-1 tabular-nums">
                  {`Hoy: $${analytics.today_revenue.toLocaleString('es-MX')} MXN`}
                </p>
              </div>

              <div className="glass-card rounded-2xl p-4">
                <p className="text-xs font-medium text-[#8B93A7]">Citas ({periodDays} días)</p>
                <p className="text-2xl font-bold text-[#E8C875] mt-1.5 tabular-nums">
                  {loadingAnalytics ? '...' : <AnimatedNumber value={analytics.total_appointments} />}
                </p>
                <p className="text-[11px] text-[#9AA3B8] mt-1 tabular-nums">
                  {`Hoy: ${analytics.today_appointments} · Promedio: $${analytics.avg_ticket.toLocaleString('es-MX')}`}
                </p>
              </div>

              <div className="glass-card rounded-2xl p-4">
                <p className="text-xs font-medium text-[#8B93A7]">Ocupación hoy</p>
                <p className="text-2xl font-bold text-white mt-1.5 tabular-nums">
                  {loadingAnalytics ? '...' : <AnimatedNumber value={analytics.occupancy_rate} suffix="%" />}
                </p>
                <p className="text-[11px] text-[#9AA3B8] mt-1">
                  {dbStaff.length}{' '}
                  {dbStaff.length === 1
                    ? personality.staffSingular.toLowerCase()
                    : personality.staffPlural.toLowerCase()}{' '}
                  en equipo
                </p>
              </div>

              <div className="glass-card rounded-2xl p-4">
                <p className="text-xs font-medium text-[#8B93A7]">{personality.clientPlural} recurrentes</p>
                <p className="text-2xl font-bold text-sky-300 mt-1.5 tabular-nums">
                  {loadingAnalytics ? '...' : <AnimatedNumber value={analytics.retention_rate} suffix="%" />}
                </p>
                <p className="text-[11px] text-[#9AA3B8] mt-1 tabular-nums">
                  {clients.length} {personality.clientPlural.toLowerCase()} en directorio
                </p>
              </div>
            </div>

            {/* Fila 2: Gráficas ejecutivas del socio */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {/* Desempeño de citas */}
              <div className="glass-card rounded-2xl p-5 space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Activity className="w-4 h-4 text-[#D8B25A]" />
                    <h2 className="text-sm font-bold text-white">Desempeño de citas</h2>
                  </div>
                  <span className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-500/15 text-emerald-300 border border-emerald-400/30 tabular-nums">
                    Asistencia: {attendanceRate}
                  </span>
                </div>

                {/* Barra segmentada */}
                <div className="h-3 rounded-full bg-white/[0.06] overflow-hidden flex">
                  <div
                    style={{ width: `${(analytics.completed_count / totalApptsBar) * 100}%` }}
                    className="bg-emerald-400 transition-all duration-500"
                    title="Completadas"
                  />
                  <div
                    style={{ width: `${(analytics.confirmed_count / totalApptsBar) * 100}%` }}
                    className="bg-[#D8B25A] transition-all duration-500"
                    title="Confirmadas"
                  />
                  <div
                    style={{ width: `${(analytics.in_progress_count / totalApptsBar) * 100}%` }}
                    className="bg-sky-400 transition-all duration-500"
                    title="En atención"
                  />
                  <div
                    style={{ width: `${((analytics.cancelled_count + (analytics.no_show_count || 0)) / totalApptsBar) * 100}%` }}
                    className="bg-rose-400 transition-all duration-500"
                    title="Canceladas / Inasistencias"
                  />
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
                  <div className="glass-subcard rounded-xl p-2.5">
                    <span className="text-[11px] text-[#8B93A7] block">Completadas</span>
                    <span className="text-base font-bold text-emerald-400 tabular-nums">{analytics.completed_count}</span>
                  </div>
                  <div className="glass-subcard rounded-xl p-2.5">
                    <span className="text-[11px] text-[#8B93A7] block">Confirmadas</span>
                    <span className="text-base font-bold text-[#E8C875] tabular-nums">{analytics.confirmed_count}</span>
                  </div>
                  <div className="glass-subcard rounded-xl p-2.5">
                    <span className="text-[11px] text-[#8B93A7] block">En atención</span>
                    <span className="text-base font-bold text-sky-300 tabular-nums">{analytics.in_progress_count}</span>
                  </div>
                  <div className="glass-subcard rounded-xl p-2.5">
                    <span className="text-[11px] text-[#8B93A7] block">Cancel. / Faltas</span>
                    <span className="text-base font-bold text-rose-300 tabular-nums">
                      {analytics.cancelled_count + (analytics.no_show_count || 0)}
                    </span>
                  </div>
                </div>
              </div>

              {/* Resumen de ingresos y cobros */}
              <div className="glass-card rounded-2xl p-5 space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <TrendingUp className="w-4 h-4 text-emerald-400" />
                    <h2 className="text-sm font-bold text-white">Flujo de ingresos ({periodDays} días)</h2>
                  </div>
                  <button
                    type="button"
                    onClick={() => navigateToSection('contabilidad')}
                    className="text-xs font-semibold text-[#D8B25A] hover:underline cursor-pointer"
                  >
                    Ver finanzas →
                  </button>
                </div>

                <div className="space-y-3">
                  {[
                    {
                      label: 'Anticipos netos recibidos',
                      value: Number(analytics.net_business_deposits ?? analytics.deposits_received ?? 0),
                      color: 'bg-emerald-400',
                    },
                    {
                      label: `Saldo por cobrar en ${personality.venueNoun}`,
                      value: Number(analytics.remaining_receivable ?? 0),
                      color: 'bg-[#D8B25A]',
                    },
                    {
                      label: 'Cobrado en línea con tarjeta',
                      value: Number(analytics.stripe_revenue ?? 0),
                      color: 'bg-sky-400',
                    },
                  ].map(row => (
                    <div key={row.label} className="space-y-1">
                      <div className="flex items-center justify-between text-xs">
                        <span className="text-[#C7CFDF]">{row.label}</span>
                        <span className="font-bold text-white tabular-nums">
                          {`$${row.value.toLocaleString('es-MX')} MXN`}
                        </span>
                      </div>
                      <div className="h-2 rounded-full bg-white/[0.06] overflow-hidden">
                        <div
                          className={`h-full rounded-full ${row.color} transition-all duration-500`}
                          style={{ width: `${Math.min(100, Math.round((row.value / maxMoneyBar) * 100))}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
            </>
            )}

            {/* Fila 3: Equipo en vivo */}
            <div className="glass-card rounded-2xl p-5">
              <div className="flex items-center gap-2 mb-4">
                <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                <h3 className="text-sm font-bold text-white">{personality.staffPlural} en turno</h3>
                <span className="ml-auto text-xs text-emerald-400 font-medium">En vivo</span>
                {effectiveLiveCount > 0 && (
                  <span className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-[#D8B25A]/15 text-[#E8C875] border border-[#D8B25A]/30">
                    {effectiveLiveCount} en atención
                  </span>
                )}
              </div>

              {dbStaff.length === 0 ? (
                <div className="py-4 text-center space-y-2.5">
                  <p className="text-xs text-[#8B93A7]">
                    Aún no has agregado {personality.staffPlural.toLowerCase()} a tu equipo.
                  </p>
                  <button
                    type="button"
                    onClick={() => navigateToSection('staff')}
                    className="px-4 py-2 rounded-xl btn-glass text-[#E8C875] text-xs font-semibold cursor-pointer"
                  >
                    + Agregar {personality.staffSingular.toLowerCase()}
                  </button>
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  {dbStaff.map(sp => (
                    <div key={sp.id} className="glass-subcard rounded-xl p-3 flex items-center gap-3">
                      {sp.avatarUrl ? (
                        <img
                          src={sp.avatarUrl}
                          alt={sp.name}
                          className="w-10 h-10 rounded-full object-cover border border-white/15 shrink-0"
                        />
                      ) : (
                        <div className="w-10 h-10 rounded-full bg-[#D8B25A]/15 border border-[#D8B25A]/35 text-[#F4D584] flex items-center justify-center text-xs font-bold shrink-0">
                          {getStaffInitials(sp.name)}
                        </div>
                      )}
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-bold text-white truncate">{sp.name}</p>
                        <p className="text-[11px] text-[#8B93A7] truncate">{sp.role}</p>
                      </div>
                      <span className={`text-[11px] font-semibold px-2.5 py-0.5 rounded-full shrink-0 ${statusConfig[sp.status].cellClass}`}>
                        {statusConfig[sp.status].label}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Fila 4: Grid equilibrado 2 columnas */}
            <div className="grid md:grid-cols-2 gap-4">
              {/* Columna izquierda: Alertas + Seguimiento */}
              <div className="space-y-4">
                <div className="glass-card rounded-2xl p-5">
                  <div className="flex items-center justify-between mb-3">
                    <div className="flex items-center gap-2">
                      <AlertTriangle className="w-4 h-4 text-amber-400" />
                      <h4 className="text-sm font-bold text-white">Alertas de insumos</h4>
                    </div>
                    <button
                      type="button"
                      onClick={() => setSection('inventario')}
                      className="text-xs text-[#D8B25A] font-semibold hover:underline cursor-pointer"
                    >
                      Gestionar →
                    </button>
                  </div>
                  {inventoryItems.length === 0 ? (
                    <p className="text-xs text-[#8B93A7]">
                      Sin insumos registrados. Agrega artículos en Inventario para controlar tus existencias mínimas.
                    </p>
                  ) : (
                    <div className="space-y-2">
                      {inventoryItems.filter(a => a.currentStock <= a.minStock).slice(0, 4).map(a => (
                        <div key={a.id} className="flex items-center justify-between text-xs">
                          <span className="text-[#E8EDF5] font-medium truncate pr-2">{a.itemName}</span>
                          <span className="text-rose-400 font-bold tabular-nums shrink-0">{a.currentStock}/{a.minStock}</span>
                        </div>
                      ))}
                      {inventoryItems.filter(a => a.currentStock <= a.minStock).length === 0 && (
                        <p className="text-xs text-emerald-400 font-medium flex items-center gap-1.5">
                          <Check className="w-3.5 h-3.5" /> Todos tus insumos ({inventoryItems.length}) están por encima del mínimo.
                        </p>
                      )}
                    </div>
                  )}
                </div>

                <div className="glass-card-gold rounded-2xl p-5 flex flex-col justify-between gap-3">
                  <div>
                    <p className="text-[11px] font-semibold text-[#D8B25A] uppercase tracking-wider">
                      {retouchDueCount > 0
                        ? `${retouchDueCount} ${retouchDueCount === 1 ? personality.clientSingular : personality.clientPlural} por contactar`
                        : 'Agenda al día'}
                    </p>
                    <p className="text-xs font-medium text-white mt-1">
                      {retouchDueCount > 0
                        ? retouchCyclesEnabled
                          ? `Tienes ${personality.clientPlural.toLowerCase()} con retoque sugerido. Envíales un recordatorio.`
                          : `Tienes ${personality.clientPlural.toLowerCase()} pendientes de seguimiento. Envíales un recordatorio.`
                        : `${analytics.confirmed_count} citas confirmadas · ${analytics.in_progress_count} en atención · ${analytics.pending_spei_count || 0} transferencias por validar`}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => navigateToSection(retouchDueCount > 0 ? 'clientas' : 'agenda')}
                    className="w-full py-2.5 rounded-xl btn-glass text-xs font-semibold text-[#E8C875] cursor-pointer"
                  >
                    {retouchDueCount > 0 ? `Ver ${personality.clientPlural.toLowerCase()} →` : 'Ir a la agenda →'}
                  </button>
                </div>
              </div>

              {/* Columna derecha: Estado de publicación */}
              <div className="glass-card rounded-2xl p-5 flex flex-col justify-between gap-4">
                <div>
                  <div className="flex items-center justify-between mb-3">
                    <div className="flex items-center gap-2">
                      {isBusinessOpen ? (
                        <Globe className="w-4 h-4 text-emerald-400" />
                      ) : (
                        <PauseCircle className="w-4 h-4 text-amber-400" />
                      )}
                      <h4 className="text-sm font-bold text-white">Visibilidad para reservas</h4>
                    </div>
                    <span className={`text-[11px] font-semibold px-2.5 py-0.5 rounded-full border ${
                      isBusinessOpen
                        ? 'bg-emerald-500/15 text-emerald-300 border-emerald-400/30'
                        : 'bg-amber-500/15 text-amber-300 border-amber-400/30'
                    }`}>
                      {isBusinessOpen ? 'Publicada' : 'En pausa'}
                    </span>
                  </div>

                  <p className="text-xs text-[#8B93A7] leading-relaxed">
                    {isBusinessOpen
                      ? `Tu página pública está activa y recibiendo citas en línea para tu ${personality.venueNoun}.`
                      : 'Tu página está en modo borrador. Ajusta servicios, precios y horarios con tranquilidad antes de publicarla.'}
                  </p>
                </div>

                <div className="space-y-2.5">
                  {isBusinessOpen ? (
                    <button
                      disabled={savingConfig}
                      onClick={() => !guardDemo() && toggleBusinessOpen(false)}
                      className="w-full py-3 px-4 rounded-xl flex items-center justify-center gap-2 font-semibold text-xs border border-amber-400/40 bg-amber-500/10 text-amber-300 hover:bg-amber-500/20 transition cursor-pointer disabled:opacity-50"
                    >
                      {savingConfig ? <Loader2 className="w-4 h-4 animate-spin" /> : <PauseCircle className="w-4 h-4" />}
                      <span>Pausar reservas temporalmente</span>
                    </button>
                  ) : (
                    <button
                      disabled={savingConfig}
                      onClick={() => !guardDemo() && toggleBusinessOpen(true)}
                      className="w-full py-3 px-4 rounded-xl btn-gold flex items-center justify-center gap-2 text-xs cursor-pointer disabled:opacity-50"
                    >
                      {savingConfig ? <Loader2 className="w-4 h-4 animate-spin" /> : <Rocket className="w-4 h-4" />}
                      <span>Publicar página de reservas</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => setShowPreviewModal(true)}
                    className="w-full py-2.5 px-3 rounded-xl btn-glass text-xs font-semibold text-[#E8C875] flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Smartphone className="w-3.5 h-3.5" />
                    <span>Vista previa</span>
                  </button>
                </div>
              </div>
            </div>
          </main>
        )}

        {/* ── PÁGINA PÚBLICA (antes Escaparate) ────────────────── */}
        {section === 'escaparate' && (
          <main className="flex-1 p-4 md:p-6 pb-32 md:pb-8 overflow-auto space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <CategoryIcon iconKey={personality.iconKey} className="w-5 h-5 text-[#D8B25A]" />
                  <h2 className="text-lg font-bold text-white">Mi página pública</h2>
                </div>
                <p className="text-xs text-[#8B93A7] mt-0.5">
                  Personaliza colores, logotipo y promociones tal como los verán tus {personality.clientPlural.toLowerCase()} al reservar.
                </p>
              </div>

              <div className="flex items-center gap-2 flex-wrap">
                <button
                  type="button"
                  onClick={() => setShowPreviewModal(true)}
                  className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl btn-glass text-[#E8C875] text-xs font-semibold cursor-pointer"
                >
                  <Smartphone className="w-3.5 h-3.5" />
                  <span>Vista previa</span>
                </button>
                <button
                  type="button"
                  disabled={savingConfig}
                  onClick={handleSaveStorefront}
                  className="flex items-center gap-1.5 px-4 py-2 rounded-xl btn-gold text-xs cursor-pointer disabled:opacity-50"
                >
                  {savingConfig ? <Loader2 className="w-4 h-4 animate-spin" /> : storefrontSaved ? <Check className="w-4 h-4" /> : <Save className="w-4 h-4" />}
                  <span>{storefrontSaved ? 'Guardado' : 'Guardar cambios'}</span>
                </button>
                {!isBusinessOpen ? (
                  <button
                    type="button"
                    disabled={savingConfig}
                    onClick={() => !guardDemo() && toggleBusinessOpen(true)}
                    className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/45 text-emerald-200 text-xs font-bold cursor-pointer disabled:opacity-50 transition"
                  >
                    <Rocket className="w-3.5 h-3.5" />
                    <span>Publicar página</span>
                  </button>
                ) : (
                  <span className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-emerald-500/15 border border-emerald-400/30 text-emerald-300 text-xs font-bold">
                    <Check className="w-3.5 h-3.5" /> Publicada
                  </span>
                )}
              </div>
            </div>

            {storefrontSaved && (
              <div className="p-3 rounded-xl bg-emerald-500/12 border border-emerald-400/30 text-emerald-300 text-xs font-semibold flex items-center gap-2">
                <Check className="w-4 h-4" /> Tu página pública se actualizó correctamente.
              </div>
            )}

            {/* Sub-pestañas + Vista previa lateral fija en vivo */}
            <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_360px] gap-6 items-start">
              <div className="space-y-5 min-w-0">
                <div className="grid grid-cols-3 gap-2">
                  {[
                    { id: 'marca' as const, shortLabel: 'Marca', label: 'Marca y logotipo', icon: Palette },
                    { id: 'portada' as const, shortLabel: `Portada (${storefrontBanners.length})`, label: `Avisos en portada (${storefrontBanners.length})`, icon: ImageIcon },
                    { id: 'promociones' as const, shortLabel: `Promos (${promotions.length})`, label: `Promociones (${promotions.length})`, icon: Crown },
                  ].map(t => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setStorefrontTab(t.id)}
                      className={`py-2.5 px-2 sm:px-3 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 border transition cursor-pointer ${
                        storefrontTab === t.id
                          ? 'bg-[#D8B25A]/15 text-[#F4D584] border-[#D8B25A]/45'
                          : 'bg-white/[0.03] text-[#8B93A7] border-white/[0.08] hover:text-white'
                      }`}
                    >
                      <t.icon className="w-3.5 h-3.5 shrink-0" />
                      <span className="sm:hidden whitespace-nowrap">{t.shortLabel}</span>
                      <span className="hidden sm:inline truncate">{t.label}</span>
                    </button>
                  ))}
                </div>

            {storefrontTab === 'marca' && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
              {/* 1. Logotipo y paleta inteligente (PRIMERO) */}
              <div className="glass-card rounded-2xl p-5 space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Sparkles className="w-4 h-4 text-[#D8B25A]" />
                    <h3 className="text-sm font-bold text-white">1. Logotipo y paleta inteligente</h3>
                  </div>
                  <span className="text-[11px] text-[#8B93A7] font-medium">{personality.label}</span>
                </div>

                <p className="text-xs text-[#9AA3B8] leading-relaxed">
                  Sube el logotipo de tu negocio para identificar ambas aplicaciones ({personality.clientPlural.toLowerCase()} y panel). El sistema detectará automáticamente los colores de tu logotipo para que puedas <strong className="text-white">copiar su paleta y aplicarla en un toque</strong>, o ajustarlos manualmente en los controles de color.
                </p>

                <div className="flex items-center gap-4">
                  <div className="w-20 h-20 rounded-2xl glass-subcard border border-white/10 flex items-center justify-center overflow-hidden shrink-0">
                    {storefrontLogoUrl ? (
                      <img src={storefrontLogoUrl} alt="Logotipo" className="w-full h-full object-contain p-1.5" />
                    ) : (
                      <Store className="w-8 h-8 text-[#8B93A7]" />
                    )}
                  </div>

                  <div className="space-y-2 min-w-0">
                    <input
                      type="file"
                      accept="image/*"
                      ref={logoFileRef}
                      onChange={handleLogoUpload}
                      className="hidden"
                    />
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => logoFileRef.current?.click()}
                        disabled={uploadingMedia}
                        className="px-4 py-2.5 rounded-xl btn-gold text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                      >
                        {uploadingMedia ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />}
                        <span>{storefrontLogoUrl ? 'Cambiar logotipo' : 'Subir logotipo'}</span>
                      </button>
                      {storefrontLogoUrl && (
                        <button
                          type="button"
                          onClick={() => setCropSession({
                            sources: [storefrontLogoUrl],
                            index: 0,
                            title: 'Encuadrar logotipo',
                            defaultAspect: 1,
                            shape: 'rounded',
                            outputWidth: 640,
                            defaultBackground: 'transparent',
                            onEachConfirm: applyLogoFile,
                          })}
                          disabled={uploadingMedia}
                          className="px-3 py-2.5 rounded-xl btn-glass text-xs font-semibold text-[#F4D584] flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                        >
                          <Crop className="w-3.5 h-3.5" />
                          <span>Encuadrar</span>
                        </button>
                      )}
                    </div>
                    {logoSuccess && <p className="text-xs text-emerald-400 font-semibold">Logotipo actualizado en ambas apps</p>}
                  </div>
                </div>

                {logoPalette ? (
                  <div className="glass-subcard rounded-2xl p-4 space-y-3 border border-[#D8B25A]/25">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-xs font-bold text-white">Paleta detectada de tu logotipo</p>
                      <div className="flex items-center gap-1.5">
                        {logoPalette.swatches.map(hex => (
                          <span
                            key={hex}
                            title={hex}
                            className="w-5 h-5 rounded-full border border-white/25 shadow-sm"
                            style={{ backgroundColor: hex }}
                          />
                        ))}
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-[11px] text-[#C7CFDF]">
                      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white/5 border border-white/10 font-mono">
                        <span className="w-3 h-3 rounded-full" style={{ backgroundColor: logoPalette.primaryColor }} />
                        Principal: {logoPalette.primaryColor}
                      </span>
                      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white/5 border border-white/10 font-mono">
                        <span className="w-3 h-3 rounded-full" style={{ backgroundColor: logoPalette.accentColor }} />
                        Secundario: {logoPalette.accentColor}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={handleApplyLogoPalette}
                      className="w-full py-2.5 px-4 rounded-xl btn-gold text-xs font-bold flex items-center justify-center gap-2 cursor-pointer"
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      <span>Copiar paleta del logotipo y aplicar</span>
                    </button>
                    {paletteAppliedMsg && (
                      <p className="text-xs text-emerald-400 font-semibold text-center flex items-center justify-center gap-1">
                        <Check className="w-3.5 h-3.5" /> Paleta aplicada en tu página pública
                      </p>
                    )}
                  </div>
                ) : storefrontLogoUrl ? (
                  <button
                    type="button"
                    onClick={() => extractPaletteFromUrl(storefrontLogoUrl).then(p => { if (p) setLogoPalette(p) })}
                    className="px-3.5 py-2 rounded-xl btn-glass text-xs text-[#E8C875] font-semibold flex items-center gap-1.5 cursor-pointer"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>Analizar colores del logotipo</span>
                  </button>
                ) : null}
              </div>

              {/* 2. Colores manuales y botón principal */}
              <div className="glass-card rounded-2xl p-5 space-y-4">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Palette className="w-4 h-4 text-[#D8B25A]" />
                    <h3 className="text-sm font-bold text-white">2. Colores manuales y botón principal</h3>
                  </div>
                </div>

                <div className="space-y-3">
                  <div>
                    <label className="text-xs font-medium text-[#C7CFDF] block mb-1.5">Color principal (encabezado y acentos)</label>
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
                        className="glass-input rounded-xl px-3 py-2 text-xs font-mono flex-1"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="text-xs font-medium text-[#C7CFDF] block mb-1.5">Color secundario (botones y etiquetas)</label>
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
                        className="glass-input rounded-xl px-3 py-2 text-xs font-mono flex-1"
                      />
                    </div>
                  </div>

                  <div className="pt-1">
                    <button
                      type="button"
                      onClick={() => {
                        setStorefrontPrimaryColor(personality.primaryColor)
                        setStorefrontAccentColor(personality.accentColor)
                      }}
                      className="flex items-center gap-2 px-3 py-1.5 rounded-xl btn-glass text-xs text-white cursor-pointer"
                    >
                      <span className="w-3 h-3 rounded-full" style={{ backgroundColor: personality.primaryColor }} />
                      <span className="w-3 h-3 rounded-full" style={{ backgroundColor: personality.accentColor }} />
                      <span>Usar paleta sugerida ({personality.label})</span>
                    </button>
                  </div>
                </div>

                <div className="pt-3 border-t border-white/[0.08]">
                  <label className="text-xs font-medium text-[#C7CFDF] flex items-center gap-1.5 mb-1.5">
                    <MousePointerClick className="w-3.5 h-3.5 text-[#D8B25A]" />
                    <span>Texto del botón para agendar</span>
                  </label>
                  <input
                    type="text"
                    value={storefrontCtaText}
                    onChange={e => setStorefrontCtaText(e.target.value)}
                    placeholder={`ej. ${personality.defaultCtaText}`}
                    className="w-full glass-input rounded-xl px-3.5 py-2.5 text-xs"
                  />
                </div>
              </div>
            </div>
            )}

            {/* Portada principal y carrusel de avisos */}
            {storefrontTab === 'portada' && (
            <div className="space-y-4">
              {/* Imagen o video de portada principal (movido desde Ajustes) */}
              <div className="glass-card rounded-2xl p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-bold text-white flex items-center gap-2">
                      <ImageIcon className="w-4 h-4 text-[#D8B25A]" />
                      <span>Imagen o video de portada principal</span>
                    </h3>
                    <p className="text-xs text-[#8B93A7]">Fondo principal del encabezado en tu página pública y en los avisos sin foto propia.</p>
                  </div>
                  <input
                    type="file"
                    accept="image/*,video/mp4,video/webm"
                    ref={bannerFileRef}
                    onChange={handleBannerUpload}
                    className="hidden"
                  />
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => bannerFileRef.current?.click()}
                      disabled={uploadingMedia}
                      className="flex items-center gap-2 px-3.5 py-2 rounded-xl btn-gold text-xs cursor-pointer disabled:opacity-50"
                    >
                      {uploadingMedia ? <Loader2 className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4" />}
                      <span>{business?.bannerUrl ? 'Cambiar portada' : 'Subir portada'}</span>
                    </button>
                    {business?.bannerUrl && business.bannerMediaType !== 'video' && (
                      <button
                        type="button"
                        onClick={() => setCropSession({
                          sources: [business.bannerUrl!],
                          index: 0,
                          title: 'Encuadrar portada principal',
                          defaultAspect: 16 / 9,
                          shape: 'rect',
                          outputWidth: 1600,
                          onEachConfirm: applyHeroBannerFile,
                        })}
                        disabled={uploadingMedia}
                        className="flex items-center gap-1.5 px-3 py-2 rounded-xl btn-glass text-xs font-semibold text-[#F4D584] cursor-pointer disabled:opacity-50"
                      >
                        <Crop className="w-3.5 h-3.5" />
                        <span>Encuadrar portada</span>
                      </button>
                    )}
                  </div>
                </div>

                {bannerSuccess && (
                  <div className="p-2.5 rounded-xl bg-emerald-500/15 border border-emerald-400/30 text-emerald-300 text-xs font-semibold flex items-center gap-2">
                    <Check className="w-4 h-4" /> Portada actualizada correctamente.
                  </div>
                )}

                <div
                  data-preserve-dark
                  style={{ backgroundColor: storefrontPrimaryColor || '#12141A' }}
                  className="relative h-48 rounded-2xl overflow-hidden border border-white/10 flex flex-col justify-end p-5"
                >
                  {business?.bannerUrl && business.bannerMediaType !== 'video' && (
                    <img src={business.bannerUrl} alt="" aria-hidden="true" className="absolute inset-0 w-full h-full object-cover scale-110 blur-2xl opacity-45 pointer-events-none" />
                  )}
                  {business?.bannerUrl && (
                    business.bannerMediaType === 'video' ? (
                      <video src={business.bannerUrl} autoPlay muted loop playsInline className="absolute inset-0 w-full h-full object-contain object-center opacity-100" />
                    ) : (
                      <img src={business.bannerUrl} alt="Portada" className="absolute inset-0 w-full h-full object-contain object-center opacity-100" />
                    )
                  )}
                  <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/15 to-transparent pointer-events-none" />
                  <div className="relative z-10 flex items-end gap-3" data-preserve-dark>
                    {storefrontLogoUrl && (
                      <img src={storefrontLogoUrl} alt="Logo" className="w-11 h-11 rounded-2xl object-cover bg-white/95 p-0.5 shadow-md shrink-0" />
                    )}
                    <div className="min-w-0">
                      <span
                        className="inline-block px-2.5 py-0.5 rounded-full text-[#0B0C10] text-[10px] font-bold mb-1"
                        style={{ backgroundColor: storefrontAccentColor || '#D8B25A' }}
                      >
                        Vista previa en vivo
                      </span>
                      <p className="text-white font-bold text-lg truncate" data-preserve-dark>{editName || 'Tu negocio'}</p>
                      <p className="text-white/85 text-xs truncate" data-preserve-dark>{editSubtitle || personality.description}</p>
                    </div>
                  </div>
                </div>
              </div>

              <div className="glass-card rounded-2xl p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-[#D8B25A]" />
                  <div>
                    <h3 className="text-sm font-bold text-white">Carrusel de avisos en portada</h3>
                    <p className="text-[11px] text-[#8B93A7]">Si agregas 2 o más avisos, rotan automáticamente en la app de tus {personality.clientPlural.toLowerCase()}.</p>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  {storefrontBanners.length === 0 && (
                    <button
                      type="button"
                      onClick={() => setStorefrontBanners(categoryPreset.defaultBanners.map((b, i) => ({ id: `b-${i}`, ...b })))}
                      className="px-3 py-1.5 rounded-xl btn-glass text-xs font-semibold text-[#C8D6E8] cursor-pointer"
                    >
                      Usar ejemplos sugeridos
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setShowAddBanner(!showAddBanner)}
                    className="flex items-center gap-1 px-3 py-1.5 rounded-xl btn-gold text-xs cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Nuevo aviso</span>
                  </button>
                </div>
              </div>

              {showAddBanner && (
                <div className="glass-subcard rounded-2xl p-4 space-y-3 border border-[#D8B25A]/30">
                  <h4 className="text-xs font-bold text-white">Crear aviso en portada</h4>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="text-[11px] font-medium text-[#9AA3B8] block mb-1">Título</label>
                      <input
                        type="text"
                        placeholder={personality.promoPlaceholder}
                        value={newBannerTitle}
                        onChange={e => setNewBannerTitle(e.target.value)}
                        className="w-full glass-input rounded-lg px-3 py-2 text-xs"
                      />
                    </div>
                    <div>
                      <label className="text-[11px] font-medium text-[#9AA3B8] block mb-1">Subtítulo</label>
                      <input
                        type="text"
                        placeholder="ej. Válido de lunes a jueves"
                        value={newBannerSubtitle}
                        onChange={e => setNewBannerSubtitle(e.target.value)}
                        className="w-full glass-input rounded-lg px-3 py-2 text-xs"
                      />
                    </div>
                    <div>
                      <label className="text-[11px] font-medium text-[#9AA3B8] block mb-1">Etiqueta breve</label>
                      <input
                        type="text"
                        placeholder="ej. Recomendado o Nuevo"
                        value={newBannerTag}
                        onChange={e => setNewBannerTag(e.target.value)}
                        className="w-full glass-input rounded-lg px-3 py-2 text-xs"
                      />
                    </div>
                    <div>
                      <label className="text-[11px] font-medium text-[#9AA3B8] block mb-1">Precio o beneficio (opcional)</label>
                      <input
                        type="text"
                        placeholder="ej. $450 MXN"
                        value={newBannerPrice}
                        onChange={e => setNewBannerPrice(e.target.value)}
                        className="w-full glass-input rounded-lg px-3 py-2 text-xs"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <label className="text-[11px] font-medium text-[#9AA3B8] block mb-1">Al tocar este aviso en la portada, abrir promoción:</label>
                      <select
                        value={newBannerLinkedPromoId}
                        onChange={e => setNewBannerLinkedPromoId(e.target.value)}
                        className="w-full glass-input rounded-lg px-3 py-2 text-xs"
                      >
                        <option value="">Detección automática (recomendado)</option>
                        {promotions.map(pr => (
                          <option key={pr.id} value={pr.id}>{pr.title}</option>
                        ))}
                      </select>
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
                      className="px-3 py-1.5 rounded-lg btn-glass text-xs font-semibold text-[#E8C875] flex items-center gap-1.5 cursor-pointer"
                    >
                      <Upload className="w-3.5 h-3.5" />
                      <span>{uploadingMedia ? 'Subiendo...' : 'Subir foto o video'}</span>
                    </button>
                    {newBannerMediaUrl && (
                      <span className="text-xs text-emerald-400 font-semibold">Archivo listo</span>
                    )}
                  </div>
                  <div className="flex justify-end gap-2 pt-2">
                    <button
                      type="button"
                      onClick={() => setShowAddBanner(false)}
                      className="px-3 py-1.5 rounded-lg text-xs font-semibold text-[#8B93A7] hover:text-white cursor-pointer"
                    >
                      Cancelar
                    </button>
                    <button
                      type="button"
                      onClick={handleAddCustomBanner}
                      className="px-3.5 py-1.5 rounded-lg btn-gold text-xs cursor-pointer"
                    >
                      Agregar aviso
                    </button>
                  </div>
                </div>
              )}

              {storefrontBanners.length === 0 ? (
                <p className="text-xs text-[#8B93A7] py-2">
                  No tienes avisos en portada todavía. Agrega uno o usa ejemplos sugeridos y guarda tus cambios.
                </p>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {storefrontBanners.map(b => (
                    <div key={b.id} className="glass-subcard p-3 rounded-xl space-y-2.5">
                      {editingBannerId === b.id ? (
                        <div className="space-y-2">
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                            <input
                              type="text"
                              placeholder="Título *"
                              value={editBannerTitle}
                              onChange={e => setEditBannerTitle(e.target.value)}
                              className="glass-input rounded-lg px-2.5 py-1.5 text-xs"
                            />
                            <input
                              type="text"
                              placeholder="Etiqueta breve"
                              value={editBannerTag}
                              onChange={e => setEditBannerTag(e.target.value)}
                              className="glass-input rounded-lg px-2.5 py-1.5 text-xs"
                            />
                            <input
                              type="text"
                              placeholder="Subtítulo"
                              value={editBannerSubtitle}
                              onChange={e => setEditBannerSubtitle(e.target.value)}
                              className="glass-input rounded-lg px-2.5 py-1.5 text-xs"
                            />
                            <input
                              type="text"
                              placeholder="Precio o beneficio (opcional)"
                              value={editBannerPrice}
                              onChange={e => setEditBannerPrice(e.target.value)}
                              className="glass-input rounded-lg px-2.5 py-1.5 text-xs"
                            />
                            <div className="sm:col-span-2">
                              <label className="text-[10px] font-medium text-[#9AA3B8] block mb-1">Al tocar este aviso, abrir promoción:</label>
                              <select
                                value={editBannerLinkedPromoId}
                                onChange={e => setEditBannerLinkedPromoId(e.target.value)}
                                className="w-full glass-input rounded-lg px-2.5 py-1.5 text-xs"
                              >
                                <option value="">Detección automática (recomendado)</option>
                                {promotions.map(pr => (
                                  <option key={pr.id} value={pr.id}>{pr.title}</option>
                                ))}
                              </select>
                            </div>
                          </div>
                          <div className="flex items-center justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => setEditingBannerId(null)}
                              className="px-2.5 py-1 rounded-lg btn-glass text-[10px] font-semibold text-[#8B93A7] cursor-pointer"
                            >
                              Cancelar
                            </button>
                            <button
                              type="button"
                              disabled={!editBannerTitle.trim()}
                              onClick={() => void handleSaveEditBanner()}
                              className="px-3 py-1 rounded-lg btn-gold text-[10px] font-semibold cursor-pointer disabled:opacity-50"
                            >
                              Guardar cambios
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="flex items-start justify-between gap-3">
                          <div className="flex items-center gap-3 min-w-0 flex-1">
                            <div className="w-14 h-14 rounded-lg overflow-hidden bg-black/30 border border-white/10 shrink-0 flex items-center justify-center">
                              {b.imageUrl ? (
                                b.mediaType === 'video' ? (
                                  <video src={b.imageUrl} muted loop playsInline className="w-full h-full object-cover" />
                                ) : (
                                  <img src={b.imageUrl} alt={b.title} className="w-full h-full object-cover" />
                                )
                              ) : (
                                <ImageIcon className="w-5 h-5 text-[#8B93A7]/60" />
                              )}
                            </div>
                            <div className="min-w-0 flex-1">
                              {b.tag && (
                                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-[#D8B25A]/15 text-[#E8C875] mb-1 inline-block">
                                  {b.tag}
                                </span>
                              )}
                              <p className="text-xs font-bold text-white truncate">{b.title}</p>
                              <p className="text-[11px] text-[#8B93A7] truncate">{b.subtitle}</p>
                              {b.price && <p className="text-xs font-bold text-[#E8C875] mt-0.5 tabular-nums">{b.price}</p>}
                            </div>
                          </div>
                          <div className="flex flex-col items-end gap-1.5 shrink-0">
                            <input
                              ref={el => { bannerItemFileRefs.current[b.id] = el }}
                              type="file"
                              accept="image/*,video/mp4,video/webm"
                              onChange={e => void handleExistingBannerMediaUpload(b.id, e)}
                              className="hidden"
                            />
                            <button
                              type="button"
                              disabled={uploadingMedia}
                              onClick={() => bannerItemFileRefs.current[b.id]?.click()}
                              className="px-2.5 py-1 rounded-lg btn-glass text-[10px] font-semibold text-[#E8C875] flex items-center gap-1 cursor-pointer disabled:opacity-50"
                              title="Subir o cambiar imagen/video de este aviso"
                            >
                              <Upload className="w-3 h-3" />
                              <span>{b.imageUrl ? 'Cambiar foto' : 'Subir foto'}</span>
                            </button>
                            {b.imageUrl && b.mediaType !== 'video' && (
                              <button
                                type="button"
                                disabled={uploadingMedia}
                                onClick={() => setCropSession({
                                  sources: [b.imageUrl!],
                                  index: 0,
                                  title: 'Encuadrar imagen del aviso',
                                  defaultAspect: 16 / 9,
                                  allowAspectSwitch: true,
                                  outputWidth: 1440,
                                  onEachConfirm: f => applyBannerMediaForItem(b.id, f),
                                })}
                                className="px-2.5 py-1 rounded-lg btn-glass text-[10px] font-semibold text-[#F4D584] flex items-center gap-1 cursor-pointer disabled:opacity-50"
                                title="Centrar, zoom o girar imagen"
                              >
                                <Crop className="w-3 h-3" />
                                <span>Encuadrar</span>
                              </button>
                            )}
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => startEditBanner(b)}
                                className="px-2 py-1 rounded-lg btn-glass text-[#C7CFDF] hover:text-white text-[10px] font-semibold flex items-center gap-1 cursor-pointer"
                                title="Editar aviso"
                              >
                                <Pencil className="w-3 h-3" />
                                <span>Editar</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  if (window.confirm(`¿Eliminar el aviso "${b.title}" de tu portada?`)) {
                                    void handleRemoveBanner(b.id)
                                  }
                                }}
                                className="px-2 py-1 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 border border-rose-400/30 text-rose-300 text-[10px] font-semibold flex items-center gap-1 cursor-pointer"
                                title="Eliminar aviso"
                              >
                                <Trash2 className="w-3 h-3" />
                                <span>Eliminar</span>
                              </button>
                            </div>
                          </div>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
              </div>
            </div>
            )}

            {storefrontTab === 'promociones' && (
              activeModules.promotions ? (
                <Suspense fallback={<div className="p-6 text-center text-xs text-[#8B93A7]">Cargando promociones...</div>}>
                  <PromotionsSection
                    businessId={business?.id}
                    services={dbServices.map(s => ({ id: s.id, name: s.name, price: s.price }))}
                    personality={personality}
                    isDemoMode={isDemoMode}
                    onPromotionsChanged={() => void refetchPromotions()}
                  />
                </Suspense>
              ) : (
                <div className="glass-card rounded-2xl p-8 text-center space-y-2">
                  <Crown className="w-8 h-8 text-[#6E778B] mx-auto" />
                  <p className="text-sm font-bold text-white">Módulo de promociones desactivado</p>
                  <p className="text-xs text-[#8B93A7]">
                    Puedes volver a activarlo cuando quieras desde <strong>Ajustes → Módulos activos</strong>.
                  </p>
                </div>
              )
            )}
              </div>

              {/* Vista previa lateral fija en tiempo real (desktop) */}
              <aside className="hidden xl:block sticky top-20">
                <LivePhonePreview
                  compact
                  personality={personality}
                  business={livePreviewBusiness}
                  promotions={promotions}
                  services={livePreviewServices}
                  staff={livePreviewStaff}
                  isDemoMode={isDemoMode}
                  activeBannerFocusId={activeBannerFocusId}
                />
              </aside>
            </div>
          </main>
        )}

        {/* ── CATÁLOGO DE SERVICIOS (Tarjetas de 2 niveles sin solapamientos) ─────── */}
        {section === 'servicios' && (
          <main className="flex-1 p-4 md:p-6 pb-32 md:pb-8 overflow-auto space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-lg font-bold text-white">Catálogo de servicios</h2>
                <p className="text-xs text-[#8B93A7] mt-0.5">
                  Define precios, duración y disponibilidad para tus {personality.clientPlural.toLowerCase()}.
                </p>
              </div>
              <div className="flex items-center gap-2 flex-wrap">
                <button
                  type="button"
                  onClick={() => {
                    setNewSvcCategory('')
                    setShowNewCategoryInput(true)
                    setShowAddService(true)
                    window.setTimeout(() => newSvcCatInputRef.current?.focus(), 80)
                  }}
                  className="flex items-center gap-1.5 px-3 py-2 rounded-xl btn-glass text-[#E8C875] text-xs font-semibold cursor-pointer"
                >
                  <Tag className="w-3.5 h-3.5" /> Nueva categoría
                </button>
                <button
                  onClick={() => {
                    if (showAddService) {
                      setShowAddService(false)
                    } else {
                      openAddServiceInCategory()
                    }
                  }}
                  className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl btn-gold text-xs cursor-pointer"
                >
                  <Plus className="w-4 h-4" /> Nuevo servicio
                </button>
              </div>
            </div>

            {(serviceFeedback || servicesError) && (
              <div className={`p-3 rounded-xl text-xs font-medium flex items-center justify-between gap-2 border ${
                serviceFeedback?.type === 'ok'
                  ? 'bg-emerald-500/12 border-emerald-400/30 text-emerald-200'
                  : 'bg-amber-500/12 border-amber-400/30 text-amber-200'
              }`}>
                <span className="flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>{serviceFeedback?.text || servicesError}</span>
                </span>
                <button
                  type="button"
                  onClick={() => setServiceFeedback(null)}
                  className="text-current opacity-70 hover:opacity-100 cursor-pointer"
                  aria-label="Cerrar aviso"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {/* Automatización de recordatorios de regreso / retoque / corte */}
            <div className="glass-card rounded-2xl p-4 sm:p-5 border border-[#D8B25A]/25 space-y-3.5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="flex items-start gap-3 min-w-0 flex-1">
                  <div className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 border ${
                    business?.autoReturnRemindersEnabled
                      ? 'bg-emerald-500/15 border-emerald-400/35 text-emerald-300'
                      : 'bg-[#D8B25A]/12 border-[#D8B25A]/30 text-[#E8C875]'
                  }`}>
                    <Bell className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <h3 className="text-sm font-bold text-white leading-snug">
                      {isBarberVertical
                        ? 'Recordatorios automáticos de corte'
                        : retouchCyclesEnabled
                          ? 'Recordatorios automáticos de retoque'
                          : 'Recordatorios automáticos de regreso'}
                    </h3>
                    <p className="text-xs text-[#9AA3B8] mt-0.5 leading-snug">
                      {isBarberVertical
                        ? 'Avisa automáticamente al cliente cuando pasen los días de su última visita (estándar barbería: 15 días).'
                        : retouchCyclesEnabled
                          ? `Avisa automáticamente a tus ${personality.clientPlural.toLowerCase()} cuando ya toque su retoque (14–21 días).`
                          : 'Invita automáticamente a tus clientes a volver a agendar en 1 toque.'}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={savingConfig}
                  onClick={async () => {
                    if (guardDemo()) return
                    const nextEnabled = !business?.autoReturnRemindersEnabled
                    const nextDays = Math.max(1, Math.round(Number(autoReminderDaysInput) || effectiveStandardReminderDays))
                    const ok = await updateAutoReturnReminders(nextEnabled, nextDays)
                    if (ok) {
                      setAutoReminderSaved(
                        nextEnabled
                          ? `Automatización activada (cada ${nextDays} días).`
                          : 'Recordatorios automáticos pausados.'
                      )
                      window.setTimeout(() => setAutoReminderSaved(null), 3500)
                    }
                  }}
                  className={`px-3.5 py-2 rounded-full text-xs font-bold border transition flex items-center gap-2 shrink-0 cursor-pointer disabled:opacity-50 ${
                    business?.autoReturnRemindersEnabled
                      ? 'bg-emerald-500/18 text-emerald-200 border-emerald-400/45 hover:bg-emerald-500/28'
                      : 'bg-white/[0.06] text-[#C7CFDF] border-white/15 hover:bg-white/[0.12]'
                  }`}
                >
                  <span className={`w-2 h-2 rounded-full ${
                    business?.autoReturnRemindersEnabled ? 'bg-emerald-400' : 'bg-[#7D8DA3]'
                  }`} />
                  <span>{business?.autoReturnRemindersEnabled ? 'Activado' : 'Activar ahora'}</span>
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-1">
                {standardReminderPresets.map(days => {
                  const isStd = days === defaultStandardReminderDays
                  const isSelected = Number(autoReminderDaysInput) === days
                  return (
                    <button
                      key={`biz-rem-${days}`}
                      type="button"
                      disabled={savingConfig}
                      onClick={async () => {
                        setAutoReminderDaysInput(String(days))
                        if (guardDemo()) return
                        const ok = await updateAutoReturnReminders(
                          business?.autoReturnRemindersEnabled !== undefined ? Boolean(business.autoReturnRemindersEnabled) : true,
                          days
                        )
                        if (ok) {
                          setAutoReminderSaved(
                            business?.autoReturnRemindersEnabled
                              ? `Frecuencia estándar actualizada a ${days} días.`
                              : `Estándar guardado en ${days} días. Actívalo para iniciar los envíos.`
                          )
                          window.setTimeout(() => setAutoReminderSaved(null), 3500)
                        }
                      }}
                      className={`px-3 py-1.5 rounded-full text-xs font-semibold border transition cursor-pointer disabled:opacity-50 ${
                        isSelected
                          ? 'bg-[#D8B25A] text-[#0B0C10] border-[#D8B25A] shadow-sm'
                          : 'glass-subcard text-[#C7CFDF] hover:text-white border-white/10'
                      }`}
                    >
                      {days} días{isStd ? ' · Estándar' : ''}
                    </button>
                  )
                })}

                <div className="flex items-center gap-1.5 ml-auto">
                  <input
                    type="number"
                    min={1}
                    max={180}
                    value={autoReminderDaysInput}
                    onChange={e => setAutoReminderDaysInput(e.target.value)}
                    aria-label="Días personalizados para recordatorio"
                    className="w-16 glass-input rounded-lg px-2 py-1.5 text-xs text-center tabular-nums"
                  />
                  <span className="text-[11px] text-[#8B93A7]">días</span>
                  <button
                    type="button"
                    disabled={savingConfig}
                    onClick={async () => {
                      if (guardDemo()) return
                      const cleanDays = Math.max(1, Math.round(Number(autoReminderDaysInput) || defaultStandardReminderDays))
                      setAutoReminderDaysInput(String(cleanDays))
                      const ok = await updateAutoReturnReminders(Boolean(business?.autoReturnRemindersEnabled), cleanDays)
                      if (ok) {
                        setAutoReminderSaved(`Frecuencia guardada: ${cleanDays} días.`)
                        window.setTimeout(() => setAutoReminderSaved(null), 3500)
                      }
                    }}
                    className="px-3 py-1.5 rounded-lg btn-glass text-[11px] font-semibold text-[#E8C875] cursor-pointer disabled:opacity-50"
                  >
                    Guardar
                  </button>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-white/[0.06]">
                <p className="text-[11px] text-[#8B93A7]">
                  Se aplica a todos tus servicios automáticamente; puedes ajustar días distintos o excluir servicios individuales al editarlos.
                </p>
                {autoReminderSaved && (
                  <span className="text-[11px] font-semibold text-emerald-300 flex items-center gap-1 shrink-0">
                    <Check className="w-3.5 h-3.5" /> {autoReminderSaved}
                  </span>
                )}
              </div>
            </div>

            {showAddService && (
              <form ref={addSvcFormRef} onSubmit={handleCreateNewService} className="glass-card-gold rounded-2xl p-4 sm:p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
                <div className="sm:col-span-2">
                  <label className="text-[11px] font-medium text-[#9AA3B8] block mb-1">Nombre del servicio *</label>
                  <input
                    type="text"
                    required
                    placeholder={personality.servicePlaceholder}
                    value={newSvcName}
                    onChange={e => setNewSvcName(e.target.value)}
                    className="w-full glass-input rounded-xl px-3 py-2 text-xs"
                  />
                </div>
                <div>
                  <label className="text-[11px] font-medium text-[#9AA3B8] block mb-1">Precio (MXN) *</label>
                  <input
                    type="number"
                    required
                    min={0}
                    placeholder="350"
                    value={newSvcPrice}
                    onChange={e => setNewSvcPrice(e.target.value)}
                    className="w-full glass-input rounded-xl px-3 py-2 text-xs"
                  />
                </div>
                <div className="sm:col-span-2 lg:col-span-4">
                  <label className="text-[11px] font-medium text-[#9AA3B8] block mb-1">Descripción (opcional)</label>
                  <textarea
                    rows={2}
                    placeholder="Describe qué incluye este servicio..."
                    value={newSvcDescription}
                    onChange={e => setNewSvcDescription(e.target.value)}
                    className="w-full glass-input rounded-xl px-3 py-2 text-xs"
                  />
                </div>
                <div className="sm:col-span-2 lg:col-span-4 space-y-2">
                  <label className="text-[11px] font-medium text-[#9AA3B8] block">
                    Categoría * <span className="text-[#7D93B2]">(elige una existente o crea una nueva)</span>
                  </label>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {existingServiceCategories.map(cat => {
                      const active = !showNewCategoryInput && newSvcCategory.trim() === cat.name
                      return (
                        <button
                          key={cat.name}
                          type="button"
                          onClick={() => {
                            setNewSvcCategory(cat.name)
                            setShowNewCategoryInput(false)
                          }}
                          className={`px-3 py-1.5 rounded-full text-xs font-semibold border transition cursor-pointer ${
                            active
                              ? 'bg-[#D8B25A] text-[#0B0C10] border-[#D8B25A] shadow-sm'
                              : 'glass-subcard text-[#C7CFDF] hover:text-white border-white/10'
                          }`}
                        >
                          {cat.name} ({cat.count})
                        </button>
                      )
                    })}
                    <button
                      type="button"
                      onClick={() => {
                        setShowNewCategoryInput(true)
                        setNewSvcCategory('')
                        window.setTimeout(() => newSvcCatInputRef.current?.focus(), 40)
                      }}
                      className={`px-3 py-1.5 rounded-full text-xs font-semibold border transition flex items-center gap-1 cursor-pointer ${
                        showNewCategoryInput || !existingServiceCategories.some(c => c.name === newSvcCategory.trim())
                          ? 'bg-[#D8B25A]/20 text-[#F4D584] border-[#D8B25A]/55'
                          : 'glass-subcard text-[#E8C875] border-dashed border-[#D8B25A]/40 hover:border-[#D8B25A]'
                      }`}
                    >
                      <Plus className="w-3 h-3" />
                      <span>Nueva categoría</span>
                    </button>
                  </div>
                  {(showNewCategoryInput || existingServiceCategories.length === 0 || !existingServiceCategories.some(c => c.name === newSvcCategory.trim())) && (
                    <input
                      ref={newSvcCatInputRef}
                      type="text"
                      required
                      placeholder={
                        personality.id === 'barberia'
                          ? 'Ej. Cortes, Barba, Paquetes VIP...'
                          : personality.id === 'lashes'
                            ? 'Ej. Pestañas, Cejas, Lifting...'
                            : `Ej. ${personality.defaultServiceCategory}, Especiales, Paquetes...`
                      }
                      value={newSvcCategory}
                      onChange={e => setNewSvcCategory(e.target.value)}
                      className="w-full sm:max-w-sm glass-input rounded-xl px-3 py-2 text-xs"
                    />
                  )}
                </div>
                <div>
                  <label className="text-[11px] font-medium text-[#9AA3B8] block mb-1">Duración (min)</label>
                  <input
                    type="number"
                    min={5}
                    placeholder="45"
                    value={newSvcDuration}
                    onChange={e => setNewSvcDuration(e.target.value)}
                    className="w-full glass-input rounded-xl px-3 py-2 text-xs"
                  />
                </div>
                <div>
                  <label className="text-[11px] font-medium text-[#9AA3B8] block mb-1">Tiempo entre citas (min)</label>
                  <input
                    type="number"
                    min={0}
                    placeholder="10"
                    value={newSvcBuffer}
                    onChange={e => setNewSvcBuffer(e.target.value)}
                    className="w-full glass-input rounded-xl px-3 py-2 text-xs"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="text-[11px] font-medium text-[#9AA3B8] block mb-1">
                    {retouchCyclesEnabled ? 'Recordatorio automático de regreso / retoque (días)' : 'Recordatorio automático de regreso (días)'}
                  </label>
                  <input
                    type="number"
                    min={0}
                    placeholder={`Ej. ${defaultStandardReminderDays} días (vacío = usar estándar ${effectiveStandardReminderDays}d, 0 = sin aviso)`}
                    value={newSvcReturnReminderDays}
                    onChange={e => setNewSvcReturnReminderDays(e.target.value)}
                    className="w-full glass-input rounded-xl px-3 py-2 text-xs"
                  />
                  <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
                    <button
                      type="button"
                      onClick={() => setNewSvcReturnReminderDays('')}
                      className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border cursor-pointer transition ${
                        newSvcReturnReminderDays.trim() === ''
                          ? 'bg-[#D8B25A]/25 text-[#F4D584] border-[#D8B25A]/50'
                          : 'bg-white/[0.04] text-[#9AA3B8] border-white/10 hover:text-white'
                      }`}
                    >
                      Usar estándar ({effectiveStandardReminderDays}d)
                    </button>
                    {standardReminderPresets.map(d => (
                      <button
                        key={`new-svc-rem-${d}`}
                        type="button"
                        onClick={() => setNewSvcReturnReminderDays(String(d))}
                        className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border cursor-pointer transition ${
                          newSvcReturnReminderDays === String(d)
                            ? 'bg-[#D8B25A] text-[#0B0C10] border-[#D8B25A]'
                            : 'bg-white/[0.04] text-[#9AA3B8] border-white/10 hover:text-white'
                        }`}
                      >
                        {d}d
                      </button>
                    ))}
                    <button
                      type="button"
                      onClick={() => setNewSvcReturnReminderDays('0')}
                      className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border cursor-pointer transition ${
                        newSvcReturnReminderDays === '0'
                          ? 'bg-rose-500/20 text-rose-200 border-rose-400/40'
                          : 'bg-white/[0.04] text-[#9AA3B8] border-white/10 hover:text-white'
                      }`}
                    >
                      Sin aviso (0)
                    </button>
                  </div>
                  <p className="text-[10px] text-[#8B93A7] mt-1">
                    Avisamos automáticamente al cliente para que vuelva a agendar cuando pasen estos días desde su visita.
                  </p>
                </div>

                {retouchCyclesEnabled && (
                  <>
                    <div>
                      <label className="text-[11px] font-medium text-[#9AA3B8] block mb-1">Tipo de servicio</label>
                      <select
                        value={newSvcKind}
                        onChange={e => setNewSvcKind(e.target.value as ServiceKind)}
                        className="w-full glass-input rounded-xl px-3 py-2 text-xs"
                      >
                        <option value="base" className="bg-[#12141A]">Servicio base</option>
                        <option value="retouch_2w" className="bg-[#12141A]">Retoque 2 semanas</option>
                        <option value="retouch_3w" className="bg-[#12141A]">Retoque 3 semanas</option>
                        <option value="renewal" className="bg-[#12141A]">Renovación completa</option>
                      </select>
                    </div>
                    <div>
                      <label className="text-[11px] font-medium text-[#9AA3B8] block mb-1">
                        {(newSvcKind === 'retouch_2w' || newSvcKind === 'retouch_3w') ? 'Servicio base asociado' : 'Ciclo de renovación (días)'}
                      </label>
                      {(newSvcKind === 'retouch_2w' || newSvcKind === 'retouch_3w') ? (
                        <select
                          value={newSvcParentId}
                          onChange={e => setNewSvcParentId(e.target.value)}
                          required
                          className="w-full glass-input rounded-xl px-3 py-2 text-xs"
                        >
                          <option value="" className="bg-[#12141A]">Selecciona servicio base...</option>
                          {dbServices.filter(s => s.serviceKind === 'base').map(base => (
                            <option key={base.id} value={base.id} className="bg-[#12141A]">{base.name}</option>
                          ))}
                        </select>
                      ) : (
                        <input
                          type="number"
                          min={1}
                          value={newSvcRenewalDays}
                          onChange={e => setNewSvcRenewalDays(e.target.value)}
                          className="w-full glass-input rounded-xl px-3 py-2 text-xs"
                        />
                      )}
                    </div>
                  </>
                )}

                <div className="sm:col-span-2 flex flex-wrap items-center gap-3">
                  <label className="flex items-center gap-2 text-xs text-[#E8C875] font-semibold cursor-pointer">
                    <input
                      type="checkbox"
                      checked={newSvcVip}
                      onChange={e => setNewSvcVip(e.target.checked)}
                      className="accent-[#D8B25A]"
                    />
                    <Crown className="w-3.5 h-3.5" />
                    <span>Destacar como VIP</span>
                  </label>

                  <input
                    ref={svcNewFileRef}
                    type="file"
                    multiple
                    accept="image/*,video/mp4,video/webm"
                    onChange={handleNewServiceMediaUpload}
                    className="hidden"
                  />
                  <button
                    type="button"
                    disabled={uploadingMedia || newSvcGallery.length >= 8}
                    onClick={() => svcNewFileRef.current?.click()}
                    className="px-3 py-2 rounded-xl btn-glass text-xs font-semibold text-[#E8C875] flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    <span>
                      {uploadingMedia
                        ? 'Subiendo...'
                        : newSvcGallery.length > 0
                          ? `Agregar más modelos (${newSvcGallery.length}/8)`
                          : 'Subir fotos / modelos (varias)'}
                    </span>
                  </button>

                  {newSvcGallery.length > 0 && (
                    <div className="w-full flex items-center gap-2 overflow-x-auto pt-1 pb-0.5 scrollbar-none">
                      {newSvcGallery.map((item, idx) => (
                        <div key={`${item.url}-${idx}`} className="relative shrink-0 w-14 h-14 rounded-xl overflow-hidden border border-white/15 bg-black/30">
                          {item.mediaType === 'video' ? (
                            <video src={item.url} muted playsInline className="w-full h-full object-cover" />
                          ) : (
                            <img src={item.url} alt={`Modelo ${idx + 1}`} className="w-full h-full object-cover" />
                          )}
                          {idx === 0 && (
                            <span className="absolute bottom-0 inset-x-0 bg-[#D8B25A] text-[#0B0C10] text-[8px] font-bold text-center py-0.5">
                              Portada
                            </span>
                          )}
                          {item.mediaType !== 'video' && (
                            <button
                              type="button"
                              onClick={() => setCropSession({
                                sources: [item.url],
                                index: 0,
                                title: 'Re-encuadrar foto del servicio',
                                defaultAspect: 4 / 3,
                                allowAspectSwitch: true,
                                outputWidth: 1200,
                                onEachConfirm: async file => {
                                  const res = await uploadRichMedia(file, 'services')
                                  if (res) {
                                    setNewSvcGallery(prev => prev.map((it, i) => (i === idx ? { ...it, url: res.url, mediaType: res.mediaType } : it)))
                                  }
                                },
                              })}
                              className="absolute top-0.5 left-0.5 w-4 h-4 rounded-full bg-black/75 hover:bg-[#D8B25A] hover:text-[#0B0C10] text-[#F4D584] flex items-center justify-center cursor-pointer"
                              title="Encuadrar / mover / zoom"
                            >
                              <Crop className="w-2.5 h-2.5" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => setNewSvcGallery(prev => prev.filter((_, i) => i !== idx))}
                            className="absolute top-0.5 right-0.5 w-4 h-4 rounded-full bg-black/75 text-white flex items-center justify-center cursor-pointer"
                            title="Quitar foto"
                          >
                            <X className="w-2.5 h-2.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="sm:col-span-2 flex items-end justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setShowAddService(false)}
                    className="px-4 py-2 rounded-xl btn-glass text-[#8B93A7] text-xs font-semibold cursor-pointer"
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    disabled={savingServices}
                    className="px-5 py-2 rounded-xl btn-gold text-xs cursor-pointer disabled:opacity-50"
                  >
                    {savingServices ? 'Guardando...' : 'Crear servicio'}
                  </button>
                </div>
              </form>
            )}

            {dbServices.length === 0 ? (
              <div className="glass-card rounded-2xl p-8 text-center space-y-2">
                <Briefcase className="w-8 h-8 text-[#506684] mx-auto" />
                <p className="text-sm font-bold text-white">Tu catálogo está vacío</p>
                <p className="text-xs text-[#8B93A7]">
                  Agrega tus servicios con precio y duración para que tus {personality.clientPlural.toLowerCase()} puedan reservar.
                </p>
              </div>
            ) : (
              <div className="space-y-5">
                {existingServiceCategories.length > 0 && (
                  <div className="flex items-center gap-2 overflow-x-auto pb-1 scrollbar-none">
                    <button
                      type="button"
                      onClick={() => setSelectedSvcCategoryFilter('all')}
                      className={`shrink-0 px-3.5 py-1.5 rounded-full text-xs font-semibold border transition cursor-pointer ${
                        selectedSvcCategoryFilter === 'all'
                          ? 'bg-[#D8B25A] text-[#0B0C10] border-[#D8B25A] shadow-sm'
                          : 'glass-subcard text-[#C7CFDF] hover:text-white border-white/10'
                      }`}
                    >
                      Todas ({dbServices.length})
                    </button>
                    {existingServiceCategories.map(cat => (
                      <button
                        key={cat.name}
                        type="button"
                        onClick={() => setSelectedSvcCategoryFilter(cat.name)}
                        className={`shrink-0 px-3.5 py-1.5 rounded-full text-xs font-semibold border transition cursor-pointer whitespace-nowrap ${
                          selectedSvcCategoryFilter === cat.name
                            ? 'bg-[#D8B25A] text-[#0B0C10] border-[#D8B25A] shadow-sm'
                            : 'glass-subcard text-[#C7CFDF] hover:text-white border-white/10'
                        }`}
                      >
                        {cat.name} ({cat.count})
                      </button>
                    ))}
                  </div>
                )}

                {groupedDbServices.map(group => (
                  <div key={group.category} className="space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-white/[0.08]">
                      <div className="flex items-center gap-2">
                        <Tag className="w-4 h-4 text-[#D8B25A]" />
                        <h3 className="text-sm sm:text-base font-bold uppercase tracking-wider text-white">
                          {group.category}
                        </h3>
                        <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-[#D8B25A]/15 text-[#F4D584] border border-[#D8B25A]/30 tabular-nums">
                          {group.items.length}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => openAddServiceInCategory(group.category)}
                        className="px-3 py-1.5 rounded-lg btn-glass text-[#E8C875] text-xs font-semibold flex items-center gap-1 cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>Agregar en {group.category}</span>
                      </button>
                    </div>

                    <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
                      {group.items.map(svc => {
                  const isRetouchService = svc.serviceKind === 'retouch_2w' || svc.serviceKind === 'retouch_3w'
                  const innerCard = (
                    <div className={`${svc.isVip ? 'rounded-[15.5px] bg-[#12141A]' : 'glass-card rounded-2xl'} p-4 sm:p-5 flex flex-col justify-between gap-4 h-full`}>
                    {/* Nivel superior: media + nombre completo + metadatos */}
                    <div className="flex items-start gap-4 min-w-0">
                      {svc.mediaUrl ? (
                        svc.mediaType === 'video' ? (
                          <video src={svc.mediaUrl} autoPlay muted loop playsInline preload="metadata" controls={false} className="w-20 h-20 sm:w-24 sm:h-24 rounded-2xl object-cover shrink-0 border border-white/15" />
                        ) : (
                          <img src={svc.mediaUrl} alt={svc.name} className="w-20 h-20 sm:w-24 sm:h-24 rounded-2xl object-cover shrink-0 border border-white/15" />
                        )
                      ) : !isRetouchService ? (
                        <div className="w-20 h-20 sm:w-24 sm:h-24 rounded-2xl glass-subcard flex items-center justify-center shrink-0 text-[#D8B25A]">
                          {svc.isVip ? <Crown className="w-7 h-7" /> : <Briefcase className="w-7 h-7" />}
                        </div>
                      ) : null}

                      <div className="min-w-0 flex-1">
                        <div className="flex items-start justify-between gap-2">
                          <h3 className="text-base sm:text-lg font-bold text-white leading-snug break-words">
                            {svc.name}
                          </h3>
                          <div className="flex items-center gap-1.5 shrink-0">
                            {svc.serviceKind !== 'base' && (
                              <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-sky-500/15 text-sky-300 border border-sky-400/30 whitespace-nowrap">
                                {svc.serviceKind === 'retouch_2w' ? 'Retoque 2s' : svc.serviceKind === 'retouch_3w' ? 'Retoque 3s' : 'Renovación'}
                              </span>
                            )}
                            {svc.isVip && (
                              <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-[#D8B25A]/20 text-[#E8C875] border border-[#D8B25A]/40">
                                VIP
                              </span>
                            )}
                          </div>
                        </div>
                        <p className="text-xs sm:text-sm text-[#9AA3B8] mt-1.5">
                          {svc.durationMinutes} min{svc.bufferMinutes > 0 ? ` · ${svc.bufferMinutes} min entre citas` : ''}
                          {typeof svc.returnReminderDays === 'number' && svc.returnReminderDays > 0 && (
                            <span className="text-[#E8C875]"> · Aviso de regreso: {svc.returnReminderDays}d</span>
                          )}
                          {svc.returnReminderDays === 0 && (
                            <span> · Sin aviso automático</span>
                          )}
                        </p>
                        {svc.description && (
                          <p className="text-xs sm:text-sm text-[#B4BDCE] mt-1.5 line-clamp-2 leading-snug">
                            {svc.description}
                          </p>
                        )}
                        {editingCategoryId === svc.id ? (
                          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                            <input
                              type="text"
                              list="b2b-service-categories-list"
                              value={tempCategory}
                              onChange={e => setTempCategory(e.target.value)}
                              placeholder="Nombre de categoría"
                              className="w-40 glass-input rounded-lg px-2 py-1 text-[11px]"
                              autoFocus
                            />
                            <datalist id="b2b-service-categories-list">
                              {existingServiceCategories.map(c => (
                                <option key={c.name} value={c.name} />
                              ))}
                            </datalist>
                            <button
                              type="button"
                              onClick={async () => {
                                if (!guardDemo()) {
                                  await updateServiceOptions(svc.id, { category: tempCategory })
                                  setEditingCategoryId(null)
                                }
                              }}
                              className="p-1 rounded-md btn-gold cursor-pointer"
                              title="Guardar categoría"
                            >
                              <Check className="w-3 h-3" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingCategoryId(null)}
                              className="p-1 rounded-md btn-glass text-white cursor-pointer"
                              title="Cancelar"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              setEditingCategoryId(svc.id)
                              setTempCategory(svc.category || 'General')
                            }}
                            className="mt-2 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] text-xs font-semibold text-[#C7CFDF] cursor-pointer transition"
                            title="Cambiar categoría"
                          >
                            <Tag className="w-3 h-3 text-[#D8B25A]" />
                            <span>{svc.category || 'General'}</span>
                            <Pencil className="w-3 h-3 opacity-60" />
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Galería multimodelo del servicio (oculta en retoques sin fotos) */}
                    {(!isRetouchService || (svc.galleryUrls || []).length > 0) && (
                    <div className="space-y-2.5 pt-3 border-t border-white/[0.06]">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold uppercase tracking-wider text-[#9AA3B8]">
                          Modelos / fotos ({(svc.galleryUrls || []).length}/8)
                        </span>
                        {(svc.galleryUrls || []).length > 1 && (
                          <span className="text-xs font-semibold text-emerald-300">
                            Carrusel activo · {(svc.galleryUrls || []).length} modelos
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-2.5 overflow-x-auto pb-1 scrollbar-none">
                        {(svc.galleryUrls || []).map((item, idx) => (
                          <div
                            key={`${svc.id}-gal-${idx}`}
                            onClick={() => idx > 0 && handleSetServiceCoverPhoto(svc.id, idx)}
                            title={idx === 0 ? 'Imagen de portada' : 'Toca para poner como portada'}
                            className={`relative shrink-0 w-20 h-20 sm:w-24 sm:h-24 rounded-xl overflow-hidden border bg-black/30 transition ${
                              idx === 0
                                ? 'border-[#D8B25A] ring-1 ring-[#D8B25A]/50'
                                : 'border-white/15 hover:border-[#D8B25A]/60 cursor-pointer'
                            }`}
                          >
                            {item.mediaType === 'video' ? (
                              <video src={item.url} muted playsInline preload="metadata" className="w-full h-full object-cover" />
                            ) : (
                              <img src={item.url} alt={`${svc.name} ${idx + 1}`} className="w-full h-full object-cover" />
                            )}
                            {idx === 0 && (
                              <span className="absolute bottom-0 inset-x-0 bg-[#D8B25A] text-[#0B0C10] text-[10px] font-bold text-center py-0.5 leading-none">
                                Portada
                              </span>
                            )}
                            {item.mediaType !== 'video' && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation()
                                  handleRecropExistingServicePhoto(svc.id, idx, item.url)
                                }}
                                className="absolute top-1 left-1 w-5 h-5 rounded-full bg-black/75 hover:bg-[#D8B25A] hover:text-[#0B0C10] text-[#F4D584] flex items-center justify-center cursor-pointer"
                                title="Encuadrar / mover / zoom"
                              >
                                <Crop className="w-3 h-3" />
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation()
                                void handleRemoveServicePhoto(svc.id, idx)
                              }}
                              className="absolute top-1 right-1 w-5 h-5 rounded-full bg-black/75 hover:bg-rose-600 text-white flex items-center justify-center cursor-pointer"
                              title="Eliminar foto"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          </div>
                        ))}
                        {(svc.galleryUrls || []).length < 8 && (
                          <button
                            type="button"
                            disabled={uploadingMedia}
                            onClick={() => svcCardFileRefs.current[svc.id]?.click()}
                            className="shrink-0 w-20 h-20 sm:w-24 sm:h-24 rounded-xl border border-dashed border-[#D8B25A]/45 hover:border-[#D8B25A] bg-white/[0.03] hover:bg-white/[0.07] text-[#E8C875] flex flex-col items-center justify-center gap-1 text-xs font-semibold cursor-pointer disabled:opacity-40 transition"
                            title="Subir una o varias fotos/videos de este servicio"
                          >
                            <Plus className="w-5 h-5" />
                            <span>Modelo</span>
                          </button>
                        )}
                      </div>
                    </div>
                    )}

                    {/* Edición completa inline del servicio */}
                    {editingServiceId === svc.id && (
                      <div className="glass-subcard rounded-xl p-3.5 border border-[#D8B25A]/35 space-y-2.5">
                        <div className="flex items-center justify-between">
                          <span className="text-[11px] font-bold text-[#E8C875]">Editar servicio</span>
                          <button
                            type="button"
                            onClick={() => setEditingServiceId(null)}
                            className="p-1 text-[#8B93A7] hover:text-white cursor-pointer"
                            title="Cerrar edición"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                          <div className="sm:col-span-2">
                            <label className="text-[10px] font-medium text-[#9AA3B8] block mb-0.5">Nombre *</label>
                            <input
                              type="text"
                              value={editSvcName}
                              onChange={e => setEditSvcName(e.target.value)}
                              className="w-full glass-input rounded-lg px-2.5 py-1.5 text-xs"
                            />
                          </div>
                          <div className="sm:col-span-2">
                            <label className="text-[10px] font-medium text-[#9AA3B8] block mb-0.5">Descripción</label>
                            <textarea
                              rows={2}
                              value={editSvcDescription}
                              onChange={e => setEditSvcDescription(e.target.value)}
                              placeholder="¿Qué incluye este servicio?"
                              className="w-full glass-input rounded-lg px-2.5 py-1.5 text-xs"
                            />
                          </div>
                          <div>
                            <label className="text-[10px] font-medium text-[#9AA3B8] block mb-0.5">Precio (MXN)</label>
                            <input
                              type="number"
                              min={0}
                              value={editSvcPrice}
                              onChange={e => setEditSvcPrice(e.target.value)}
                              className="w-full glass-input rounded-lg px-2.5 py-1.5 text-xs tabular-nums"
                            />
                          </div>
                          <div>
                            <label className="text-[10px] font-medium text-[#9AA3B8] block mb-0.5">Categoría</label>
                            <input
                              type="text"
                              list="b2b-service-categories-list"
                              value={editSvcCategory}
                              onChange={e => setEditSvcCategory(e.target.value)}
                              className="w-full glass-input rounded-lg px-2.5 py-1.5 text-xs"
                            />
                          </div>
                          <div>
                            <label className="text-[10px] font-medium text-[#9AA3B8] block mb-0.5">Duración (min)</label>
                            <input
                              type="number"
                              min={5}
                              value={editSvcDuration}
                              onChange={e => setEditSvcDuration(e.target.value)}
                              className="w-full glass-input rounded-lg px-2.5 py-1.5 text-xs tabular-nums"
                            />
                          </div>
                          <div>
                            <label className="text-[10px] font-medium text-[#9AA3B8] block mb-0.5">Tiempo entre citas (min)</label>
                            <input
                              type="number"
                              min={0}
                              value={editSvcBuffer}
                              onChange={e => setEditSvcBuffer(e.target.value)}
                              className="w-full glass-input rounded-lg px-2.5 py-1.5 text-xs tabular-nums"
                            />
                          </div>
                          <div className="sm:col-span-2">
                            <label className="text-[10px] font-medium text-[#9AA3B8] block mb-0.5">
                              {retouchCyclesEnabled ? 'Recordatorio automático de regreso / retoque (días)' : 'Recordatorio automático de regreso (días)'}
                            </label>
                            <input
                              type="number"
                              min={0}
                              placeholder={`Ej. ${defaultStandardReminderDays} días (vacío = estándar ${effectiveStandardReminderDays}d, 0 = sin aviso)`}
                              value={editSvcReturnReminderDays}
                              onChange={e => setEditSvcReturnReminderDays(e.target.value)}
                              className="w-full glass-input rounded-lg px-2.5 py-1.5 text-xs tabular-nums"
                            />
                            <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
                              <button
                                type="button"
                                onClick={() => setEditSvcReturnReminderDays('')}
                                className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border cursor-pointer transition ${
                                  editSvcReturnReminderDays.trim() === ''
                                    ? 'bg-[#D8B25A]/25 text-[#F4D584] border-[#D8B25A]/50'
                                    : 'bg-white/[0.04] text-[#9AA3B8] border-white/10 hover:text-white'
                                }`}
                              >
                                Usar estándar ({effectiveStandardReminderDays}d)
                              </button>
                              {standardReminderPresets.map(d => (
                                <button
                                  key={`edit-svc-rem-${d}`}
                                  type="button"
                                  onClick={() => setEditSvcReturnReminderDays(String(d))}
                                  className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border cursor-pointer transition ${
                                    editSvcReturnReminderDays === String(d)
                                      ? 'bg-[#D8B25A] text-[#0B0C10] border-[#D8B25A]'
                                      : 'bg-white/[0.04] text-[#9AA3B8] border-white/10 hover:text-white'
                                  }`}
                                >
                                  {d}d
                                </button>
                              ))}
                              <button
                                type="button"
                                onClick={() => setEditSvcReturnReminderDays('0')}
                                className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border cursor-pointer transition ${
                                  editSvcReturnReminderDays === '0'
                                    ? 'bg-rose-500/20 text-rose-200 border-rose-400/40'
                                    : 'bg-white/[0.04] text-[#9AA3B8] border-white/10 hover:text-white'
                                }`}
                              >
                                Sin aviso (0)
                              </button>
                            </div>
                            <p className="text-[10px] text-[#8B93A7] mt-0.5">
                              Avisamos automáticamente al cliente para que vuelva a agendar cuando pasen estos días.
                            </p>
                          </div>
                        </div>
                        <div className="flex items-center justify-end gap-2 pt-1">
                          <button
                            type="button"
                            onClick={() => setEditingServiceId(null)}
                            className="px-3 py-1.5 rounded-lg btn-glass text-[11px] font-semibold text-[#8B93A7] cursor-pointer"
                          >
                            Cancelar
                          </button>
                          <button
                            type="button"
                            disabled={savingServices || !editSvcName.trim()}
                            onClick={async () => {
                              if (guardDemo()) return
                              const parsedEditReminder = parseReturnReminderDays(editSvcReturnReminderDays)
                              const ok = await updateServiceOptions(svc.id, {
                                name: editSvcName,
                                description: editSvcDescription,
                                price: Number(editSvcPrice),
                                durationMinutes: Number(editSvcDuration),
                                bufferMinutes: Number(editSvcBuffer),
                                returnReminderDays: parsedEditReminder,
                                category: editSvcCategory,
                              })
                              if (ok) {
                                if (parsedEditReminder !== null && parsedEditReminder > 0 && !business?.autoReturnRemindersEnabled) {
                                  await updateAutoReturnReminders(true, effectiveStandardReminderDays)
                                }
                                setEditingServiceId(null)
                                setServiceFeedback({ type: 'ok', text: `Servicio "${editSvcName.trim()}" actualizado.` })
                                window.setTimeout(() => setServiceFeedback(null), 3500)
                              }
                            }}
                            className="px-3.5 py-1.5 rounded-lg btn-gold text-[11px] font-semibold cursor-pointer disabled:opacity-50"
                          >
                            {savingServices ? 'Guardando...' : 'Guardar cambios'}
                          </button>
                        </div>
                      </div>
                    )}

                    {/* Nivel inferior: Precio + Acciones sin solapamiento */}
                    <div className="pt-3 border-t border-white/[0.08] flex flex-wrap items-center justify-between gap-3">
                      {editingPriceId === svc.id ? (
                        <div className="flex items-center gap-1.5">
                          <input
                            type="number"
                            value={tempPrice}
                            onChange={e => setTempPrice(Number(e.target.value))}
                            className="w-24 glass-input rounded-lg px-2.5 py-1.5 text-xs tabular-nums"
                          />
                          <button
                            onClick={async () => {
                              if (guardDemo()) return
                              if (!Number.isFinite(tempPrice) || tempPrice < 0) {
                                setDemoNotice('Ingresa un precio válido mayor o igual a 0.')
                                window.setTimeout(() => setDemoNotice(null), 3000)
                                return
                              }
                              await updateServicePrice(svc.id, tempPrice)
                              setEditingPriceId(null)
                            }}
                            className="p-1.5 rounded-lg btn-gold cursor-pointer"
                            title="Guardar precio"
                          >
                            <Check className="w-3.5 h-3.5" />
                          </button>
                          <button
                            onClick={() => setEditingPriceId(null)}
                            aria-label="Cerrar"
                            className="p-1.5 rounded-lg btn-glass text-white cursor-pointer"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ) : (
                        <div className="flex items-center gap-2">
                          <span className="text-lg sm:text-xl font-bold text-[#E8C875] tabular-nums">
                            ${svc.price.toLocaleString('es-MX')} MXN
                          </span>
                          <button
                            onClick={() => {
                              setEditingPriceId(svc.id)
                              setTempPrice(svc.price)
                            }}
                            className="p-1.5 rounded-lg btn-glass text-[#9AA3B8] hover:text-white cursor-pointer"
                            title="Editar precio"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      )}

                      <div className="flex items-center gap-1.5 flex-wrap">
                        <input
                          type="file"
                          multiple
                          accept="image/*,video/mp4,video/webm"
                          ref={el => { svcCardFileRefs.current[svc.id] = el }}
                          onChange={e => handleExistingServiceMediaUpload(svc.id, e)}
                          className="hidden"
                        />

                        <button
                          onClick={() => !guardDemo() && updateServiceOptions(svc.id, { isVip: !svc.isVip })}
                          className={`text-xs font-semibold px-3 py-1.5 rounded-lg border transition cursor-pointer ${
                            svc.isVip
                              ? 'bg-[#D8B25A]/20 text-[#E8C875] border-[#D8B25A]/45'
                              : 'glass-subcard text-[#8B93A7] hover:text-white'
                          }`}
                          title="Destacar servicio"
                        >
                          VIP
                        </button>

                        <button
                          onClick={() => !guardDemo() && toggleServiceActive(svc.id, !svc.isActive)}
                          className={`text-xs font-semibold px-3 py-1.5 rounded-lg border transition cursor-pointer ${
                            svc.isActive !== false
                              ? 'bg-emerald-500/15 text-emerald-300 border-emerald-400/35'
                              : 'bg-rose-500/15 text-rose-300 border-rose-400/35'
                          }`}
                        >
                          {svc.isActive !== false ? 'Activo' : 'Pausado'}
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            if (guardDemo()) return
                            if (editingServiceId === svc.id) {
                              setEditingServiceId(null)
                              return
                            }
                            setEditingServiceId(svc.id)
                            setEditSvcName(svc.name)
                            setEditSvcDescription(svc.description || '')
                            setEditSvcPrice(String(svc.price))
                            setEditSvcDuration(String(svc.durationMinutes))
                            setEditSvcBuffer(String(svc.bufferMinutes ?? 10))
                            setEditSvcReturnReminderDays(
                              svc.returnReminderDays !== null && svc.returnReminderDays !== undefined
                                ? String(svc.returnReminderDays)
                                : ''
                            )
                            setEditSvcCategory(svc.category || 'General')
                          }}
                          className="text-xs font-semibold px-3 py-1.5 rounded-lg btn-glass text-[#E8C875] flex items-center gap-1.5 cursor-pointer"
                          title="Editar nombre, descripción, precio y duración"
                        >
                          <Pencil className="w-3 h-3" />
                          <span>Editar</span>
                        </button>

                        <button
                          type="button"
                          disabled={savingServices}
                          onClick={async () => {
                            if (guardDemo()) return
                            if (!window.confirm(`¿Eliminar el servicio "${svc.name}"? Si tiene citas previas, se pausará automáticamente para proteger tu historial.`)) return
                            const res = await deleteService(svc.id)
                            if (res.ok && res.mode === 'deactivated') {
                              setServiceFeedback({ type: 'warn', text: res.message || 'Servicio pausado por tener citas previas.' })
                            } else if (res.ok && res.mode === 'deleted') {
                              setServiceFeedback({ type: 'ok', text: `Servicio "${svc.name}" eliminado.` })
                            } else if (!res.ok) {
                              setServiceFeedback({ type: 'warn', text: res.message || 'No pudimos eliminar el servicio.' })
                            }
                            window.setTimeout(() => setServiceFeedback(null), 5000)
                          }}
                          className="text-xs font-semibold px-3 py-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 border border-rose-400/30 text-rose-300 flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                          title="Eliminar servicio"
                        >
                          <Trash2 className="w-3 h-3" />
                          <span>Eliminar</span>
                        </button>
                      </div>
                    </div>
                  </div>
                  )
                  return svc.isVip ? (
                    <div key={svc.id} className="fx-vip-border">{innerCard}</div>
                  ) : (
                    <React.Fragment key={svc.id}>{innerCard}</React.Fragment>
                  )
                      })}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </main>
        )}

        {/* ── EQUIPO ──────────────────────────────────────────── */}
        {section === 'staff' && (
          <main className="flex-1 p-4 md:p-6 pb-32 md:pb-8 overflow-auto space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-lg font-bold text-white">Equipo de {personality.staffPlural.toLowerCase()}</h2>
                <p className="text-xs text-[#8B93A7] mt-0.5">
                  Actualiza disponibilidad en turno, roles y fotografías de perfil.
                </p>
              </div>
              <button
                onClick={() => setShowAddStaff(!showAddStaff)}
                className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl btn-gold text-xs cursor-pointer"
              >
                <Plus className="w-4 h-4" /> Añadir {personality.staffSingular.toLowerCase()}
              </button>
            </div>

            {showAddStaff && (
              <form onSubmit={handleCreateNewStaff} className="glass-card-gold rounded-2xl p-4 sm:p-5 space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                  <div>
                    <label className="text-[11px] font-medium text-[#9AA3B8] block mb-1">Nombre completo</label>
                    <input
                      type="text"
                      required
                      placeholder="ej. Mariana Torres"
                      value={newStaffName}
                      onChange={e => setNewStaffName(e.target.value)}
                      className="w-full glass-input rounded-xl px-3 py-2 text-xs"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] font-medium text-[#9AA3B8] block mb-1">Puesto o especialidad</label>
                    <input
                      type="text"
                      required
                      placeholder={personality.rolePlaceholder}
                      value={newStaffRole}
                      onChange={e => setNewStaffRole(e.target.value)}
                      className="w-full glass-input rounded-xl px-3 py-2 text-xs"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] font-medium text-[#9AA3B8] block mb-1">PIN portal (4 dígitos)</label>
                    <input
                      type="text"
                      inputMode="numeric"
                      maxLength={4}
                      value={newStaffPin}
                      onChange={e => setNewStaffPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
                      className="w-full glass-input rounded-xl px-3 py-2 text-xs font-mono"
                    />
                  </div>
                  <div className="flex items-end gap-2">
                    <input
                      type="file"
                      accept="image/*"
                      ref={newStaffFileRef}
                      onChange={handleNewStaffPhotoUpload}
                      className="hidden"
                    />
                    <button
                      type="button"
                      onClick={() => newStaffFileRef.current?.click()}
                      disabled={uploadingMedia}
                      className="flex-1 py-2 rounded-xl btn-glass text-xs text-[#E8C875] flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Camera className="w-3.5 h-3.5" />
                      <span>{newStaffAvatar ? 'Foto lista' : 'Subir foto'}</span>
                    </button>
                    {newStaffAvatar && (
                      <button
                        type="button"
                        onClick={() => setCropSession({
                          sources: [newStaffAvatar],
                          index: 0,
                          title: 'Encuadrar foto de perfil',
                          defaultAspect: 1,
                          shape: 'circle',
                          outputWidth: 640,
                          onEachConfirm: applyNewStaffAvatarFile,
                        })}
                        disabled={uploadingMedia}
                        className="p-2 rounded-xl btn-glass text-[#F4D584] cursor-pointer"
                        title="Encuadrar foto"
                      >
                        <Crop className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
                <div className="flex items-center gap-2 justify-end">
                  <button
                    type="button"
                    onClick={() => setShowAddStaff(false)}
                    className="px-3.5 py-2 rounded-xl btn-glass text-xs text-[#8B93A7] hover:text-white cursor-pointer"
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    disabled={savingStaff}
                    className="px-5 py-2 rounded-xl btn-gold text-xs cursor-pointer"
                  >
                    {savingStaff ? 'Guardando...' : 'Agregar'}
                  </button>
                </div>
              </form>
            )}

            <div className="space-y-3">
              {dbStaff.length === 0 ? (
                <div className="glass-card rounded-2xl p-8 text-center text-xs text-[#8B93A7]">
                  Aún no hay {personality.staffPlural.toLowerCase()} registrados. Usa "Añadir {personality.staffSingular.toLowerCase()}" para crear tu equipo.
                </div>
              ) : dbStaff.map(sp => {
                const currentStatus = sp.status as 'disponible' | 'ocupado' | 'descanso'
                const isEditingSp = editingStaffId === sp.id
                return (
                  <div key={sp.id} className="glass-card rounded-2xl p-4 flex flex-col lg:flex-row lg:items-center gap-4">
                    <div className="relative group shrink-0 w-fit">
                      {sp.avatarUrl ? (
                        <img
                          src={sp.avatarUrl}
                          alt={sp.name}
                          className="w-14 h-14 rounded-full object-cover border-2 border-white/15"
                        />
                      ) : (
                        <div className="w-14 h-14 rounded-full bg-[#D8B25A]/15 border-2 border-[#D8B25A]/35 text-[#F4D584] flex items-center justify-center text-base font-bold">
                          {getStaffInitials(sp.name)}
                        </div>
                      )}
                      <input
                        type="file"
                        accept="image/*"
                        ref={el => { avatarFileRefs.current[sp.id] = el }}
                        onChange={e => handleStaffAvatarUpload(sp.id, e)}
                        className="hidden"
                      />
                      <button
                        type="button"
                        onClick={() => avatarFileRefs.current[sp.id]?.click()}
                        disabled={uploadingMedia}
                        className="absolute inset-0 bg-black/60 rounded-full flex flex-col items-center justify-center opacity-0 group-hover:opacity-100 transition text-[10px] font-semibold text-white cursor-pointer"
                        title="Cambiar foto"
                      >
                        {uploadingMedia ? <Loader2 className="w-4 h-4 animate-spin text-[#D8B25A]" /> : <Camera className="w-4 h-4" />}
                      </button>
                      {sp.avatarUrl && (
                        <button
                          type="button"
                          onClick={() => setCropSession({
                            sources: [sp.avatarUrl!],
                            index: 0,
                            title: `Encuadrar foto de ${sp.name}`,
                            defaultAspect: 1,
                            shape: 'circle',
                            outputWidth: 640,
                            onEachConfirm: f => applyStaffAvatarFile(sp.id, f),
                          })}
                          disabled={uploadingMedia}
                          className="absolute -bottom-1 -right-1 w-6 h-6 rounded-full bg-[#0F1219] border border-[#D8B25A]/60 text-[#F4D584] flex items-center justify-center shadow cursor-pointer"
                          title="Encuadrar / centrar / zoom"
                        >
                          <Crop className="w-3 h-3" />
                        </button>
                      )}
                    </div>

                    <div className="flex-1 min-w-0">
                      {isEditingSp ? (
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                          <input value={editStaffName} onChange={e => setEditStaffName(e.target.value)} className="glass-input rounded-lg px-2.5 py-1.5 text-xs" placeholder="Nombre" />
                          <input value={editStaffRole} onChange={e => setEditStaffRole(e.target.value)} className="glass-input rounded-lg px-2.5 py-1.5 text-xs" placeholder="Rol" />
                          <input value={editStaffPin} onChange={e => setEditStaffPin(e.target.value.replace(/\D/g, '').slice(0, 4))} maxLength={4} className="glass-input rounded-lg px-2.5 py-1.5 text-xs font-mono" placeholder="PIN 4 dígitos" />
                        </div>
                      ) : (
                        <>
                          <div className="flex items-center gap-2 flex-wrap mb-0.5">
                            <p className="text-sm font-bold text-white">{sp.name}</p>
                            <span className={`text-[11px] font-semibold px-2.5 py-0.5 rounded-full ${statusConfig[currentStatus].cellClass}`}>
                              {statusConfig[currentStatus].label}
                            </span>
                            {sp.isOnline && (
                              <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                                Móvil vinculado
                              </span>
                            )}
                            <button
                              type="button"
                              onClick={() => avatarFileRefs.current[sp.id]?.click()}
                              className="flex items-center gap-1 text-[11px] text-[#E8C875] btn-glass px-2 py-0.5 rounded-lg cursor-pointer"
                            >
                              <Camera className="w-2.5 h-2.5" />
                              <span>Foto</span>
                            </button>
                          </div>
                          <p className="text-xs text-[#8B93A7]">{sp.role} · PIN: <span className="font-mono text-[#C7CFDF]">••••</span></p>
                        </>
                      )}
                    </div>

                    <div className="flex items-center gap-1.5 glass-subcard p-1 rounded-xl w-fit">
                      {(['disponible', 'ocupado', 'descanso'] as const).map(st => (
                        <button
                          key={st}
                          disabled={savingStaff}
                          onClick={() => !guardDemo() && toggleStaffStatus(sp.id, st)}
                          className={`text-xs font-semibold px-3 py-1.5 rounded-lg transition cursor-pointer ${
                            currentStatus === st
                              ? 'bg-[#D8B25A] text-[#0B0C10]'
                              : 'text-[#8B93A7] hover:text-white'
                          }`}
                        >
                          {statusConfig[st].label}
                        </button>
                      ))}
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0 flex-wrap">
                      {isEditingSp ? (
                        <>
                          <button
                            type="button"
                            onClick={async () => {
                              if (guardDemo()) return
                              const ok = await updateStaffMember(sp.id, { name: editStaffName, role: editStaffRole, pin: editStaffPin })
                              if (ok) setEditingStaffId(null)
                            }}
                            className="p-2 rounded-lg bg-emerald-500/20 text-emerald-300 cursor-pointer"
                          >
                            <Check className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingStaffId(null)}
                            aria-label="Cerrar"
                            className="p-2 rounded-lg bg-white/[0.06] text-[#9AA3B8] cursor-pointer"
                          >
                            <X className="w-4 h-4" />
                          </button>
                        </>
                      ) : (
                        <>
                          {business?.modulesEnabled?.multi_staff === true && (
                            <button
                              type="button"
                              onClick={() => setScheduleModalStaff(sp)}
                              className="px-2.5 py-2 rounded-xl bg-sky-500/15 hover:bg-sky-500/25 border border-sky-400/35 text-sky-200 text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                              title="Configurar turnos y descansos"
                            >
                              <CalendarClock className="w-3.5 h-3.5" />
                              <span>Turnos y descansos</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => setCalendarModalStaff(sp)}
                            className={`px-2.5 py-2 rounded-xl border text-[11px] font-bold flex items-center gap-1.5 cursor-pointer ${
                              sp.icalSyncEnabled
                                ? 'bg-emerald-500/15 hover:bg-emerald-500/25 border-emerald-400/40 text-emerald-200'
                                : 'bg-white/[0.06] hover:bg-white/[0.12] border-white/15 text-[#C7CFDF]'
                            }`}
                            title="Sincronizar Google Calendar, Outlook o Apple Calendar"
                          >
                            <CalendarSync className="w-3.5 h-3.5" />
                            <span>Calendario</span>
                            {sp.icalSyncEnabled && (
                              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={() => setQrModalStaff(sp)}
                            className="px-2.5 py-2 rounded-xl bg-[#D8B25A]/15 hover:bg-[#D8B25A]/25 border border-[#D8B25A]/40 text-[#F4D584] text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                            title="Vincular celular por QR y PIN"
                          >
                            <QrCode className="w-3.5 h-3.5" />
                            <span>QR Móvil</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setEditingStaffId(sp.id)
                              setEditStaffName(sp.name)
                              setEditStaffRole(sp.role)
                              setEditStaffPin(sp.pin || '1234')
                            }}
                            className="px-2.5 py-2 rounded-lg bg-white/[0.06] text-[#C7CFDF] hover:text-white text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
                            title="Editar"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                            <span>Editar</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              if (!guardDemo() && window.confirm(`¿Dar de baja a "${sp.name}"? Se cerrará su sesión móvil y se ocultará de nuevas reservas.`)) {
                                void deactivateStaffMember(sp.id)
                              }
                            }}
                            className="px-2.5 py-2 rounded-lg bg-rose-500/15 text-rose-300 hover:bg-rose-500/25 border border-rose-400/30 text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
                            title="Desactivar especialista"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>Baja</span>
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                )
              })}
            </div>
          </main>
        )}

        {/* ── FINANZAS Y CONTABILIDAD ─────────────────────────── */}
        {section === 'contabilidad' && (
          <main className="flex-1 p-4 md:p-6 pb-32 md:pb-8 overflow-auto">
            <Suspense fallback={<div className="py-12 text-center text-xs text-[#8B93A7]">Cargando contabilidad y reportes...</div>}>
              <FinanceAccountingSection
                business={business}
                analytics={analytics}
                periodDays={periodDays}
                onChangePeriodDays={setPeriodDays}
                inventoryItems={inventoryItems}
                staff={dbStaff}
                personality={personality}
                isDemoMode={isDemoMode}
                onOpenBankConfig={() => navigateToSection('perfil')}
              />
            </Suspense>
          </main>
        )}

        {/* ── INVENTARIO ──────────────────────────────────────── */}
        {section === 'inventario' && (
          <main className="flex-1 p-4 md:p-6 pb-32 md:pb-8 overflow-auto">
            <Suspense fallback={<div className="py-12 text-center text-xs text-[#8B93A7]">Cargando inventario...</div>}>
              <InventorySection
                items={inventoryItems}
                recipes={inventoryRecipes}
                movements={inventoryMovements}
                services={dbServices}
                loading={loadingInventory}
                saving={savingInventory}
                error={inventoryError}
                personality={personality}
                isDemoMode={isDemoMode}
                onCreateItem={createInventoryItem}
                onUpdateItem={updateInventoryItem}
                onAdjustStock={adjustStock}
                onDeleteItem={deleteInventoryItem}
                onUpsertRecipeItem={upsertRecipeItem}
                onDeleteRecipeItem={deleteRecipeItem}
              />
            </Suspense>
          </main>
        )}

        {/* ── CUMPLIMIENTO SANITARIO (COFEPRIS / RPBI - PLAN PRO) ── */}
        {section === 'cumplimiento' && business?.modulesEnabled?.compliance_checklists === true && (
          <main className="flex-1 p-4 md:p-6 pb-32 md:pb-8 overflow-auto">
            <Suspense fallback={<div className="py-12 text-center text-xs text-[#8B93A7]">Cargando bitácoras sanitarias...</div>}>
              <ComplianceSection
                businessId={business?.id}
                businessName={business?.name || 'Mi negocio'}
                businessSlug={business?.slug}
                operatorName={partnerName}
                isDemoMode={isDemoMode}
              />
            </Suspense>
          </main>
        )}

        {/* ── SUCURSALES ──────────────────────────────────────── */}
        {section === 'sucursales' && (
          <main className="flex-1 p-4 md:p-6 pb-32 md:pb-8 overflow-auto">
            <Suspense fallback={<div className="py-12 text-center text-xs text-[#8B93A7]">Cargando sucursales...</div>}>
              <BranchesSection
                activeBusinessId={business?.id || ''}
                currentVerticalKey={business?.verticalKey}
                isDemoMode={isDemoMode}
                onSelectBranch={(id) => {
                  selectBusiness(id)
                  setSection('cockpit')
                }}
                onCreateBranch={createBranch}
                onArchiveBranch={archiveBranch}
                onToggleBranchOpen={toggleBusinessOpen}
              />
            </Suspense>
          </main>
        )}

        {/* ── MI PERFIL ───────────────────────────────────────── */}
        {section === 'perfil' && (
          <main className="flex-1 p-4 md:p-6 pb-32 md:pb-8 overflow-auto">
            <Suspense fallback={<div className="py-12 text-center text-xs text-[#8B93A7]">Cargando perfil...</div>}>
              <PartnerProfileSection
                partnerName={partnerName}
                business={business}
                personality={personality}
                saving={savingConfig}
                configError={configError}
                isDemoMode={isDemoMode}
                onSaveBankAndSpei={updateBankAndSpeiDetails}
                onSaveBookingRules={updateBookingRules}
                onSaveGoogleReviewsUrl={updateGoogleReviewsUrl}
              />
            </Suspense>
          </main>
        )}

        {/* ── AJUSTES ─────────────────────────────────────────── */}
        {section === 'ajustes' && (
          <main className="flex-1 p-4 md:p-6 pb-32 md:pb-8 overflow-auto space-y-5">
            <h2 className="text-lg font-bold text-white">Ajustes del negocio</h2>

            {/* Apariencia del panel B2B (10 diseños compactos) */}
            <div className="glass-card rounded-2xl p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Palette className="w-4 h-4 text-[#D8B25A]" />
                  <div>
                    <h3 className="text-sm font-bold text-white leading-tight">Apariencia del panel (10 temas)</h3>
                    <p className="text-[11px] text-[#8B93A7]">
                      Preferencia exclusiva de <strong className="text-[#E8EDF5]">{business?.name || 'este negocio'}</strong> — no afecta a otros socios.
                    </p>
                  </div>
                </div>
                {themeSavedMsg && (
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-emerald-500/15 text-emerald-300 border border-emerald-400/35">
                    <Check className="w-3 h-3" /> Guardado
                  </span>
                )}
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2">
                {B2B_THEMES.map(theme => {
                  const isActive = activeB2BTheme === theme.id
                  const p = theme.preview
                  return (
                    <button
                      key={theme.id}
                      type="button"
                      onClick={() => void handleSelectB2BTheme(theme.id)}
                      className="flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl border transition cursor-pointer hover:-translate-y-0.5"
                      style={{
                        backgroundColor: p.card,
                        borderColor: isActive ? p.accent : 'rgba(148,163,184,0.22)',
                        boxShadow: isActive ? `0 0 0 1px ${p.accent}` : 'none',
                      }}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="flex items-center -space-x-1 shrink-0">
                          <span className="w-3.5 h-3.5 rounded-full border border-white/25" style={{ backgroundColor: p.bg }} />
                          <span className="w-3.5 h-3.5 rounded-full border border-white/25" style={{ backgroundColor: p.accent }} />
                          <span className="w-3.5 h-3.5 rounded-full border border-white/25" style={{ backgroundColor: p.accentHi }} />
                        </span>
                        <span className="text-[11px] font-bold truncate" style={{ color: p.text }}>
                          {theme.name}
                        </span>
                      </div>
                      {isActive && (
                        <Check className="w-3.5 h-3.5 shrink-0" style={{ color: p.accent }} />
                      )}
                    </button>
                  )
                })}
              </div>
            </div>

            {/* Notificaciones push en este dispositivo */}
            <div className="glass-card rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold text-white flex items-center gap-2">
                  {b2bPushStatus === 'active'
                    ? <Bell className="w-4 h-4 text-emerald-400" />
                    : <BellOff className="w-4 h-4 text-[#D8B25A]" />}
                  <span>Notificaciones push en este dispositivo</span>
                </h3>
                <p className="text-xs text-[#8B93A7] mt-0.5">
                  Estado actual:{' '}
                  <strong className={
                    b2bPushStatus === 'active'
                      ? 'text-emerald-300'
                      : b2bPushStatus === 'denied'
                        ? 'text-rose-300'
                        : 'text-[#C7CFDF]'
                  }>
                    {b2bPushStatus === 'active'
                      ? 'Activadas'
                      : b2bPushStatus === 'denied'
                        ? 'Bloqueadas en el navegador'
                        : b2bPushStatus === 'unsupported'
                          ? 'No compatible'
                          : 'Desactivadas'}
                  </strong>
                  {' · '}Recibe alertas de citas, anticipos y cambios al instante.
                </p>
                {b2bPushMsg && (
                  <p className="text-xs text-[#E8C875] font-medium mt-1.5">{b2bPushMsg}</p>
                )}
              </div>
              {b2bPushStatus !== 'unsupported' && (
                <button
                  type="button"
                  disabled={b2bPushBusy}
                  onClick={handleToggleSettingsPush}
                  className={`px-3.5 py-2 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 shrink-0 cursor-pointer transition disabled:opacity-50 ${
                    b2bPushStatus === 'active'
                      ? 'border border-rose-400/35 bg-rose-500/12 text-rose-200 hover:bg-rose-500/20'
                      : 'btn-gold'
                  }`}
                >
                  {b2bPushBusy
                    ? <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    : b2bPushStatus === 'active'
                      ? <BellOff className="w-3.5 h-3.5" />
                      : <Bell className="w-3.5 h-3.5" />}
                  <span>{b2bPushStatus === 'active' ? 'Desactivar alertas' : 'Activar alertas'}</span>
                </button>
              )}
            </div>

            {/* Datos generales */}
            <form onSubmit={handleSaveProfile} className="glass-card rounded-2xl p-5 space-y-5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="text-xs font-medium text-[#C7CFDF] block mb-1.5">Nombre comercial</label>
                  <input
                    type="text"
                    value={editName}
                    onChange={e => setEditName(e.target.value)}
                    required
                    className="w-full glass-input rounded-xl px-4 py-3 text-sm"
                  />
                </div>
                <div>
                  <label className="text-xs font-medium text-[#C7CFDF] block mb-1.5">Giro del negocio</label>
                  <select
                    value={editVerticalKey}
                    onChange={e => setEditVerticalKey(e.target.value as VerticalKey)}
                    className="w-full glass-input rounded-xl px-4 py-3 text-sm"
                  >
                    {VERTICAL_LIST.map(v => (
                      <option key={v.id} value={v.id} className="bg-[#12141A]">{v.label}</option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="text-xs font-medium text-[#C7CFDF] block mb-1.5">Descripción o especialidad</label>
                <input
                  type="text"
                  value={editSubtitle}
                  onChange={e => setEditSubtitle(e.target.value)}
                  placeholder={personality.description}
                  className="w-full glass-input rounded-xl px-4 py-3 text-sm"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="text-xs font-medium text-[#C7CFDF] block mb-1.5">Dirección</label>
                  <input
                    type="text"
                    value={editAddress}
                    onChange={e => {
                      setEditAddress(e.target.value)
                      setEditLocationVerified(false)
                      setLocationVerifyError(null)
                    }}
                    required
                    className="w-full glass-input rounded-xl px-4 py-3 text-sm"
                  />
                </div>
                <div>
                  <label className="text-xs font-medium text-[#C7CFDF] block mb-1.5">Ciudad</label>
                  <input
                    type="text"
                    value={editCity}
                    onChange={e => {
                      setEditCity(e.target.value)
                      setEditLocationVerified(false)
                      setLocationVerifyError(null)
                    }}
                    placeholder="ej. Monterrey, N.L."
                    className="w-full glass-input rounded-xl px-4 py-3 text-sm"
                  />
                </div>
              </div>

              <VerifiedLocationPicker
                id="verified-location-section"
                businessName={editName || business?.name}
                address={editAddress}
                city={editCity}
                latitude={editLat}
                longitude={editLng}
                mapsUrl={editMapsUrl}
                verified={editLocationVerified}
                error={locationVerifyError}
                onChange={next => {
                  setEditLat(next.latitude)
                  setEditLng(next.longitude)
                  setEditMapsUrl(next.mapsUrl)
                  setEditLocationVerified(next.verified)
                  if (next.verified) setLocationVerifyError(null)
                }}
              />
              {locSaved && <p className="text-[11px] text-emerald-400 font-semibold">Ubicación verificada y actualizada correctamente.</p>}

              <div>
                <label className="text-xs font-medium text-[#C7CFDF] block mb-1.5">Teléfono de contacto interno (10 dígitos)</label>
                <input
                  type="tel"
                  value={editWhatsapp}
                  onChange={e => setEditWhatsapp(e.target.value)}
                  placeholder="ej. 8112345678"
                  className="w-full glass-input rounded-xl px-4 py-3 text-sm"
                />
              </div>

              {/* Módulos activos por giro */}
              <div className="p-4 rounded-xl glass-subcard space-y-3">
                <div>
                  <p className="text-sm font-bold text-white flex items-center gap-1.5">
                    <ShieldCheck className="w-4 h-4 text-[#D8B25A]" />
                    <span>Módulos activos para {personality.label}</span>
                  </p>
                  <p className="text-xs text-[#8B93A7]">
                    Activa o desactiva módulos opcionales según la operación de tu negocio.
                  </p>
                </div>
                <div className="space-y-2">
                  {MODULE_META.map(m => {
                    const enabled = activeModules[m.key]
                    return (
                      <div key={m.key} className="flex items-center justify-between gap-3 py-2 border-b border-white/[0.06] last:border-0">
                        <div>
                          <p className="text-xs font-bold text-white">{m.label}</p>
                          <p className="text-[11px] text-[#8B93A7]">{m.description}</p>
                        </div>
                        <button
                          type="button"
                          disabled={savingConfig}
                          onClick={() => !guardDemo() && void updateEnabledModules({ [m.key]: !enabled })}
                          className={`px-3 py-1.5 rounded-lg text-[11px] font-bold border transition cursor-pointer shrink-0 ${
                            enabled
                              ? 'bg-emerald-500/15 text-emerald-300 border-emerald-400/35'
                              : 'bg-white/[0.04] text-[#8B93A7] border-white/10'
                          }`}
                        >
                          {enabled ? 'Activo' : 'Inactivo'}
                        </button>
                      </div>
                    )
                  })}
                </div>
              </div>

              <button
                type="submit"
                disabled={savingConfig}
                className="w-full py-3.5 rounded-xl btn-gold text-sm flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer"
              >
                {savingConfig ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : profileSaved ? (
                  <><Check className="w-4 h-4" /> Cambios guardados</>
                ) : (
                  <><Save className="w-4 h-4" /> Guardar información</>
                )}
              </button>

              <div className="h-px bg-white/[0.08]" />

              {/* Pago al asistir */}
              <div className="flex flex-wrap items-center justify-between gap-3 p-4 rounded-xl glass-subcard">
                <div>
                  <p className="text-sm font-bold text-white">Permitir pagar al asistir</p>
                  <p className="text-xs text-[#8B93A7] mt-0.5">
                    Tus {personality.clientPlural.toLowerCase()} pueden apartar su lugar y liquidar directamente en tu {personality.venueNoun}.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={savingConfig}
                  onClick={() => !guardDemo() && toggleAllowPayAtVenue(!(business?.allowPayAtVenue !== false))}
                  className={`px-3.5 py-2 rounded-xl text-xs font-semibold border transition cursor-pointer ${
                    business?.allowPayAtVenue !== false
                      ? 'bg-emerald-500/15 text-emerald-300 border-emerald-400/35'
                      : 'bg-amber-500/15 text-amber-300 border-amber-400/35'
                  }`}
                >
                  {business?.allowPayAtVenue !== false ? 'Activado' : 'Solo pago anticipado'}
                </button>
              </div>

              {/* Políticas de anticipo */}
              <div className="p-4 rounded-xl glass-subcard space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-sm font-bold text-white">Anticipo y cancelaciones</p>
                    <p className="text-xs text-[#8B93A7]">Define el anticipo solicitado y el plazo mínimo para cancelar sin cargo</p>
                  </div>
                  <button
                    type="button"
                    disabled={savingConfig}
                    onClick={handleSaveBookingPolicies}
                    className="px-3.5 py-2 rounded-xl btn-gold text-xs cursor-pointer shrink-0"
                  >
                    {policiesSaved ? 'Guardado' : 'Guardar políticas'}
                  </button>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="text-[11px] font-medium text-[#9AA3B8] block mb-1">Tipo de anticipo</label>
                    <select
                      value={editDepositType}
                      onChange={e => setEditDepositType(e.target.value as DepositType)}
                      className="w-full glass-input rounded-lg px-3 py-2 text-xs"
                    >
                      <option value="none" className="bg-[#12141A]">Sin anticipo</option>
                      <option value="fixed" className="bg-[#12141A]">Monto fijo (MXN)</option>
                      <option value="percent" className="bg-[#12141A]">Porcentaje (%)</option>
                    </select>
                  </div>
                  <div>
                    <label className="text-[11px] font-medium text-[#9AA3B8] block mb-1">
                      {editDepositType === 'percent' ? 'Porcentaje (%)' : 'Monto (MXN)'}
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={editDepositType === 'percent' ? 100 : undefined}
                      disabled={editDepositType === 'none'}
                      value={editDepositValue}
                      onChange={e => setEditDepositValue(e.target.value)}
                      className="w-full glass-input rounded-lg px-3 py-2 text-xs disabled:opacity-40"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] font-medium text-[#9AA3B8] block mb-1">Anticipación para cancelar (horas)</label>
                    <input
                      type="number"
                      min={0}
                      max={168}
                      value={editCancelHours}
                      onChange={e => setEditCancelHours(e.target.value)}
                      className="w-full glass-input rounded-lg px-3 py-2 text-xs"
                    />
                  </div>
                </div>
              </div>

              {/* Horarios */}
              <div className="p-4 rounded-xl glass-subcard space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-sm font-bold text-white">Horarios de atención</p>
                    <p className="text-xs text-[#8B93A7]">Días y horas disponibles para reservar en línea</p>
                  </div>
                  <button
                    type="button"
                    disabled={savingConfig}
                    onClick={handleSaveWorkingHours}
                    className="px-3.5 py-2 rounded-xl btn-gold text-xs cursor-pointer"
                  >
                    {hoursSaved ? 'Guardado' : 'Guardar horarios'}
                  </button>
                </div>
                <div className="space-y-2">
                  {DAY_LABELS.map(({ key, label }) => {
                    const dayCfg = editWorkingHours[key] || DEFAULT_WORKING_HOURS[key]
                    return (
                      <div key={key} className="flex flex-wrap items-center justify-between gap-2 py-1.5 border-b border-white/[0.06] last:border-0">
                        <label className="flex items-center gap-2 text-xs font-semibold text-white w-28 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={dayCfg.active}
                            onChange={e => setEditWorkingHours(prev => ({
                              ...prev,
                              [key]: { ...dayCfg, active: e.target.checked },
                            }))}
                            className="accent-[#D8B25A]"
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
                              className="glass-input rounded-lg px-2.5 py-1 text-xs"
                            />
                            <span className="text-xs text-[#8B93A7]">a</span>
                            <input
                              type="time"
                              value={dayCfg.end}
                              onChange={e => setEditWorkingHours(prev => ({
                                ...prev,
                                [key]: { ...dayCfg, end: e.target.value },
                              }))}
                              className="glass-input rounded-lg px-2.5 py-1 text-xs"
                            />
                          </div>
                        ) : (
                          <span className="text-xs text-[#8B93A7] italic">Cerrado</span>
                        )}
                      </div>
                    )
                  })}
                </div>
              </div>

              <button
                type="button"
                onClick={handleLogoutSafe}
                className="w-full py-3 rounded-xl border border-rose-400/35 text-rose-300 text-xs font-semibold hover:bg-rose-500/12 transition flex items-center justify-center gap-2 cursor-pointer"
              >
                <LogOut className="w-4 h-4" /> Cerrar sesión
              </button>
            </form>
          </main>
        )}

        {/* Drawer móvil ordenado por categorías */}
        {mobileMoreOpen && (
          <div className="md:hidden fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex flex-col justify-end" onClick={() => setMobileMoreOpen(false)}>
            <div className="glass-sidebar border-t border-white/10 rounded-t-3xl p-4 pb-8 space-y-3.5 max-h-[88vh] overflow-y-auto" onClick={e => e.stopPropagation()}>
              <div className="flex items-center justify-between pb-2 border-b border-white/[0.08]">
                <span className="text-xs font-bold text-[#D8B25A] uppercase tracking-wider">Menú de navegación</span>
                <button type="button" onClick={() => setMobileMoreOpen(false)} aria-label="Cerrar menú" className="p-1 text-[#8B93A7] hover:text-white cursor-pointer">
                  <X className="w-4 h-4" />
                </button>
              </div>

              {linkedBusinesses.length > 1 && (
                <select
                  value={business?.id || ''}
                  onChange={e => selectBusiness(e.target.value)}
                  className="w-full glass-input rounded-xl px-3 py-2 text-xs"
                >
                  {linkedBusinesses.map(b => (
                    <option key={b.id} value={b.id} className="bg-[#12141A]">{b.clientFolio ? `[${b.clientFolio}] ` : ''}{b.name}</option>
                  ))}
                </select>
              )}

              {navGroups.map(group => (
                <div key={group.title} className="space-y-1.5">
                  <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#6B7387] px-1">
                    {group.title}
                  </p>
                  <div className="grid grid-cols-2 gap-2">
                    {group.items.map(n => {
                      const active = section === n.id
                      return (
                        <button
                          key={n.id}
                          type="button"
                          onClick={() => {
                            navigateToSection(n.id)
                            setMobileMoreOpen(false)
                          }}
                          className={`flex items-center gap-2.5 px-3.5 py-3 rounded-xl text-xs font-semibold border transition cursor-pointer ${
                            active
                              ? 'bg-[#D8B25A]/15 text-[#E8C875] border-[#D8B25A]/45'
                              : 'glass-subcard text-[#C7CFDF]'
                          }`}
                        >
                          <span className={active ? 'text-[#D8B25A]' : 'text-[#8B93A7]'}>{n.icon}</span>
                          <span className="truncate">{n.label}</span>
                        </button>
                      )
                    })}
                  </div>
                </div>
              ))}

              <button
                type="button"
                onClick={() => { setMobileMoreOpen(false); setSupportOpen(true) }}
                className="w-full flex items-center justify-center gap-2 px-3.5 py-3 rounded-xl text-xs font-semibold border border-[#D8B25A]/35 bg-[#D8B25A]/12 text-[#F4D584] cursor-pointer"
              >
                <LifeBuoy className="w-4 h-4" />
                <span>Soporte Elevate Node</span>
              </button>
              <button
                type="button"
                onClick={() => { setMobileMoreOpen(false); handleLogoutSafe() }}
                className="w-full flex items-center justify-center gap-2 px-3.5 py-3 rounded-xl text-xs font-semibold border border-rose-400/30 bg-rose-500/12 text-rose-300 cursor-pointer"
              >
                <LogOut className="w-4 h-4" />
                <span>Cerrar sesión</span>
              </button>
              <p className="text-center text-[11px] text-[#7D93B2] flex items-center justify-center gap-2 flex-wrap pt-1">
                <a href="/privacidad" target="_blank" rel="noopener noreferrer" className="hover:text-[#D8B25A] underline">Aviso de Privacidad</a>
                <span>·</span>
                <a href="/terminos" target="_blank" rel="noopener noreferrer" className="hover:text-[#D8B25A] underline">Términos</a>
                <span>·</span>
                <a href="/contrato-b2b" target="_blank" rel="noopener noreferrer" className="hover:text-[#D8B25A] underline">Contrato B2B &amp; DPA</a>
              </p>
            </div>
          </div>
        )}

        {legalModalOpen && business && (
          <div
            className="fixed inset-0 z-[90] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
            onClick={() => setLegalModalOpen(false)}
          >
            <div
              className="w-full max-w-lg glass-card rounded-3xl p-6 space-y-4 border border-[#D8B25A]/30"
              onClick={e => e.stopPropagation()}
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="text-[11px] font-bold text-[#D8B25A] uppercase tracking-wider">Marco Legal · {LEGAL_VERSION_B2B}</p>
                  <h3 className="text-lg font-bold text-white mt-0.5">Contrato SaaS B2B, DPA y Privacidad</h3>
                </div>
                <button
                  type="button"
                  onClick={() => setLegalModalOpen(false)}
                  aria-label="Cerrar"
                  className="p-1.5 rounded-lg text-[#8B93A7] hover:text-white cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-3.5 rounded-2xl bg-white/[0.04] border border-white/10 text-xs text-[#C7CFDF] space-y-2 leading-relaxed">
                <p>Al registrar tu aceptación digital para <strong className="text-white">{business.name}</strong> confirmas lo siguiente:</p>
                <ul className="list-disc pl-4 space-y-1">
                  <li>Elevate Node opera como <strong>infraestructura SaaS</strong> (no intermediación fiscal Art. 113-A LISR en SPEI directo).</li>
                  <li>Tu negocio es <em>Responsable</em> de los datos de tus {personality.clientPlural.toLowerCase()} y Elevate Node actúa como <em>Encargado</em> (LFPDPPP / Anexo DPA).</li>
                  <li>La verificación final del depósito SPEI en tu cuenta bancaria corresponde a tu negocio.</li>
                </ul>
                <div className="flex flex-wrap gap-3 pt-1 text-[11px]">
                  <a href="/contrato-b2b" target="_blank" rel="noopener noreferrer" className="text-[#E8C875] underline hover:text-white">Ver Contrato B2B &amp; DPA</a>
                  <a href="/privacidad" target="_blank" rel="noopener noreferrer" className="text-[#E8C875] underline hover:text-white">Ver Aviso de Privacidad</a>
                  <a href="/terminos" target="_blank" rel="noopener noreferrer" className="text-[#E8C875] underline hover:text-white">Ver Términos de Uso</a>
                </div>
              </div>

              <label className="flex items-start gap-2.5 p-3 rounded-xl bg-white/[0.03] border border-white/10 text-xs text-[#D6E1F0] cursor-pointer">
                <input
                  type="checkbox"
                  checked={legalModalAccepted}
                  onChange={e => setLegalModalAccepted(e.target.checked)}
                  className="mt-0.5 accent-[#D8B25A] rounded shrink-0"
                />
                <span>He leído y acepto electrónicamente los documentos legales versión <strong>{LEGAL_VERSION_B2B}</strong> en representación de {business.name}.</span>
              </label>

              <div className="flex flex-col sm:flex-row gap-2">
                <button
                  type="button"
                  disabled={!legalModalAccepted || savingConfig}
                  onClick={async () => {
                    const ok = await acceptLegalTerms(LEGAL_VERSION_B2B)
                    if (ok) {
                      setLegalModalOpen(false)
                      setLegalModalAccepted(false)
                    }
                  }}
                  className="flex-1 py-3 rounded-xl btn-gold text-xs font-bold flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer"
                >
                  {savingConfig ? <Loader2 className="w-4 h-4 animate-spin" /> : <ShieldCheck className="w-4 h-4" />}
                  <span>Aceptar y firmar digitalmente</span>
                </button>
                <button
                  type="button"
                  onClick={() => setLegalModalOpen(false)}
                  className="px-4 py-3 rounded-xl btn-glass text-xs font-semibold text-[#C7CFDF] cursor-pointer"
                >
                  Después
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Bottom Dock (Móvil) */}
        <nav className="md:hidden fixed bottom-0 inset-x-0 z-40 glass-dock flex shrink-0">
          {allNavItems.filter(n => ['cockpit', 'agenda', 'clientas', 'servicios'].includes(n.id)).map(n => {
            const active = section === n.id
            return (
              <button
                key={n.id}
                type="button"
                onClick={() => { navigateToSection(n.id); setMobileMoreOpen(false) }}
                className={`flex-1 min-w-0 flex flex-col items-center gap-1 py-2.5 px-1 transition cursor-pointer ${
                  active ? 'text-[#D8B25A]' : 'text-[#8B93A7]'
                }`}
              >
                {n.icon}
                <span className="text-[10px] font-semibold truncate max-w-full">{n.label}</span>
              </button>
            )
          })}
          <button
            type="button"
            onClick={() => setMobileMoreOpen(v => !v)}
            className={`flex-1 min-w-0 flex flex-col items-center gap-1 py-2.5 px-1 transition cursor-pointer ${
              mobileMoreOpen || ['staff', 'inventario', 'escaparate', 'contabilidad', 'sucursales', 'perfil', 'ajustes'].includes(section)
                ? 'text-[#D8B25A]'
                : 'text-[#8B93A7]'
            }`}
          >
            <Menu className="w-4 h-4" />
            <span className="text-[10px] font-semibold">Menú</span>
          </button>
        </nav>
      </div>
      </div>

      {/* Avisos en vivo */}
      <Suspense fallback={null}>
        <B2BNotificationCenter
          businessId={business?.id}
          isOpen={notifOpen}
          onClose={() => setNotifOpen(false)}
          onUnreadChange={setNotifUnread}
          onNavigateToAgenda={handleNavigateToAgenda}
        />
      </Suspense>

      {/* Vista Previa de App sincronizada en tiempo real con B2C */}
      {showPreviewModal && (
        <Suspense fallback={null}>
          <AppPreviewModal
            isOpen={showPreviewModal}
            onClose={() => setShowPreviewModal(false)}
            personality={personality}
            business={livePreviewBusiness}
            promotions={promotions}
            services={livePreviewServices}
            staff={livePreviewStaff}
            isDemoMode={isDemoMode}
            activeBannerFocusId={activeBannerFocusId}
          />
        </Suspense>
      )}
      {/* Modal PIN de Propietario (Modo Equipo) */}
      <Suspense fallback={null}>
        <OwnerPinModal
          isOpen={pinModalOpen}
          businessId={business?.id || ''}
          businessName={business?.name}
          initialMode={pinModalMode}
          targetLabel={
            pendingSection
              ? `desbloquear tu sesión y abrir ${pendingSection} (solo se pide una vez)`
              : pendingTeamLock
                ? 'activar Modo Equipo'
                : 'desbloquear Modo Equipo'
          }
          onClose={() => {
            setPinModalOpen(false)
            setPendingSection(null)
            setPendingTeamLock(false)
            setPinModalMode('auto')
          }}
          onUnlocked={() => {
            setPinModalOpen(false)
            setPinModalMode('auto')
            if (pendingTeamLock) {
              setPendingTeamLock(false)
              setOwnerSessionUnlocked(false)
              try { sessionStorage.removeItem('elevate_b2b_owner_unlocked') } catch {}
              setTeamLockEnabled(true)
              try { localStorage.setItem('elevate_b2b_team_lock', '1') } catch {}
              if (OWNER_PROTECTED_SECTIONS.includes(section)) setSection('agenda')
            } else if (pendingSection) {
              setOwnerSessionUnlocked(true)
              try { sessionStorage.setItem('elevate_b2b_owner_unlocked', '1') } catch {}
              setSection(pendingSection)
              setPendingSection(null)
            } else {
              setOwnerSessionUnlocked(false)
              try { sessionStorage.removeItem('elevate_b2b_owner_unlocked') } catch {}
              setTeamLockEnabled(false)
              try { localStorage.removeItem('elevate_b2b_team_lock') } catch {}
            }
          }}
        />
      </Suspense>

      {/* Modal Vincular Celular de Especialista (QR + PIN) */}
      {qrModalStaff && (
        <div
          className="fixed inset-0 z-[65] bg-black/75 backdrop-blur-md flex items-center justify-center p-4"
          onClick={() => { setQrModalStaff(null); setQrCopied(false) }}
        >
          <div
            className="w-full max-w-sm glass-card-gold rounded-3xl p-6 space-y-4 shadow-2xl"
            onClick={e => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="text-base font-bold text-white flex items-center gap-2">
                  <QrCode className="w-5 h-5 text-[#D8B25A]" />
                  <span>Vincular celular de {qrModalStaff.name}</span>
                </h3>
                <p className="text-xs text-[#9AA3B8] mt-0.5">
                  Escanea este QR desde el teléfono del especialista e ingresa su PIN de 4 dígitos.
                </p>
              </div>
              <button
                type="button"
                onClick={() => { setQrModalStaff(null); setQrCopied(false) }}
                aria-label="Cerrar"
                className="text-[#8B93A7] hover:text-white p-1 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="bg-white rounded-2xl p-4 flex flex-col items-center justify-center mx-auto w-fit shadow-lg">
              <QRCodeCanvas
                value={buildStaffQrUrl(qrModalStaff)}
                size={200}
                level="M"
                includeMargin={false}
              />
            </div>

            <div className="text-center space-y-1">
              <p className="text-xs text-[#C7CFDF]">
                Estado actual:{' '}
                <strong className={qrModalStaff.isOnline ? 'text-emerald-400' : 'text-amber-300'}>
                  {qrModalStaff.isOnline ? 'Móvil vinculado y activo' : 'Pendiente de escaneo'}
                </strong>
              </p>
              <p className="text-[11px] text-[#8B93A7]">
                PIN asignado: <span className="font-mono font-bold text-white">{qrModalStaff.pin || '1234'}</span>
              </p>
            </div>

            <div className="grid grid-cols-1 gap-2">
              <button
                type="button"
                onClick={async () => {
                  const link = buildStaffQrUrl(qrModalStaff)
                  try {
                    await navigator.clipboard.writeText(link)
                    setQrCopied(true)
                    setTimeout(() => setQrCopied(false), 2500)
                  } catch {
                    window.prompt('Copia este enlace para el especialista:', link)
                  }
                }}
                className="w-full py-2.5 rounded-xl btn-gold text-xs flex items-center justify-center gap-1.5 cursor-pointer"
              >
                {qrCopied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                <span>{qrCopied ? 'Enlace copiado' : 'Copiar enlace de acceso'}</span>
              </button>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={savingStaff}
                  onClick={async () => {
                    if (guardDemo()) return
                    const newToken = await regenerateStaffQr(qrModalStaff.id)
                    if (newToken) {
                      setQrModalStaff(prev => (prev ? { ...prev, qrPairingToken: newToken, isOnline: false, qrClaimed: false } : null))
                    }
                  }}
                  className="py-2 px-3 rounded-xl bg-amber-500/15 border border-amber-500/35 text-amber-200 text-[11px] font-bold cursor-pointer"
                >
                  Desvincular / Nuevo QR
                </button>
                <button
                  type="button"
                  disabled={savingStaff || !business?.id}
                  onClick={async () => {
                    if (guardDemo() || !business?.id) return
                    const res = await endStaffShiftByManager(qrModalStaff.id, business.id)
                    if (res) {
                      setQrModalStaff(null)
                      window.alert(`Turno cerrado (${res.completed_count || 0} completadas de ${res.appointments_handled || 0} citas hoy).`)
                    }
                  }}
                  className="py-2 px-3 rounded-xl bg-rose-500/15 border border-rose-500/35 text-rose-200 text-[11px] font-bold cursor-pointer"
                >
                  Cerrar turno remoto
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {scheduleModalStaff && business?.modulesEnabled?.multi_staff === true && (
        <Suspense fallback={null}>
          <StaffScheduleModal
            staffMember={scheduleModalStaff}
            saving={savingStaff}
            onClose={() => setScheduleModalStaff(null)}
            onSave={async (staffId, cfg) => {
              if (guardDemo()) return false
              return updateStaffSchedule(staffId, cfg)
            }}
          />
        </Suspense>
      )}

      {calendarModalStaff && (
        <Suspense fallback={null}>
          <StaffCalendarSyncModal
            staffMember={dbStaff.find(s => s.id === calendarModalStaff.id) || calendarModalStaff}
            saving={savingStaff}
            onClose={() => setCalendarModalStaff(null)}
            onSave={async (staffId, url, enabled) => {
              if (guardDemo()) return { ok: false, error: 'Disponible fuera del modo demo.' }
              return saveCalendarSync(staffId, url, enabled)
            }}
            onSyncNow={async (staffId) => {
              if (guardDemo()) return { ok: false, error: 'Disponible fuera del modo demo.' }
              return syncCalendarNow(staffId)
            }}
            onRotateToken={async (staffId) => {
              if (guardDemo()) return { ok: false, error: 'Disponible fuera del modo demo.' }
              return rotateCalendarToken(staffId)
            }}
          />
        </Suspense>
      )}

      {showUpgradeProModal && business && business.planTier !== 'pro' && (
        <Suspense fallback={null}>
          <UpgradeProModal
            businessName={business.name}
            saving={savingConfig}
            errorMsg={configError}
            onClose={() => setShowUpgradeProModal(false)}
            onConfirmUpgrade={async (termsVersion) => {
              if (guardDemo()) return false
              return upgradeToPro(termsVersion)
            }}
          />
        </Suspense>
      )}

      <SupportModal
        isOpen={supportOpen}
        onClose={() => setSupportOpen(false)}
        businessId={business?.id}
        businessFolio={business?.clientFolio}
        businessName={business?.name}
        verticalKey={business?.verticalKey || business?.type}
        currentSection={section}
      />

      <ImageCropEditorModal
        isOpen={Boolean(cropSession)}
        source={cropSession ? cropSession.sources[cropSession.index] ?? null : null}
        title={cropSession?.title}
        defaultAspect={cropSession?.defaultAspect}
        allowAspectSwitch={cropSession?.allowAspectSwitch}
        shape={cropSession?.shape}
        outputWidth={cropSession?.outputWidth}
        defaultBackground={cropSession?.defaultBackground}
        queueInfo={cropSession && cropSession.sources.length > 1 ? { current: cropSession.index + 1, total: cropSession.sources.length } : undefined}
        onCancel={() => setCropSession(null)}
        onSkip={cropSession && cropSession.onEachSkip && cropSession.sources[cropSession.index] instanceof File
          ? async () => {
              const session = cropSession
              const current = session.sources[session.index]
              if (current instanceof File) {
                await session.onEachSkip!(current)
              }
              if (session.index + 1 < session.sources.length) {
                setCropSession({ ...session, index: session.index + 1 })
              } else {
                setCropSession(null)
              }
            }
          : undefined}
        onConfirm={async editedFile => {
          if (!cropSession) return
          const session = cropSession
          await session.onEachConfirm(editedFile)
          if (session.index + 1 < session.sources.length) {
            setCropSession({ ...session, index: session.index + 1 })
          } else {
            setCropSession(null)
          }
        }}
      />
    </div>
  )
}
