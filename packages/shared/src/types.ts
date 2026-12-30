export type BusinessCategory = 'barberia' | 'lashes' | 'estetica' | 'spa' | 'nails' | 'salon' | 'general';

export type VerticalKey =
  | 'barberia'
  | 'lashes'
  | 'nails'
  | 'estetica'
  | 'spa'
  | 'salon'
  | 'salud'
  | 'dental'
  | 'fitness'
  | 'veterinaria'
  | 'consultoria'
  | 'automotriz'
  | 'general';

export type DayKey = 'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat' | 'sun';

export type DepositType = 'none' | 'fixed' | 'percent';

export type ServiceKind = 'base' | 'retouch_2w' | 'retouch_3w' | 'renewal';

export type MediaType = 'image' | 'video';

export type PaymentMethodType = 'card' | 'spei_direct' | 'credit' | 'venue' | 'cash';

export type PaymentCaptureMode = 'manual' | 'automatic' | 'none';

export type SpeiPaymentOption = 'deposit' | 'full';

export type FinalPaymentStatus = 'none' | 'requested' | 'cash_selected' | 'spei_submitted' | 'paid';

export type FinalPaymentMethod = 'cash' | 'spei_direct';

export type ExtendedPaymentStatus =
  | 'pagado'
  | 'pendiente'
  | 'en_local'
  | 'reembolsado'
  | 'authorized'
  | 'captured'
  | 'pending_spei'
  | 'spei_confirmed'
  | 'refunded'
  | 'credit_issued'
  | 'cancelled_hold';

export interface SavedCard {
  id: string;
  brand: string;
  last4: string;
  expMonth: number;
  expYear: number;
}

export interface ClientCredit {
  id: string;
  business_id: string;
  amount: number;
  remaining_amount: number;
  expires_at: string;
  status: 'active' | 'used' | 'expired';
  created_at: string;
}

export type PlanTier = 'base' | 'pro';

export interface BusinessModulesEnabled {
  multi_staff: boolean;
  walk_ins: boolean;
  retail_pos: boolean;
  commissions: boolean;
  tech_notes: boolean;
  compliance_checklists?: boolean;
  reputation_shield?: boolean;
  mass_contingency_alert?: boolean;
}

export interface ComplianceTask {
  id: string;
  business_id: string;
  title: string;
  category: string;
  frequency: string;
  is_active: boolean;
  created_at: string;
}

export interface ComplianceLog {
  id: string;
  business_id: string;
  task_id: string;
  completed_by_name: string;
  completed_by_staff_id?: string | null;
  completed_at: string;
  notes?: string | null;
}

export interface AppointmentReview {
  id: string;
  business_id: string;
  appointment_id?: string | null;
  author_name?: string | null;
  author_avatar_url?: string | null;
  service_id?: string | null;
  specialist_id?: string | null;
  rating: number;
  comment?: string | null;
  business_reply?: string | null;
  business_replied_at?: string | null;
  is_public?: boolean;
  routed_to_google: boolean;
  created_at: string;
}

export type ReviewSortOption = 'relevance' | 'recent' | 'highest' | 'lowest';

export interface ReviewFilterState {
  ratings: number[];
  specialistIds: string[];
  onlyWithReply: boolean;
  search: string;
  sort: ReviewSortOption;
}

export interface BusinessReviewItem {
  id: string;
  authorName: string;
  authorAvatarUrl?: string | null;
  rating: number;
  comment?: string | null;
  photoUrl?: string | null;
  serviceId?: string | null;
  serviceName?: string | null;
  specialistId?: string | null;
  specialistName?: string | null;
  specialistAvatarUrl?: string | null;
  businessReply?: string | null;
  businessRepliedAt?: string | null;
  createdAt: string;
}

export interface StaffReviewRating {
  specialistId: string;
  name: string;
  role: string;
  avatarUrl?: string | null;
  avgRating: number;
  reviewCount: number;
}

export interface BusinessReviewsSummary {
  averageRating: number;
  totalCount: number;
  distribution: Record<1 | 2 | 3 | 4 | 5, number>;
  withReplyCount: number;
}

