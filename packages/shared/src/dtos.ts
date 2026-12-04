/**
 * Shared runtime-free TypeScript DTO contracts used by both @supermarket/api and @supermarket/web.
 * Kept strictly free of Zod or Node.js imports so frontend bundles stay lean and tree-shakeable (M-01, M-03).
 */

import type {
  ApDiscrepancySeverity,
  ApDiscrepancyType,
  ApLineMatchStatus,
} from "./threeWayMatch.js";
import type { TransferDiscrepancyType } from "./stockTransferMatch.js";
import type { LowStockAlertStatus, LowStockSeverity } from "./lowStockAlerts.js";
import type {
  UX_TELEMETRY_EVENT_TYPES,
  UX_USABILITY_GRADES,
  UX_VIEWPORT_CLASSES,
} from "./uxTelemetry.js";

export type UserRole = "owner" | "manager" | "stock_clerk" | "cashier" | "accountant";

export type UnitMode = "each" | "weight_g" | "volume_ml";
export type NetContentUnit = "g" | "ml" | "ea";

/** Official 14 major food allergens under EU Regulation (EU) No 1169/2011 */
export const EU_ALLERGENS = [
  { code: "gluten", label: "Cereals containing gluten" },
  { code: "crustaceans", label: "Crustaceans" },
  { code: "eggs", label: "Eggs" },
  { code: "fish", label: "Fish" },
  { code: "peanuts", label: "Peanuts" },
  { code: "soybeans", label: "Soybeans" },
  { code: "milk", label: "Milk" },
  { code: "nuts", label: "Tree nuts" },
  { code: "celery", label: "Celery" },
  { code: "mustard", label: "Mustard" },
  { code: "sesame", label: "Sesame seeds" },
  { code: "sulphites", label: "Sulphur dioxide & sulphites" },
  { code: "lupin", label: "Lupin" },
  { code: "molluscs", label: "Molluscs" },
] as const;

export type EuAllergenCode = (typeof EU_ALLERGENS)[number]["code"];

export type StockMovementReason =
  | "sale"
  | "refund"
  | "void"
  | "grn"
  | "bonus_grn"
  | "spoilage"
  | "damage"
  | "count_adj"
  | "clearance"
  | "opening_stock"
  | "production_in"
  | "production_out"
  | "trim_waste"
  | "transfer_out"
  | "transfer_in"
  | "transfer_shrink";

export interface SessionUserDto {
  id: string;
  username: string;
  fullName: string;
  role: UserRole;
}

export interface DepartmentDto {
  id: string;
  code: string;
  name: string;
  targetMarginBp?: number;
}

export interface SupplierDto {
  id: string;
  code: string;
  name: string;
  contactEmail?: string | null;
  phone?: string | null;
  defaultLeadTimeDays?: number;
  paymentTermsDays?: number;
}

export interface ProductBarcodeDto {
  id: string;
  productId?: string;
  barcode: string;
  packQty: number;
  packLabel: string;
  sellPriceCents: number;
  isPrimary: boolean;
  isOrderableCase?: boolean;
}

export interface ProductCatalogItemDto {
  id: string;
  sku: string;
  name: string;
  brand: string;
  sizeLabel: string;
  categoryName: string;
  departmentName: string;
  baseUnitLabel: string;
  unitMode?: UnitMode;
  pluCode?: string | null;
  defaultTareGrams?: number;
  netContentAmount?: number | null;
  netContentUnit?: NetContentUnit | null;
  allergens?: EuAllergenCode[];
  ingredientsText?: string | null;
  recalled?: boolean;
  recallReason?: string | null;
  avgCostCents?: number;
  minMarginBp?: number;
  taxRateBp?: number;
  taxInclusive?: boolean;
  requiresAgeCheck: boolean;
  aisleLocation: string;
  onHandUnits: number;
  primaryBarcode: string;
  primarySellPriceCents: number;
  marginBp?: number;
  segment: string | null;
  earliestExpiry: string | null;
  barcodes: ProductBarcodeDto[];
}

