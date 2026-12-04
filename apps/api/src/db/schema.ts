import {
  type AnyPgColumn,
  bigint,
  boolean,
  date,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

// ============================================================================
// 1. CATALOG, TAX & MULTI-UOM BARCODES
// ============================================================================

export const departments = pgTable("departments", {
  id: uuid("id").defaultRandom().primaryKey(),
  code: text("code").notNull().unique(),
  name: text("name").notNull(),
  targetMarginBp: integer("target_margin_bp").notNull().default(2400),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const categories = pgTable(
  "categories",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    departmentId: uuid("department_id")
      .notNull()
      .references(() => departments.id, { onDelete: "restrict" }),
    name: text("name").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index("idx_categories_department").on(t.departmentId)]
);

export const taxRates = pgTable("tax_rates", {
  id: uuid("id").defaultRandom().primaryKey(),
  code: text("code").notNull().unique(),
  name: text("name").notNull(),
  rateBp: integer("rate_bp").notNull(), // e.g., 1000 = 10.00%
  isInclusive: boolean("is_inclusive").notNull().default(true),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const products = pgTable(
  "products",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    sku: text("sku").notNull().unique(),
    name: text("name").notNull(),
    brand: text("brand").notNull(),
    sizeLabel: text("size_label").notNull().default(""),
    categoryId: uuid("category_id")
      .notNull()
      .references(() => categories.id, { onDelete: "restrict" }),
    taxRateId: uuid("tax_rate_id")
      .notNull()
      .references(() => taxRates.id, { onDelete: "restrict" }),
    baseUnitLabel: text("base_unit_label").notNull().default("unit"), // can, bottle, pack, bag, g, ml
    unitMode: text("unit_mode").notNull().default("each"), // each | weight_g | volume_ml
    pluCode: text("plu_code").unique(), // 4-5 digit IFPS Produce / Deli PLU (e.g. 4011, 20010)
    defaultTareGrams: integer("default_tare_grams").notNull().default(0),
    netContentAmount: integer("net_content_amount"), // e.g. 330 (ml), 500 (g), 1000 (per kg)
    netContentUnit: text("net_content_unit"), // g | ml | ea
    allergensJson: jsonb("allergens_json").$type<string[]>().notNull().default([]), // EU Reg 1169/2011 14 allergens
    ingredientsText: text("ingredients_text"),
    recalled: boolean("recalled").notNull().default(false),
    recallReason: text("recall_reason"),
    recalledAt: timestamp("recalled_at", { withTimezone: true }),
    avgCostCents: bigint("avg_cost_cents", { mode: "number" }).notNull().default(0),
    minMarginBp: integer("min_margin_bp").notNull().default(1500),
    requiresAgeCheck: boolean("requires_age_check").notNull().default(false),
    trackExpiry: boolean("track_expiry").notNull().default(true),
    expiryAlertDays: integer("expiry_alert_days").notNull().default(30),
    reorderPointUnits: integer("reorder_point_units"),
    targetStockUnits: integer("target_stock_units"),
    aisleLocation: text("aisle_location").notNull().default("A1"),
    active: boolean("active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index("idx_products_category").on(t.categoryId),
    index("idx_products_tax_rate").on(t.taxRateId),
    index("idx_products_brand").on(t.brand),
    index("idx_products_name").on(t.name),
    index("idx_products_active").on(t.active),
    index("idx_products_unit_mode").on(t.unitMode),
    index("idx_products_recalled").on(t.recalled),
  ]
);

export const productBarcodes = pgTable(
  "product_barcodes",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    barcode: text("barcode").notNull().unique(),
    packQty: integer("pack_qty").notNull().default(1), // 1 = single, 6 = 6-pack, 24 = case
    packLabel: text("pack_label").notNull().default("Single"),
    sellPriceCents: bigint("sell_price_cents", { mode: "number" }).notNull(),
    isPrimary: boolean("is_primary").notNull().default(false),
    isOrderableCase: boolean("is_orderable_case").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index("idx_product_barcodes_product").on(t.productId)]
);

// ============================================================================
// 2. IMMUTABLE INVENTORY LEDGER & FEFO BEST-BEFORE BATCHES
// ============================================================================

export const stockBaselines = pgTable("stock_baselines", {
  id: uuid("id").defaultRandom().primaryKey(),
  productId: uuid("product_id")
    .notNull()
    .unique()
    .references(() => products.id, { onDelete: "cascade" }),
  quantity: integer("quantity").notNull().default(0),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

export const inventoryBatches = pgTable(
  "inventory_batches",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    lotCode: text("lot_code").notNull(),
    bestBeforeDate: date("best_before_date").notNull(),
    unitCostCents: bigint("unit_cost_cents", { mode: "number" }).notNull(),
    qtyReceived: integer("qty_received").notNull(),
    qtyRemaining: integer("qty_remaining").notNull(),
    status: text("status").notNull().default("active"), // active | clearance | expired | depleted
    locationId: uuid("location_id").references(() => inventoryLocations.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index("idx_batches_product_expiry").on(t.productId, t.bestBeforeDate),
    index("idx_batches_expiry_status").on(t.bestBeforeDate, t.status),
    index("idx_inventory_batches_location").on(t.locationId),
  ]
);

export const stockMovements = pgTable(
  "stock_movements",
  {
    id: uuid("id").primaryKey(), // Client UUIDv7 for offline-first idempotency
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "restrict" }),
    batchId: uuid("batch_id").references(() => inventoryBatches.id, {
      onDelete: "restrict",
    }),
    locationId: uuid("location_id").references(() => inventoryLocations.id, {
      onDelete: "set null",
    }),
    qtyDelta: integer("qty_delta").notNull(),
    unitCostCents: bigint("unit_cost_cents", { mode: "number" }).notNull().default(0),
    reason: text("reason").notNull(), // sale | refund | void | grn | bonus_grn | spoilage | damage | count_adj | transfer_out | transfer_in | transfer_shrink
    refId: uuid("ref_id"),
    folded: boolean("folded").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("idx_stock_movements_product_folded").on(t.productId, t.folded),
    index("idx_stock_movements_batch").on(t.batchId),
    index("idx_stock_movements_location").on(t.locationId),
    index("idx_stock_movements_ref").on(t.refId),
    index("idx_stock_movements_created").on(t.createdAt),
    index("idx_stock_movements_reason").on(t.reason),
  ]
);

// ============================================================================
// 3. SUPPLIERS, PURCHASING, GRN (WITH FREE BONUS CASES) & MARGIN ALERTS
// ============================================================================

export const suppliers = pgTable("suppliers", {
  id: uuid("id").defaultRandom().primaryKey(),
  code: text("code").notNull().unique(),
  name: text("name").notNull(),
  contactEmail: text("contact_email"),
  phone: text("phone"),
  defaultLeadTimeDays: integer("default_lead_time_days").notNull().default(3),
  paymentTermsDays: integer("payment_terms_days").notNull().default(14),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const supplierProducts = pgTable(
  "supplier_products",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    supplierId: uuid("supplier_id")
      .notNull()
      .references(() => suppliers.id, { onDelete: "cascade" }),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    supplierSku: text("supplier_sku").notNull(),
    caseQty: integer("case_qty").notNull().default(24),
    caseCostCents: bigint("case_cost_cents", { mode: "number" }).notNull(),
    moqCases: integer("moq_cases").notNull().default(1),
    leadTimeDays: integer("lead_time_days").notNull().default(3),
    isPrimary: boolean("is_primary").notNull().default(true),
  },
  (t) => [
    uniqueIndex("uq_supplier_product").on(t.supplierId, t.productId),
    index("idx_supplier_products_product").on(t.productId),
  ]
);

export const purchaseOrders = pgTable(
  "purchase_orders",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    poNumber: text("po_number").notNull().unique(),
    supplierId: uuid("supplier_id")
      .notNull()
      .references(() => suppliers.id, { onDelete: "restrict" }),
    status: text("status").notNull().default("approved"), // draft | approved | sent | received | cancelled
    totalCases: integer("total_cases").notNull().default(0),
    estimatedCostCents: bigint("estimated_cost_cents", { mode: "number" }).notNull().default(0),
    createdBy: text("created_by").notNull(),
    approvedBy: text("approved_by"),
    notes: text("notes"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
  },
  (t) => [
    index("idx_po_supplier").on(t.supplierId),
    index("idx_po_status").on(t.status),
  ]
);

export const purchaseOrderLines = pgTable(
  "purchase_order_lines",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    poId: uuid("po_id")
      .notNull()
      .references(() => purchaseOrders.id, { onDelete: "restrict" }),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "restrict" }),
    caseQty: integer("case_qty").notNull(),
    orderedCases: integer("ordered_cases").notNull(),
    receivedCases: integer("received_cases").notNull().default(0),
    receivedUnits: integer("received_units").notNull().default(0),
    unitCostCents: bigint("unit_cost_cents", { mode: "number" }).notNull(),
    lineTotalCents: bigint("line_total_cents", { mode: "number" }).notNull(),
  },
  (t) => [
    index("idx_po_lines_po").on(t.poId),
    index("idx_po_lines_product").on(t.productId),
    uniqueIndex("uq_po_lines_po_product").on(t.poId, t.productId),
  ]
);

export const goodsReceipts = pgTable(
  "goods_receipts",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    supplierId: uuid("supplier_id")
      .notNull()
      .references(() => suppliers.id, { onDelete: "restrict" }),
    poId: uuid("po_id").references(() => purchaseOrders.id, { onDelete: "set null" }),
    receiptMode: text("receipt_mode").notNull().default("invoiced"), // invoiced | blind_dock
    deliveryNoteNumber: text("delivery_note_number"),
    invoiceNumber: text("invoice_number").notNull(),
    receivedBy: text("received_by").notNull(),
    totalInvoiceCents: bigint("total_invoice_cents", { mode: "number" }).notNull(),
    notes: text("notes"),
    receivedAt: timestamp("received_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex("uq_goods_receipts_supplier_invoice").on(t.supplierId, t.invoiceNumber),
    index("idx_goods_receipts_supplier_received").on(t.supplierId, t.receivedAt),
    index("idx_goods_receipts_po").on(t.poId),
  ]
);

export const grnLines = pgTable(
  "grn_lines",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    grnId: uuid("grn_id")
      .notNull()
      .references(() => goodsReceipts.id, { onDelete: "restrict" }),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "restrict" }),
    caseQty: integer("case_qty").notNull(),
    paidCases: integer("paid_cases").notNull(),
    freeBonusCases: integer("free_bonus_cases").notNull().default(0),
    looseUnits: integer("loose_units").notNull().default(0),
    baseUnitsReceived: integer("base_units_received").notNull(),
    invoiceLineTotalCents: bigint("invoice_line_total_cents", { mode: "number" }).notNull(),
    effectiveUnitCostCents: bigint("effective_unit_cost_cents", { mode: "number" }).notNull(),
    bestBeforeDate: date("best_before_date"),
  },
  (t) => [
    index("idx_grn_lines_grn").on(t.grnId),
    index("idx_grn_lines_product").on(t.productId),
  ]
);

