import type { FastifyInstance } from "fastify";
import { maskStoredValueCode, UxTelemetryQuerySchema } from "@supermarket/shared";
import { and, asc, desc, eq, gte, lte, sql, type SQL } from "drizzle-orm";
import {
  auditLogs,
  customers,
  db,
  fiscalJournalEntries,
  goodsReceipts,
  grnVariances,
  inventoryLocations,
  lowStockAlerts,
  posShifts,
  products,
  purchaseOrders,
  stockTransfers,
  storedValueAccounts,
  supplierInvoices,
  suppliers,
} from "../db/index.js";
import { env } from "../config/env.js";
import { buildCsvDocument } from "../lib/helpers.js";
import { requireRole } from "../plugins/auth.js";
import { createRateLimiter } from "../plugins/security.js";
import { verifyRegisterFiscalChains } from "../services/fiscal.js";
import { buildUxTelemetryDashboard } from "./telemetry.js";

function parseDateRangeBounds(q: { from?: string; to?: string }): {
  fromDate?: Date;
  toDate?: Date;
  error?: string;
} {
  let fromDate: Date | undefined;
  let toDate: Date | undefined;
  if (q.from) {
    const t = Date.parse(q.from);
    if (!Number.isFinite(t)) return { error: "Invalid 'from' date parameter." };
    fromDate = new Date(t);
  }
  if (q.to) {
    const raw = q.to.trim();
    const t = Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(raw) ? `${raw}T23:59:59.999Z` : raw);
    if (!Number.isFinite(t)) return { error: "Invalid 'to' date parameter." };
    toDate = new Date(t);
  }
  if (fromDate && toDate && fromDate.getTime() > toDate.getTime()) {
    return { error: "'from' date must be before or equal to 'to' date." };
  }
  return { fromDate, toDate };
}