export interface PosShiftDto {
  id: string;
  registerCode: string;
  cashierName: string;
  openedAt: string;
  closedAt: string | null;
  openingFloatCents: number;
  cashDropsCents: number;
  blindCountedCashCents: number | null;
  expectedCashCents: number | null;
  varianceCents: number | null;
  zReportNo: string | null;
}

export interface ApiErrorEnvelope {
  error: string | { formErrors?: string[]; fieldErrors?: Record<string, string[]> };
}

export type PaymentMethod =
  | "cash"
  | "card"
  | "mobile_pay"
  | "khqr"
  | "promptpay"
  | "paynow"
  | "voucher"
  | "store_credit"
  | "loyalty_points";

export type PaymentIntentStatus = "pending" | "paid" | "expired" | "failed" | "cancelled";

export type PaymentProviderKind =
  | "mock_sandbox"
  | "bakong_khqr"
  | "promptpay_gateway"
  | "paynow_gateway"
  | "stripe_terminal";

export type SupervisorOverrideAction =
  | "line_void"
  | "basket_void"
  | "price_override"
  | "manual_discount"
  | "no_sale_drawer"
  | "cash_drop"
  | "recall_override";

export interface StoreSettingsDto {
  id: string;
  code: string;
  legalName: string;
  storeName: string;
  address: string;
  taxId: string;
  primaryCurrency: string;
  secondaryCurrency: string | null;
  secondaryFxRate: number;
  secondaryRoundingStep: number;
  cashSkimLimitCents: number;
  receiptHeader: string;
  receiptFooter: string;
  defaultQrRail: "khqr" | "promptpay" | "paynow";
  paymentProvider: PaymentProviderKind;
  khqrAccountId: string;
  khqrMerchantId: string | null;
  khqrAcquiringBank: string;
  khqrCity: string;
  promptpayProxy: string;
  paynowUen: string;
  fiscalProvider: "local_hash_chain" | "fiskaly_tse";
  storeTimezone?: string;
  railFxRatesJson?: Record<string, number> | null;
  updatedAt: string;
}

export interface PaymentIntentDto {
  id: string;
  registerCode: string;
  rail: "khqr" | "promptpay" | "paynow" | "card_terminal";
  provider: PaymentProviderKind;
  status: PaymentIntentStatus;
  amountCents: number;
  currencyCode: string;
  displayAmount: string;
  billReference: string;
  qrPayload: string | null;
  externalRef: string | null;
  saleId: string | null;
  expiresAt: string;
  paidAt: string | null;
  createdBy: string;
  createdAt: string;
}

export interface ParkedBasketDto {
  id: string;
  holdCode: string;
  registerCode: string;
  cashierName: string;
  customerLabel: string | null;
  customerId: string | null;
  couponCode: string | null;
  linesJson: unknown[];
  subtotalCents: number;
  itemCount: number;
  note: string | null;
  status: "parked" | "recalled" | "cancelled";
  parkedAt: string;
  recalledAt: string | null;
  recalledBy: string | null;
}

export type SupplierInvoicePaymentStatus =
  | "blocked_discrepancy"
  | "pending_review"
  | "approved_for_payment"
  | "paid"
  | "disputed"
  | "rejected";

export type SupplierInvoiceMatchStatus =
  | "pending"
  | "matched"
  | "discrepancy_hold"
  | "resolved_override";

export type SupplierInvoiceDiscrepancyStatus =
  | "open"
  | "disputed"
  | "credit_note_applied"
  | "short_pay_approved"
  | "overridden"
  | "written_off"
  | "auto_cleared_by_grn";