export const marginAlerts = pgTable(
  "margin_alerts",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    grnId: uuid("grn_id").references(() => goodsReceipts.id, { onDelete: "set null" }),
    previousCostCents: bigint("previous_cost_cents", { mode: "number" }).notNull(),
    newCostCents: bigint("new_cost_cents", { mode: "number" }).notNull(),
    currentSellPriceCents: bigint("current_sell_price_cents", { mode: "number" }).notNull(),
    resultingMarginBp: integer("resulting_margin_bp").notNull(),
    minMarginBp: integer("min_margin_bp").notNull(),
    suggestedSellPriceCents: bigint("suggested_sell_price_cents", { mode: "number" }).notNull(),
    resolved: boolean("resolved").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index("idx_margin_alerts_resolved").on(t.resolved),
    index("idx_margin_alerts_product_resolved").on(t.productId, t.resolved),
    index("idx_margin_alerts_grn").on(t.grnId),
  ]
);

// ============================================================================
// 4. USERS, SESSIONS, PROMOTIONS, LOYALTY, OFFLINE-FIRST POS & SALES
// ============================================================================

export const users = pgTable("users", {
  id: uuid("id").defaultRandom().primaryKey(),
  username: text("username").notNull().unique(),
  fullName: text("full_name").notNull(),
  role: text("role").notNull().default("cashier"), // owner | manager | stock_clerk | cashier | accountant
  pinHash: text("pin_hash").notNull(),
  active: boolean("active").notNull().default(true),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const userSessions = pgTable(
  "user_sessions",
  {
    jti: uuid("jti").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index("idx_user_sessions_user_revoked").on(t.userId, t.revokedAt),
    index("idx_user_sessions_expires").on(t.expiresAt),
  ]
);

export const customers = pgTable(
  "customers",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    phone: text("phone").notNull().unique(),
    fullName: text("full_name").notNull(),
    email: text("email"),
    pointsBalance: integer("points_balance").notNull().default(0),
    lifetimeSpendCents: bigint("lifetime_spend_cents", { mode: "number" }).notNull().default(0),
    visits60d: integer("visits_60d").notNull().default(0),
    rfmSegment: text("rfm_segment").notNull().default("New"),
    lastVisitAt: timestamp("last_visit_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index("idx_customers_rfm").on(t.rfmSegment)]
);

export const promotions = pgTable(
  "promotions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    name: text("name").notNull(),
    promoType: text("promo_type").notNull(), // mix_and_match | bogo | tier_price | clearance | basket_threshold
    rulesJson: jsonb("rules_json").notNull(),
    priority: integer("priority").notNull().default(10),
    combinable: boolean("combinable").notNull().default(false),
    minMarginGuardBp: integer("min_margin_guard_bp"),
    daypartStartHour: integer("daypart_start_hour"),
    daypartEndHour: integer("daypart_end_hour"),
    startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
    endsAt: timestamp("ends_at", { withTimezone: true }).notNull(),
    active: boolean("active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index("idx_promotions_active_window").on(t.active, t.startsAt, t.endsAt)]
);

export const posShifts = pgTable(
  "pos_shifts",
  {
    id: uuid("id").primaryKey(),
    registerCode: text("register_code").notNull(),
    cashierName: text("cashier_name").notNull(),
    cashierUserId: uuid("cashier_user_id").references(() => users.id, { onDelete: "restrict" }),
    closedBy: text("closed_by"),
    closedByUserId: uuid("closed_by_user_id").references(() => users.id, { onDelete: "restrict" }),
    openedAt: timestamp("opened_at", { withTimezone: true }).notNull().defaultNow(),
    closedAt: timestamp("closed_at", { withTimezone: true }),
    openingFloatCents: bigint("opening_float_cents", { mode: "number" }).notNull().default(0),
    cashDropsCents: bigint("cash_drops_cents", { mode: "number" }).notNull().default(0),
    blindCountedCashCents: bigint("blind_counted_cash_cents", { mode: "number" }),
    expectedCashCents: bigint("expected_cash_cents", { mode: "number" }),
    varianceCents: bigint("variance_cents", { mode: "number" }),
    zReportNo: text("z_report_no"),
  },
  (t) => [
    index("idx_pos_shifts_cashier_opened").on(t.cashierName, t.openedAt),
    index("idx_pos_shifts_cashier_user").on(t.cashierUserId),
    index("idx_pos_shifts_register_closed").on(t.registerCode, t.closedAt),
  ]
);

export const posCashDrops = pgTable(
  "pos_cash_drops",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    shiftId: uuid("shift_id")
      .notNull()
      .references(() => posShifts.id, { onDelete: "restrict" }),
    registerCode: text("register_code").notNull(),
    amountCents: bigint("amount_cents", { mode: "number" }).notNull(),
    recordedBy: text("recorded_by").notNull(),
    recordedByUserId: uuid("recorded_by_user_id").references(() => users.id, {
      onDelete: "restrict",
    }),
    note: text("note"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index("idx_pos_cash_drops_shift").on(t.shiftId)]
);

export const sales = pgTable(
  "sales",
  {
    id: uuid("id").primaryKey(), // Client UUIDv7
    registerCode: text("register_code").notNull(),
    shiftId: uuid("shift_id").references(() => posShifts.id, { onDelete: "set null" }),
    customerId: uuid("customer_id").references(() => customers.id, { onDelete: "set null" }),
    receiptNo: text("receipt_no").notNull().unique(),
    kind: text("kind").notNull().default("sale"), // sale | refund | void
    originalSaleId: uuid("original_sale_id").references((): AnyPgColumn => sales.id, {
      onDelete: "restrict",
    }),
    cashierName: text("cashier_name").notNull(),
    cashierUserId: uuid("cashier_user_id").references(() => users.id, { onDelete: "restrict" }),
    subtotalCents: bigint("subtotal_cents", { mode: "number" }).notNull(),
    discountCents: bigint("discount_cents", { mode: "number" }).notNull().default(0),
    taxCents: bigint("tax_cents", { mode: "number" }).notNull().default(0),
    totalCents: bigint("total_cents", { mode: "number" }).notNull(),
    totalCostCents: bigint("total_cost_cents", { mode: "number" }).notNull().default(0),
    ageVerified: boolean("age_verified").notNull().default(false),
    soldAt: timestamp("sold_at", { withTimezone: true }).notNull(),
    receivedAt: timestamp("received_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index("idx_sales_sold_at").on(t.soldAt),
    index("idx_sales_cashier").on(t.cashierName),
    index("idx_sales_cashier_user").on(t.cashierUserId),
    index("idx_sales_kind").on(t.kind),
    index("idx_sales_sold_at_kind").on(t.soldAt, t.kind),
    index("idx_sales_register_sold").on(t.registerCode, t.soldAt),
    index("idx_sales_shift").on(t.shiftId),
    index("idx_sales_customer").on(t.customerId),
  ]
);

export const saleLines = pgTable(
  "sale_lines",
  {
    id: uuid("id").primaryKey(),
    saleId: uuid("sale_id")
      .notNull()
      .references(() => sales.id, { onDelete: "restrict" }),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "restrict" }),
    scannedBarcode: text("scanned_barcode").notNull(),
    packLabel: text("pack_label").notNull(),
    packQty: integer("pack_qty").notNull(),
    qtyPacks: integer("qty_packs").notNull(),
    weightGrams: integer("weight_grams"),
    tareGrams: integer("tare_grams"),
    baseUnitsSold: integer("base_units_sold").notNull(),
    unitPriceCents: bigint("unit_price_cents", { mode: "number" }).notNull(),
    unitCostCents: bigint("unit_cost_cents", { mode: "number" }).notNull(),
    discountCents: bigint("discount_cents", { mode: "number" }).notNull().default(0),
    taxRateBp: integer("tax_rate_bp").notNull().default(0),
    taxCents: bigint("tax_cents", { mode: "number" }).notNull().default(0),
    lineTotalCents: bigint("line_total_cents", { mode: "number" }).notNull(),
  },
  (t) => [
    index("idx_sale_lines_sale").on(t.saleId),
    index("idx_sale_lines_product").on(t.productId),
  ]
);

export const salePayments = pgTable(
  "sale_payments",
  {
    id: uuid("id").primaryKey(),
    saleId: uuid("sale_id")
      .notNull()
      .references(() => sales.id, { onDelete: "restrict" }),
    method: text("method").notNull(), // cash | card | mobile_pay | khqr | promptpay | paynow | voucher | store_credit | loyalty_points
    amountCents: bigint("amount_cents", { mode: "number" }).notNull(),
    tenderedCents: bigint("tendered_cents", { mode: "number" }),
    changeCents: bigint("change_cents", { mode: "number" }),
    externalRef: text("external_ref"),
    paymentIntentId: uuid("payment_intent_id").references(() => paymentIntents.id, {
      onDelete: "restrict",
    }),
    currencyCode: text("currency_code").notNull().default("USD"),
    foreignAmount: bigint("foreign_amount", { mode: "number" }),
    fxRateUsed: doublePrecision("fx_rate_used"),
  },
  (t) => [
    index("idx_sale_payments_sale").on(t.saleId),
    index("idx_sale_payments_sale_method").on(t.saleId, t.method),
    index("idx_sale_payments_intent").on(t.paymentIntentId),
  ]
);

export const auditLogs = pgTable(
  "audit_logs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    actor: text("actor").notNull(),
    actorUserId: uuid("actor_user_id").references(() => users.id, { onDelete: "restrict" }),
    action: text("action").notNull(), // void_line | price_override | no_sale_drawer | grn_post | csv_import | expiry_markdown
    entityType: text("entity_type").notNull(),
    entityId: text("entity_id"),
    detailsJson: jsonb("details_json"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index("idx_audit_logs_actor_action").on(t.actor, t.action),
    index("idx_audit_logs_actor_user").on(t.actorUserId),
    index("idx_audit_logs_action").on(t.action),
    index("idx_audit_logs_entity_type").on(t.entityType),
    index("idx_audit_logs_created").on(t.createdAt),
  ]
);

// ============================================================================
// 5. PRECOMPUTED ANALYTICS & ML TABLES (WRITTEN BY PYTHON ANALYTICS WORKER)
// ============================================================================

export const analyticsAbcXyz = pgTable(
  "analytics_abc_xyz",
  {
    productId: uuid("product_id")
      .primaryKey()
      .references(() => products.id, { onDelete: "cascade" }),
    revenue60dCents: bigint("revenue_60d_cents", { mode: "number" }).notNull(),
    profit60dCents: bigint("profit_60d_cents", { mode: "number" }).notNull(),
    units60d: integer("units_60d").notNull(),
    avgDailyUnits: doublePrecision("avg_daily_units").notNull(),
    demandCv: doublePrecision("demand_cv").notNull(),
    adi: doublePrecision("adi").notNull(),
    abcClass: text("abc_class").notNull(), // A | B | C
    xyzClass: text("xyz_class").notNull(), // X | Y | Z
    segment: text("segment").notNull(), // AX, AY, ..., CZ
    gmroii: doublePrecision("gmroii").notNull(),
    daysOfStock: doublePrecision("days_of_stock").notNull(),
    recommendedAction: text("recommended_action").notNull(),
    computedAt: timestamp("computed_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index("idx_abc_xyz_segment").on(t.segment)]
);

export const analyticsDemandForecasts = pgTable(
  "analytics_demand_forecasts",
  {
    productId: uuid("product_id")
      .primaryKey()
      .references(() => products.id, { onDelete: "cascade" }),
    modelUsed: text("model_used").notNull(), // AutoETS | CrostonSBA | WeekendSeasonal
    forecast7dUnits: integer("forecast_7d_units").notNull(),
    forecast14dUnits: integer("forecast_14d_units").notNull(),
    safetyStockUnits: integer("safety_stock_units").notNull(),
    reorderPointUnits: integer("reorder_point_units").notNull(),
    currentStockUnits: integer("current_stock_units").notNull(),
    suggestedOrderCases: integer("suggested_order_cases").notNull(),
    caseQty: integer("case_qty").notNull(),
    estimatedOrderCostCents: bigint("estimated_order_cost_cents", { mode: "number" }).notNull(),
    supplierName: text("supplier_name").notNull(),
    wmapePct: doublePrecision("wmape_pct").notNull(),
    urgency: text("urgency").notNull(), // critical | reorder_now | watch | healthy
    computedAt: timestamp("computed_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index("idx_forecasts_urgency").on(t.urgency)]
);

export const analyticsBasketRules = pgTable(
  "analytics_basket_rules",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    shiftBucket: text("shift_bucket").notNull().default("all"),
    antecedentProductId: uuid("antecedent_product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    consequentProductId: uuid("consequent_product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    antecedentName: text("antecedent_name").notNull(),
    consequentName: text("consequent_name").notNull(),
    coOccurrences: integer("co_occurrences").notNull(),
    support: doublePrecision("support").notNull(),
    confidence: doublePrecision("confidence").notNull(),
    lift: doublePrecision("lift").notNull(),
    computedAt: timestamp("computed_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index("idx_basket_rules_shift").on(t.shiftBucket),
    index("idx_basket_rules_shift_lift").on(t.shiftBucket, t.lift),
    index("idx_basket_rules_antecedent").on(t.antecedentProductId),
    index("idx_basket_rules_consequent").on(t.consequentProductId),
  ]
);

export const storeFootfall = pgTable("store_footfall", {
  id: uuid("id").defaultRandom().primaryKey(),
  bucketStart: timestamp("bucket_start", { withTimezone: true }).notNull().unique(),
  entries: integer("entries").notNull(),
  exits: integer("exits").notNull(),
  avgDwellSec: integer("avg_dwell_sec").notNull().default(360),
  openLanes: integer("open_lanes").notNull().default(1),
  weatherRain: boolean("weather_rain").notNull().default(false),
  source: text("source").notNull().default("door_sensor"),
});

export const hourlyStockSnapshots = pgTable(
  "hourly_stock_snapshots",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    snapshotDate: date("snapshot_date").notNull(),
    snapshotHour: integer("snapshot_hour").notNull(),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    onHandUnits: integer("on_hand_units").notNull(),
    isOos: boolean("is_oos").notNull().default(false),
    restockedAtHour: integer("restocked_at_hour"),
  },
  (t) => [
    uniqueIndex("uq_hourly_stock_snap").on(t.snapshotDate, t.snapshotHour, t.productId),
    index("idx_hourly_stock_oos").on(t.snapshotDate, t.snapshotHour, t.isOos),
    index("idx_hourly_stock_product").on(t.productId),
  ]
);

export const analyticsShiftDiagnostics = pgTable("analytics_shift_diagnostics", {
  id: text("id").primaryKey(),
  windowDays: integer("window_days").notNull().default(60),
  primaryBottleneck: text("primary_bottleneck").notNull(),
  morningSharePct: doublePrecision("morning_share_pct").notNull(),
  morningConversionPct: doublePrecision("morning_conversion_pct").notNull(),
  afternoonConversionPct: doublePrecision("afternoon_conversion_pct").notNull(),
  eveningConversionPct: doublePrecision("evening_conversion_pct").notNull(),
  morningEstLostRevenueCents: bigint("morning_est_lost_revenue_cents", {
    mode: "number",
  }).notNull(),
  shiftComparisonJson: jsonb("shift_comparison_json").notNull(),
  hourlyProfileJson: jsonb("hourly_profile_json").notNull(),
  oosRootCausesJson: jsonb("oos_root_causes_json").notNull(),
  queueSaturationJson: jsonb("queue_saturation_json").notNull(),
  driverAttributionJson: jsonb("driver_attribution_json").notNull(),
  shopperMissionsJson: jsonb("shopper_missions_json").notNull(),
  recommendationsJson: jsonb("recommendations_json").notNull(),
  computedAt: timestamp("computed_at", { withTimezone: true }).defaultNow().notNull(),
});

export const shiftExperiments = pgTable("shift_experiments", {
  id: uuid("id").defaultRandom().primaryKey(),
  name: text("name").notNull(),
  hypothesis: text("hypothesis").notNull(),
  interventionType: text("intervention_type").notNull(),
  targetShift: text("target_shift").notNull().default("morning"),
  controlShift: text("control_shift").notNull().default("afternoon"),
  preStartDate: date("pre_start_date").notNull(),
  preEndDate: date("pre_end_date").notNull(),
  postStartDate: date("post_start_date").notNull(),
  postEndDate: date("post_end_date").notNull(),
  status: text("status").notNull().default("active"),
  resultsJson: jsonb("results_json"),
  createdBy: text("created_by").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const analyticsLpAnomalies = pgTable(
  "analytics_lp_anomalies",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    cashierName: text("cashier_name").notNull(),
    totalSalesCount: integer("total_sales_count").notNull(),
    voidCount: integer("void_count").notNull(),
    refundCount: integer("refund_count").notNull(),
    noSaleDrawerCount: integer("no_sale_drawer_count").notNull(),
    voidRatePct: doublePrecision("void_rate_pct").notNull(),
    zScore: doublePrecision("z_score").notNull(),
    riskLevel: text("risk_level").notNull(), // normal | elevated | high
    computedAt: timestamp("computed_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index("idx_lp_anomalies_risk").on(t.riskLevel),
    uniqueIndex("uq_lp_anomalies_cashier").on(t.cashierName),
  ]
);

// ============================================================================
// 6. EMBEDDED AI COPILOT CONVERSATIONS & HUMAN-IN-THE-LOOP ACTION QUEUE
// ============================================================================

export const aiConversations = pgTable(
  "ai_conversations",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    title: text("title").notNull(),
    lastInteractionId: text("last_interaction_id"),
    model: text("model").notNull().default("gemini-2.5-flash"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index("idx_ai_conversations_user").on(t.userId)]
);

export const aiMessages = pgTable(
  "ai_messages",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    conversationId: uuid("conversation_id")
      .notNull()
      .references(() => aiConversations.id, { onDelete: "cascade" }),
    role: text("role").notNull(), // user | assistant
    content: text("content").notNull(),
    toolCallsJson: jsonb("tool_calls_json"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index("idx_ai_messages_conv").on(t.conversationId, t.createdAt)]
);

export const aiProposedActions = pgTable(
  "ai_proposed_actions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    conversationId: uuid("conversation_id").references(() => aiConversations.id, {
      onDelete: "set null",
    }),
    messageId: uuid("message_id").references(() => aiMessages.id, { onDelete: "set null" }),
    actionType: text("action_type").notNull(), // create_po | update_price | create_promo
    title: text("title").notNull(),
    summary: text("summary").notNull(),
    payloadJson: jsonb("payload_json").notNull(),
    previewJson: jsonb("preview_json").notNull(),
    status: text("status").notNull().default("pending"), // pending | executed | rejected
    createdBy: text("created_by").notNull(),
    executedBy: text("executed_by"),
    executionResultJson: jsonb("execution_result_json"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    executedAt: timestamp("executed_at", { withTimezone: true }),
  },
  (t) => [
    index("idx_ai_actions_conv").on(t.conversationId),
    index("idx_ai_actions_status").on(t.status),
    index("idx_ai_actions_message").on(t.messageId),
  ]
);

export const aiBriefings = pgTable("ai_briefings", {
  id: uuid("id").defaultRandom().primaryKey(),
  briefingDate: text("briefing_date").notNull().unique(),
  headline: text("headline").notNull(),
  bulletsJson: jsonb("bullets_json").notNull(),
  model: text("model").notNull(),
  generatedAt: timestamp("generated_at", { withTimezone: true }).defaultNow().notNull(),
});

export const productEmbeddings = pgTable("product_embeddings", {
  productId: uuid("product_id")
    .primaryKey()
    .references(() => products.id, { onDelete: "cascade" }),
  embeddingModel: text("embedding_model").notNull(),
  textHash: text("text_hash").notNull(),
  vectorJson: jsonb("vector_json").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

// ============================================================================
// 7. MILESTONE 1: SHELF INTEGRITY, PHANTOM STOCK & DYNAMIC FEFO MARKDOWNS
// ============================================================================

export const shelfTagQueue = pgTable(
  "shelf_tag_queue",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    barcode: text("barcode").notNull(),
    oldPriceCents: bigint("old_price_cents", { mode: "number" }).notNull(),
    newPriceCents: bigint("new_price_cents", { mode: "number" }).notNull(),
    reason: text("reason").notNull(), // cost_change | promo | clearance | manual
    status: text("status").notNull().default("pending"), // pending | printed
    printedBy: text("printed_by"),
    printedAt: timestamp("printed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index("idx_shelf_tag_status_created").on(t.status, t.createdAt),
    index("idx_shelf_tag_product").on(t.productId),
  ]
);

export const analyticsPhantomStock = pgTable(
  "analytics_phantom_stock",
  {
    productId: uuid("product_id")
      .primaryKey()
      .references(() => products.id, { onDelete: "cascade" }),
    bookStockUnits: integer("book_stock_units").notNull(),
    avgDailyUnits: doublePrecision("avg_daily_units").notNull(),
    daysSinceLastSale: doublePrecision("days_since_last_sale").notNull(),
    voidRefundScore: doublePrecision("void_refund_score").notNull().default(0),
    phantomProb: doublePrecision("phantom_prob").notNull(),
    estimatedValueAtRiskCents: bigint("estimated_value_at_risk_cents", {
      mode: "number",
    }).notNull(),
    status: text("status").notNull().default("open"), // open | verified_ok | recounted
    computedAt: timestamp("computed_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index("idx_phantom_stock_prob").on(t.phantomProb)]
);

export const analyticsDynamicMarkdowns = pgTable(
  "analytics_dynamic_markdowns",
  {
    batchId: uuid("batch_id")
      .primaryKey()
      .references(() => inventoryBatches.id, { onDelete: "cascade" }),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    daysLeft: integer("days_left").notNull(),
    qtyRemaining: integer("qty_remaining").notNull(),
    currentSellPriceCents: bigint("current_sell_price_cents", { mode: "number" }).notNull(),
    unitCostCents: bigint("unit_cost_cents", { mode: "number" }).notNull(),
    recommendedDiscountBp: integer("recommended_discount_bp").notNull(),
    recommendedPromoPriceCents: bigint("recommended_promo_price_cents", {
      mode: "number",
    }).notNull(),
    predictedClearanceUnits: integer("predicted_clearance_units").notNull(),
    expectedRecoveryCents: bigint("expected_recovery_cents", { mode: "number" }).notNull(),
    baselineNoPromoRecoveryCents: bigint("baseline_no_promo_recovery_cents", {
      mode: "number",
    }).notNull(),
    status: text("status").notNull().default("recommended"), // recommended | applied
    computedAt: timestamp("computed_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index("idx_dynamic_markdowns_status").on(t.status),
    index("idx_dynamic_markdowns_product").on(t.productId),
  ]
);

// ============================================================================
// 8. MILESTONE 2: 3-WAY DOCK VARIANCES & SUPPLIER OTIF SCORECARDS
// ============================================================================

export const grnVariances = pgTable(
  "grn_variances",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    grnId: uuid("grn_id")
      .notNull()
      .references(() => goodsReceipts.id, { onDelete: "restrict" }),
    poId: uuid("po_id").references(() => purchaseOrders.id, { onDelete: "set null" }),
    supplierId: uuid("supplier_id")
      .notNull()
      .references(() => suppliers.id, { onDelete: "restrict" }),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "restrict" }),
    varianceType: text("variance_type").notNull(), // short_delivery | over_delivery | cost_overcharge | cost_savings
    orderedQtyUnits: integer("ordered_qty_units").notNull(),
    receivedQtyUnits: integer("received_qty_units").notNull(),
    poUnitCostCents: bigint("po_unit_cost_cents", { mode: "number" }).notNull(),
    invoiceUnitCostCents: bigint("invoice_unit_cost_cents", { mode: "number" }).notNull(),
    financialImpactCents: bigint("financial_impact_cents", { mode: "number" }).notNull(),
    status: text("status").notNull().default("open"), // open | disputed | resolved_credit_note | written_off
    resolutionNote: text("resolution_note"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
  },
  (t) => [
    index("idx_grn_variances_status_created").on(t.status, t.createdAt),
    index("idx_grn_variances_supplier").on(t.supplierId),
    index("idx_grn_variances_grn").on(t.grnId),
    index("idx_grn_variances_po").on(t.poId),
    index("idx_grn_variances_product").on(t.productId),
  ]
);

export const analyticsSupplierScorecards = pgTable("analytics_supplier_scorecards", {
  supplierId: uuid("supplier_id")
    .primaryKey()
    .references(() => suppliers.id, { onDelete: "cascade" }),
  poCount90d: integer("po_count_90d").notNull(),
  grnCount90d: integer("grn_count_90d").notNull(),
  onTimeRatePct: doublePrecision("on_time_rate_pct").notNull(),
  inFullRatePct: doublePrecision("in_full_rate_pct").notNull(),
  otifRatePct: doublePrecision("otif_rate_pct").notNull(),
  costVarianceRatePct: doublePrecision("cost_variance_rate_pct").notNull(),
  avgLeadTimeDays: doublePrecision("avg_lead_time_days").notNull(),
  leadTimeStdDays: doublePrecision("lead_time_std_days").notNull(),
  totalVarianceCents: bigint("total_variance_cents", { mode: "number" }).notNull().default(0),
  grade: text("grade").notNull(), // A | B | C | D
  computedAt: timestamp("computed_at", { withTimezone: true }).defaultNow().notNull(),
});

// ============================================================================
// 9. MILESTONE 3: LOYALTY LEDGER, TARGETED COUPONS, STAFFING & FLOOR TASKS
// ============================================================================

export const loyaltyLedger = pgTable(
  "loyalty_ledger",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    customerId: uuid("customer_id")
      .notNull()
      .references(() => customers.id, { onDelete: "restrict" }),
    saleId: uuid("sale_id").references(() => sales.id, { onDelete: "set null" }),
    pointsDelta: integer("points_delta").notNull(),
    reason: text("reason").notNull(), // earn | redeem | bonus | refund_clawback
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index("idx_loyalty_ledger_customer").on(t.customerId, t.createdAt),
    index("idx_loyalty_ledger_sale").on(t.saleId),
  ]
);

export const targetedCoupons = pgTable(
  "targeted_coupons",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    code: text("code").notNull().unique(),
    customerId: uuid("customer_id").references(() => customers.id, { onDelete: "set null" }),
    rfmSegment: text("rfm_segment"),
    discountCents: bigint("discount_cents", { mode: "number" }).notNull(),
    minBasketCents: bigint("min_basket_cents", { mode: "number" }).notNull().default(0),
    validFrom: timestamp("valid_from", { withTimezone: true }).defaultNow().notNull(),
    validUntil: timestamp("valid_until", { withTimezone: true }).notNull(),
    redeemedSaleId: uuid("redeemed_sale_id").references(() => sales.id, { onDelete: "set null" }),
    redeemedAt: timestamp("redeemed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index("idx_targeted_coupons_customer").on(t.customerId),
    index("idx_targeted_coupons_rfm").on(t.rfmSegment),
    index("idx_targeted_coupons_redeemed_sale").on(t.redeemedSaleId),
  ]
);

export const shiftRosters = pgTable(
  "shift_rosters",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    planDate: date("plan_date").notNull(),
    hour: integer("hour").notNull(),
    shiftBucket: text("shift_bucket").notNull(), // morning | afternoon | evening
    predictedEntries: doublePrecision("predicted_entries").notNull(),
    predictedTransactions: doublePrecision("predicted_transactions").notNull(),
    recommendedLanes: integer("recommended_lanes").notNull(),
    assignedStaffId: uuid("assigned_staff_id").references(() => users.id, {
      onDelete: "set null",
    }),
    assignedCashierName: text("assigned_cashier_name"),
    status: text("status").notNull().default("planned"), // planned | confirmed | completed
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex("uq_shift_roster_slot").on(t.planDate, t.hour),
    index("idx_shift_rosters_staff").on(t.assignedStaffId),
  ]
);

export const storeTasks = pgTable(
  "store_tasks",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    taskDate: date("task_date").notNull(),
    shiftBucket: text("shift_bucket").notNull(), // morning | afternoon | evening
    taskType: text("task_type").notNull(), // restock | cycle_count | shelf_tag | expiry_markdown
    priority: integer("priority").notNull().default(2), // 1 = urgent, 2 = normal, 3 = low
    title: text("title").notNull(),
    aisleLocation: text("aisle_location"),
    productId: uuid("product_id").references(() => products.id, { onDelete: "cascade" }),
    targetQty: integer("target_qty"),
    status: text("status").notNull().default("pending"), // pending | completed | skipped
    completedBy: text("completed_by"),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    completionNote: text("completion_note"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index("idx_store_tasks_date_status").on(t.taskDate, t.status),
    index("idx_store_tasks_type").on(t.taskType),
    index("idx_store_tasks_product").on(t.productId),
  ]
);

// ============================================================================
// 10. WAVE 2: PROMOTION ROI ATTRIBUTION & ML PIPELINE DATA-QUALITY TELEMETRY
// ============================================================================

export const analyticsPromoRoi = pgTable(
  "analytics_promo_roi",
  {
    promotionId: uuid("promotion_id")
      .primaryKey()
      .references(() => promotions.id, { onDelete: "cascade" }),
    promotionName: text("promotion_name").notNull(),
    promoType: text("promo_type").notNull(),
    discountedUnits60d: integer("discounted_units_60d").notNull(),
    discountedRevenueCents: bigint("discounted_revenue_cents", { mode: "number" }).notNull(),
    discountGivenCents: bigint("discount_given_cents", { mode: "number" }).notNull(),
    baselineDailyUnits: doublePrecision("baseline_daily_units").notNull(),
    promoDailyUnits: doublePrecision("promo_daily_units").notNull(),
    velocityLiftPct: doublePrecision("velocity_lift_pct").notNull(),
    netMarginBp: integer("net_margin_bp").notNull(),
    estimatedProfitDeltaCents: bigint("estimated_profit_delta_cents", { mode: "number" }).notNull(),
    verdict: text("verdict").notNull(), // profit_accretive | margin_neutral | margin_dilutive | insufficient_data
    computedAt: timestamp("computed_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index("idx_promo_roi_verdict").on(t.verdict)]
);

export const analyticsPipelineRuns = pgTable(
  "analytics_pipeline_runs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull(),
    finishedAt: timestamp("finished_at", { withTimezone: true }).notNull(),
    elapsedSec: doublePrecision("elapsed_sec").notNull(),
    status: text("status").notNull(), // ok | dq_failed | error
    stagesJson: jsonb("stages_json").notNull(),
    dqPassed: boolean("dq_passed").notNull().default(true),
    dqChecksJson: jsonb("dq_checks_json").notNull(),
  },
  (t) => [index("idx_pipeline_runs_finished").on(t.finishedAt)]
);

// ============================================================================
// 11. FRESH PRODUCTION BILL-OF-MATERIALS (BAKERY, BUTCHER & DELI YIELD)
// ============================================================================

export const recipes = pgTable(
  "recipes",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    code: text("code").notNull().unique(),
    name: text("name").notNull(),
    outputProductId: uuid("output_product_id")
      .notNull()
      .references(() => products.id, { onDelete: "restrict" }),
    expectedYieldBaseUnits: integer("expected_yield_base_units").notNull(),
    shelfLifeDays: integer("shelf_life_days").notNull().default(3),
    notes: text("notes"),
    active: boolean("active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index("idx_recipes_output_product").on(t.outputProductId)]
);

export const recipeIngredients = pgTable(
  "recipe_ingredients",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    recipeId: uuid("recipe_id")
      .notNull()
      .references(() => recipes.id, { onDelete: "cascade" }),
    ingredientProductId: uuid("ingredient_product_id")
      .notNull()
      .references(() => products.id, { onDelete: "restrict" }),
    qtyBaseUnits: integer("qty_base_units").notNull(),
  },
  (t) => [
    uniqueIndex("uq_recipe_ingredient").on(t.recipeId, t.ingredientProductId),
    index("idx_recipe_ingredients_recipe").on(t.recipeId),
  ]
);

export const productionBatches = pgTable(
  "production_batches",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    recipeId: uuid("recipe_id")
      .notNull()
      .references(() => recipes.id, { onDelete: "restrict" }),
    outputProductId: uuid("output_product_id")
      .notNull()
      .references(() => products.id, { onDelete: "restrict" }),
    outputBatchId: uuid("output_batch_id").references(() => inventoryBatches.id, {
      onDelete: "set null",
    }),
    lotCode: text("lot_code").notNull(),
    batchMultiplier: integer("batch_multiplier").notNull().default(1),
    expectedOutputUnits: integer("expected_output_units").notNull(),
    actualOutputUnits: integer("actual_output_units").notNull(),
    trimWasteUnits: integer("trim_waste_units").notNull().default(0),
    yieldBp: integer("yield_bp").notNull(), // 10000 = 100.00%
    totalIngredientCostCents: bigint("total_ingredient_cost_cents", { mode: "number" }).notNull(),
    effectiveUnitCostCents: bigint("effective_unit_cost_cents", { mode: "number" }).notNull(),
    producedBy: text("produced_by").notNull(),
    notes: text("notes"),
    producedAt: timestamp("produced_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index("idx_production_batches_recipe").on(t.recipeId),
    index("idx_production_batches_produced").on(t.producedAt),
  ]
);

// ============================================================================
// 12. FLAGSHIP STORE SETTINGS, SE ASIA EMVCO PAYMENT INTENTS & PARKED BASKETS
// ============================================================================

export const storeSettings = pgTable("store_settings", {
  id: uuid("id").defaultRandom().primaryKey(),
  code: text("code").notNull().unique().default("FLAGSHIP"),
  legalName: text("legal_name").notNull().default("SupermarketOS Flagship Retail Co., Ltd."),
  storeName: text("store_name").notNull().default("SupermarketOS Flagship #01"),
  address: text("address").notNull().default("128 Monivong Blvd, Phnom Penh"),
  taxId: text("tax_id").notNull().default("VAT-KH-100294812"),
  primaryCurrency: text("primary_currency").notNull().default("USD"),
  secondaryCurrency: text("secondary_currency").default("KHR"),
  secondaryFxRate: doublePrecision("secondary_fx_rate").notNull().default(4100),
  secondaryRoundingStep: integer("secondary_rounding_step").notNull().default(100),
  cashSkimLimitCents: bigint("cash_skim_limit_cents", { mode: "number" }).notNull().default(200000),
  receiptHeader: text("receipt_header").notNull().default("Fresh Produce · Butcher · Bakery · Everyday Essentials"),
  receiptFooter: text("receipt_footer").notNull().default("Thank you for shopping at SupermarketOS Flagship!"),
  defaultQrRail: text("default_qr_rail").notNull().default("khqr"), // khqr | promptpay | paynow
  paymentProvider: text("payment_provider").notNull().default("mock_sandbox"),
  khqrAccountId: text("khqr_account_id").notNull().default("flagship_market@aba"),
  khqrMerchantId: text("khqr_merchant_id").default("MERCH-88412"),
  khqrAcquiringBank: text("khqr_acquiring_bank").notNull().default("ABA Bank"),
  khqrCity: text("khqr_city").notNull().default("Phnom Penh"),
  promptpayProxy: text("promptpay_proxy").notNull().default("0812345678"),
  paynowUen: text("paynow_uen").notNull().default("202612345K"),
  fiscalProvider: text("fiscal_provider").notNull().default("local_hash_chain"),
  storeTimezone: text("store_timezone").notNull().default("Asia/Phnom_Penh"),
  railFxRatesJson: jsonb("rail_fx_rates_json"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

export const paymentIntents = pgTable(
  "payment_intents",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    registerCode: text("register_code").notNull().default("REG-01"),
    rail: text("rail").notNull(), // khqr | promptpay | paynow | card_terminal
    provider: text("provider").notNull().default("mock_sandbox"),
    status: text("status").notNull().default("pending"), // pending | paid | expired | failed | cancelled
    amountCents: bigint("amount_cents", { mode: "number" }).notNull(),
    currencyCode: text("currency_code").notNull().default("USD"),
    displayAmount: text("display_amount").notNull(),
    billReference: text("bill_reference").notNull().unique(),
    qrPayload: text("qr_payload"),
    externalRef: text("external_ref"),
    saleId: uuid("sale_id").references(() => sales.id, { onDelete: "set null" }),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    paidAt: timestamp("paid_at", { withTimezone: true }),
    createdBy: text("created_by").notNull(),
    createdByUserId: uuid("created_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index("idx_payment_intents_status_created").on(t.status, t.createdAt),
    index("idx_payment_intents_status_expires").on(t.status, t.expiresAt),
    index("idx_payment_intents_sale").on(t.saleId),
    index("idx_payment_intents_created_by_user").on(t.createdByUserId),
  ]
);

export const supervisorOverrides = pgTable(
  "supervisor_overrides",
  {
    id: uuid("id").primaryKey(),
    actionType: text("action_type").notNull(),
    reason: text("reason").notNull(),
    registerCode: text("register_code").notNull().default("REG-01"),
    cashierUserId: uuid("cashier_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    supervisorUserId: uuid("supervisor_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    supervisorName: text("supervisor_name").notNull(),
    supervisorRole: text("supervisor_role").notNull(),
    consumedBySaleId: uuid("consumed_by_sale_id").references(() => sales.id, {
      onDelete: "set null",
    }),
    consumedAt: timestamp("consumed_at", { withTimezone: true }),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index("idx_supervisor_overrides_expires").on(t.expiresAt),
    index("idx_supervisor_overrides_consumed_sale").on(t.consumedBySaleId),
  ]
);

export const parkedBaskets = pgTable(
  "parked_baskets",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    holdCode: text("hold_code").notNull(),
    registerCode: text("register_code").notNull().default("REG-01"),
    cashierName: text("cashier_name").notNull(),
    cashierUserId: uuid("cashier_user_id").references(() => users.id, { onDelete: "restrict" }),
    customerLabel: text("customer_label"),
    customerId: uuid("customer_id").references(() => customers.id, { onDelete: "set null" }),
    couponCode: text("coupon_code"),
    linesJson: jsonb("lines_json").notNull(),
    subtotalCents: bigint("subtotal_cents", { mode: "number" }).notNull(),
    itemCount: integer("item_count").notNull(),
    note: text("note"),
    status: text("status").notNull().default("parked"), // parked | recalled | cancelled
    parkedAt: timestamp("parked_at", { withTimezone: true }).defaultNow().notNull(),
    recalledAt: timestamp("recalled_at", { withTimezone: true }),
    recalledBy: text("recalled_by"),
    recalledByUserId: uuid("recalled_by_user_id").references(() => users.id, {
      onDelete: "restrict",
    }),
  },
  (t) => [
    index("idx_parked_baskets_status_parked").on(t.status, t.parkedAt),
    index("idx_parked_baskets_register").on(t.registerCode),
  ]
);

// ============================================================================
// 13. MCP GATEWAY OAUTH 2.1 CLIENTS, PKCE CODES & ROTATING TOKENS
// ============================================================================

export const mcpOauthClients = pgTable("mcp_oauth_clients", {
  clientId: text("client_id").primaryKey(),
  clientName: text("client_name").notNull(),
  redirectUrisJson: jsonb("redirect_uris_json").$type<string[]>().notNull(),
  grantTypesJson: jsonb("grant_types_json").$type<string[]>().notNull(),
  tokenEndpointAuthMethod: text("token_endpoint_auth_method").notNull().default("none"),
  clientSecretHash: text("client_secret_hash"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const mcpOauthCodes = pgTable(
  "mcp_oauth_codes",
  {
    codeHash: text("code_hash").primaryKey(),
    clientId: text("client_id")
      .notNull()
      .references(() => mcpOauthClients.clientId, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    redirectUri: text("redirect_uri").notNull(),
    codeChallenge: text("code_challenge").notNull(),
    codeChallengeMethod: text("code_challenge_method").notNull().default("S256"),
    scopesJson: jsonb("scopes_json").$type<string[]>().notNull(),
    resource: text("resource").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    consumedAt: timestamp("consumed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index("idx_mcp_oauth_codes_expires").on(t.expiresAt)]
);

export const mcpOauthTokens = pgTable(
  "mcp_oauth_tokens",
  {
    jti: text("jti").primaryKey(),
    tokenHash: text("token_hash").notNull().unique(),
    tokenType: text("token_type").notNull(), // access | refresh
    familyId: text("family_id").notNull(),
    clientId: text("client_id")
      .notNull()
      .references(() => mcpOauthClients.clientId, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    scopesJson: jsonb("scopes_json").$type<string[]>().notNull(),
    resource: text("resource").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    rotatedAt: timestamp("rotated_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index("idx_mcp_oauth_tokens_family").on(t.familyId),
    index("idx_mcp_oauth_tokens_user").on(t.userId),
    index("idx_mcp_oauth_tokens_expires").on(t.expiresAt),
  ]
);

// ============================================================================
// 14. ACCOUNTS PAYABLE (AP) 3-WAY INVOICE MATCHING & FINANCE PAYMENT GATE
// ============================================================================

export const supplierInvoices = pgTable(
  "supplier_invoices",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    supplierId: uuid("supplier_id")
      .notNull()
      .references(() => suppliers.id, { onDelete: "restrict" }),
    poId: uuid("po_id").references(() => purchaseOrders.id, { onDelete: "set null" }),
    invoiceNumber: text("invoice_number").notNull(),
    invoiceDate: date("invoice_date").notNull(),
    dueDate: date("due_date"),
    totalBilledCents: bigint("total_billed_cents", { mode: "number" }).notNull(),
    creditNoteCents: bigint("credit_note_cents", { mode: "number" }).notNull().default(0),
    approvedPayableCents: bigint("approved_payable_cents", { mode: "number" }).notNull(),
    matchStatus: text("match_status").notNull().default("discrepancy_hold"), // pending | matched | discrepancy_hold | resolved_override
    paymentStatus: text("payment_status").notNull().default("blocked_discrepancy"), // blocked_discrepancy | pending_review | approved_for_payment | paid | disputed | rejected
    discrepancyCount: integer("discrepancy_count").notNull().default(0),
    discrepancyExposureCents: bigint("discrepancy_exposure_cents", { mode: "number" })
      .notNull()
      .default(0),
    enteredBy: text("entered_by").notNull(),
    enteredByUserId: uuid("entered_by_user_id").references(() => users.id, {
      onDelete: "restrict",
    }),
    approvedBy: text("approved_by"),
    approvedByUserId: uuid("approved_by_user_id").references(() => users.id, {
      onDelete: "restrict",
    }),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    paidBy: text("paid_by"),
    paidByUserId: uuid("paid_by_user_id").references(() => users.id, {
      onDelete: "restrict",
    }),
    paidAt: timestamp("paid_at", { withTimezone: true }),
    paymentReference: text("payment_reference"),
    notes: text("notes"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex("uq_supplier_invoices_supplier_number").on(t.supplierId, t.invoiceNumber),
    index("idx_supplier_invoices_supplier").on(t.supplierId),
    index("idx_supplier_invoices_po").on(t.poId),
    index("idx_supplier_invoices_payment_status").on(t.paymentStatus, t.createdAt),
    index("idx_supplier_invoices_match_status").on(t.matchStatus),
    index("idx_supplier_invoices_entered_by_user").on(t.enteredByUserId),
  ]
);

export const supplierInvoiceLines = pgTable(
  "supplier_invoice_lines",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    supplierInvoiceId: uuid("supplier_invoice_id")
      .notNull()
      .references(() => supplierInvoices.id, { onDelete: "cascade" }),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "restrict" }),
    poOrderedUnits: integer("po_ordered_units").notNull().default(0),
    grnReceivedUnits: integer("grn_received_units").notNull().default(0),
    priorInvoicedUnits: integer("prior_invoiced_units").notNull().default(0),
    invoicedQtyUnits: integer("invoiced_qty_units").notNull(),
    poUnitCostCents: bigint("po_unit_cost_cents", { mode: "number" }).notNull().default(0),
    invoicedUnitCostCents: bigint("invoiced_unit_cost_cents", { mode: "number" }).notNull(),
    lineTotalCents: bigint("line_total_cents", { mode: "number" }).notNull(),
    lineMatchStatus: text("line_match_status").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index("idx_supplier_invoice_lines_invoice").on(t.supplierInvoiceId),
    index("idx_supplier_invoice_lines_product").on(t.productId),
  ]
);

export const supplierInvoiceDiscrepancies = pgTable(
  "supplier_invoice_discrepancies",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    supplierInvoiceId: uuid("supplier_invoice_id")
      .notNull()
      .references(() => supplierInvoices.id, { onDelete: "cascade" }),
    supplierInvoiceLineId: uuid("supplier_invoice_line_id").references(
      () => supplierInvoiceLines.id,
      { onDelete: "cascade" }
    ),
    productId: uuid("product_id").references(() => products.id, { onDelete: "restrict" }),
    discrepancyType: text("discrepancy_type").notNull(),
    severity: text("severity").notNull(),
    status: text("status").notNull().default("open"),
    exposureCents: bigint("exposure_cents", { mode: "number" }).notNull().default(0),
    adjustmentCents: bigint("adjustment_cents", { mode: "number" }).notNull().default(0),
    creditNoteNumber: text("credit_note_number"),
    resolutionNote: text("resolution_note"),
    message: text("message").notNull().default(""),
    resolvedBy: text("resolved_by"),
    resolvedByUserId: uuid("resolved_by_user_id").references(() => users.id, {
      onDelete: "restrict",
    }),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index("idx_ap_discrepancies_invoice").on(t.supplierInvoiceId),
    index("idx_ap_discrepancies_line").on(t.supplierInvoiceLineId),
    index("idx_ap_discrepancies_product").on(t.productId),
    index("idx_ap_discrepancies_status").on(t.status, t.severity),
  ]
);

// ============================================================================
// 15. TAMPER-EVIDENT POS FISCAL HASH CHAIN JOURNAL
// ============================================================================

export const fiscalJournalEntries = pgTable(
  "fiscal_journal_entries",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    registerCode: text("register_code").notNull(),
    fiscalSeq: integer("fiscal_seq").notNull(),
    saleId: uuid("sale_id")
      .notNull()
      .unique()
      .references(() => sales.id, { onDelete: "restrict" }),
    receiptNo: text("receipt_no").notNull(),
    kind: text("kind").notNull(), // sale | refund | void
    originalSaleId: uuid("original_sale_id").references(() => sales.id, { onDelete: "restrict" }),
    subtotalCents: bigint("subtotal_cents", { mode: "number" }).notNull(),
    discountCents: bigint("discount_cents", { mode: "number" }).notNull().default(0),
    taxCents: bigint("tax_cents", { mode: "number" }).notNull().default(0),
    totalCents: bigint("total_cents", { mode: "number" }).notNull(),
    soldAt: timestamp("sold_at", { withTimezone: true }).notNull(),
    storeTaxId: text("store_tax_id").notNull(),
    prevEntryHash: text("prev_entry_hash").notNull(),
    entryHash: text("entry_hash").notNull(),
    fiscalSignature: text("fiscal_signature").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex("uq_fiscal_journal_register_seq").on(t.registerCode, t.fiscalSeq),
    index("idx_fiscal_journal_created").on(t.createdAt),
    index("idx_fiscal_journal_sold_at").on(t.soldAt),
  ]
);

// ============================================================================
// 16. STORED-VALUE GIFT CARDS, STORE CREDIT & VOUCHER LEDGER
// ============================================================================

export const storedValueAccounts = pgTable(
  "stored_value_accounts",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    codeHash: text("code_hash").notNull().unique(),
    codeLast4: text("code_last4").notNull(),
    accountType: text("account_type").notNull(), // gift_card | store_credit | paper_voucher
    status: text("status").notNull().default("active"), // active | depleted | frozen | expired
    currencyCode: text("currency_code").notNull().default("USD"),
    initialBalanceCents: bigint("initial_balance_cents", { mode: "number" }).notNull(),
    currentBalanceCents: bigint("current_balance_cents", { mode: "number" }).notNull(),
    customerId: uuid("customer_id").references(() => customers.id, { onDelete: "set null" }),
    issuedBy: text("issued_by").notNull(),
    issuedByUserId: uuid("issued_by_user_id").references(() => users.id, {
      onDelete: "restrict",
    }),
    issuedSaleId: uuid("issued_sale_id").references(() => sales.id, { onDelete: "restrict" }),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    note: text("note"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index("idx_stored_value_accounts_status").on(t.status),
    index("idx_stored_value_accounts_customer").on(t.customerId),
    index("idx_stored_value_accounts_type").on(t.accountType),
  ]
);

export const storedValueLedger = pgTable(
  "stored_value_ledger",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    accountId: uuid("account_id")
      .notNull()
      .references(() => storedValueAccounts.id, { onDelete: "cascade" }),
    entryType: text("entry_type").notNull(), // issue | reload | redeem | refund_issue | void_reversal | expire | freeze
    amountCents: bigint("amount_cents", { mode: "number" }).notNull(),
    balanceAfterCents: bigint("balance_after_cents", { mode: "number" }).notNull(),
    saleId: uuid("sale_id").references(() => sales.id, { onDelete: "restrict" }),
    actor: text("actor").notNull(),
    actorUserId: uuid("actor_user_id").references(() => users.id, { onDelete: "restrict" }),
    note: text("note"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index("idx_stored_value_ledger_account").on(t.accountId, t.createdAt),
    index("idx_stored_value_ledger_sale").on(t.saleId),
  ]
);

// ============================================================================
// 17. MULTI-LOCATION STOCK BALANCES & IN-TRANSIT TRANSFER DISCREPANCY GATE
// ============================================================================

export const inventoryLocations = pgTable("inventory_locations", {
  id: uuid("id").defaultRandom().primaryKey(),
  code: text("code").notNull().unique(),
  name: text("name").notNull(),
  locationType: text("location_type").notNull(), // sales_floor | backroom | quarantine | warehouse
  isPosSelling: boolean("is_pos_selling").notNull().default(false),
  active: boolean("active").notNull().default(true),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const locationStockBalances = pgTable(
  "location_stock_balances",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    locationId: uuid("location_id")
      .notNull()
      .references(() => inventoryLocations.id, { onDelete: "restrict" }),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    quantity: integer("quantity").notNull().default(0),
    minShelfUnits: integer("min_shelf_units").notNull().default(5),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex("uq_location_stock_balance").on(t.locationId, t.productId),
    index("idx_location_stock_balances_product").on(t.productId),
  ]
);

export const stockTransfers = pgTable(
  "stock_transfers",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    transferNumber: text("transfer_number").notNull().unique(),
    sourceLocationId: uuid("source_location_id")
      .notNull()
      .references(() => inventoryLocations.id, { onDelete: "restrict" }),
    destinationLocationId: uuid("destination_location_id")
      .notNull()
      .references(() => inventoryLocations.id, { onDelete: "restrict" }),
    status: text("status").notNull().default("draft"), // draft | dispatched | partially_received | discrepancy_hold | closed | cancelled
    discrepancyCount: integer("discrepancy_count").notNull().default(0),
    shrinkExposureCents: bigint("shrink_exposure_cents", { mode: "number" }).notNull().default(0),
    notes: text("notes"),
    createdBy: text("created_by").notNull(),
    createdByUserId: uuid("created_by_user_id").references(() => users.id, {
      onDelete: "restrict",
    }),
    dispatchedBy: text("dispatched_by"),
    dispatchedByUserId: uuid("dispatched_by_user_id").references(() => users.id, {
      onDelete: "restrict",
    }),
    dispatchedAt: timestamp("dispatched_at", { withTimezone: true }),
    receivedBy: text("received_by"),
    receivedByUserId: uuid("received_by_user_id").references(() => users.id, {
      onDelete: "restrict",
    }),
    receivedAt: timestamp("received_at", { withTimezone: true }),
    closedBy: text("closed_by"),
    closedByUserId: uuid("closed_by_user_id").references(() => users.id, {
      onDelete: "restrict",
    }),
    closedAt: timestamp("closed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index("idx_stock_transfers_status").on(t.status, t.createdAt),
    index("idx_stock_transfers_source").on(t.sourceLocationId),
    index("idx_stock_transfers_destination").on(t.destinationLocationId),
  ]
);

export const stockTransferLines = pgTable(
  "stock_transfer_lines",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    transferId: uuid("transfer_id")
      .notNull()
      .references(() => stockTransfers.id, { onDelete: "cascade" }),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "restrict" }),
    requestedUnits: integer("requested_units").notNull(),
    dispatchedUnits: integer("dispatched_units").notNull().default(0),
    receivedUnits: integer("received_units").notNull().default(0),
    damagedUnits: integer("damaged_units").notNull().default(0),
    unitCostCents: bigint("unit_cost_cents", { mode: "number" }).notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex("uq_stock_transfer_lines_transfer_product").on(t.transferId, t.productId),
    index("idx_stock_transfer_lines_transfer").on(t.transferId),
    index("idx_stock_transfer_lines_product").on(t.productId),
  ]
);

export const stockTransferDiscrepancies = pgTable(
  "stock_transfer_discrepancies",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    transferId: uuid("transfer_id")
      .notNull()
      .references(() => stockTransfers.id, { onDelete: "cascade" }),
    transferLineId: uuid("transfer_line_id").references(() => stockTransferLines.id, {
      onDelete: "cascade",
    }),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "restrict" }),
    discrepancyType: text("discrepancy_type").notNull(), // short_in_transit | over_received_in_transit | damaged_in_transit
    varianceUnits: integer("variance_units").notNull(),
    unitCostCents: bigint("unit_cost_cents", { mode: "number" }).notNull().default(0),
    exposureCents: bigint("exposure_cents", { mode: "number" }).notNull().default(0),
    status: text("status").notNull().default("open"), // open | found_and_received | written_off_transit_shrink | recounted
    message: text("message").notNull().default(""),
    resolutionNote: text("resolution_note"),
    resolvedBy: text("resolved_by"),
    resolvedByUserId: uuid("resolved_by_user_id").references(() => users.id, {
      onDelete: "restrict",
    }),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index("idx_stock_transfer_discrepancies_transfer").on(t.transferId),
    index("idx_stock_transfer_discrepancies_product").on(t.productId),
    index("idx_stock_transfer_discrepancies_status").on(t.status),
  ]
);

// ============================================================================
// 18. UI PREFERENCES, USER FEEDBACK & AI VISUAL EDITOR OVERRIDES
// ============================================================================

export const userUiPreferences = pgTable(
  "user_ui_preferences",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    prefKey: text("pref_key").notNull(),
    payloadJson: jsonb("payload_json").$type<Record<string, unknown>>().notNull().default({}),
    isLocked: boolean("is_locked").notNull().default(false),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.prefKey] })]
);

export const userFeedback = pgTable(
  "user_feedback",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    authorName: text("author_name").notNull(),
    authorRole: text("author_role").notNull(),
    title: text("title").notNull(),
    prompt: text("prompt").notNull(),
    category: text("category").notNull().default("opinion"),
    priority: text("priority").notNull().default("normal"),
    status: text("status").notNull().default("open"),
    sourceView: text("source_view"),
    departmentScope: text("department_scope"),
    viewport: text("viewport"),
    triageNote: text("triage_note"),
    triagedByUserId: uuid("triaged_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    clientMetaJson: jsonb("client_meta_json").$type<Record<string, unknown> | null>(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index("idx_user_feedback_status_created").on(t.status, t.createdAt),
    index("idx_user_feedback_user_created").on(t.userId, t.createdAt),
  ]
);

export const uiVisualOverrides = pgTable("ui_visual_overrides", {
  componentId: text("component_id").primaryKey(),
  revisionId: uuid("revision_id").notNull(),
  revisionNumber: integer("revision_number").notNull(),
  propsJson: jsonb("props_json").$type<Record<string, string | number | boolean>>().notNull(),
  updatedByUserId: uuid("updated_by_user_id").references(() => users.id, {
    onDelete: "set null",
  }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

export const uiVisualProposals = pgTable(
  "ui_visual_proposals",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    sessionId: uuid("session_id").notNull(),
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    componentId: text("component_id").notNull(),
    route: text("route").notNull(),
    scope: text("scope").notNull(),
    prompt: text("prompt").notNull(),
    annotationsJson: jsonb("annotations_json").$type<unknown[] | null>(),
    sourceProvider: text("source_provider").notNull(),
    editType: text("edit_type").notNull(),
    summary: text("summary").notNull(),
    beforePropsJson: jsonb("before_props_json").$type<Record<string, string | number | boolean> | null>(),
    afterPropsJson: jsonb("after_props_json").$type<Record<string, string | number | boolean> | null>(),
    operationsJson: jsonb("operations_json").$type<unknown[] | null>(),
    warningsJson: jsonb("warnings_json").$type<string[] | null>(),
    baseRevision: integer("base_revision").notNull(),
    status: text("status").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index("idx_ui_visual_proposals_component").on(t.componentId, t.createdAt),
    index("idx_ui_visual_proposals_session").on(t.sessionId),
  ]
);

export const uiVisualRevisions = pgTable(
  "ui_visual_revisions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    componentId: text("component_id").notNull(),
    revisionNumber: integer("revision_number").notNull(),
    proposalId: uuid("proposal_id"),
    propsJson: jsonb("props_json").$type<Record<string, string | number | boolean>>().notNull(),
    summary: text("summary").notNull(),
    isActive: boolean("is_active").notNull().default(false),
    createdByUserId: uuid("created_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex("uq_ui_visual_revisions_comp_rev").on(t.componentId, t.revisionNumber),
    index("idx_ui_visual_revisions_comp_active").on(t.componentId, t.isActive),
  ]
);

// ============================================================================
// 19. LIVE EXTERNAL POS CONNECTORS & REAL-TIME LOW-STOCK AUTO-ALERT ENGINE
// ============================================================================

export const posConnectors = pgTable(
  "pos_connectors",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    name: text("name").notNull(),
    code: text("code").notNull().unique(),
    provider: text("provider").notNull(), // generic_webhook | loyverse | square | odoo_pos | custom_rest
    status: text("status").notNull().default("active"), // active | paused | revoked
    apiKeyHash: text("api_key_hash").notNull().unique(),
    apiKeyPrefix: text("api_key_prefix").notNull(),
    locationId: uuid("location_id").references(() => inventoryLocations.id, {
      onDelete: "set null",
    }),
    lastHeartbeatAt: timestamp("last_heartbeat_at", { withTimezone: true }),
    lastSaleAt: timestamp("last_sale_at", { withTimezone: true }),
    totalEventsIngested: bigint("total_events_ingested", { mode: "number" })
      .notNull()
      .default(0),
    failedEventsCount: bigint("failed_events_count", { mode: "number" })
      .notNull()
      .default(0),
    createdBy: text("created_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index("idx_pos_connectors_status").on(t.status, t.updatedAt)]
);

export const posSyncEvents = pgTable(
  "pos_sync_events",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    connectorId: uuid("connector_id")
      .notNull()
      .references(() => posConnectors.id, { onDelete: "cascade" }),
    externalReceiptId: text("external_receipt_id").notNull(),
    eventType: text("event_type").notNull(), // sale | refund | void
    registerCode: text("register_code").notNull(),
    status: text("status").notNull(), // processed | duplicate | dead_letter | failed
    linesCount: integer("lines_count").notNull(),
    totalUnitsDelta: integer("total_units_delta").notNull(),
    lowStockAlertsTriggered: integer("low_stock_alerts_triggered").notNull().default(0),
    payloadJson: jsonb("payload_json").$type<Record<string, unknown> | null>(),
    errorMessage: text("error_message"),
    processedAt: timestamp("processed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex("uq_pos_sync_events_connector_receipt").on(
      t.connectorId,
      t.externalReceiptId
    ),
    index("idx_pos_sync_events_connector_created").on(t.connectorId, t.createdAt),
  ]
);

export const lowStockAlerts = pgTable(
  "low_stock_alerts",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    supplierId: uuid("supplier_id").references(() => suppliers.id, {
      onDelete: "set null",
    }),
    linkedPoId: uuid("linked_po_id").references(() => purchaseOrders.id, {
      onDelete: "set null",
    }),
    severity: text("severity").notNull(), // out_of_stock | critical | low
    status: text("status").notNull().default("open"), // open | acknowledged | po_created | resolved | snoozed
    currentStockUnits: integer("current_stock_units").notNull(),
    reorderPointUnits: integer("reorder_point_units").notNull(),
    suggestedOrderCases: integer("suggested_order_cases").notNull().default(1),
    estimatedOrderCostCents: bigint("estimated_order_cost_cents", { mode: "number" })
      .notNull()
      .default(0),
    triggerSource: text("trigger_source").notNull(), // pos_sale | external_pos | manual_scan | cycle_count | transfer
    triggerRef: text("trigger_ref"),
    acknowledgedBy: text("acknowledged_by"),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index("idx_low_stock_alerts_status_severity").on(t.status, t.severity, t.updatedAt),
    index("idx_low_stock_alerts_supplier").on(t.supplierId, t.status),
  ]
);

// ============================================================================
// 20. PRIVACY-FIRST PRODUCT UX TELEMETRY & FRICTION ANALYTICS
// ============================================================================

export const uxTelemetryEvents = pgTable(
  "ux_telemetry_events",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    sessionKey: text("session_key").notNull(),
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    userRole: text("user_role").notNull(),
    eventType: text("event_type").notNull(),
    featureKey: text("feature_key").notNull(),
    viewKey: text("view_key").notNull(),
    subTab: text("sub_tab"),
    targetId: text("target_id"),
    targetLabel: text("target_label"),
    durationMs: integer("duration_ms"),
    statusCode: integer("status_code"),
    errorCode: text("error_code"),
    viewportClass: text("viewport_class").notNull().default("desktop"),
    themeId: text("theme_id"),
    metadataJson: jsonb("metadata_json").$type<Record<
      string,
      string | number | boolean | null
    > | null>(),
    occurredAt: timestamp("occurred_at", { withTimezone: true }).defaultNow().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index("idx_ux_telemetry_occurred").on(t.occurredAt),
    index("idx_ux_telemetry_feature_time").on(t.featureKey, t.occurredAt),
    index("idx_ux_telemetry_event_type_time").on(t.eventType, t.occurredAt),
    index("idx_ux_telemetry_role_time").on(t.userRole, t.occurredAt),
    index("idx_ux_telemetry_user_time").on(t.userId, t.occurredAt),
  ]
);




