import { z } from "zod";
import {
  EU_ALLERGENS,
  type EuAllergenCode,
  type FeedbackCategory,
  type FeedbackPriority,
  type FeedbackStatus,
  type NetContentUnit,
  type PosConnectorProvider,
  type PosConnectorStatus,
  type PosSyncEventType,
  type StockMovementReason,
  UI_LAYOUT_KEY_RE,
  UI_LAYOUT_MAX_BYTES,
  UI_LAYOUT_MAX_ELEMENTS,
  type UnitMode,
  type UserRole,
  type UxTelemetryEventType,
  type UxViewportClass,
  VALID_FEEDBACK_CATEGORIES,
  VALID_FEEDBACK_PRIORITIES,
  VALID_FEEDBACK_STATUSES,
} from "./dtos.js";
import { UX_TELEMETRY_EVENT_TYPES, UX_VIEWPORT_CLASSES } from "./uxTelemetry.js";

export const UserRoleSchema: z.ZodType<UserRole> = z.enum([
  "owner",
  "manager",
  "stock_clerk",
  "cashier",
  "accountant",
]);

export const UnitModeSchema: z.ZodType<UnitMode> = z.enum(["each", "weight_g", "volume_ml"]);
export const NetContentUnitSchema: z.ZodType<NetContentUnit> = z.enum(["g", "ml", "ea"]);
export const EuAllergenSchema: z.ZodType<EuAllergenCode> = z.enum(
  EU_ALLERGENS.map((a) => a.code) as [EuAllergenCode, ...EuAllergenCode[]]
);

export const StockMovementReasonSchema: z.ZodType<StockMovementReason> = z.enum([
  "sale",
  "refund",
  "void",
  "grn",
  "bonus_grn",
  "spoilage",
  "damage",
  "count_adj",
  "clearance",
  "opening_stock",
  "production_in",
  "production_out",
  "trim_waste",
  "transfer_out",
  "transfer_in",
  "transfer_shrink",
]);

export const CreateProductSchema = z.object({
  sku: z.string().min(2).max(64),
  name: z.string().min(2).max(200),
  brand: z.string().min(1).max(120),
  categoryId: z.string().uuid(),
  taxRateId: z.string().uuid(),
  baseUnitLabel: z.string().min(1).max(32).default("unit"),
  unitMode: UnitModeSchema.optional().default("each"),
  pluCode: z
    .string()
    .trim()
    .regex(/^\d{4,5}$/, "PLU code must be 4 or 5 digits")
    .nullable()
    .optional(),
  defaultTareGrams: z.number().int().min(0).max(50_000).optional().default(0),
  netContentAmount: z.number().int().min(1).max(1_000_000).nullable().optional(),
  netContentUnit: NetContentUnitSchema.nullable().optional(),
  allergens: z.array(EuAllergenSchema).max(14).optional().default([]),
  ingredientsText: z.string().trim().max(1000).nullable().optional(),
  avgCostCents: z.number().int().min(0),
  minMarginBp: z.number().int().min(0).max(9500).default(1500),
  requiresAgeCheck: z.boolean().default(false),
  trackExpiry: z.boolean().default(true),
  expiryAlertDays: z.number().int().min(1).max(365).default(30),
  barcodes: z
    .array(
      z.object({
        barcode: z.string().min(4).max(32),
        packQty: z.number().int().min(1).default(1),
        packLabel: z.string().min(1).max(64).default("Single"),
        sellPriceCents: z.number().int().min(1),
        isPrimary: z.boolean().default(false),
        isOrderableCase: z.boolean().default(false),
      })
    )
    .min(1),
});

export const PosSaleUploadSchema = z.object({
  id: z.string().uuid(),
  registerCode: z.string().min(1).max(32).default("REG-01"),
  shiftId: z.string().uuid().nullable().optional(),
  receiptNo: z.string().min(3).max(64),
  kind: z.enum(["sale", "refund", "void"]).default("sale"),
  originalSaleId: z.string().uuid().nullable().optional(),
  soldAt: z.string().datetime(),
  cashierName: z.string().min(1).max(120).optional(),
  ageVerified: z.boolean().default(false),
  customerId: z.string().uuid().nullable().optional(),
  couponCode: z.string().min(3).max(40).nullable().optional(),
  priceOverrideReason: z.string().min(3).max(160).nullable().optional(),
  supervisorOverrideId: z.string().uuid().nullable().optional(),
  supervisorOverrideBy: z.string().trim().min(2).max(120).nullable().optional(),
  lines: z
    .array(
      z.object({
        id: z.string().uuid(),
        productId: z.string().uuid(),
        scannedBarcode: z.string().min(1).max(64),
        packLabel: z.string().min(1).max(64),
        packQty: z.number().int().min(1).max(100_000),
        qtyPacks: z.number().int().min(1).max(100_000),
        weightGrams: z.number().int().min(1).max(500_000).nullable().optional(),
        tareGrams: z.number().int().min(0).max(50_000).nullable().optional(),
        unitPriceCents: z.number().int().min(0).max(100_000_000),
        unitCostCents: z.number().int().min(0).max(100_000_000).optional().default(0),
        discountCents: z.number().int().min(0).max(100_000_000),
        taxRateBp: z.number().int().min(0).max(10_000),
        taxCents: z.number().int().min(0).max(100_000_000),
        lineTotalCents: z.number().int().min(0).max(100_000_000),
      })
    )
    .min(1)
    .max(500),
  payments: z
    .array(
      z.object({
        id: z.string().uuid(),
        method: z.enum([
          "cash",
          "card",
          "mobile_pay",
          "khqr",
          "promptpay",
          "paynow",
          "voucher",
          "store_credit",
          "loyalty_points",
        ]),
        amountCents: z.number().int().min(0).max(100_000_000),
        tenderedCents: z.number().int().min(0).max(100_000_000).optional(),
        changeCents: z.number().int().min(0).max(100_000_000).optional(),
        externalRef: z.string().trim().max(120).nullable().optional(),
        paymentIntentId: z.string().uuid().nullable().optional(),
        currencyCode: z.string().trim().min(3).max(3).optional(),
        foreignAmount: z.number().int().min(0).max(1_000_000_000_000).nullable().optional(),
        fxRateUsed: z.number().min(0.0001).max(1_000_000).nullable().optional(),
      })
    )
    .min(1)
    .max(20),
});