export interface SupplierInvoiceSummaryDto {
  id: string;
  supplierId: string;
  supplierName: string;
  poId: string | null;
  poNumber: string | null;
  invoiceNumber: string;
  invoiceDate: string;
  dueDate: string | null;
  totalBilledCents: number;
  creditNoteCents: number;
  approvedPayableCents: number;
  matchStatus: SupplierInvoiceMatchStatus;
  paymentStatus: SupplierInvoicePaymentStatus;
  discrepancyCount: number;
  discrepancyExposureCents: number;
  enteredBy: string;
  enteredByUserId?: string | null;
  approvedBy: string | null;
  approvedAt: string | null;
  paidBy: string | null;
  paidAt: string | null;
  paymentReference: string | null;
  notes: string | null;
  createdAt: string;
  updatedAt?: string;
}

export interface SupplierInvoiceLineDto {
  id: string;
  supplierInvoiceId: string;
  productId: string;
  sku: string;
  productName: string;
  unitMode?: UnitMode;
  poOrderedUnits: number;
  grnReceivedUnits: number;
  priorInvoicedUnits: number;
  invoicedQtyUnits: number;
  poUnitCostCents: number;
  invoicedUnitCostCents: number;
  lineTotalCents: number;
  lineMatchStatus: ApLineMatchStatus;
}

export interface SupplierInvoiceDiscrepancyDto {
  id: string;
  supplierInvoiceId: string;
  supplierInvoiceLineId: string | null;
  productId: string | null;
  sku?: string | null;
  productName?: string | null;
  discrepancyType: ApDiscrepancyType;
  severity: ApDiscrepancySeverity;
  status: SupplierInvoiceDiscrepancyStatus;
  exposureCents: number;
  adjustmentCents: number;
  creditNoteNumber: string | null;
  resolutionNote: string | null;
  message: string;
  resolvedBy: string | null;
  resolvedAt: string | null;
  createdAt: string;
}

export interface SupplierInvoiceLinkedGrnDto {
  id: string;
  invoiceNumber: string;
  deliveryNoteNumber: string | null;
  receiptMode: string;
  receivedBy: string;
  receivedAt: string;
  totalInvoiceCents: number;
}

export interface SupplierInvoiceLinkedPoDto {
  id: string;
  poNumber: string;
  status: string;
  totalCases: number;
  estimatedCostCents: number;
  createdAt: string;
}

export interface SupplierInvoiceDetailDto {
  invoice: SupplierInvoiceSummaryDto;
  lines: SupplierInvoiceLineDto[];
  discrepancies: SupplierInvoiceDiscrepancyDto[];
  linkedGrns: SupplierInvoiceLinkedGrnDto[];
  purchaseOrder: SupplierInvoiceLinkedPoDto | null;
}

export interface FiscalJournalEntryDto {
  id: string;
  registerCode: string;
  fiscalSeq: number;
  saleId: string;
  receiptNo: string;
  kind: "sale" | "refund" | "void" | string;
  originalSaleId: string | null;
  subtotalCents: number;
  discountCents: number;
  taxCents: number;
  totalCents: number;
  soldAt: string;
  storeTaxId: string;
  prevEntryHash: string;
  entryHash: string;
  fiscalSignature: string;
  fiscalSignatureShort?: string;
  createdAt: string;
}

export interface FiscalChainVerificationDto {
  valid: boolean;
  registersChecked: number;
  totalEntries: number;
  brokenRegisters: {
    registerCode: string;
    firstBrokenSeq: number | null;
    errors: string[];
  }[];
}

export type StoredValueAccountType = "gift_card" | "store_credit" | "paper_voucher";

export type StoredValueStatus = "active" | "depleted" | "frozen" | "expired";

export type StoredValueLedgerEntryType =
  | "issue"
  | "reload"
  | "redeem"
  | "refund_issue"
  | "void_reversal"
  | "expire"
  | "freeze";

export interface StoredValueAccountDto {
  id: string;
  maskedCode: string;
  codeLast4: string;
  accountType: StoredValueAccountType;
  status: StoredValueStatus;
  currencyCode: string;
  initialBalanceCents: number;
  currentBalanceCents: number;
  customerId: string | null;
  customerName?: string | null;
  issuedBy: string;
  issuedByUserId?: string | null;
  issuedSaleId?: string | null;
  expiresAt: string | null;
  note: string | null;
  createdAt: string;
  updatedAt?: string;
}