export async function exportRoutes(app: FastifyInstance) {
  const exportLimiter = createRateLimiter({
    keyPrefix: "csv_exports",
    windowMs: 60_000,
    max: env.isTest ? 300 : 20,
  });
  const financeRoles = [requireRole(["owner", "manager", "accountant"]), exportLimiter];

  // 1. Live 3,120-SKU Inventory Valuation CSV (formula-injection safe)
  app.get(
    "/api/exports/inventory-valuation.csv",
    { preHandler: financeRoles },
    async (_req, reply) => {
      const res = await db.execute(sql`
        WITH unfolded AS (
          SELECT product_id, COALESCE(SUM(qty_delta), 0)::int AS delta
          FROM stock_movements
          WHERE folded = false
          GROUP BY product_id
        )
        SELECT
          p.sku,
          p.name,
          p.brand,
          d.name AS department_name,
          c.name AS category_name,
          p.aisle_location,
          p.unit_mode,
          COALESCE(ax.segment, 'UNSCORED') AS abc_xyz_segment,
          (COALESCE(sb.quantity, 0) + COALESCE(u.delta, 0))::int AS on_hand_units,
          p.avg_cost_cents::bigint AS avg_cost_cents,
          (
            CASE
              WHEN p.unit_mode IN ('weight_g', 'volume_ml')
                THEN ROUND((GREATEST(0, COALESCE(sb.quantity, 0) + COALESCE(u.delta, 0))::numeric * p.avg_cost_cents) / 1000.0)
              ELSE GREATEST(0, COALESCE(sb.quantity, 0) + COALESCE(u.delta, 0)) * p.avg_cost_cents
            END
          )::bigint AS valuation_cents
        FROM products p
        JOIN categories c ON c.id = p.category_id
        JOIN departments d ON d.id = c.department_id
        LEFT JOIN stock_baselines sb ON sb.product_id = p.id
        LEFT JOIN unfolded u ON u.product_id = p.id
        LEFT JOIN analytics_abc_xyz ax ON ax.product_id = p.id
        WHERE p.active = true
        ORDER BY valuation_cents DESC, p.sku ASC
      `);

      const toUsd = (v: unknown) => (Number(v ?? 0) / 100).toFixed(2);
      const csv = buildCsvDocument(
        [
          "SKU",
          "ProductName",
          "Brand",
          "Department",
          "Category",
          "Aisle",
          "UnitMode",
          "ABC_XYZ",
          "OnHandBaseUnits",
          "AvgCostUSD",
          "ValuationUSD",
        ],
        (res.rows as Record<string, unknown>[]).map((r) => [
          r.sku,
          r.name,
          r.brand,
          r.department_name,
          r.category_name,
          r.aisle_location,
          r.unit_mode,
          r.abc_xyz_segment,
          Number(r.on_hand_units ?? 0),
          toUsd(r.avg_cost_cents),
          toUsd(r.valuation_cents),
        ])
      );

      reply.header("Content-Type", "text/csv; charset=utf-8");
      reply.header(
        "Content-Disposition",
        `attachment; filename="supermarket-os-inventory-valuation-${new Date().toISOString().slice(0, 10)}.csv"`
      );
      return csv;
    }
  );

  // 2. 3-Way Supplier Dock Variance Register CSV
  app.get(
    "/api/exports/supplier-variances.csv",
    { preHandler: financeRoles },
    async (req, reply) => {
      const range = parseDateRangeBounds(req.query as { from?: string; to?: string });
      if (range.error) return reply.status(400).send({ error: range.error });
      const conds: SQL[] = [];
      if (range.fromDate) conds.push(gte(grnVariances.createdAt, range.fromDate));
      if (range.toDate) conds.push(lte(grnVariances.createdAt, range.toDate));
      const whereClause = conds.length > 0 ? and(...conds) : undefined;
      const limitRows = 2000;

      const [rows, countRes] = await Promise.all([
        db
          .select({
            createdAt: grnVariances.createdAt,
            supplierName: suppliers.name,
            poNumber: purchaseOrders.poNumber,
            invoiceNumber: goodsReceipts.invoiceNumber,
            sku: products.sku,
            productName: products.name,
            varianceType: grnVariances.varianceType,
            orderedQtyUnits: grnVariances.orderedQtyUnits,
            receivedQtyUnits: grnVariances.receivedQtyUnits,
            poUnitCostCents: grnVariances.poUnitCostCents,
            invoiceUnitCostCents: grnVariances.invoiceUnitCostCents,
            financialImpactCents: grnVariances.financialImpactCents,
            status: grnVariances.status,
            resolutionNote: grnVariances.resolutionNote,
          })
          .from(grnVariances)
          .innerJoin(suppliers, eq(grnVariances.supplierId, suppliers.id))
          .innerJoin(products, eq(grnVariances.productId, products.id))
          .innerJoin(goodsReceipts, eq(grnVariances.grnId, goodsReceipts.id))
          .leftJoin(purchaseOrders, eq(grnVariances.poId, purchaseOrders.id))
          .where(whereClause)
          .orderBy(desc(grnVariances.createdAt))
          .limit(limitRows),
        db
          .select({ total: sql<number>`count(*)::int` })
          .from(grnVariances)
          .where(whereClause),
      ]);
      const totalCount = Number(countRes[0]?.total ?? rows.length);

      const toUsd = (c: number) => (c / 100).toFixed(2);
      const csv = buildCsvDocument(
        [
          "CreatedAt",
          "Supplier",
          "PONumber",
          "InvoiceNumber",
          "SKU",
          "Product",
          "VarianceType",
          "OrderedUnits",
          "ReceivedUnits",
          "POUnitCostUSD",
          "InvoiceUnitCostUSD",
          "FinancialImpactUSD",
          "Status",
          "ResolutionNote",
        ],
        rows.map((r) => [
          new Date(r.createdAt).toISOString(),
          r.supplierName,
          r.poNumber ?? "",
          r.invoiceNumber,
          r.sku,
          r.productName,
          r.varianceType,
          r.orderedQtyUnits,
          r.receivedQtyUnits,
          toUsd(r.poUnitCostCents),
          toUsd(r.invoiceUnitCostCents),
          toUsd(r.financialImpactCents),
          r.status,
          r.resolutionNote ?? "",
        ])
      );

      reply.header("Content-Type", "text/csv; charset=utf-8");
      reply.header("X-Row-Count", String(rows.length));
      reply.header("X-Total-Count", String(totalCount));
      reply.header("X-Truncated", String(totalCount > rows.length));
      reply.header(
        "Content-Disposition",
        `attachment; filename="supermarket-os-supplier-variances-${new Date().toISOString().slice(0, 10)}.csv"`
      );
      return csv;
    }
  );

  // 3. Z-Report Blind Shift Closeout Register CSV
  app.get("/api/exports/shifts.csv", { preHandler: financeRoles }, async (req, reply) => {
    const range = parseDateRangeBounds(req.query as { from?: string; to?: string });
    if (range.error) return reply.status(400).send({ error: range.error });
    const conds: SQL[] = [];
    if (range.fromDate) conds.push(gte(posShifts.openedAt, range.fromDate));
    if (range.toDate) conds.push(lte(posShifts.openedAt, range.toDate));
    const whereClause = conds.length > 0 ? and(...conds) : undefined;
    const limitRows = 2000;

    const [rows, countRes] = await Promise.all([
      db
        .select()
        .from(posShifts)
        .where(whereClause)
        .orderBy(desc(posShifts.openedAt))
        .limit(limitRows),
      db
        .select({ total: sql<number>`count(*)::int` })
        .from(posShifts)
        .where(whereClause),
    ]);
    const totalCount = Number(countRes[0]?.total ?? rows.length);

    const toUsd = (c: number | null) => (c === null ? "" : (c / 100).toFixed(2));
    const csv = buildCsvDocument(
      [
        "ZReportNo",
        "Register",
        "Cashier",
        "OpenedAt",
        "ClosedAt",
        "OpeningFloatUSD",
        "CashDropsUSD",
        "ExpectedCashUSD",
        "BlindCountedUSD",
        "VarianceUSD",
      ],
      rows.map((r) => [
        r.zReportNo ?? "OPEN",
        r.registerCode,
        r.cashierName,
        new Date(r.openedAt).toISOString(),
        r.closedAt ? new Date(r.closedAt).toISOString() : "",
        toUsd(r.openingFloatCents),
        toUsd(r.cashDropsCents),
        toUsd(r.expectedCashCents),
        toUsd(r.blindCountedCashCents),
        toUsd(r.varianceCents),
      ])
    );

    reply.header("Content-Type", "text/csv; charset=utf-8");
    reply.header("X-Row-Count", String(rows.length));
    reply.header("X-Total-Count", String(totalCount));
    reply.header("X-Truncated", String(totalCount > rows.length));
    reply.header(
      "Content-Disposition",
      `attachment; filename="supermarket-os-z-reports-${new Date().toISOString().slice(0, 10)}.csv"`
    );
    return csv;
  });

  // 4. Immutable Compliance Audit Trail CSV
  app.get("/api/exports/audit-logs.csv", { preHandler: financeRoles }, async (req, reply) => {
    const range = parseDateRangeBounds(req.query as { from?: string; to?: string });
    if (range.error) return reply.status(400).send({ error: range.error });
    const conds: SQL[] = [];
    if (range.fromDate) conds.push(gte(auditLogs.createdAt, range.fromDate));
    if (range.toDate) conds.push(lte(auditLogs.createdAt, range.toDate));
    const whereClause = conds.length > 0 ? and(...conds) : undefined;
    const limitRows = 5000;

    const [rows, countRes] = await Promise.all([
      db
        .select()
        .from(auditLogs)
        .where(whereClause)
        .orderBy(desc(auditLogs.createdAt))
        .limit(limitRows),
      db
        .select({ total: sql<number>`count(*)::int` })
        .from(auditLogs)
        .where(whereClause),
    ]);
    const totalCount = Number(countRes[0]?.total ?? rows.length);

    const csv = buildCsvDocument(
      ["Timestamp", "Actor", "Action", "EntityType", "EntityId", "DetailsJSON"],
      rows.map((r) => [
        new Date(r.createdAt).toISOString(),
        r.actor,
        r.action,
        r.entityType,
        r.entityId ?? "",
        r.detailsJson ? JSON.stringify(r.detailsJson) : "",
      ])
    );

    reply.header("Content-Type", "text/csv; charset=utf-8");
    reply.header("X-Row-Count", String(rows.length));
    reply.header("X-Total-Count", String(totalCount));
    reply.header("X-Truncated", String(totalCount > rows.length));
    reply.header(
      "Content-Disposition",
      `attachment; filename="supermarket-os-audit-logs-${new Date().toISOString().slice(0, 10)}.csv"`
    );
    return csv;
  });

  // 4b. Product UX Behavior & Usability Friction Exports (owner only)
  const uxTelemetryRoles = [requireRole(["owner"]), exportLimiter];

  app.get("/api/exports/ux-telemetry.csv", { preHandler: uxTelemetryRoles }, async (req, reply) => {
    const parsed = UxTelemetryQuerySchema.safeParse(req.query);
    if (!parsed.success) return reply.status(400).send({ error: parsed.error.flatten() });
    const { days, role } = parsed.data;
    const dashboard = await buildUxTelemetryDashboard(days, role);

    const csv = buildCsvDocument(
      [
        "FeatureKey",
        "FeatureLabel",
        "ViewKey",
        "SubTab",
        "Visits",
        "Interactions",
        "UniqueSessions",
        "UniqueUsers",
        "MedianDwellMs",
        "RageClicks",
        "DeadClicks",
        "UiErrors",
        "SlowInteractions",
        "SearchZeroResults",
        "FlowAbandoned",
        "OpenFeedbackCount",
        "RawFrictionCount",
        "FrictionScore",
        "FrictionRatePct",
        "UsabilityGrade",
        "Recommendations",
      ],
      dashboard.features.map((f) => [
        f.featureKey,
        f.label,
        f.viewKey,
        f.subTab ?? "",
        f.visits,
        f.interactions,
        f.uniqueSessions,
        f.uniqueUsers,
        f.medianDwellMs,
        f.rageClicks,
        f.deadClicks,
        f.uiErrors,
        f.slowInteractions,
        f.searchZeroResults,
        f.flowAbandoned,
        f.openFeedbackCount,
        f.rawFrictionCount,
        f.frictionScore,
        f.frictionRatePct.toFixed(1),
        f.usabilityGrade,
        f.recommendations.join(" | "),
      ])
    );

    reply.header("Content-Type", "text/csv; charset=utf-8");
    reply.header("X-Row-Count", String(dashboard.features.length));
    reply.header("X-Total-Count", String(dashboard.features.length));
    reply.header("X-Truncated", "false");
    reply.header(
      "Content-Disposition",
      `attachment; filename="supermarket-os-ux-telemetry-${new Date().toISOString().slice(0, 10)}.csv"`
    );
    return csv;
  });

  app.get("/api/exports/ux-telemetry.json", { preHandler: uxTelemetryRoles }, async (req, reply) => {
    const parsed = UxTelemetryQuerySchema.safeParse(req.query);
    if (!parsed.success) return reply.status(400).send({ error: parsed.error.flatten() });
    const { days, role } = parsed.data;
    const dashboard = await buildUxTelemetryDashboard(days, role);

    reply.header("Content-Type", "application/json; charset=utf-8");
    reply.header(
      "Content-Disposition",
      `attachment; filename="supermarket-os-ux-telemetry-${new Date().toISOString().slice(0, 10)}.json"`
    );
    return {
      exportedAt: new Date().toISOString(),
      ...dashboard,
    };
  });

  // 4c. Accounts Payable (AP) 3-Way Match & Payment Approval Register CSV
  app.get("/api/exports/ap-invoices.csv", { preHandler: financeRoles }, async (req, reply) => {
    const q = req.query as { from?: string; to?: string; paymentStatus?: string };
    const range = parseDateRangeBounds(q);
    if (range.error) return reply.status(400).send({ error: range.error });
    const conds: SQL[] = [];
    if (range.fromDate) conds.push(gte(supplierInvoices.createdAt, range.fromDate));
    if (range.toDate) conds.push(lte(supplierInvoices.createdAt, range.toDate));
    if (q.paymentStatus && q.paymentStatus !== "all") {
      const validStatuses = [
        "blocked_discrepancy",
        "pending_review",
        "approved_for_payment",
        "paid",
        "disputed",
        "rejected",
      ];
      if (!validStatuses.includes(q.paymentStatus)) {
        return reply.status(400).send({ error: "Invalid paymentStatus parameter." });
      }
      conds.push(eq(supplierInvoices.paymentStatus, q.paymentStatus));
    }
    const whereClause = conds.length > 0 ? and(...conds) : undefined;
    const limitRows = 2000;

    const [rows, countRes] = await Promise.all([
      db
        .select({
          invoiceNumber: supplierInvoices.invoiceNumber,
          supplierName: suppliers.name,
          poNumber: purchaseOrders.poNumber,
          invoiceDate: supplierInvoices.invoiceDate,
          dueDate: supplierInvoices.dueDate,
          totalBilledCents: supplierInvoices.totalBilledCents,
          creditNoteCents: supplierInvoices.creditNoteCents,
          approvedPayableCents: supplierInvoices.approvedPayableCents,
          matchStatus: supplierInvoices.matchStatus,
          paymentStatus: supplierInvoices.paymentStatus,
          discrepancyCount: supplierInvoices.discrepancyCount,
          discrepancyExposureCents: supplierInvoices.discrepancyExposureCents,
          enteredBy: supplierInvoices.enteredBy,
          approvedBy: supplierInvoices.approvedBy,
          approvedAt: supplierInvoices.approvedAt,
          paidBy: supplierInvoices.paidBy,
          paidAt: supplierInvoices.paidAt,
          paymentReference: supplierInvoices.paymentReference,
          createdAt: supplierInvoices.createdAt,
        })
        .from(supplierInvoices)
        .innerJoin(suppliers, eq(supplierInvoices.supplierId, suppliers.id))
        .leftJoin(purchaseOrders, eq(supplierInvoices.poId, purchaseOrders.id))
        .where(whereClause)
        .orderBy(desc(supplierInvoices.createdAt))
        .limit(limitRows),
      db
        .select({ total: sql<number>`count(*)::int` })
        .from(supplierInvoices)
        .where(whereClause),
    ]);
    const totalCount = Number(countRes[0]?.total ?? rows.length);

    const toUsd = (c: number) => (c / 100).toFixed(2);
    const csv = buildCsvDocument(
      [
        "InvoiceNumber",
        "Supplier",
        "PONumber",
        "InvoiceDate",
        "DueDate",
        "TotalBilledUSD",
        "CreditNoteUSD",
        "ApprovedPayableUSD",
        "MatchStatus",
        "PaymentStatus",
        "DiscrepancyCount",
        "DiscrepancyExposureUSD",
        "EnteredBy",
        "ApprovedBy",
        "ApprovedAt",
        "PaidBy",
        "PaidAt",
        "PaymentReference",
        "CreatedAt",
      ],
      rows.map((r) => [
        r.invoiceNumber,
        r.supplierName,
        r.poNumber ?? "",
        String(r.invoiceDate),
        r.dueDate ? String(r.dueDate) : "",
        toUsd(r.totalBilledCents),
        toUsd(r.creditNoteCents),
        toUsd(r.approvedPayableCents),
        r.matchStatus,
        r.paymentStatus,
        r.discrepancyCount,
        toUsd(r.discrepancyExposureCents),
        r.enteredBy,
        r.approvedBy ?? "",
        r.approvedAt ? new Date(r.approvedAt).toISOString() : "",
        r.paidBy ?? "",
        r.paidAt ? new Date(r.paidAt).toISOString() : "",
        r.paymentReference ?? "",
        new Date(r.createdAt).toISOString(),
      ])
    );

    reply.header("Content-Type", "text/csv; charset=utf-8");
    reply.header("X-Row-Count", String(rows.length));
    reply.header("X-Total-Count", String(totalCount));
    reply.header("X-Truncated", String(totalCount > rows.length));
    reply.header(
      "Content-Disposition",
      `attachment; filename="supermarket-os-ap-invoices-${new Date().toISOString().slice(0, 10)}.csv"`
    );
    return csv;
  });

  // 4d. Tamper-Evident POS Fiscal Hash Chain Register CSV
  app.get("/api/exports/fiscal-journal.csv", { preHandler: financeRoles }, async (req, reply) => {
    const q = req.query as { from?: string; to?: string; registerCode?: string };
    const range = parseDateRangeBounds(q);
    if (range.error) return reply.status(400).send({ error: range.error });
    const conds: SQL[] = [];
    if (range.fromDate) conds.push(gte(fiscalJournalEntries.soldAt, range.fromDate));
    if (range.toDate) conds.push(lte(fiscalJournalEntries.soldAt, range.toDate));
    const reg = q.registerCode?.trim();
    if (reg && reg !== "all") conds.push(eq(fiscalJournalEntries.registerCode, reg));
    const whereClause = conds.length > 0 ? and(...conds) : undefined;
    const limitRows = 5000;

    const [rows, countRes] = await Promise.all([
      db
        .select()
        .from(fiscalJournalEntries)
        .where(whereClause)
        .orderBy(asc(fiscalJournalEntries.registerCode), asc(fiscalJournalEntries.fiscalSeq))
        .limit(limitRows),
      db
        .select({ total: sql<number>`count(*)::int` })
        .from(fiscalJournalEntries)
        .where(whereClause),
    ]);
    const totalCount = Number(countRes[0]?.total ?? rows.length);

    const toUsd = (c: number) => (c / 100).toFixed(2);
    const csv = buildCsvDocument(
      [
        "RegisterCode",
        "FiscalSeq",
        "ReceiptNo",
        "Kind",
        "SaleId",
        "OriginalSaleId",
        "SubtotalUSD",
        "DiscountUSD",
        "TaxUSD",
        "TotalUSD",
        "SoldAt",
        "StoreTaxId",
        "PrevEntryHash",
        "EntryHash",
        "FiscalSignature",
        "CreatedAt",
      ],
      rows.map((r) => [
        r.registerCode,
        r.fiscalSeq,
        r.receiptNo,
        r.kind,
        r.saleId,
        r.originalSaleId ?? "",
        toUsd(r.subtotalCents),
        toUsd(r.discountCents),
        toUsd(r.taxCents),
        toUsd(r.totalCents),
        new Date(r.soldAt).toISOString(),
        r.storeTaxId,
        r.prevEntryHash,
        r.entryHash,
        r.fiscalSignature,
        new Date(r.createdAt).toISOString(),
      ])
    );

    reply.header("Content-Type", "text/csv; charset=utf-8");
    reply.header("X-Row-Count", String(rows.length));
    reply.header("X-Total-Count", String(totalCount));
    reply.header("X-Truncated", String(totalCount > rows.length));
    reply.header(
      "Content-Disposition",
      `attachment; filename="supermarket-os-fiscal-journal-${new Date().toISOString().slice(0, 10)}.csv"`
    );
    return csv;
  });

  // 4e. Tamper-Evident POS Fiscal Hash Chain Register JSON (with verification report)
  app.get("/api/exports/fiscal-journal.json", { preHandler: financeRoles }, async (req, reply) => {
    const q = req.query as { from?: string; to?: string; registerCode?: string };
    const range = parseDateRangeBounds(q);
    if (range.error) return reply.status(400).send({ error: range.error });
    const conds: SQL[] = [];
    if (range.fromDate) conds.push(gte(fiscalJournalEntries.soldAt, range.fromDate));
    if (range.toDate) conds.push(lte(fiscalJournalEntries.soldAt, range.toDate));
    const reg = q.registerCode?.trim();
    const scopedRegister = reg && reg !== "all" ? reg : undefined;
    if (scopedRegister) conds.push(eq(fiscalJournalEntries.registerCode, scopedRegister));
    const whereClause = conds.length > 0 ? and(...conds) : undefined;

    const [rows, verification] = await Promise.all([
      db
        .select()
        .from(fiscalJournalEntries)
        .where(whereClause)
        .orderBy(asc(fiscalJournalEntries.registerCode), asc(fiscalJournalEntries.fiscalSeq))
        .limit(5000),
      verifyRegisterFiscalChains(scopedRegister),
    ]);

    reply.header("Content-Type", "application/json; charset=utf-8");
    reply.header(
      "Content-Disposition",
      `attachment; filename="supermarket-os-fiscal-journal-${new Date().toISOString().slice(0, 10)}.json"`
    );
    return {
      exportedAt: new Date().toISOString(),
      registerFilter: scopedRegister ?? "all",
      verification,
      count: rows.length,
      entries: rows.map((r) => ({
        id: r.id,
        registerCode: r.registerCode,
        fiscalSeq: r.fiscalSeq,
        saleId: r.saleId,
        receiptNo: r.receiptNo,
        kind: r.kind,
        originalSaleId: r.originalSaleId ?? null,
        subtotalCents: r.subtotalCents,
        discountCents: r.discountCents,
        taxCents: r.taxCents,
        totalCents: r.totalCents,
        soldAt: new Date(r.soldAt).toISOString(),
        storeTaxId: r.storeTaxId,
        prevEntryHash: r.prevEntryHash,
        entryHash: r.entryHash,
        fiscalSignature: r.fiscalSignature,
        createdAt: new Date(r.createdAt).toISOString(),
      })),
    };
  });

  // 4f. Stored-Value Gift Cards & Store Credit Deferred Liability CSV
  app.get(
    "/api/exports/stored-value-liability.csv",
    { preHandler: financeRoles },
    async (req, reply) => {
      const q = req.query as { from?: string; to?: string; status?: string; accountType?: string };
      const range = parseDateRangeBounds(q);
      if (range.error) return reply.status(400).send({ error: range.error });
      const conds: SQL[] = [];
      if (range.fromDate) conds.push(gte(storedValueAccounts.createdAt, range.fromDate));
      if (range.toDate) conds.push(lte(storedValueAccounts.createdAt, range.toDate));
      if (q.status && q.status !== "all") {
        if (!["active", "depleted", "frozen", "expired"].includes(q.status)) {
          return reply.status(400).send({ error: "Invalid stored-value status parameter." });
        }
        conds.push(eq(storedValueAccounts.status, q.status));
      }
      if (q.accountType && q.accountType !== "all") {
        if (!["gift_card", "store_credit", "paper_voucher"].includes(q.accountType)) {
          return reply.status(400).send({ error: "Invalid stored-value accountType parameter." });
        }
        conds.push(eq(storedValueAccounts.accountType, q.accountType));
      }
      const whereClause = conds.length > 0 ? and(...conds) : undefined;
      const limitRows = 5000;

      const [rows, countRes] = await Promise.all([
        db
          .select({
            account: storedValueAccounts,
            customerName: customers.fullName,
          })
          .from(storedValueAccounts)
          .leftJoin(customers, eq(storedValueAccounts.customerId, customers.id))
          .where(whereClause)
          .orderBy(desc(storedValueAccounts.createdAt))
          .limit(limitRows),
        db
          .select({ total: sql<number>`count(*)::int` })
          .from(storedValueAccounts)
          .where(whereClause),
      ]);
      const totalCount = Number(countRes[0]?.total ?? rows.length);

      const toUsd = (c: number) => (c / 100).toFixed(2);
      const csv = buildCsvDocument(
        [
          "MaskedCode",
          "AccountType",
          "Status",
          "Currency",
          "InitialBalanceUSD",
          "CurrentBalanceUSD",
          "Customer",
          "IssuedBy",
          "ExpiresAt",
          "Note",
          "CreatedAt",
        ],
        rows.map((r) => [
          maskStoredValueCode(r.account.codeLast4),
          r.account.accountType,
          r.account.status,
          r.account.currencyCode,
          toUsd(r.account.initialBalanceCents),
          toUsd(r.account.currentBalanceCents),
          r.customerName ?? "",
          r.account.issuedBy,
          r.account.expiresAt ? new Date(r.account.expiresAt).toISOString() : "",
          r.account.note ?? "",
          new Date(r.account.createdAt).toISOString(),
        ])
      );

      reply.header("Content-Type", "text/csv; charset=utf-8");
      reply.header("X-Row-Count", String(rows.length));
      reply.header("X-Total-Count", String(totalCount));
      reply.header("X-Truncated", String(totalCount > rows.length));
      reply.header(
        "Content-Disposition",
        `attachment; filename="supermarket-os-stored-value-liability-${new Date().toISOString().slice(0, 10)}.csv"`
      );
      return csv;
    }
  );

  // 4g. Multi-Location Stock Transfers & In-Transit Shrink Register CSV
  app.get("/api/exports/stock-transfers.csv", { preHandler: financeRoles }, async (req, reply) => {
    const q = req.query as { from?: string; to?: string; status?: string };
    const range = parseDateRangeBounds(q);
    if (range.error) return reply.status(400).send({ error: range.error });
    const conds: SQL[] = [];
    if (range.fromDate) conds.push(gte(stockTransfers.createdAt, range.fromDate));
    if (range.toDate) conds.push(lte(stockTransfers.createdAt, range.toDate));
    if (q.status && q.status !== "all") {
      if (
        !["draft", "dispatched", "partially_received", "discrepancy_hold", "closed", "cancelled"].includes(
          q.status
        )
      ) {
        return reply.status(400).send({ error: "Invalid transfer status parameter." });
      }
      conds.push(eq(stockTransfers.status, q.status));
    }
    const whereClause = conds.length > 0 ? and(...conds) : undefined;
    const limitRows = 2000;

    const [rows, countRes, locs] = await Promise.all([
      db
        .select()
        .from(stockTransfers)
        .where(whereClause)
        .orderBy(desc(stockTransfers.createdAt))
        .limit(limitRows),
      db
        .select({ total: sql<number>`count(*)::int` })
        .from(stockTransfers)
        .where(whereClause),
      db.select({ id: inventoryLocations.id, code: inventoryLocations.code }).from(inventoryLocations),
    ]);
    const totalCount = Number(countRes[0]?.total ?? rows.length);
    const locMap = new Map(locs.map((l) => [l.id, l.code]));

    const toUsd = (c: number) => (c / 100).toFixed(2);
    const csv = buildCsvDocument(
      [
        "TransferNumber",
        "SourceLocation",
        "DestinationLocation",
        "Status",
        "DiscrepancyCount",
        "ShrinkExposureUSD",
        "CreatedBy",
        "DispatchedBy",
        "DispatchedAt",
        "ReceivedBy",
        "ReceivedAt",
        "ClosedBy",
        "ClosedAt",
        "CreatedAt",
      ],
      rows.map((r) => [
        r.transferNumber,
        locMap.get(r.sourceLocationId) ?? r.sourceLocationId,
        locMap.get(r.destinationLocationId) ?? r.destinationLocationId,
        r.status,
        r.discrepancyCount,
        toUsd(r.shrinkExposureCents),
        r.createdBy,
        r.dispatchedBy ?? "",
        r.dispatchedAt ? new Date(r.dispatchedAt).toISOString() : "",
        r.receivedBy ?? "",
        r.receivedAt ? new Date(r.receivedAt).toISOString() : "",
        r.closedBy ?? "",
        r.closedAt ? new Date(r.closedAt).toISOString() : "",
        new Date(r.createdAt).toISOString(),
      ])
    );

    reply.header("Content-Type", "text/csv; charset=utf-8");
    reply.header("X-Row-Count", String(rows.length));
    reply.header("X-Total-Count", String(totalCount));
    reply.header("X-Truncated", String(totalCount > rows.length));
    reply.header(
      "Content-Disposition",
      `attachment; filename="supermarket-os-stock-transfers-${new Date().toISOString().slice(0, 10)}.csv"`
    );
    return csv;
  });

  // 8b. Low-Stock Auto-Alert Queue & Reorder Exposure CSV
  app.get("/api/exports/low-stock-alerts.csv", { preHandler: financeRoles }, async (req, reply) => {
    const q = req.query as { from?: string; to?: string; status?: string; severity?: string };
    const range = parseDateRangeBounds(q);
    if (range.error) return reply.status(400).send({ error: range.error });

    const conds: SQL[] = [];
    if (range.fromDate) conds.push(gte(lowStockAlerts.updatedAt, range.fromDate));
    if (range.toDate) conds.push(lte(lowStockAlerts.updatedAt, range.toDate));
    if (q.status && q.status !== "all") {
      if (q.status === "active") {
        conds.push(
          sql`${lowStockAlerts.status} IN ('open', 'acknowledged', 'po_created')`
        );
      } else {
        conds.push(eq(lowStockAlerts.status, q.status));
      }
    }
    if (q.severity) conds.push(eq(lowStockAlerts.severity, q.severity));
    const whereClause = conds.length > 0 ? and(...conds) : undefined;

    const [{ totalCount }] = await db
      .select({ totalCount: sql<number>`count(*)::int` })
      .from(lowStockAlerts)
      .where(whereClause);

    const rows = await db
      .select({
        sku: products.sku,
        productName: products.name,
        supplierName: suppliers.name,
        poNumber: purchaseOrders.poNumber,
        severity: lowStockAlerts.severity,
        status: lowStockAlerts.status,
        currentStockUnits: lowStockAlerts.currentStockUnits,
        reorderPointUnits: lowStockAlerts.reorderPointUnits,
        suggestedOrderCases: lowStockAlerts.suggestedOrderCases,
        estimatedOrderCostCents: lowStockAlerts.estimatedOrderCostCents,
        triggerSource: lowStockAlerts.triggerSource,
        triggerRef: lowStockAlerts.triggerRef,
        acknowledgedBy: lowStockAlerts.acknowledgedBy,
        resolvedAt: lowStockAlerts.resolvedAt,
        updatedAt: lowStockAlerts.updatedAt,
      })
      .from(lowStockAlerts)
      .innerJoin(products, eq(lowStockAlerts.productId, products.id))
      .leftJoin(suppliers, eq(lowStockAlerts.supplierId, suppliers.id))
      .leftJoin(purchaseOrders, eq(lowStockAlerts.linkedPoId, purchaseOrders.id))
      .where(whereClause)
      .orderBy(desc(lowStockAlerts.updatedAt))
      .limit(5000);

    const csv = buildCsvDocument(
      [
        "SKU",
        "ProductName",
        "Supplier",
        "LinkedPONumber",
        "Severity",
        "Status",
        "CurrentStockUnits",
        "ReorderPointUnits",
        "SuggestedOrderCases",
        "EstimatedOrderCostUSD",
        "TriggerSource",
        "TriggerRef",
        "AcknowledgedBy",
        "ResolvedAt",
        "UpdatedAt",
      ],
      rows.map((r) => [
        r.sku,
        r.productName,
        r.supplierName ?? "",
        r.poNumber ?? "",
        r.severity,
        r.status,
        r.currentStockUnits,
        r.reorderPointUnits,
        r.suggestedOrderCases,
        (Number(r.estimatedOrderCostCents ?? 0) / 100).toFixed(2),
        r.triggerSource,
        r.triggerRef ?? "",
        r.acknowledgedBy ?? "",
        r.resolvedAt ? new Date(r.resolvedAt).toISOString() : "",
        new Date(r.updatedAt).toISOString(),
      ])
    );

    reply.header("Content-Type", "text/csv; charset=utf-8");
    reply.header("X-Row-Count", String(rows.length));
    reply.header("X-Total-Count", String(totalCount));
    reply.header("X-Truncated", String(totalCount > rows.length));
    reply.header(
      "Content-Disposition",
      `attachment; filename="supermarket-os-low-stock-alerts-${new Date().toISOString().slice(0, 10)}.csv"`
    );
    return csv;
  });

  // 4b. Department Counter Scale PLU Sync CSV (Hobart / Mettler-Toledo / Digi + EU 14 Allergens)
  app.get(
    "/api/exports/scale-plu.csv",
    { preHandler: [requireRole(["owner", "manager", "stock_clerk"]), exportLimiter] },
    async (_req, reply) => {
      const res = await db.execute(sql`
        SELECT
          p.plu_code,
          p.sku,
          p.name,
          d.name AS department_name,
          p.unit_mode,
          p.default_tare_grams,
          p.expiry_alert_days,
          p.allergens_json,
          p.ingredients_text,
          p.recalled,
          pb.barcode AS primary_barcode,
          pb.sell_price_cents::bigint AS sell_price_cents
        FROM products p
        JOIN categories c ON c.id = p.category_id
        JOIN departments d ON d.id = c.department_id
        JOIN product_barcodes pb ON pb.product_id = p.id AND pb.is_primary = true
        WHERE p.active = true AND (p.plu_code IS NOT NULL OR p.unit_mode IN ('weight_g', 'volume_ml'))
        ORDER BY p.plu_code ASC NULLS LAST, p.sku ASC
      `);

      const toPrice = (v: unknown) => (Number(v ?? 0) / 100).toFixed(2);
      const csv = buildCsvDocument(
        [
          "PLU",
          "SKU",
          "ProductName",
          "Department",
          "UnitMode",
          "PricePerKgOrEach",
          "TareGrams",
          "ShelfLifeDays",
          "EUAllergens",
          "Ingredients",
          "RecalledBlock",
          "PrimaryBarcode",
        ],
        (res.rows as Record<string, unknown>[]).map((r) => {
          const allergens = Array.isArray(r.allergens_json)
            ? (r.allergens_json as string[]).map((a) => a.toUpperCase()).join("; ")
            : "";
          return [
            r.plu_code ?? "",
            r.sku,
            r.name,
            r.department_name,
            r.unit_mode,
            toPrice(r.sell_price_cents),
            Number(r.default_tare_grams ?? 0),
            Number(r.expiry_alert_days ?? 3),
            allergens,
            r.ingredients_text ?? "",
            r.recalled ? "BLOCKED_RECALL" : "OK",
            r.primary_barcode ?? "",
          ];
        })
      );

      reply.header("Content-Type", "text/csv; charset=utf-8");
      reply.header(
        "Content-Disposition",
        `attachment; filename="supermarket-os-scale-plu-${new Date().toISOString().slice(0, 10)}.csv"`
      );
      return csv;
    }
  );

  // 5. Machine-readable OpenAPI 3.1 Contract Spec (auto-merges 100% of live Fastify routes - M-11)
  app.get(
    "/api/openapi.json",
    { preHandler: [requireRole(["owner", "manager", "accountant"])] },
    async (_req, reply) => {
      if (!env.enableOpenApiDocs) {
        return reply.status(404).send({ error: "OpenAPI documentation is disabled." });
      }

      const curatedPaths: Record<
        string,
        Record<string, { summary: string; tags: string[]; parameters?: unknown[]; responses?: Record<string, unknown> }>
      > = {
        "/health": { get: { summary: "PostgreSQL readiness probe", tags: ["SRE"] } },
        "/health/live": { get: { summary: "Fast process liveness probe", tags: ["SRE"] } },
        "/metrics": { get: { summary: "Prometheus text metrics", tags: ["SRE"] } },
        "/auth/login": { post: { summary: "Authenticate staff with username & PIN", tags: ["Auth"] } },
        "/auth/logout": { post: { summary: "Revoke active session", tags: ["Auth"] } },
        "/auth/me": { get: { summary: "Current authenticated staff profile", tags: ["Auth"] } },
        "/auth/change-pin": { post: { summary: "Self-service PIN rotation", tags: ["Auth"] } },
        "/auth/verify-override": { post: { summary: "Issue single-use supervisor override token", tags: ["Auth", "POS"] } },
        "/meta": { get: { summary: "Role-scoped catalog metadata (departments, categories, tax rates, active promos)", tags: ["Catalog"] } },
        "/products": {
          get: { summary: "Paginated 3,120+ SKU catalog with live stock & net margin", tags: ["Catalog"] },
          post: { summary: "Create packaged SKU with Multi-UOM barcodes", tags: ["Catalog"] },
        },
        "/products/scan/{barcode}": { get: { summary: "Instant GS1 barcode scanner lookup", tags: ["Catalog"] } },
        "/products/{id}/barcodes": { post: { summary: "Add Multi-UOM pack barcode to product", tags: ["Catalog"] } },
        "/products/{id}/barcodes/{barcodeId}": {
          patch: { summary: "Update pack label, qty, or shelf price (auto-queues shelf tag)", tags: ["Catalog"] },
          delete: { summary: "Remove secondary Multi-UOM barcode", tags: ["Catalog"] },
        },
        "/import/preview": { post: { summary: "Validate & preview bulk CSV catalog import", tags: ["Catalog"] } },
        "/import/commit": { post: { summary: "Commit validated CSV catalog import rows", tags: ["Catalog"] } },
        "/lookup/barcode/{barcode}": { get: { summary: "Open Food Facts external GS1 enrichment lookup", tags: ["Catalog"] } },
        "/labels/zpl": { post: { summary: "Generate Zebra ZPL shelf-tag labels", tags: ["Labels"] } },
        "/promotions": {
          get: { summary: "List promotions", tags: ["Promotions"] },
          post: { summary: "Create promotion", tags: ["Promotions"] },
        },
        "/promotions/{id}": { patch: { summary: "Pause or activate promotion", tags: ["Promotions"] } },
        "/pos/bootstrap": { get: { summary: "Offline-first POS catalog snapshot with ETag caching", tags: ["POS"] } },
        "/pos/sales": { post: { summary: "Idempotent append-only POS sale/void/refund upload", tags: ["POS"] } },
        "/pos/recent-sales": { get: { summary: "Recent lane receipts with lines, payments & void state", tags: ["POS"] } },
        "/pos/fold-ledger": { post: { summary: "Atomically fold unfolded stock_movements into stock_baselines", tags: ["POS"] } },
        "/pos/shifts": { get: { summary: "List recent register shifts", tags: ["POS"] } },
        "/pos/shifts/active": { get: { summary: "Get active open shift for register", tags: ["POS"] } },
        "/pos/shifts/open": { post: { summary: "Open register shift", tags: ["POS"] } },
        "/pos/shifts/{id}/cash-drop": { post: { summary: "Record audited cash drawer skim/drop", tags: ["POS"] } },
        "/pos/shifts/close": { post: { summary: "Blind cash closeout (Z-Report)", tags: ["POS"] } },
        "/pos/shifts/summary": { get: { summary: "Cashier Z-Report variance scorecard", tags: ["POS"] } },
        "/pos/payment-intents": { post: { summary: "Create dynamic EMVCo QR or terminal payment intent", tags: ["POS", "Payments"] } },
        "/pos/parked-baskets": {
          get: { summary: "List active parked baskets", tags: ["POS"] },
          post: { summary: "Park active customer basket", tags: ["POS"] },
        },
        "/store-settings": {
          get: { summary: "Read flagship store, FX and SE Asia QR settings", tags: ["Admin", "POS"] },
          patch: { summary: "Update store identity, FX rates and payment rails", tags: ["Admin"] },
        },
        "/purchasing/orders": {
          get: { summary: "List persistent purchase orders", tags: ["Purchasing"] },
          post: { summary: "Create purchase order", tags: ["Purchasing"] },
        },
        "/purchasing/orders/{id}": { get: { summary: "Purchase order detail with line receipts & GRNs", tags: ["Purchasing"] } },
        "/purchasing/orders/{id}/status": { patch: { summary: "Transition purchase order lifecycle status", tags: ["Purchasing"] } },
        "/purchasing/grn": { post: { summary: "Receive goods (GRN + bonus cases + 3-way auto-variance)", tags: ["Purchasing"] } },
        "/purchasing/grns": { get: { summary: "List recent Goods Received Notes", tags: ["Purchasing"] } },
        "/purchasing/supplier-scorecards": { get: { summary: "90-day Supplier OTIF scorecards", tags: ["Purchasing"] } },
        "/purchasing/variances": { get: { summary: "3-way PO vs GRN vs Invoice variances", tags: ["Purchasing"] } },
        "/purchasing/variances/{id}": { patch: { summary: "Dispute/resolve/write-off dock variance", tags: ["Purchasing"] } },
        "/inventory/expiry-alerts": { get: { summary: "FEFO best-before expiry alerts console", tags: ["Inventory"] } },
        "/inventory/batches/{id}/action": { post: { summary: "Clearance markdown or spoilage write-off on batch", tags: ["Inventory"] } },
        "/inventory/margin-alerts": { get: { summary: "Open margin erosion alerts after wholesale cost increases", tags: ["Inventory"] } },
        "/inventory/margin-alerts/{id}/apply-price": { post: { summary: "Apply suggested retail price & scale pack tiers", tags: ["Inventory"] } },
        "/inventory/cycle-count": { post: { summary: "Blind physical cycle count adjustment", tags: ["Inventory"] } },
        "/inventory/phantom-stock": { get: { summary: "Poisson phantom stock alerts", tags: ["Inventory"] } },
        "/inventory/phantom-stock/{productId}/verify": { post: { summary: "Blind physical verification", tags: ["Inventory"] } },
        "/inventory/dynamic-markdowns": { get: { summary: "FEFO elasticity markdown recommendations", tags: ["Inventory"] } },
        "/inventory/dynamic-markdowns/{batchId}/apply": { post: { summary: "Apply dynamic markdown + queue tag", tags: ["Inventory"] } },
        "/labels/queue": { get: { summary: "07:30 shelf tag print queue", tags: ["Labels"] } },
        "/labels/queue/print": { post: { summary: "Generate Zebra ZPL batch & mark printed", tags: ["Labels"] } },
        "/loyalty/customers": {
          get: { summary: "Search RFM loyalty customers", tags: ["Loyalty"] },
          post: { summary: "Enroll loyalty customer", tags: ["Loyalty"] },
        },
        "/loyalty/coupons": {
          get: { summary: "List targeted single-use coupons", tags: ["Loyalty"] },
          post: { summary: "Issue single-use coupon", tags: ["Loyalty"] },
        },
        "/loyalty/coupons/validate/{code}": { get: { summary: "Validate coupon eligibility", tags: ["Loyalty"] } },
        "/operations/staffing-plan": { get: { summary: "Hourly checkout lane staffing roster", tags: ["Operations"] } },
        "/operations/staffing-plan/generate": { post: { summary: "Generate 28d footfall-based lane roster", tags: ["Operations"] } },
        "/operations/staffing-plan/{id}": { patch: { summary: "Assign staff or update lane slot status", tags: ["Operations"] } },
        "/operations/tasks": { get: { summary: "Daily floor task checklist", tags: ["Operations"] } },
        "/operations/tasks/{id}/complete": { post: { summary: "Complete floor task + optional blind count", tags: ["Operations"] } },
        "/operations/recipes": {
          get: { summary: "List Fresh BOM recipes & recent production runs", tags: ["Operations"] },
          post: { summary: "Create Fresh BOM recipe", tags: ["Operations"] },
        },
        "/operations/production-batches": {
          post: { summary: "Log bakery/butcher/deli production batch & update MWAC", tags: ["Operations"] },
        },
        "/analytics/overview": { get: { summary: "Executive KPIs, daily trend, hourly traffic & payment mix", tags: ["Analytics"] } },
        "/analytics/departments": { get: { summary: "Department profitability, GMROII & inventory turns", tags: ["Analytics"] } },
        "/analytics/abc-xyz": { get: { summary: "ABC-XYZ 3x3 segmentation matrix & SKU rankings", tags: ["Analytics"] } },
        "/analytics/forecasts": { get: { summary: "Demand forecasts & auto-replenishment PO suggestions", tags: ["Analytics"] } },
        "/analytics/basket-rules": { get: { summary: "Market basket lift & co-occurrence association rules", tags: ["Analytics"] } },
        "/analytics/shift-diagnostics": { get: { summary: "Shift conversion funnel, OOS root causes & DiD experiments", tags: ["Analytics"] } },
        "/analytics/shift-diagnostics/recompute": { post: { summary: "Trigger Python ML analytics pipeline recompute", tags: ["Analytics"] } },
        "/analytics/footfall": { post: { summary: "Ingest 15-minute door footfall counter buckets", tags: ["Analytics"] } },
        "/analytics/stock-snapshots/capture": { post: { summary: "Capture hourly on-shelf stock snapshot", tags: ["Analytics"] } },
        "/analytics/shift-experiments": {
          get: { summary: "List Difference-in-Differences shift experiments", tags: ["Analytics"] },
          post: { summary: "Create & evaluate DiD shift intervention experiment", tags: ["Analytics"] },
        },
        "/analytics/loss-prevention": { get: { summary: "Cashier MAD anomalies, dead-stock traps & negative stock", tags: ["Analytics"] } },
        "/analytics/promo-roi": { get: { summary: "Promotion ROI velocity lift & margin attribution", tags: ["Analytics", "Promotions"] } },
        "/ai/status": { get: { summary: "AI Copilot model & semantic index status", tags: ["AI"] } },
        "/ai/conversations": { get: { summary: "List user AI Copilot conversation history", tags: ["AI"] } },
        "/ai/conversations/{id}": {
          get: { summary: "Get conversation messages & proposed actions", tags: ["AI"] },
          delete: { summary: "Delete AI Copilot conversation", tags: ["AI"] },
        },
        "/ai/chat": { post: { summary: "Non-streaming AI Copilot turn with tool execution", tags: ["AI"] } },
        "/ai/chat/stream": { post: { summary: "SSE streaming AI Copilot turn", tags: ["AI"] } },
        "/ai/actions/{id}/execute": { post: { summary: "Human-in-the-loop approval & execution of AI proposal", tags: ["AI"] } },
        "/ai/actions/{id}/reject": { post: { summary: "Reject pending AI Copilot proposal", tags: ["AI"] } },
        "/ai/briefing": { get: { summary: "Daily executive AI morning briefing", tags: ["AI"] } },
        "/ai/search/semantic": { get: { summary: "Semantic vector catalog search", tags: ["AI", "Catalog"] } },
        "/ai/embeddings/sync": { post: { summary: "Rebuild product semantic embeddings index", tags: ["AI"] } },
        "/ai/grn/parse-invoice": { post: { summary: "OCR / structured supplier invoice parser for GRN", tags: ["AI", "Purchasing"] } },
        "/ai/triage": { post: { summary: "Calibrated AI anomaly/discrepancy triage", tags: ["AI"] } },
        "/admin/users": {
          get: { summary: "List staff accounts & active session counts", tags: ["Admin"] },
          post: { summary: "Create staff user", tags: ["Admin"] },
        },
        "/admin/users/{id}": { patch: { summary: "Update staff role/status or reset PIN", tags: ["Admin"] } },
        "/admin/users/{id}/revoke-sessions": { post: { summary: "Revoke all active sessions for user", tags: ["Admin"] } },
        "/admin/users/{id}/unlock": { post: { summary: "Unlock a rate-locked staff user account", tags: ["Admin"] } },
        "/admin/customers/{id}/anonymize": { post: { summary: "Pseudonymize loyalty customer PII while preserving financial ledgers", tags: ["Admin", "Privacy"] } },
        "/admin/retention/purge": { post: { summary: "Purge expired user sessions and aged unreferenced AI chat messages", tags: ["Admin", "Privacy"] } },
        "/admin/audit-logs": { get: { summary: "Paginated immutable audit trail", tags: ["Admin"] } },
        "/admin/pipeline-runs": { get: { summary: "ML analytics pipeline run telemetry & 12-check data-quality contracts", tags: ["Admin", "Analytics"] } },
        "/exports/accounting.csv": { get: { summary: "Accounting journal CSV", tags: ["Exports"] } },
        "/exports/inventory-valuation.csv": { get: { summary: "Live 3,120-SKU inventory valuation CSV", tags: ["Exports"] } },
        "/exports/supplier-variances.csv": { get: { summary: "3-way supplier variance register CSV", tags: ["Exports"] } },
        "/exports/shifts.csv": { get: { summary: "Z-Report shift closeout CSV", tags: ["Exports"] } },
        "/exports/audit-logs.csv": { get: { summary: "Immutable compliance audit log CSV", tags: ["Exports"] } },
        "/exports/ap-invoices.csv": { get: { summary: "AP 3-way match & payment register CSV", tags: ["Exports", "AP"] } },
        "/ap/invoices": {
          get: { summary: "List supplier AP invoices with KPI summary", tags: ["AP"] },
          post: { summary: "Enter supplier invoice & run 3-way PO/GRN match", tags: ["AP"] },
        },
        "/ap/invoices/{id}": { get: { summary: "Supplier AP invoice detail with 3-way match & discrepancies", tags: ["AP"] } },
        "/ap/invoices/{id}/rematch": { post: { summary: "Re-evaluate AP invoice 3-way match against latest GRNs", tags: ["AP"] } },
        "/ap/discrepancies/{id}/resolve": { patch: { summary: "Resolve, dispute, credit-note, or override AP discrepancy", tags: ["AP"] } },
        "/ap/invoices/{id}/approve-payment": { post: { summary: "Finance hard-gated payment approval", tags: ["AP"] } },
        "/ap/invoices/{id}/mark-paid": { post: { summary: "Mark approved AP invoice paid", tags: ["AP"] } },
        "/ap/invoices/{id}/reject": { post: { summary: "Reject unpaid AP invoice", tags: ["AP"] } },
        "/fiscal/journal": { get: { summary: "Query tamper-evident POS fiscal hash-chain journal", tags: ["Fiscal"] } },
        "/fiscal/verify": { get: { summary: "Verify SHA-256 + HMAC fiscal hash-chain integrity", tags: ["Fiscal"] } },
        "/stored-value/accounts": {
          get: { summary: "List stored-value accounts and deferred liability summary", tags: ["StoredValue"] },
          post: { summary: "Issue gift card, store credit, or paper voucher", tags: ["StoredValue"] },
        },
        "/stored-value/accounts/{id}/ledger": { get: { summary: "Stored-value account ledger entries", tags: ["StoredValue"] } },
        "/stored-value/lookup": { post: { summary: "Lookup stored-value account balance by code", tags: ["StoredValue", "POS"] } },
        "/stored-value/accounts/{id}/reload": { post: { summary: "Reload stored-value balance", tags: ["StoredValue"] } },
        "/stored-value/accounts/{id}/status": { patch: { summary: "Freeze, unfreeze, or expire stored-value account", tags: ["StoredValue"] } },
        "/locations": {
          get: { summary: "List store inventory locations with stock summaries", tags: ["Inventory", "Transfers"] },
          post: { summary: "Create new inventory location", tags: ["Inventory", "Transfers"] },
        },
        "/locations/restock-pulls": { get: { summary: "Backroom-to-sales-floor replenishment pull queue", tags: ["Inventory", "Transfers"] } },
        "/locations/balances": { get: { summary: "Per-location product stock balances", tags: ["Inventory", "Transfers"] } },
        "/transfers": {
          get: { summary: "List inter-location stock transfers", tags: ["Transfers"] },
          post: { summary: "Create draft inter-location stock transfer", tags: ["Transfers"] },
        },
        "/transfers/{id}": { get: { summary: "Stock transfer detail with lines and discrepancies", tags: ["Transfers"] } },
        "/transfers/{id}/dispatch": { post: { summary: "Dispatch transfer and deduct source location stock", tags: ["Transfers"] } },
        "/transfers/{id}/receive": { post: { summary: "Receive transfer and evaluate in-transit discrepancies", tags: ["Transfers"] } },
        "/transfers/discrepancies/{id}/resolve": { patch: { summary: "Resolve in-transit transfer discrepancy", tags: ["Transfers"] } },
        "/transfers/{id}/close": { post: { summary: "Close transfer after all discrepancies resolved", tags: ["Transfers"] } },
        "/exports/fiscal-journal.csv": { get: { summary: "POS fiscal hash-chain register CSV", tags: ["Exports", "Fiscal"] } },
        "/exports/fiscal-journal.json": { get: { summary: "POS fiscal hash-chain register JSON with verification", tags: ["Exports", "Fiscal"] } },
        "/exports/stored-value-liability.csv": { get: { summary: "Stored-value deferred liability CSV", tags: ["Exports", "StoredValue"] } },
        "/exports/stock-transfers.csv": { get: { summary: "Inter-location stock transfers & shrink CSV", tags: ["Exports", "Transfers"] } },
        "/exports/low-stock-alerts.csv": { get: { summary: "Low-stock auto-alert queue & reorder exposure CSV", tags: ["Exports", "Alerts"] } },
        "/integrations/pos/heartbeat": { post: { summary: "External POS connector heartbeat", tags: ["POS Connectors"] } },
        "/integrations/pos/sales": { post: { summary: "Ingest single external POS sale, refund, or void event", tags: ["POS Connectors"] } },
        "/integrations/pos/events/batch": { post: { summary: "Batch ingest external POS events", tags: ["POS Connectors"] } },
        "/pos-connectors": { get: { summary: "List external POS connectors and sync health", tags: ["POS Connectors"] }, post: { summary: "Create external POS connector & mint API key", tags: ["POS Connectors"] } },
        "/pos-connectors/{id}/rotate-key": { post: { summary: "Rotate external POS connector API key", tags: ["POS Connectors"] } },
        "/pos-connectors/{id}/status": { patch: { summary: "Update external POS connector status", tags: ["POS Connectors"] } },
        "/pos-connectors/{id}/test-sale": { post: { summary: "Simulate live external POS sale or refund event", tags: ["POS Connectors"] } },
        "/pos-connectors/events/{eventId}/replay": { post: { summary: "Replay failed or dead-letter external POS sync event", tags: ["POS Connectors"] } },
        "/inventory/low-stock-alerts": { get: { summary: "List low-stock auto-alerts grouped by supplier", tags: ["Inventory", "Alerts"] } },
        "/inventory/products/{id}/reorder-threshold": { patch: { summary: "Configure product reorder point and target stock threshold", tags: ["Inventory", "Alerts"] } },
        "/inventory/low-stock-alerts/{id}": { patch: { summary: "Acknowledge, snooze, or resolve low-stock alert", tags: ["Inventory", "Alerts"] } },
        "/inventory/low-stock-alerts/create-pos": { post: { summary: "Create supplier-grouped approved POs from low-stock alerts", tags: ["Inventory", "Alerts"] } },
        "/inventory/low-stock-alerts/scan": { post: { summary: "Scan active catalog for low-stock alerts", tags: ["Inventory", "Alerts"] } },
        "/events/stock-stream": { get: { summary: "Live Server-Sent Events stream for stock and low-stock alerts", tags: ["Live Events"] } },
        "/telemetry/events": {
          post: { summary: "Ingest privacy-safe UX behavior and friction events batch", tags: ["UX Telemetry"] },
          delete: { summary: "Purge aged UX telemetry events (owner-only)", tags: ["UX Telemetry", "Privacy"] },
        },
        "/telemetry/summary": { get: { summary: "Aggregated usability health, feature friction scores, hotspots & recommendations (owner-only)", tags: ["UX Telemetry"] } },
        "/exports/ux-telemetry.csv": { get: { summary: "UX feature usability & friction leaderboard CSV (owner-only)", tags: ["Exports", "UX Telemetry"] } },
        "/exports/ux-telemetry.json": { get: { summary: "UX telemetry dashboard JSON snapshot (owner-only)", tags: ["Exports", "UX Telemetry"] } },
        "/openapi.json": { get: { summary: "Machine-readable OpenAPI 3.1 contract specification", tags: ["SRE"] } },
      };

      const paths: Record<string, Record<string, unknown>> = {};
      for (const route of app.registeredRoutes) {
        const relativePath = route.url
          .replace(/^\/api/, "")
          .replace(/:([A-Za-z0-9_]+)/g, "{$1}");
        const methodKey = route.method.toLowerCase();
        const curated = curatedPaths[relativePath]?.[methodKey];
        const pathParams = Array.from(relativePath.matchAll(/\{([A-Za-z0-9_]+)\}/g)).map((m) => ({
          name: m[1],
          in: "path",
          required: true,
          schema: { type: "string" },
        }));
        const seg = relativePath.split("/").filter(Boolean)[0] ?? "General";
        const autoTag = seg.charAt(0).toUpperCase() + seg.slice(1);

        if (!paths[relativePath]) paths[relativePath] = {};
        paths[relativePath][methodKey] = {
          summary: curated?.summary ?? `${route.method} ${relativePath}`,
          tags: curated?.tags ?? [autoTag],
          ...(pathParams.length > 0 ? { parameters: pathParams } : {}),
          responses: curated?.responses ?? {
            "200": { description: "Successful response" },
            "401": { description: "Authentication required" },
            "403": { description: "Insufficient permissions" },
          },
        };
      }

      return {
        openapi: "3.1.0",
        info: {
          title: "SupermarketOS Retail Operations, Offline POS & BI API",
          version: "2.0.0",
          description:
            "Integer-cent packaged-goods supermarket ERP/POS/BI API with RBAC, FEFO batch depletion, 3-way GRN matching, Loyalty CRM, and AI Copilot.",
        },
        servers: [{ url: "/api", description: "Same-origin API base" }],
        components: {
          securitySchemes: {
            cookieAuth: { type: "apiKey", in: "cookie", name: "smos_session" },
            bearerAuth: { type: "http", scheme: "bearer" },
          },
        },
        paths,
      };
    }
  );
}