export const CreateGrnSchema = z
  .object({
    supplierId: z.string().uuid(),
    poId: z.string().uuid().optional(),
    destinationLocationId: z.string().uuid().optional(),
    blindReceipt: z.boolean().optional().default(false),
    deliveryNoteNumber: z.string().trim().max(80).optional(),
    invoiceNumber: z.string().trim().max(80).optional(),
    receivedBy: z.string().min(1).max(120).default("Store Manager"),
    notes: z.string().max(500).optional(),
    partialDelivery: z.boolean().optional().default(false),
    lines: z
      .array(
        z
          .object({
            productId: z.string().uuid(),
            caseQty: z.number().int().min(1).max(1_000_000),
            paidCases: z.number().int().min(0).max(100_000),
            freeBonusCases: z.number().int().min(0).max(100_000).default(0),
            looseUnits: z.number().int().min(0).max(100_000).optional().default(0),
            invoiceLineTotalCents: z
              .number()
              .int()
              .min(0)
              .max(1_000_000_000)
              .optional()
              .default(0),
            lotCode: z.string().max(64).optional(),
            bestBeforeDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
          })
          .refine(
            (l) => l.paidCases * l.caseQty + l.freeBonusCases * l.caseQty + l.looseUnits >= 1,
            {
              message:
                "Each GRN line must receive at least 1 paid or bonus case, or at least 1 loose unit",
            }
          )
      )
      .min(1)
      .max(500),
  })
  .refine((d) => d.blindReceipt || Boolean(d.invoiceNumber?.trim()), {
    path: ["invoiceNumber"],
    message: "Invoice number is required unless blindReceipt is true",
  });

export const LoginSchema = z.object({
  username: z.string().min(1).max(64),
  pin: z.string().min(4).max(64),
  includeToken: z.boolean().optional(),
});

export const CreatePurchaseOrderSchema = z.object({
  supplierId: z.string().uuid(),
  notes: z.string().max(500).optional(),
  status: z.enum(["draft", "approved"]).optional().default("approved"),
  lines: z
    .array(
      z.object({
        productId: z.string().uuid(),
        caseQty: z.number().int().min(1).max(1_000_000),
        orderedCases: z.number().int().min(1).max(100_000),
        unitCostCents: z.number().int().min(0).max(100_000_000),
      })
    )
    .min(1)
    .max(500),
});

export const UpdatePoStatusSchema = z.object({
  status: z.enum(["draft", "approved", "sent", "partially_received", "received", "cancelled"]),
});

export const PromotionRulesSchema = z
  .object({
    productIds: z.array(z.string().uuid()).max(200).optional(),
    categoryIds: z.array(z.string().uuid()).max(50).optional(),
    eligiblePackQty: z.number().int().min(1).max(1000).optional(),
    discountBp: z.number().int().min(1).max(10000).optional(),
    requiredQty: z.number().int().min(1).max(1000).optional(),
    bundlePriceCents: z.number().int().min(0).max(100_000_000).optional(),
    buyQty: z.number().int().min(1).max(100).optional(),
    getQty: z.number().int().min(1).max(100).optional(),
    minBasketCents: z.number().int().min(1).max(100_000_000).optional(),
    flatDiscountCents: z.number().int().min(1).max(100_000_000).optional(),
    batchId: z.string().uuid().optional(),
  })
  .strict();