export interface GroupBookingGuestInput {
  guestName: string;
  serviceId: string;
  specialistId?: string | null;
}

export interface GroupBookingResultItem {
  appointmentId: string;
  manageToken: string;
  appointmentFolio?: string | null;
  guestName: string;
  serviceName: string;
  specialistId?: string | null;
  specialistName: string;
  timeSlot: string;
  price: number;
  depositPaidAmount?: number;
  remainingBalance?: number;
}

export interface GroupBookingResult {
  bookingGroupId: string;
  groupSize: number;
  schedulingMode: 'simultaneous' | 'consecutive';
  totalPrice: number;
  depositPaidAmount: number;
  remainingBalance: number;
  paymentStatus: ExtendedPaymentStatus;
  clientFolio?: string | null;
  appointments: GroupBookingResultItem[];
}

export interface BusinessUiLabels {
  staff_singular?: string;
  staff_plural?: string;
  service_action?: string;
  [key: string]: string | undefined;
}

export interface StaffCommissionRule {
  id: string;
  business_id: string;
  specialist_id: string;
  service_commission_pct: number;
  product_commission_pct: number;
  created_at: string;
  updated_at: string;
}

export interface VerticalModulesConfig {
  retouchCycles: boolean;
  inventoryBom: boolean;
  promotions: boolean;
  clinicalNotes: boolean;
  staffPortal: boolean;
}

export const DEFAULT_VERTICAL_MODULES: Record<VerticalKey, VerticalModulesConfig> = {
  lashes:      { retouchCycles: true,  inventoryBom: true,  promotions: true,  clinicalNotes: true,  staffPortal: true },
  nails:       { retouchCycles: true,  inventoryBom: true,  promotions: true,  clinicalNotes: false, staffPortal: true },
  estetica:    { retouchCycles: false, inventoryBom: true,  promotions: true,  clinicalNotes: true,  staffPortal: true },
  spa:         { retouchCycles: false, inventoryBom: true,  promotions: true,  clinicalNotes: true,  staffPortal: true },
  salon:       { retouchCycles: false, inventoryBom: true,  promotions: true,  clinicalNotes: false, staffPortal: true },
  barberia:    { retouchCycles: false, inventoryBom: true,  promotions: true,  clinicalNotes: false, staffPortal: true },
  salud:       { retouchCycles: false, inventoryBom: false, promotions: false, clinicalNotes: true,  staffPortal: true },
  dental:      { retouchCycles: false, inventoryBom: true,  promotions: false, clinicalNotes: true,  staffPortal: true },
  veterinaria: { retouchCycles: false, inventoryBom: true,  promotions: true,  clinicalNotes: true,  staffPortal: true },
  fitness:     { retouchCycles: false, inventoryBom: false, promotions: true,  clinicalNotes: false, staffPortal: true },
  consultoria: { retouchCycles: false, inventoryBom: false, promotions: false, clinicalNotes: true,  staffPortal: true },
  automotriz:  { retouchCycles: false, inventoryBom: true,  promotions: true,  clinicalNotes: true,  staffPortal: true },
  general:     { retouchCycles: false, inventoryBom: true,  promotions: true,  clinicalNotes: false, staffPortal: true },
};

export const DEFAULT_BUSINESS_MODULES_BY_VERTICAL: Record<VerticalKey, BusinessModulesEnabled> = {
  // Familia 2 (Alto flujo / Sillas / Walk-ins)
  barberia:    { multi_staff: true,  walk_ins: true,  retail_pos: false, commissions: true,  tech_notes: true },
  salon:       { multi_staff: true,  walk_ins: true,  retail_pos: false, commissions: true,  tech_notes: true },
  // Familia 1B (Spa y Estética multi-especialista)
  spa:         { multi_staff: true,  walk_ins: false, retail_pos: false, commissions: false, tech_notes: true },
  estetica:    { multi_staff: true,  walk_ins: false, retail_pos: false, commissions: false, tech_notes: true },
  // Familia 1A (Pestañas y Uñas) y resto
  lashes:      { multi_staff: false, walk_ins: false, retail_pos: false, commissions: false, tech_notes: true },
  nails:       { multi_staff: false, walk_ins: false, retail_pos: false, commissions: false, tech_notes: true },
  salud:       { multi_staff: false, walk_ins: false, retail_pos: false, commissions: false, tech_notes: true },
  dental:      { multi_staff: false, walk_ins: false, retail_pos: false, commissions: false, tech_notes: true },
  veterinaria: { multi_staff: false, walk_ins: false, retail_pos: false, commissions: false, tech_notes: true },
  fitness:     { multi_staff: false, walk_ins: false, retail_pos: false, commissions: false, tech_notes: true },
  consultoria: { multi_staff: false, walk_ins: false, retail_pos: false, commissions: false, tech_notes: true },
  automotriz:  { multi_staff: false, walk_ins: false, retail_pos: false, commissions: false, tech_notes: true },
  general:     { multi_staff: false, walk_ins: false, retail_pos: false, commissions: false, tech_notes: true },
};

