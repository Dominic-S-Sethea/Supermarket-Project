import type { UserRole } from "@supermarket/shared";
import { z } from "zod";
import type { McpScope } from "../auth/oauth.js";
import type { McpConfig } from "../config.js";

export interface McpToolSpec {
  name: string;
  title: string;
  description: string;
  inputSchema: Record<string, z.ZodTypeAny>;
  requiredScope: McpScope;
  allowedRoles: readonly UserRole[];
  featureFlag?: "lp" | "proposal";
  annotations: {
    readOnlyHint: boolean;
    destructiveHint: boolean;
    idempotentHint: boolean;
    openWorldHint: boolean;
  };
}

export const SUPERMARKET_MCP_TOOLS: readonly McpToolSpec[] = [
  {
    name: "get_store_kpis",
    title: "Store Executive KPIs",
    description:
      "Get store-wide executive KPIs (net sales, gross sales, gross profit, margin %, average transaction value, shrinkage, and live inventory capital) for the last N days.",
    inputSchema: {
      days: z
        .number()
        .int()
        .min(7)
        .max(90)
        .optional()
        .describe("Lookback window in days (7 to 90). Default 30."),
    },
    requiredScope: "kpis:read",
    allowedRoles: ["accountant", "manager", "owner"],
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  {
    name: "get_department_profitability",
    title: "Department Profitability",
    description:
      "Get 60-day department profitability, actual vs target gross margin, live shelf stock value, GMROII, and annual turns.",
    inputSchema: {},
    requiredScope: "kpis:read",
    allowedRoles: ["accountant", "manager", "owner"],
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  {
    name: "search_catalog",
    title: "Search Packaged-Goods Catalog",
    description:
      "Search the 3,120+ SKU supermarket catalog by name, brand, SKU, or barcode, returning live stock, retail price, and ABC-XYZ segment.",
    inputSchema: {
      query: z.string().trim().min(1).max(120).describe("Product name, brand, SKU, or barcode."),
      limit: z.number().int().min(1).max(25).optional().describe("Max rows to return (default 10, max 25)."),
    },
    requiredScope: "catalog:read",
    allowedRoles: ["cashier", "stock_clerk", "accountant", "manager", "owner"],
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  {
    name: "get_reorder_alerts",
    title: "Replenishment Reorder Alerts",
    description: "Get urgent replenishment demand forecasts and supplier-grouped reorder case quantities.",
    inputSchema: {
      urgency: z
        .enum(["critical", "reorder_now", "watch", "healthy"])
        .optional()
        .describe("Optional urgency filter."),
      limit: z.number().int().min(1).max(30).optional().describe("Max SKUs to return (default 15)."),
    },
    requiredScope: "ops:read",
    allowedRoles: ["stock_clerk", "accountant", "manager", "owner"],
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  {
    name: "get_expiry_risks",
    title: "FEFO Expiry Risks",
    description:
      "Get FEFO near-expiry packaged batches within N days, ranked by earliest Best-Before date.",
    inputSchema: {
      days: z.number().int().min(7).max(180).optional().describe("Expiry horizon in days (default 30)."),
      limit: z.number().int().min(1).max(30).optional().describe("Max batches to return (default 15)."),
    },
    requiredScope: "ops:read",
    allowedRoles: ["stock_clerk", "accountant", "manager", "owner"],
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  {
    name: "get_margin_alerts",
    title: "Margin Erosion Alerts",
    description:
      "Get unresolved vendor margin-erosion alerts caused by distributor cost hikes below category floor.",
    inputSchema: {},
    requiredScope: "kpis:read",
    allowedRoles: ["accountant", "manager", "owner"],
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  {
    name: "get_basket_associations",
    title: "Market Basket Associations",
    description:
      "Get top high-lift Market Basket co-purchase pairs for merchandising, end-caps, and bundle promotions.",
    inputSchema: {
      limit: z.number().int().min(1).max(20).optional().describe("Max rules to return (default 10)."),
      shiftBucket: z
        .enum(["all", "morning"])
        .optional()
        .describe("Optional shift slice: 'morning' (08:00-11:59) or 'all'."),
    },
    requiredScope: "kpis:read",
    allowedRoles: ["accountant", "manager", "owner"],
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  {
    name: "diagnose_shift_performance",
    title: "Shift Conversion & Funnel Diagnostics",
    description:
      "Diagnose morning vs afternoon/evening performance using funnel decomposition, 08:00 Class-A stockout losses, queue saturation, causal drivers, shopper missions, and DiD experiments.",
    inputSchema: {},
    requiredScope: "kpis:read",
    allowedRoles: ["accountant", "manager", "owner"],
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  {
    name: "get_supplier_scorecards",
    title: "Supplier OTIF Scorecards",
    description:
      "Get 90-day Supplier OTIF scorecards (on-time, in-full, lead-time variability, A-D grade) and open 3-way PO/GRN/invoice dock variance exposure.",
    inputSchema: {},
    requiredScope: "ops:read",
    allowedRoles: ["accountant", "manager", "owner"],
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  {
    name: "get_phantom_stock_alerts",
    title: "Phantom Stock Ghost Alerts",
    description:
      "Get open Poisson phantom-stock (silent zero-sales ghost inventory) alerts ranked by probability.",
    inputSchema: {
      limit: z.number().int().min(1).max(25).optional().describe("Max SKUs to return (default 10, max 25)."),
    },
    requiredScope: "ops:read",
    allowedRoles: ["stock_clerk", "accountant", "manager", "owner"],
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  {
    name: "get_dynamic_markdowns",
    title: "FEFO Dynamic Markdown Recommendations",
    description:
      "Get elasticity-optimized FEFO dynamic markdown recommendations for near-expiry batches with incremental cash recovery estimates.",
    inputSchema: {
      limit: z.number().int().min(1).max(25).optional().describe("Max batches to return (default 10, max 25)."),
    },
    requiredScope: "ops:read",
    allowedRoles: ["manager", "owner"],
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  {
    name: "get_floor_tasks",
    title: "Store Floor Task Checklist",
    description:
      "Get today's pending store floor task checklist (pre-open restocks, blind cycle counts, 07:30 shelf tags, expiry markdowns) ranked by priority.",
    inputSchema: {
      limit: z.number().int().min(1).max(30).optional().describe("Max tasks to return (default 12, max 30)."),
    },
    requiredScope: "ops:read",
    allowedRoles: ["stock_clerk", "accountant", "manager", "owner"],
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  {
    name: "get_loss_prevention_report",
    title: "Loss Prevention Report (HMAC-Pseudonymized)",
    description:
      "Get pseudonymized cashier anomaly scores (voids, refunds, no-sale drawer opens, MAD Z-scores) and top dead-stock traps.",
    inputSchema: {},
    requiredScope: "lp:read",
    allowedRoles: ["accountant", "manager", "owner"],
    featureFlag: "lp",
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  {
    name: "propose_purchase_order",
    title: "Propose Draft Purchase Order (HITL)",
    description:
      "Stage a pending Human-in-the-Loop Purchase Order proposal for manager approval in the UI. Does not alter inventory directly.",
    inputSchema: {
      supplierName: z.string().trim().min(1).max(120).describe("Supplier name or partial match."),
      urgency: z
        .enum(["critical", "reorder_now"])
        .optional()
        .describe("Optional urgency filter."),
      notes: z.string().max(400).optional().describe("Reason or context for the PO proposal."),
    },
    requiredScope: "proposals:write",
    allowedRoles: ["manager", "owner"],
    featureFlag: "proposal",
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    },
  },
  {
    name: "propose_price_update",
    title: "Propose Retail Price Update (HITL)",
    description:
      "Stage a pending Human-in-the-Loop retail price update proposal for manager approval in the UI.",
    inputSchema: {
      skuOrProductId: z.string().trim().min(1).max(80).describe("Product SKU or UUID."),
      newSellPriceCents: z.number().int().min(1).max(10_000_000).optional(),
      reason: z.string().max(400).optional(),
    },
    requiredScope: "proposals:write",
    allowedRoles: ["manager", "owner"],
    featureFlag: "proposal",
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    },
  },
  {
    name: "propose_promotion",
    title: "Propose Margin-Guarded Promotion (HITL)",
    description:
      "Stage a pending Human-in-the-Loop promotion or clearance proposal verified against margin floor guards.",
    inputSchema: {
      name: z.string().trim().min(2).max(160),
      promoType: z.enum(["clearance", "tier_price", "mix_and_match", "bogo", "basket_threshold"]),
      productIds: z.array(z.string().trim().min(1)).max(50).optional(),
      categoryIds: z.array(z.string().trim().min(1)).max(50).optional(),
      discountBp: z.number().int().min(1).max(9500).optional(),
      requiredQty: z.number().int().min(1).max(100).optional(),
      bundlePriceCents: z.number().int().min(50).max(10_000_000).optional(),
      buyQty: z.number().int().min(1).max(50).optional(),
      getQty: z.number().int().min(1).max(50).optional(),
      minMarginGuardBp: z.number().int().min(500).max(9500).optional(),
      daypartStartHour: z.number().int().min(0).max(23).optional(),
      daypartEndHour: z.number().int().min(1).max(24).optional(),
    },
    requiredScope: "proposals:write",
    allowedRoles: ["manager", "owner"],
    featureFlag: "proposal",
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    },
  },
];

export function isToolAuthorized(
  tool: McpToolSpec,
  scopes: readonly McpScope[],
  role: UserRole,
  config: McpConfig
): boolean {
  if (tool.featureFlag === "proposal") {
    if (!config.proposalToolsEnabled || !config.writeToolsEnabled) return false;
  } else if (tool.featureFlag === "lp") {
    if (!config.readToolsEnabled || !config.lpToolsEnabled) return false;
  } else if (!config.readToolsEnabled) {
    return false;
  }
  if (!tool.allowedRoles.includes(role)) return false;
  return scopes.includes(tool.requiredScope);
}