export const CreatePromotionSchema = z
  .object({
    name: z.string().min(2).max(160),
    promoType: z.enum(["mix_and_match", "bogo", "tier_price", "clearance", "basket_threshold"]),
    priority: z.number().int().min(1).max(1000).default(15),
    combinable: z.boolean().default(false),
    minMarginGuardBp: z.number().int().min(0).max(9500).nullable().default(800),
    startsAt: z.string().datetime().optional(),
    endsAt: z.string().datetime().optional(),
    daypartStartHour: z.number().int().min(0).max(23).nullable().optional(),
    daypartEndHour: z.number().int().min(1).max(24).nullable().optional(),
    rulesJson: PromotionRulesSchema,
  })
  .refine(
    (d) =>
      (d.daypartStartHour == null && d.daypartEndHour == null) ||
      (d.daypartStartHour != null && d.daypartEndHour != null),
    {
      message: "Both daypartStartHour and daypartEndHour must be provided together or both omitted",
    }
  )
  .refine(
    (d) =>
      d.daypartStartHour == null ||
      d.daypartEndHour == null ||
      d.daypartStartHour !== d.daypartEndHour,
    {
      message: "daypartStartHour and daypartEndHour must differ",
    }
  )
  .refine(
    (d) => !d.startsAt || !d.endsAt || Date.parse(d.startsAt) <= Date.parse(d.endsAt),
    {
      message: "Promotion startsAt must be earlier than or equal to endsAt",
    }
  )
  .superRefine((d, ctx) => {
    const r = d.rulesJson;
    if (d.promoType === "clearance") {
      if (!r.discountBp || r.discountBp < 1 || r.discountBp > 9500) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["rulesJson", "discountBp"],
          message: "Clearance promotion requires discountBp between 1 and 9500.",
        });
      }
    } else if (d.promoType === "tier_price") {
      if (!r.requiredQty || r.requiredQty < 2) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["rulesJson", "requiredQty"],
          message: "Tier price promotion requires requiredQty >= 2.",
        });
      }
      if (!r.discountBp || r.discountBp < 1 || r.discountBp > 9500) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["rulesJson", "discountBp"],
          message: "Tier price promotion requires discountBp between 1 and 9500.",
        });
      }
    } else if (d.promoType === "mix_and_match") {
      if (!r.requiredQty || r.requiredQty < 2) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["rulesJson", "requiredQty"],
          message: "Mix-and-match promotion requires requiredQty >= 2.",
        });
      }
      if (r.bundlePriceCents === undefined || r.bundlePriceCents < 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["rulesJson", "bundlePriceCents"],
          message: "Mix-and-match promotion requires non-negative bundlePriceCents.",
        });
      }
    } else if (d.promoType === "bogo") {
      if (!r.buyQty || r.buyQty < 1 || !r.getQty || r.getQty < 1) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["rulesJson", "buyQty"],
          message: "BOGO promotion requires positive buyQty and getQty.",
        });
      }
    } else if (d.promoType === "basket_threshold") {
      if (!r.minBasketCents || r.minBasketCents < 1 || !r.flatDiscountCents || r.flatDiscountCents < 1) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["rulesJson", "minBasketCents"],
          message: "Basket threshold promotion requires positive minBasketCents and flatDiscountCents.",
        });
      }
    }
  });

export const IngestFootfallSchema = z.object({
  buckets: z
    .array(
      z.object({
        bucketStart: z.string().datetime(),
        entries: z.number().int().min(0).max(5000),
        exits: z.number().int().min(0).max(5000).optional(),
        avgDwellSec: z.number().int().min(0).max(14400).default(360),
        openLanes: z.number().int().min(1).max(32).default(1),
        weatherRain: z.boolean().default(false),
        source: z.string().max(40).default("door_sensor"),
      })
    )
    .min(1)
    .max(1000),
});

export const CreateShiftExperimentSchema = z
  .object({
    name: z.string().min(3).max(160),
    hypothesis: z.string().min(5).max(500),
    interventionType: z.enum([
      "pre_open_restock",
      "morning_daypart_promo",
      "express_lane_staffing",
      "entrance_merchandising",
      "other",
    ]),
    targetShift: z.enum(["morning", "afternoon", "evening"]).default("morning"),
    controlShift: z.enum(["morning", "afternoon", "evening"]).default("afternoon"),
    preStartDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    preEndDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    postStartDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    postEndDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  })
  .refine((d) => d.preStartDate <= d.preEndDate && d.postStartDate <= d.postEndDate, {
    message: "Pre and post date ranges must have start <= end",
  })
  .refine((d) => d.targetShift !== d.controlShift, {
    message: "targetShift and controlShift must be different shift buckets",
  });

export const AiChatRequestSchema = z.object({
  conversationId: z.string().uuid().optional(),
  message: z.string().min(1).max(2000),
});

export const ParseInvoiceSchema = z
  .object({
    fileName: z.string().min(1).max(200),
    mimeType: z.enum([
      "application/pdf",
      "text/csv",
      "text/plain",
      "image/png",
      "image/jpeg",
      "image/webp",
      "application/json",
    ]),
    base64Data: z.string().max(10_000_000).optional(),
    textContent: z.string().max(500_000).optional(),
    poId: z.string().uuid().optional(),
  })
  .refine((d) => Boolean(d.base64Data || d.textContent), {
    message: "Either base64Data or textContent is required",
  });

export const AiTriageRequestSchema = z.object({
  targetType: z.enum(["cashier_anomaly", "invoice_discrepancy", "expiry_batch"]),
  subjectId: z.string().max(120).optional(),
  metrics: z
    .record(
      z.string().min(1).max(64),
      z.union([z.string().max(160), z.number().finite(), z.boolean(), z.null()])
    )
    .refine((m) => Object.keys(m).length <= 24, {
      message: "Triage metrics cannot exceed 24 fields.",
    }),
});

export const ApplyDynamicMarkdownSchema = z.object({
  discountBp: z.number().int().min(500).max(9000),
  minMarginGuardBp: z.number().int().min(0).max(5000).nullable().optional(),
});

export const PrintShelfTagBatchSchema = z.object({
  tagIds: z.array(z.string().uuid()).min(1).max(500),
});

export const UpdateVarianceStatusSchema = z.object({
  status: z.enum(["open", "disputed", "resolved_credit_note", "written_off"]),
  resolutionNote: z.string().max(500).optional(),
});

export const CreateCustomerSchema = z.object({
  phone: z.string().trim().min(6).max(32),
  fullName: z.string().trim().min(2).max(120),
  email: z.string().email().max(160).nullable().optional(),
});