export function getDefaultVerticalModules(verticalKey?: string | null): VerticalModulesConfig {
  const key = (verticalKey || 'general') as VerticalKey;
  return { ...(DEFAULT_VERTICAL_MODULES[key] || DEFAULT_VERTICAL_MODULES.general) };
}

export function getDefaultBusinessModulesEnabled(verticalKey?: string | null): BusinessModulesEnabled {
  const key = (verticalKey || 'general') as VerticalKey;
  return { ...(DEFAULT_BUSINESS_MODULES_BY_VERTICAL[key] || DEFAULT_BUSINESS_MODULES_BY_VERTICAL.general) };
}

export type NotificationType =
  | 'new_booking'
  | 'reminder_24h'
  | 'reminder_2h'
  | 'checkin_alert_20m'
  | 'noshow_auto'
  | 'cancellation'
  | 'reschedule'
  | 'spei_receipt_uploaded'
  | 'spei_confirmed'
  | 'credit_issued'
  | 'final_payment_requested'
  | 'final_payment_submitted'
  | 'final_payment_confirmed'
  | 'waitlist_open'
  | 'retouch_invite'
  | 'staff_alert'
  | 'inventory_low'
  | 'reputation_alert'
  | 'contingency_alert';

export interface AppNotification {
  id: string;
  recipient_user_id?: string | null;
  recipient_phone?: string | null;
  recipient_role: 'client' | 'business';
  recipient_staff_id?: string | null;
  business_id?: string | null;
  appointment_id?: string | null;
  type: NotificationType;
  title: string;
  body: string;
  action_url?: string | null;
  is_read: boolean;
  created_at: string;
}

export interface DaySchedule {
  active: boolean;
  start: string; // 'HH:mm'
  end: string;   // 'HH:mm'
}

export type WorkingHours = Record<DayKey, DaySchedule>;

export const DEFAULT_WORKING_HOURS: WorkingHours = {
  mon: { active: true,  start: '09:00', end: '19:00' },
  tue: { active: true,  start: '09:00', end: '19:00' },
  wed: { active: true,  start: '09:00', end: '19:00' },
  thu: { active: true,  start: '09:00', end: '19:00' },
  fri: { active: true,  start: '09:00', end: '19:00' },
  sat: { active: true,  start: '09:00', end: '18:00' },
  sun: { active: false, start: '10:00', end: '15:00' },
};

export type PromoType = 'discount' | 'referral' | 'birthday' | 'loyalty' | 'first_visit';

export interface PromoRulesConfig {
  requiredReferrals?: number;
  requiredVisits?: number;
  rewardType?: 'free_service' | 'percent' | 'fixed';
  rewardValue?: number;
  rewardServiceIds?: string[];
  rewardServiceNames?: string[];
  rewardExpiryDays?: number | null;
  friendBenefitLabel?: string;
  discountPercent?: number;
  discountFixed?: number;
}

export interface Promotion {
  id: string;
  businessId: string;
  title: string;
  description?: string;
  promoPrice?: number | null;
  discountLabel?: string;
  mediaUrl?: string;
  mediaType: MediaType;
  validUntil?: string | null;
  requiresIdVerification?: boolean;
  promoType?: PromoType;
  rulesConfig?: PromoRulesConfig;
  isActive: boolean;
  sortOrder: number;
  createdAt?: string;
}