export interface StoredValueLedgerEntryDto {
  id: string;
  accountId: string;
  entryType: StoredValueLedgerEntryType;
  amountCents: number;
  balanceAfterCents: number;
  saleId: string | null;
  receiptNo?: string | null;
  actor: string;
  note: string | null;
  createdAt: string;
}

export type InventoryLocationType = "sales_floor" | "backroom" | "quarantine" | "warehouse";

export interface InventoryLocationDto {
  id: string;
  code: string;
  name: string;
  locationType: InventoryLocationType;
  isPosSelling: boolean;
  active: boolean;
  skuCount?: number;
  totalUnits?: number;
  totalValueCents?: number;
  createdAt: string;
}

export type StockTransferStatus =
  | "draft"
  | "dispatched"
  | "partially_received"
  | "discrepancy_hold"
  | "closed"
  | "cancelled";

export type StockTransferDiscrepancyStatus =
  | "open"
  | "found_and_received"
  | "written_off_transit_shrink"
  | "recounted";

export interface StockTransferSummaryDto {
  id: string;
  transferNumber: string;
  sourceLocationId: string;
  sourceLocationCode?: string;
  sourceLocationName?: string;
  destinationLocationId: string;
  destinationLocationCode?: string;
  destinationLocationName?: string;
  status: StockTransferStatus;
  discrepancyCount: number;
  shrinkExposureCents?: number;
  notes: string | null;
  createdBy: string;
  dispatchedBy: string | null;
  dispatchedAt: string | null;
  receivedBy: string | null;
  receivedAt: string | null;
  closedBy: string | null;
  closedAt: string | null;
  createdAt: string;
  updatedAt?: string;
}

export interface StockTransferLineDto {
  id: string;
  transferId: string;
  productId: string;
  sku: string;
  productName: string;
  unitMode?: UnitMode;
  requestedUnits: number;
  dispatchedUnits?: number | null;
  receivedUnits: number;
  damagedUnits: number;
  unitCostCents?: number;
}

export interface StockTransferDiscrepancyDto {
  id: string;
  transferId: string;
  transferLineId: string | null;
  productId: string;
  sku?: string;
  productName?: string;
  discrepancyType: TransferDiscrepancyType;
  varianceUnits: number;
  unitCostCents?: number;
  exposureCents?: number;
  status: StockTransferDiscrepancyStatus;
  message: string;
  resolutionNote: string | null;
  resolvedBy: string | null;
  resolvedAt: string | null;
  createdAt: string;
}

export interface StockTransferDetailDto {
  transfer: StockTransferSummaryDto;
  lines: StockTransferLineDto[];
  discrepancies: StockTransferDiscrepancyDto[];
}

// ============================================================================
// UI PREFERENCES, FEEDBACK & AI VISUAL EDITOR
// ============================================================================

export const UI_LAYOUT_KEY_RE = /^[a-z0-9_-]{1,64}$/i;
export const UI_LAYOUT_MAX_ELEMENTS = 500;
export const UI_LAYOUT_MAX_BYTES = 65_536;

export interface UiLayoutElementDto {
  id: string;
  type: string;
  label: string;
  x: number;
  y: number;
  width: number;
  height: number;
  zIndex: number;
  locked: boolean;
  style: Record<string, unknown>;
  action?: string;
}

export interface UiLayoutRecordDto {
  page: string;
  elements: UiLayoutElementDto[];
  is_locked: boolean;
  updated_at: string;
  preferences?: Record<string, unknown> | null;
}

export interface UiLayoutResponseDto {
  layout: UiLayoutRecordDto | null;
}

export const VALID_FEEDBACK_CATEGORIES = [
  "bug",
  "ui_polish",
  "feature_idea",
  "qa_task",
  "opinion",
] as const;

export type FeedbackCategory = (typeof VALID_FEEDBACK_CATEGORIES)[number];

export const VALID_FEEDBACK_PRIORITIES = ["low", "normal", "high", "urgent"] as const;