export const CreateCouponSchema = z.object({
  code: z.string().trim().min(3).max(40).optional(),
  customerId: z.string().uuid().nullable().optional(),
  rfmSegment: z.string().max(40).nullable().optional(),
  discountCents: z.number().int().min(10).max(100_000),
  minBasketCents: z.number().int().min(0).max(1_000_000).default(0),
  validDays: z.number().int().min(1).max(365).default(30),
});

export const GenerateStaffingPlanSchema = z.object({
  planDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  shiftBucket: z.enum(["morning", "afternoon", "evening"]).optional(),
});

export const UpdateStaffingPlanSchema = z.object({
  assignedStaffId: z.string().uuid().nullable().optional(),
  assignedCashierName: z.string().max(120).nullable().optional(),
  status: z.enum(["planned", "confirmed", "completed"]).optional(),
  recommendedLanes: z.number().int().min(1).max(16).optional(),
});

export const CompleteFloorTaskSchema = z.object({
  note: z.string().max(300).optional(),
  actualQty: z.number().int().min(0).max(100_000).optional(),
});

export const WEAK_CREDENTIALS = new Set([
  "0000",
  "1111",
  "2222",
  "3333",
  "4444",
  "5555",
  "6666",
  "7777",
  "8888",
  "9999",
  "1234",
  "4321",
  "000000",
  "111111",
  "123456",
  "654321",
  "password",
  "admin123",
  "supermarket",
]);

export const PRIVILEGED_ROLES = new Set<UserRole>(["owner", "manager", "accountant"]);

export function validateCredentialStrength(pin: string, role?: UserRole): string | null {
  const clean = pin.trim();
  const lower = clean.toLowerCase();
  if (WEAK_CREDENTIALS.has(lower) || /^(.)\1+$/.test(clean)) {
    return "PIN/password is too predictable. Avoid repeated digits or trivial sequences.";
  }
  if (role && PRIVILEGED_ROLES.has(role) && clean.length < 8) {
    return `Role "${role}" requires a PIN or password of at least 8 characters.`;
  }
  if (clean.length < 4 || clean.length > 64) {
    return "PIN or password must be 4 to 64 characters.";
  }
  return null;
}

export const CreateUserSchema = z
  .object({
    username: z
      .string()
      .trim()
      .min(3)
      .max(40)
      .regex(/^[a-z0-9._-]+$/i, "Username may only contain letters, digits, dots, underscores, and hyphens"),
    fullName: z.string().trim().min(2).max(120),
    role: UserRoleSchema,
    pin: z.string().trim().min(4).max(64),
  })
  .superRefine((d, ctx) => {
    const err = validateCredentialStrength(d.pin, d.role);
    if (err) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["pin"], message: err });
    }
  });

export const UpdateUserSchema = z
  .object({
    fullName: z.string().trim().min(2).max(120).optional(),
    role: UserRoleSchema.optional(),
    active: z.boolean().optional(),
    pin: z.string().trim().min(4).max(64).optional(),
  })
  .superRefine((d, ctx) => {
    if (d.pin !== undefined) {
      const err = validateCredentialStrength(d.pin, d.role);
      if (err) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["pin"], message: err });
      }
    }
  });

export const ChangePinSchema = z
  .object({
    currentPin: z.string().trim().min(4).max(64),
    newPin: z.string().trim().min(4).max(64),
  })
  .superRefine((d, ctx) => {
    const err = validateCredentialStrength(d.newPin);
    if (err) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["newPin"], message: err });
    }
  });

export const RecallProductSchema = z
  .object({
    recalled: z.boolean(),
    reason: z.string().trim().max(240).nullable().optional(),
  })
  .superRefine((d, ctx) => {
    if (d.recalled && (!d.reason || d.reason.trim().length < 4)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["reason"],
        message: "Recall reason (min 4 characters) is required when activating a food-safety recall.",
      });
    }
  });

export const CreateRecipeSchema = z.object({
  code: z
    .string()
    .trim()
    .min(2)
    .max(40)
    .regex(/^[A-Z0-9_-]+$/i, "Recipe code must be alphanumeric with - or _"),
  name: z.string().trim().min(2).max(160),
  outputProductId: z.string().uuid(),
  expectedYieldBaseUnits: z.number().int().min(1).max(1_000_000),
  shelfLifeDays: z.number().int().min(1).max(365).default(3),
  notes: z.string().trim().max(500).optional(),
  ingredients: z
    .array(
      z.object({
        ingredientProductId: z.string().uuid(),
        qtyBaseUnits: z.number().int().min(1).max(1_000_000),
      })
    )
    .min(1)
    .max(40),
});

export const LogProductionBatchSchema = z.object({
  recipeId: z.string().uuid(),
  batchMultiplier: z.number().int().min(1).max(100).default(1),
  actualOutputUnits: z.number().int().min(1).max(10_000_000),
  trimWasteUnits: z.number().int().min(0).max(10_000_000).default(0),
  lotCode: z.string().trim().min(2).max(64).optional(),
  notes: z.string().trim().max(500).optional(),
});