export interface ServiceEligibility {
  status: 'new_client' | 'eligible_retouch' | 'renewal_required';
  days_since_full_set: number | null;
  last_full_set_at: string | null;
  renewal_cycle_days: number;
  is_existing_client: boolean;
}

export interface Business {
  id: string;
  clientNumber?: number;
  clientFolio?: string;
  name: string;
  category: BusinessCategory;
  verticalKey?: VerticalKey;
  slug: string;
  logoUrl?: string;
  bannerUrl?: string;
  bannerMediaType?: MediaType;
  address: string;
  city: string;
  latitude?: number | null;
  longitude?: number | null;
  mapsUrl?: string | null;
  locationVerified?: boolean;
  archivedAt?: string | null;
  enabledModules?: Partial<VerticalModulesConfig>;
  modules_enabled?: BusinessModulesEnabled;
  ui_labels?: BusinessUiLabels;
  schedule: string;
  isOpen: boolean;
  rating: number;
  reviewCount: number;
  ctaText: string;
  primaryColor: string;
  accentColor: string;
  workingHours?: WorkingHours;
  allowPayAtVenue?: boolean;
  depositType?: DepositType;
  depositValue?: number;
  depositNewClientsOnly?: boolean;
  cancellationWindowHours?: number;
  bookingFeeAmount?: number;
  bookingFeePayer?: 'client' | 'business';
  maintenancePlan?: 'flexible' | 'fixed';
  maintenanceFeePerBooking?: number;
  monthlyFixedFee?: number;
  setupTotalAmount?: number;
  setupPaidAmount?: number;
  setupInstallmentPerBooking?: number;
  minAdvanceBookingHours?: number;
  maxAdvanceBookingDays?: number;
  noshowGraceMinutes?: number;
  cardEnabled?: boolean;
  speiHoldMinutes?: number;
  speiEnabled?: boolean;
  speiBankName?: string | null;
  speiClabe?: string | null;
  speiBeneficiary?: string | null;
  platformBalanceDue?: number;
  whatsappPhone?: string;
  banners: Banner[];
  services: Service[];
  staff: StaffMember[];
  promotions?: Promotion[];
}

export interface Banner {
  id: string;
  title: string;
  subtitle: string;
  tag?: string;
  price?: string;
  imageUrl?: string;
  mediaType?: MediaType;
  bgStyle: 'gold' | 'navy' | 'teal';
  linkedPromotionId?: string | null;
}

export interface ServiceMediaItem {
  url: string;
  mediaType: MediaType;
  caption?: string;
}

export interface Service {
  id: string;
  businessId: string;
  category: string;
  name: string;
  price: number;
  durationMinutes: number;
  bufferMinutes?: number;
  isVip?: boolean;
  description?: string;
  icon?: string;
  serviceKind?: ServiceKind;
  parentServiceId?: string | null;
  renewalCycleDays?: number;
  mediaUrl?: string;
  mediaType?: MediaType;
  galleryUrls?: ServiceMediaItem[];
}

export interface TimeBreak {
  start: string; // Formato "HH:MM"
  end: string;   // Formato "HH:MM"
}

export interface DayScheduleConfig {
  enabled: boolean;
  start: string; // Formato "HH:MM"
  end: string;   // Formato "HH:MM"
  breaks: TimeBreak[];
}

export type DayOfWeekIndex = '0' | '1' | '2' | '3' | '4' | '5' | '6';

export type StaffScheduleConfig = Partial<Record<DayOfWeekIndex, DayScheduleConfig>>;

export interface StaffMember {
  id: string;
  businessId: string;
  name: string;
  role: string;
  avatarUrl: string;
  status: 'disponible' | 'ocupado' | 'descanso';
  pin?: string | null;
  qrPairingToken?: string | null;
  qrClaimed?: boolean;
  isOnline?: boolean;
  isActive?: boolean;
  lastSeenAt?: string | null;
  retentionRate?: number;
  avgDurationMinutes?: number;
  schedule_config?: StaffScheduleConfig;
  scheduleBlocks?: ScheduleBlock[];
}

export interface StaffSpecialist extends StaffMember {
  schedule_config?: StaffScheduleConfig;
}