export type FeedbackPriority = (typeof VALID_FEEDBACK_PRIORITIES)[number];

export const VALID_FEEDBACK_STATUSES = [
  "open",
  "triaged",
  "in_progress",
  "resolved",
  "dismissed",
  "archived",
  "new",
  "reviewed",
] as const;

export type FeedbackStatus = (typeof VALID_FEEDBACK_STATUSES)[number];

export interface FeedbackItemDto {
  id: string;
  opinion_id: string;
  user_id: string;
  author_id: string;
  author_name: string;
  author_username: string;
  author_display_name: string | null;
  author_role: UserRole | string;
  title: string;
  prompt: string;
  full_prompt: string;
  prompt_summary: string;
  category: FeedbackCategory;
  priority: FeedbackPriority;
  status: FeedbackStatus;
  source_view: string | null;
  source_route: string | null;
  department_scope: string | null;
  viewport: string | null;
  triage_note: string | null;
  triaged_by_user_id: string | null;
  reviewed_by: string | null;
  client_meta: Record<string, unknown> | null;
  client_meta_json: Record<string, unknown> | null;
  created_at: string;
  updated_at: string;
}

export interface FeedbackSummaryDto {
  total: number;
  open: number;
  triaged: number;
  in_progress: number;
  resolved: number;
  dismissed: number;
  archived: number;
  new: number;
  reviewed: number;
  promoted: number;
}

export interface FeedbackListResponseDto {
  opinions: FeedbackItemDto[];
  items: FeedbackItemDto[];
  summary: FeedbackSummaryDto;
  counts: FeedbackSummaryDto;
}

export type VisualPropertyType = "number" | "enum" | "color" | "boolean";

export interface VisualPropertySchema {
  key: string;
  label: string;
  type: VisualPropertyType;
  defaultValue: string | number | boolean;
  min?: number;
  max?: number;
  unit?: string;
  options?: readonly string[];
  description: string;
}

export type VisualEditScope = "instance" | "component" | "page";

export type AnnotationKind = "box" | "arrow" | "freehand" | "pin";

export interface AnnotationPoint {
  x: number;
  y: number;
}

export interface AnnotationItem {
  id: string;
  type: AnnotationKind;
  color?: string;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  x2?: number;
  y2?: number;
  points?: AnnotationPoint[];
  text?: string;
}

export type PatchOpType = "set" | "reset";

export interface PatchOperation {
  op: PatchOpType;
  property: string;
  value?: string | number | boolean;
}

export type ComponentPropsMap = Record<string, string | number | boolean>;

export type VisualEditorComponentCategory =
  | "shell"
  | "overview"
  | "catalog"
  | "operations"
  | "loyalty"
  | "forecasting"
  | "copilot";

export interface EditableComponentDefinition {
  componentId: string;
  label: string;
  category: VisualEditorComponentCategory;
  description: string;
  properties: VisualPropertySchema[];
  protectedProperties: readonly string[];
}

export type VisualEditSourceProvider =
  | "local"
  | "gemini"
  | "model_router"
  | "mcp_chatgpt"
  | "mcp_gemini"
  | "mcp_claude";

export type VisualEditType = "config" | "source_required";

export type ProposalGenerationMode = "auto" | "local" | "gemini" | "model_router";

export interface VisualEditSessionRecord {
  session_id: string;
  user_id: string;
  route: string;
  component_id: string;
  component_label: string;
  scope: VisualEditScope;
  status: "open" | "proposed" | "applied" | "discarded";
  created_at: string;
  updated_at: string;
}

export interface VisualEditProposalRecord {
  proposal_id: string;
  session_id: string;
  user_id: string;
  component_id: string;
  route: string;
  scope: VisualEditScope;
  prompt: string;
  annotations: AnnotationItem[];
  source_provider: VisualEditSourceProvider;
  edit_type: VisualEditType;
  summary: string;
  before_props: ComponentPropsMap;
  after_props: ComponentPropsMap;
  operations: PatchOperation[];
  warnings: string[];
  base_revision: number;
  status: "proposed" | "applied" | "discarded" | "failed";
  created_at: string;
  updated_at: string;
}