export function isValidIanaTimezone(tz: string): boolean {
  try {
    Intl.DateTimeFormat(undefined, { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export const UpdateStoreSettingsSchema = z.object({
  legalName: z.string().trim().min(2).max(160).optional(),
  storeName: z.string().trim().min(2).max(120).optional(),
  address: z.string().trim().min(2).max(240).optional(),
  taxId: z.string().trim().min(2).max(64).optional(),
  primaryCurrency: z.enum(["USD", "EUR", "THB", "SGD"]).optional(),
  secondaryCurrency: z.enum(["KHR", "USD", "THB", "EUR"]).nullable().optional(),
  secondaryFxRate: z.number().min(0.0001).max(1_000_000).optional(),
  secondaryRoundingStep: z.number().int().min(1).max(100_000).optional(),
  cashSkimLimitCents: z.number().int().min(1000).max(100_000_000).optional(),
  receiptHeader: z.string().trim().max(240).optional(),
  receiptFooter: z.string().trim().max(240).optional(),
  defaultQrRail: z.enum(["khqr", "promptpay", "paynow"]).optional(),
  paymentProvider: z
    .enum(["mock_sandbox", "bakong_khqr", "promptpay_gateway", "paynow_gateway", "stripe_terminal"])
    .optional(),
  khqrAccountId: z.string().trim().min(3).max(64).optional(),
  khqrMerchantId: z.string().trim().max(64).nullable().optional(),
  khqrAcquiringBank: z.string().trim().min(2).max(64).optional(),
  khqrCity: z.string().trim().min(2).max(40).optional(),
  promptpayProxy: z.string().trim().min(8).max(32).optional(),
  paynowUen: z.string().trim().min(5).max(32).optional(),
  fiscalProvider: z.enum(["local_hash_chain", "fiskaly_tse"]).optional(),
  storeTimezone: z
    .string()
    .trim()
    .min(3)
    .max(64)
    .refine(isValidIanaTimezone, { message: "Invalid IANA timezone identifier." })
    .optional(),
  railFxRatesJson: z
    .object({
      USD: z.number().min(0.0001).max(1_000_000),
      KHR: z.number().min(0.0001).max(1_000_000),
      THB: z.number().min(0.0001).max(1_000_000),
      SGD: z.number().min(0.0001).max(1_000_000),
      EUR: z.number().min(0.0001).max(1_000_000),
    })
    .partial()
    .strict()
    .nullable()
    .optional(),
});

export const CreatePaymentIntentSchema = z.object({
  registerCode: z.string().trim().min(1).max(32).default("REG-01"),
  rail: z.enum(["khqr", "promptpay", "paynow", "card_terminal"]),
  amountCents: z.number().int().min(1).max(100_000_000),
  currencyCode: z.enum(["USD", "KHR", "THB", "SGD", "EUR"]).optional(),
  billReference: z.string().trim().min(3).max(25).optional(),
  ttlSeconds: z.number().int().min(30).max(900).default(300),
});

export const PaymentWebhookSchema = z.object({
  billReference: z.string().trim().min(3).max(64),
  externalRef: z.string().trim().min(3).max(120),
  status: z.enum(["paid", "failed", "expired"]),
  amountCents: z.number().int().min(1).max(100_000_000),
});

export const ParkedBasketLineSchema = z
  .object({
    lineKey: z.string().max(128).optional(),
    productId: z.string().uuid().optional(),
    categoryId: z.string().uuid().optional(),
    sku: z.string().max(64).optional(),
    name: z.string().max(200).optional(),
    scannedBarcode: z.string().max(64).optional(),
    packLabel: z.string().max(64).optional(),
    packQty: z.number().int().min(1).max(100_000).optional(),
    qtyPacks: z.number().int().min(1).max(100_000).optional(),
    unitMode: UnitModeSchema.optional(),
    weightGrams: z.number().int().min(1).max(500_000).nullable().optional(),
    tareGrams: z.number().int().min(0).max(50_000).nullable().optional(),
    embeddedPriceCents: z.number().int().min(0).max(100_000_000).nullable().optional(),
    unitPriceCents: z.number().int().min(0).max(100_000_000).optional(),
    unitCostCents: z.number().int().min(0).max(100_000_000).optional(),
    taxRateBp: z.number().int().min(0).max(10_000).optional(),
    taxInclusive: z.boolean().optional(),
    requiresAgeCheck: z.boolean().optional(),
  })
  .strict();

export const ParkBasketSchema = z.object({
  registerCode: z.string().trim().min(1).max(32).default("REG-01"),
  customerLabel: z.string().trim().max(120).nullable().optional(),
  customerId: z.string().uuid().nullable().optional(),
  couponCode: z.string().trim().max(40).nullable().optional(),
  note: z.string().trim().max(240).nullable().optional(),
  lines: z
    .array(ParkedBasketLineSchema)
    .min(1)
    .max(200)
    .refine((lines) => JSON.stringify(lines).length <= 65_536, {
      message: "Parked basket payload exceeds 64 KiB limit.",
    }),
  subtotalCents: z.number().int().min(0).max(100_000_000),
});

export const VerifySupervisorOverrideSchema = z.object({
  username: z.string().trim().min(2).max(64),
  pin: z.string().trim().min(4).max(64),
  actionType: z.enum([
    "line_void",
    "basket_void",
    "price_override",
    "manual_discount",
    "no_sale_drawer",
    "cash_drop",
    "recall_override",
    "stored_value_issue",
  ]),
  reason: z.string().trim().min(3).max(200),
  registerCode: z.string().trim().min(1).max(32).default("REG-01"),
  metadata: z
    .record(
      z.string().min(1).max(64),
      z.union([z.string().max(240), z.number().finite(), z.boolean(), z.null()])
    )
    .refine((m) => Object.keys(m).length <= 16, {
      message: "Supervisor override metadata cannot exceed 16 fields.",
    })
    .optional(),
});

export const CreateSupplierInvoiceSchema = z.object({
  supplierId: z.string().uuid(),
  poId: z.string().uuid().nullable().optional(),
  invoiceNumber: z.string().trim().min(1).max(80),
  invoiceDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "invoiceDate must be YYYY-MM-DD")
    .optional()
    .default(() => new Date().toISOString().slice(0, 10)),
  dueDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "dueDate must be YYYY-MM-DD")
    .nullable()
    .optional(),
  notes: z.string().trim().max(500).nullable().optional(),
  lines: z
    .array(
      z.object({
        productId: z.string().uuid(),
        invoicedQtyUnits: z.number().int().min(1).max(10_000_000),
        invoicedUnitCostCents: z.number().int().min(0).max(1_000_000_000),
        lineTotalCents: z.number().int().min(0).max(1_000_000_000).optional(),
      })
    )
    .min(1)
    .max(500),
});

export const ApDiscrepancyResolutionActionSchema = z.enum([
  "disputed",
  "credit_note_applied",
  "short_pay_approved",
  "overridden",
  "written_off",
]);

export const ResolveApDiscrepancySchema = z
  .object({
    status: ApDiscrepancyResolutionActionSchema,
    creditNoteNumber: z.string().trim().max(80).optional(),
    adjustmentCents: z.number().int().min(0).max(1_000_000_000).optional(),
    resolutionNote: z.string().trim().max(500).optional(),
  })
  .superRefine((d, ctx) => {
    if (d.status === "overridden" && (d.resolutionNote?.trim().length ?? 0) < 8) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["resolutionNote"],
        message: "Authorize Override requires a resolutionNote of at least 8 characters.",
      });
    }
    if (d.status === "credit_note_applied" && (d.creditNoteNumber?.trim().length ?? 0) < 2) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["creditNoteNumber"],
        message: "Credit note resolution requires a creditNoteNumber of at least 2 characters.",
      });
    }
    if (d.status === "short_pay_approved" && (d.resolutionNote?.trim().length ?? 0) < 3) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["resolutionNote"],
        message: "Short-pay approval requires a resolutionNote of at least 3 characters.",
      });
    }
    if (
      (d.status === "short_pay_approved" || d.status === "credit_note_applied") &&
      d.adjustmentCents !== undefined &&
      d.adjustmentCents < 1
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["adjustmentCents"],
        message: "adjustmentCents must be at least 1 cent for short-pay or credit note resolution.",
      });
    }
  });