export interface ScheduleBlock {
  hour: string;
  state: 'libre' | 'en_servicio' | 'descanso';
}

export interface BlockedSlot {
  id: string;
  businessId: string;
  specialistId?: string | null;
  startAt: string;
  endAt: string;
  reason?: string | null;
  source?: 'manual' | 'ical_sync';
  createdAt?: string;
}

export interface ExtraOpenSlot {
  id: string;
  businessId: string;
  specialistId?: string | null;
  slotDate: string;
  startTime: string;
  endTime: string;
  note?: string | null;
  createdAt?: string;
}

export interface WaitlistEntry {
  id: string;
  businessId: string;
  serviceId?: string | null;
  serviceName?: string;
  clientName: string;
  clientPhone: string;
  desiredDate: string;
  notified: boolean;
  createdAt: string;
}

export interface InventoryItem {
  id: string;
  businessId: string;
  itemName: string;
  currentStock: number;
  minStock: number;
  unitCost: number;
  unitLabel: string;
  severity: 'critica' | 'sugerida';
  description?: string;
  updatedAt?: string;
}

export interface ServiceInventoryRecipeItem {
  id: string;
  businessId: string;
  serviceId: string;
  inventoryItemId: string;
  quantityPerService: number;
  itemName?: string;
  unitLabel?: string;
  currentStock?: number;
  unitCost?: number;
}

export interface InventoryMovement {
  id: string;
  businessId: string;
  inventoryItemId: string;
  itemName?: string;
  unitLabel?: string;
  appointmentId?: string | null;
  movementType: 'restock' | 'consume' | 'adjust' | 'reversal' | 'service_consumption';
  quantityDelta: number;
  qtyDelta?: number;
  stockBefore: number;
  stockAfter: number;
  unitCostSnapshot?: number;
  reason?: string | null;
  notes?: string | null;
  createdAt: string;
}

export interface BranchSummary {
  id: string;
  client_number?: number;
  client_folio?: string;
  name: string;
  slug: string;
  city: string;
  address: string;
  vertical_key: string;
  is_open: boolean;
  platform_suspended?: boolean;
  archived_at: string | null;
  total_revenue: number;
  today_revenue: number;
  total_appointments: number;
  today_appointments: number;
  pending_spei_count: number;
  low_stock_count: number;
  active_staff_count: number;
  enabled_modules?: Partial<VerticalModulesConfig>;
}

export interface ClientProfile {
  id: string;
  userId?: string | null;
  clientNumber?: number;
  clientFolio?: string;
  businessId: string;
  clientPhone: string;
  clientName: string;
  clientEmail?: string | null;
  technicalNotes: string;
  retouchCycleDays: number;
  lastVisitAt?: string | null;
  lastFullSetAt?: string | null;
  lastBaseServiceId?: string | null;
  isExistingClient?: boolean;
  totalVisits: number;
  createdAt: string;
  updatedAt: string;
}

export interface BusinessAnalytics {
  period_days: number;
  total_revenue: number;
  today_revenue: number;
  stripe_revenue: number;
  spei_revenue?: number;
  venue_revenue: number;
  deposits_received: number;
  gross_deposits?: number;
  remaining_receivable: number;
  total_service_fees?: number;
  total_maintenance_fees?: number;
  total_setup_installments?: number;
  net_business_deposits?: number;
  final_payments_collected?: number;
  authorized_deposits_pending?: number;
  platform_balance_due?: number;
  pending_spei_count?: number;
  pending_final_spei_count?: number;
  total_appointments: number;
  today_appointments: number;
  confirmed_count: number;
  in_progress_count: number;
  completed_count: number;
  cancelled_count: number;
  no_show_count?: number;
  avg_ticket: number;
  occupancy_rate: number;
  retention_rate: number;
  low_stock_count: number;
  setup_total_amount?: number;
  setup_paid_amount?: number;
  setup_progress_pct?: number;
  maintenance_plan?: 'flexible' | 'fixed';
  maintenance_fee_per_booking?: number;
  setup_installment_per_booking?: number;
  current_net_per_deposit?: number;
}