export interface VisualEditRevisionRecord {
  revision_id: string;
  created_by_user_id: string | null;
  component_id: string;
  revision_number: number;
  proposal_id: string | null;
  props: ComponentPropsMap;
  summary: string;
  is_active: boolean;
  created_at: string;
}

export interface ActiveComponentOverride {
  revision_id: string;
  revision_number: number;
  props: ComponentPropsMap;
  updated_at: string;
}

export type PosConnectorProvider =
  | "generic_webhook"
  | "loyverse"
  | "square"
  | "odoo_pos"
  | "custom_rest";

export type PosConnectorStatus = "active" | "paused" | "revoked";

export type PosConnectorHealth = "online" | "idle" | "paused" | "revoked";

export type PosSyncEventType = "sale" | "refund" | "void";

export type PosSyncEventStatus = "processed" | "duplicate" | "dead_letter" | "failed";

export type LowStockTriggerSource =
  | "pos_sale"
  | "external_pos"
  | "manual_scan"
  | "cycle_count"
  | "transfer";

export interface PosConnectorDto {
  id: string;
  name: string;
  code: string;
  provider: PosConnectorProvider;
  status: PosConnectorStatus;
  health: PosConnectorHealth;
  apiKeyPrefix: string;
  locationId: string | null;
  locationCode?: string | null;
  locationName?: string | null;
  lastHeartbeatAt: string | null;
  lastSaleAt: string | null;
  totalEventsIngested: number;
  failedEventsCount: number;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface PosSyncEventDto {
  id: string;
  connectorId: string;
  connectorCode?: string | null;
  connectorName?: string | null;
  externalReceiptId: string;
  eventType: PosSyncEventType;
  registerCode: string;
  status: PosSyncEventStatus;
  linesCount: number;
  totalUnitsDelta: number;
  lowStockAlertsTriggered: number;
  errorMessage: string | null;
  processedAt: string | null;
  createdAt: string;
}

export interface LowStockAlertDto {
  id: string;
  productId: string;
  sku: string;
  productName: string;
  unitMode: UnitMode;
  baseUnitLabel?: string;
  supplierId: string | null;
  supplierName: string | null;
  linkedPoId: string | null;
  linkedPoNumber: string | null;
  severity: LowStockSeverity;
  status: LowStockAlertStatus;
  currentStockUnits: number;
  reorderPointUnits: number;
  targetStockUnits: number | null;
  caseQty?: number;
  suggestedOrderCases: number;
  estimatedOrderCostCents: number | null;
  triggerSource: LowStockTriggerSource;
  triggerRef: string | null;
  acknowledgedBy: string | null;
  resolvedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface LiveStockUpdateEventDto {
  productId: string;
  sku: string;
  productName: string;
  unitMode: UnitMode;
  qtyDelta: number;
  newStockUnits: number;
  reorderPointUnits: number;
  locationId?: string | null;
  locationCode?: string | null;
  triggerSource: LowStockTriggerSource;
  triggerRef: string | null;
  timestamp: string;
}

export interface LiveLowStockEventDto {
  alertId: string;
  productId: string;
  sku: string;
  productName: string;
  unitMode: UnitMode;
  severity: LowStockSeverity;
  status: LowStockAlertStatus;
  currentStockUnits: number;
  reorderPointUnits: number;
  suggestedOrderCases: number;
  estimatedOrderCostCents: number | null;
  supplierId: string | null;
  supplierName: string | null;
  triggerSource: LowStockTriggerSource;
  triggerRef: string | null;
  timestamp: string;
}

export interface LiveLowStockResolvedEventDto {
  alertId: string;
  productId: string;
  sku: string;
  productName: string;
  currentStockUnits: number;
  reorderPointUnits: number;
  triggerSource: LowStockTriggerSource;
  triggerRef: string | null;
  resolvedAt: string;
  timestamp: string;
}

export type UxTelemetryEventType = (typeof UX_TELEMETRY_EVENT_TYPES)[number];

export type UxViewportClass = (typeof UX_VIEWPORT_CLASSES)[number];

export type UxUsabilityGrade = (typeof UX_USABILITY_GRADES)[number];

export interface UxTelemetryEventInput {
  sessionKey: string;
  eventType: UxTelemetryEventType;
  featureKey: string;
  viewKey: string;
  subTab?: string | null;
  targetId?: string | null;
  targetLabel?: string | null;
  durationMs?: number | null;
  statusCode?: number | null;
  errorCode?: string | null;
  viewportClass?: UxViewportClass;
  themeId?: string | null;
  metadata?: Record<string, unknown> | null;
  occurredAt?: string;
}

export interface UxTelemetryFeatureMetricDto {
  featureKey: string;
  viewKey: string;
  subTab: string | null;
  label: string;
  visits: number;
  interactions: number;
  uniqueSessions: number;
  uniqueUsers: number;
  medianDwellMs: number;
  rageClicks: number;
  deadClicks: number;
  uiErrors: number;
  slowInteractions: number;
  searchZeroResults: number;
  flowAbandoned: number;
  openFeedbackCount: number;
  rawFrictionCount: number;
  frictionScore: number;
  frictionRatePct: number;
  usabilityGrade: UxUsabilityGrade;
  recommendations: string[];
}

export interface UxTelemetryHotspotDto {
  featureKey: string;
  label: string;
  eventType: UxTelemetryEventType;
  targetId: string | null;
  targetLabel: string | null;
  errorCode: string | null;
  occurrences: number;
  affectedUsers: number;
  lastSeenAt: string;
}

export interface UxTelemetryRoleUsageDto {
  role: UserRole;
  visits: number;
  interactions: number;
  frictionCount: number;
  frictionRatePct: number;
  uniqueUsers: number;
  topFeatureKey: string | null;
  topFeatureLabel: string | null;
}

export interface UxTelemetryTrendPointDto {
  date: string;
  visits: number;
  interactions: number;
  frictionCount: number;
  uiErrors: number;
  rageClicks: number;
  deadClicks: number;
  slowInteractions: number;
}

export interface UxTelemetryRecentEventDto {
  id: string;
  sessionKey: string;
  userRole: UserRole;
  eventType: UxTelemetryEventType;
  featureKey: string;
  featureLabel: string;
  viewKey: string;
  subTab: string | null;
  targetId: string | null;
  targetLabel: string | null;
  durationMs: number | null;
  statusCode: number | null;
  errorCode: string | null;
  viewportClass: UxViewportClass;
  themeId: string | null;
  occurredAt: string;
}

export interface UxTelemetryUnderutilizedFeatureDto {
  featureKey: string;
  viewKey: string;
  subTab: string | null;
  label: string;
  roles: UserRole[];
  visits: number;
  adoptionPct: number;
}

export interface UxTelemetryDashboardDto {
  windowDays: number;
  roleFilter: UserRole | "all";
  generatedAt: string;
  overallHealthScore: number;
  overallGrade: UxUsabilityGrade;
  summary: {
    totalEvents: number;
    totalVisits: number;
    totalInteractions: number;
    totalFrictionEvents: number;
    frictionRatePct: number;
    activeSessions: number;
    activeUsers: number;
    medianDwellMs: number;
    rageClicks: number;
    deadClicks: number;
    uiErrors: number;
    slowInteractions: number;
    searchZeroResults: number;
    flowAbandoned: number;
  };
  features: UxTelemetryFeatureMetricDto[];
  hotspots: UxTelemetryHotspotDto[];
  roleBreakdown: UxTelemetryRoleUsageDto[];
  trend: UxTelemetryTrendPointDto[];
  underutilizedFeatures: UxTelemetryUnderutilizedFeatureDto[];
  recentFrictionEvents: UxTelemetryRecentEventDto[];
}