export const ApproveApPaymentSchema = z.object({
  note: z.string().trim().max(500).optional(),
});

export const MarkApInvoicePaidSchema = z.object({
  paymentReference: z.string().trim().min(2).max(120),
  note: z.string().trim().max(500).optional(),
});

export const RejectApInvoiceSchema = z.object({
  reason: z.string().trim().max(500).optional(),
});

export const IssueStoredValueSchema = z.object({
  accountType: z.enum(["gift_card", "store_credit", "paper_voucher"]).default("gift_card"),
  initialBalanceCents: z.number().int().min(1).max(50_000_000),
  currencyCode: z.enum(["USD", "KHR", "THB", "SGD", "EUR"]).optional().default("USD"),
  customerId: z.string().uuid().nullable().optional(),
  issuedSaleId: z.string().uuid().nullable().optional(),
  supervisorOverrideId: z.string().uuid().nullable().optional(),
  expiresAt: z.string().datetime().nullable().optional(),
  validDays: z.number().int().min(1).max(3650).optional(),
  note: z.string().trim().max(300).nullable().optional(),
});

export const ReloadStoredValueSchema = z.object({
  amountCents: z.number().int().min(1).max(50_000_000),
  note: z.string().trim().max(300).optional(),
});

export const UpdateStoredValueStatusSchema = z.object({
  status: z.enum(["active", "frozen", "expired"]),
  note: z.string().trim().max(300).optional(),
});

export const LookupStoredValueSchema = z.object({
  code: z.string().trim().min(4).max(80),
});

export const CreateInventoryLocationSchema = z.object({
  code: z
    .string()
    .trim()
    .min(2)
    .max(40)
    .regex(/^[A-Z0-9_-]+$/i, "Location code must be alphanumeric with - or _"),
  name: z.string().trim().min(2).max(120),
  locationType: z.enum(["sales_floor", "backroom", "quarantine", "warehouse"]).default("backroom"),
  isPosSelling: z.boolean().optional().default(false),
});

export const CreateStockTransferSchema = z
  .object({
    sourceLocationId: z.string().uuid(),
    destinationLocationId: z.string().uuid(),
    notes: z.string().trim().max(500).optional(),
    lines: z
      .array(
        z.object({
          productId: z.string().uuid(),
          requestedUnits: z.number().int().min(1).max(10_000_000),
        })
      )
      .min(1)
      .max(200),
  })
  .refine((d) => d.sourceLocationId !== d.destinationLocationId, {
    path: ["destinationLocationId"],
    message: "Source and destination locations must be different.",
  })
  .refine((d) => new Set(d.lines.map((l) => l.productId)).size === d.lines.length, {
    path: ["lines"],
    message: "Transfer lines must reference each productId at most once.",
  });