export interface Appointment {
  id: string;
  folioNumber?: number;
  appointmentFolio?: string;
  businessId: string;
  businessName: string;
  clientName: string;
  clientPhone: string;
  clientEmail: string;
  specialistId: string;
  specialistName: string;
  serviceId: string;
  serviceName: string;
  servicePrice: number;
  depositPaidAmount?: number;
  serviceFeeAmount?: number;
  businessMaintenanceFee?: number;
  businessSetupInstallment?: number;
  businessNetDeposit?: number;
  remainingBalance?: number;
  manageToken?: string;
  bookingGroupId?: string | null;
  groupSize?: number;
  guestName?: string | null;
  checkedInAt?: string | null;
  completedAt?: string | null;
  date: string;
  timeSlot: string;
  paymentStatus: ExtendedPaymentStatus;
  paymentMethod?: PaymentMethodType;
  paymentCaptureMode?: PaymentCaptureMode;
  speiPaymentOption?: SpeiPaymentOption;
  stripePaymentIntentId?: string | null;
  speiReceiptUrl?: string | null;
  speiHoldExpiresAt?: string | null;
  creditAppliedAmount?: number;
  finalPaymentStatus?: FinalPaymentStatus;
  finalPaymentMethod?: FinalPaymentMethod | null;
  finalSpeiReceiptUrl?: string | null;
  finalAmountPaid?: number;
  noshowAutoCapturedAt?: string | null;
  is_walk_in: boolean;
  status: 'confirmada' | 'en_curso' | 'completada' | 'cancelada' | 'no_show';
  stripeSessionId?: string | null;
  createdAt: string;
}

export interface User {
  id: string;
  name: string;
  email: string;
  phone: string;
  avatarInitials: string;
  loyaltyVisits: number;
  loyaltyTarget: number;
  role: 'cliente' | 'socio';
}

export interface DashboardMetrics {
  dailyRevenue: number;
  grossRevenue: number;
  commissions: number;
  tips: number;
  bankTransfers: number;
  staffRetentionRate: number;
  avgServiceDuration: number;
  totalAppointmentsToday: number;
}

export interface StockAlert {
  id: string;
  item: string;
  currentStock: number;
  minStock: number;
  severity: 'critica' | 'sugerida';
  description: string;
}

export type CategoryIconKey =
  | 'scissors'
  | 'eye'
  | 'sparkles'
  | 'leaf'
  | 'palette'
  | 'stethoscope'
  | 'smile'
  | 'dumbbell'
  | 'paw'
  | 'briefcase'
  | 'car'
  | 'store';

export const CATEGORIES: { id: VerticalKey; dbCategory: BusinessCategory; label: string; iconKey: CategoryIconKey }[] = [
  { id: 'barberia',    dbCategory: 'barberia', label: 'Barbería',    iconKey: 'scissors' },
  { id: 'lashes',      dbCategory: 'lashes',   label: 'Pestañas',    iconKey: 'eye' },
  { id: 'nails',       dbCategory: 'nails',    label: 'Uñas',        iconKey: 'sparkles' },
  { id: 'estetica',    dbCategory: 'estetica', label: 'Estética',    iconKey: 'palette' },
  { id: 'spa',         dbCategory: 'spa',      label: 'Spa',         iconKey: 'leaf' },
  { id: 'salon',       dbCategory: 'salon',    label: 'Salón',       iconKey: 'scissors' },
  { id: 'salud',       dbCategory: 'general',  label: 'Salud',       iconKey: 'stethoscope' },
  { id: 'dental',      dbCategory: 'general',  label: 'Dental',      iconKey: 'smile' },
  { id: 'fitness',     dbCategory: 'general',  label: 'Fitness',     iconKey: 'dumbbell' },
  { id: 'veterinaria', dbCategory: 'general',  label: 'Veterinaria', iconKey: 'paw' },
  { id: 'consultoria', dbCategory: 'general',  label: 'Consultoría', iconKey: 'briefcase' },
  { id: 'automotriz',  dbCategory: 'general',  label: 'Automotriz',  iconKey: 'car' },
  { id: 'general',     dbCategory: 'general',  label: 'Otros',       iconKey: 'store' },
];