export const ReceiveStockTransferSchema = z
  .object({
    notes: z.string().trim().max(500).optional(),
    lines: z
      .array(
        z.object({
          productId: z.string().uuid(),
          receivedUnits: z.number().int().min(0).max(10_000_000),
          damagedUnits: z.number().int().min(0).max(10_000_000).optional().default(0),
        })
      )
      .min(1)
      .max(200),
  })
  .refine((d) => new Set(d.lines.map((l) => l.productId)).size === d.lines.length, {
    path: ["lines"],
    message: "Receive lines must reference each productId at most once.",
  });

export const ResolveTransferDiscrepancySchema = z.object({
  action: z.enum(["found_and_received", "written_off_transit_shrink", "recounted"]),
  recountedUnits: z.number().int().min(0).max(10_000_000).optional(),
  resolutionNote: z.string().trim().min(5).max(500),
});

// ============================================================================
// UI PREFERENCES, USER FEEDBACK & AI VISUAL EDITOR SCHEMAS
// ============================================================================

function utf8ByteLength(value: unknown): number {
  return new TextEncoder().encode(JSON.stringify(value) ?? "").length;
}

export const UiLayoutKeySchema = z
  .string()
  .regex(UI_LAYOUT_KEY_RE, "Layout key must match /^[a-z0-9_-]{1,64}$/i.");

export const SaveUiLayoutSchema = z
  .object({
    elements: z
      .array(z.record(z.string().max(128), z.unknown()))
      .max(UI_LAYOUT_MAX_ELEMENTS, `elements exceeds ${UI_LAYOUT_MAX_ELEMENTS} entries`)
      .optional(),
    preferences: z.record(z.string().max(128), z.unknown()).optional(),
    is_locked: z.boolean().optional().default(false),
  })
  .refine((val) => val.elements !== undefined || val.preferences !== undefined, {
    message: "Provide either elements (array) or preferences (object).",
  })
  .refine(
    (val) =>
      utf8ByteLength(val.elements ?? val.preferences ?? {}) <= UI_LAYOUT_MAX_BYTES,
    {
      message: `UI layout payload exceeds ${UI_LAYOUT_MAX_BYTES} bytes (64 KiB) limit.`,
    }
  );

export const FeedbackCategorySchema: z.ZodType<FeedbackCategory> = z.enum(
  VALID_FEEDBACK_CATEGORIES as unknown as [FeedbackCategory, ...FeedbackCategory[]]
);

export const FeedbackPrioritySchema: z.ZodType<FeedbackPriority> = z.enum(
  VALID_FEEDBACK_PRIORITIES as unknown as [FeedbackPriority, ...FeedbackPriority[]]
);

export const FeedbackStatusSchema: z.ZodType<FeedbackStatus> = z.enum(
  VALID_FEEDBACK_STATUSES as unknown as [FeedbackStatus, ...FeedbackStatus[]]
);

export const CreateFeedbackSchema = z
  .object({
    mode: z.enum(["opinion", "kanban"]).optional(),
    title: z.string().max(200).nullable().optional(),
    prompt: z.string().max(10_000).optional(),
    full_prompt: z.string().max(10_000).optional(),
    category: FeedbackCategorySchema.optional().default("opinion"),
    priority: FeedbackPrioritySchema.optional().default("normal"),
    source_view: z.string().max(256).nullable().optional(),
    source_route: z.string().max(256).nullable().optional(),
    source_url: z.string().max(512).nullable().optional(),
    department_scope: z.string().max(120).nullable().optional(),
    viewport: z.string().max(64).nullable().optional(),
    client_meta: z.record(z.string().max(64), z.unknown()).nullable().optional(),
    client_meta_json: z.record(z.string().max(64), z.unknown()).nullable().optional(),
  })
  .refine(
    (val) => {
      const raw = val.full_prompt !== undefined ? val.full_prompt : val.prompt;
      return typeof raw === "string" && raw.trim().length > 0;
    },
    {
      path: ["prompt"],
      message: "prompt (or full_prompt) is required.",
    }
  );

export const UpdateFeedbackSchema = z
  .object({
    title: z.string().trim().min(1).max(120).optional(),
    status: FeedbackStatusSchema.optional(),
    priority: FeedbackPrioritySchema.optional(),
    category: FeedbackCategorySchema.optional(),
    triage_note: z.string().max(1_000).nullable().optional(),
    department_scope: z.string().max(120).nullable().optional(),
  })
  .refine(
    (val) =>
      val.title !== undefined ||
      val.status !== undefined ||
      val.priority !== undefined ||
      val.category !== undefined ||
      val.triage_note !== undefined ||
      val.department_scope !== undefined,
    {
      message: "At least one feedback field must be provided.",
    }
  );

export const VisualEditScopeSchema = z.enum(["instance", "component", "page"]);
export const ProposalGenerationModeSchema = z.enum(["auto", "local", "gemini", "model_router"]);

export const VisualEditProposeSchema = z.object({
  componentId: z.string().trim().min(1).max(120),
  route: z.string().trim().max(200).optional().default("/overview"),
  scope: VisualEditScopeSchema.optional().default("component"),
  prompt: z.string().trim().min(1).max(2_000),
  annotations: z.array(z.unknown()).max(24).optional(),
  mode: ProposalGenerationModeSchema.optional().default("auto"),
});

export const VisualEditRefineSchema = z.object({
  prompt: z.string().trim().min(1).max(2_000),
  annotations: z.array(z.unknown()).max(24).optional(),
  mode: ProposalGenerationModeSchema.optional().default("auto"),
});

export const VisualEditApplySchema = z.object({
  baseRevision: z.number().int().min(0).optional(),
});

export const PosConnectorProviderSchema: z.ZodType<PosConnectorProvider> = z.enum([
  "generic_webhook",
  "loyverse",
  "square",
  "odoo_pos",
  "custom_rest",
]);

export const PosConnectorStatusSchema: z.ZodType<PosConnectorStatus> = z.enum([
  "active",
  "paused",
  "revoked",
]);

export const PosSyncEventTypeSchema: z.ZodType<PosSyncEventType> = z.enum([
  "sale",
  "refund",
  "void",
]);

export const CreatePosConnectorSchema = z.object({
  name: z.string().trim().min(2).max(100),
  code: z
    .string()
    .trim()
    .min(2)
    .max(40)
    .regex(
      /^[A-Za-z0-9_-]+$/,
      "Connector code must contain only letters, numbers, hyphens, or underscores."
    ),
  provider: PosConnectorProviderSchema.optional().default("generic_webhook"),
  locationId: z.string().uuid().nullable().optional(),
});

export const UpdatePosConnectorStatusSchema = z.object({
  status: PosConnectorStatusSchema,
});

export const ExternalPosSaleLineSchema = z
  .object({
    barcode: z.string().trim().min(1).max(64).optional(),
    sku: z.string().trim().min(1).max(64).optional(),
    qty: z.number().int().min(1).max(100_000),
    unitPriceCents: z.number().int().min(0).max(100_000_000).optional(),
  })
  .refine((l) => Boolean(l.barcode || l.sku), {
    message: "Each line must include either barcode or sku.",
  });

export const ExternalPosSaleEventSchema = z.object({
  externalReceiptId: z.string().trim().min(1).max(120),
  eventType: PosSyncEventTypeSchema.optional().default("sale"),
  registerCode: z.string().trim().min(1).max(40).optional().default("EXT-01"),
  soldAt: z.string().datetime({ offset: true }).optional(),
  cashierName: z.string().trim().min(1).max(120).optional(),
  lines: z.array(ExternalPosSaleLineSchema).min(1).max(250),
});

export const ExternalPosBatchSchema = z.object({
  events: z.array(ExternalPosSaleEventSchema).min(1).max(100),
});

export const SimulatePosConnectorSaleSchema = z
  .object({
    productId: z.string().uuid().optional(),
    barcode: z.string().trim().min(1).max(64).optional(),
    sku: z.string().trim().min(1).max(64).optional(),
    qty: z.number().int().min(1).max(10_000).optional().default(1),
    eventType: PosSyncEventTypeSchema.optional().default("sale"),
    registerCode: z.string().trim().min(1).max(40).optional(),
  })
  .refine((v) => Boolean(v.productId || v.barcode || v.sku), {
    message: "Provide productId, barcode, or sku for test event simulation.",
  });

export const UpdateReorderThresholdSchema = z.object({
  reorderPointUnits: z.number().int().min(0).max(1_000_000),
  targetStockUnits: z.number().int().min(1).max(5_000_000).nullable().optional(),
});

export const UpdateLowStockAlertSchema = z.object({
  status: z.enum(["acknowledged", "snoozed", "resolved"]),
  note: z.string().trim().max(500).optional(),
});

export const BulkCreatePoFromAlertsSchema = z.object({
  alertIds: z.array(z.string().uuid()).min(1).max(200),
  notes: z.string().trim().max(500).optional(),
});

export const UxTelemetryEventTypeSchema: z.ZodType<UxTelemetryEventType> = z.enum(
  UX_TELEMETRY_EVENT_TYPES
);

export const UxViewportClassSchema: z.ZodType<UxViewportClass> = z.enum(UX_VIEWPORT_CLASSES);

export const UxTelemetryEventInputSchema = z.object({
  sessionKey: z.string().trim().min(8).max(80),
  eventType: UxTelemetryEventTypeSchema,
  featureKey: z
    .string()
    .trim()
    .min(1)
    .max(80)
    .regex(/^[a-z0-9:_-]+$/i, "featureKey may contain only letters, digits, colons, underscores, or hyphens."),
  viewKey: z
    .string()
    .trim()
    .min(1)
    .max(60)
    .regex(/^[a-z0-9_-]+$/i, "viewKey may contain only letters, digits, underscores, or hyphens."),
  subTab: z.string().trim().min(1).max(60).nullable().optional(),
  targetId: z.string().trim().max(160).nullable().optional(),
  targetLabel: z.string().trim().max(160).nullable().optional(),
  durationMs: z.number().int().min(0).max(3_600_000).nullable().optional(),
  statusCode: z.number().int().min(100).max(599).nullable().optional(),
  errorCode: z.string().trim().max(80).nullable().optional(),
  viewportClass: UxViewportClassSchema.optional().default("desktop"),
  themeId: z.string().trim().max(64).nullable().optional(),
  metadata: z.record(z.string(), z.unknown()).nullable().optional(),
  occurredAt: z.string().datetime({ offset: true }).optional(),
});

export const IngestUxTelemetryBatchSchema = z.object({
  events: z.array(UxTelemetryEventInputSchema).min(1).max(50),
});

export const UxTelemetryQuerySchema = z.object({
  days: z.coerce.number().int().min(1).max(90).optional().default(30),
  role: z
    .enum(["all", "owner", "manager", "cashier", "stock_clerk", "accountant"])
    .optional()
    .default("all"),
});

export const PurgeUxTelemetrySchema = z.object({
  olderThanDays: z.coerce.number().int().min(0).max(365).optional().default(90),
});



