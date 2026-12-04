import type {
  ApDiscrepancySeverity,
  ApDiscrepancyType,
  ApLineMatchStatus,
  SupplierInvoiceDetailDto,
  SupplierInvoiceDiscrepancyDto,
  SupplierInvoiceDiscrepancyStatus,
  SupplierInvoiceLineDto,
  SupplierInvoiceLinkedGrnDto,
  SupplierInvoiceLinkedPoDto,
  SupplierInvoiceMatchStatus,
  SupplierInvoicePaymentStatus,
  SupplierInvoiceSummaryDto,
  ThreeWayMatchLineInput,
  ThreeWayMatchPoLineInput,
  UnitMode,
} from "@supermarket/shared";
import {
  ApproveApPaymentSchema,
  computeInventoryValueCents,
  CreateSupplierInvoiceSchema,
  evaluateThreeWayMatch,
  generateUuidV7,
  MarkApInvoicePaidSchema,
  RejectApInvoiceSchema,
  ResolveApDiscrepancySchema,
} from "@supermarket/shared";
import { and, asc, desc, eq, inArray, ne, sql, type SQL } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { getPgErrorCode } from "../app.js";
import {
  auditLogs,
  db,
  goodsReceipts,
  grnLines,
  products,
  purchaseOrderLines,
  purchaseOrders,
  supplierInvoiceDiscrepancies,
  supplierInvoiceLines,
  supplierInvoices,
  suppliers,
} from "../db/index.js";
import { requireRole } from "../plugins/auth.js";

type DbOrTx = Pick<typeof db, "select" | "insert" | "update" | "delete" | "execute">;

const UuidSchema = z.string().uuid();

const VALID_PAYMENT_STATUSES = new Set<SupplierInvoicePaymentStatus>([
  "blocked_discrepancy",
  "pending_review",
  "approved_for_payment",
  "paid",
  "disputed",
  "rejected",
]);

const VALID_MATCH_STATUSES = new Set<SupplierInvoiceMatchStatus>([
  "pending",
  "matched",
  "discrepancy_hold",
  "resolved_override",
]);

function discrepancyKey(
  lineId: string | null | undefined,
  productId: string | null | undefined,
  discrepancyType: string
): string {
  return `${lineId ?? ""}::${productId ?? ""}::${discrepancyType}`;
}

function toIsoStringOrNull(val: Date | string | null | undefined): string | null {
  if (!val) return null;
  return val instanceof Date ? val.toISOString() : String(val);
}

function toIsoString(val: Date | string): string {
  return val instanceof Date ? val.toISOString() : String(val);
}

/**
 * Loads PO ordered lines, cumulative billable GRN received units (paid_cases * case_qty + loose_units),
 * and cumulative prior non-rejected AP invoiced units for three-way matching.
 */
async function loadPoThreeWayContextTx(
  tx: DbOrTx,
  poId: string,
  currentInvoiceId?: string
): Promise<ThreeWayMatchPoLineInput[]> {
  const [poLineRows, grnAggRows, poInvoiceRows] = await Promise.all([
    tx
      .select({
        productId: purchaseOrderLines.productId,
        caseQty: purchaseOrderLines.caseQty,
        orderedCases: purchaseOrderLines.orderedCases,
        unitCostCents: purchaseOrderLines.unitCostCents,
        unitMode: products.unitMode,
      })
      .from(purchaseOrderLines)
      .innerJoin(products, eq(purchaseOrderLines.productId, products.id))
      .where(eq(purchaseOrderLines.poId, poId)),
    tx
      .select({
        productId: grnLines.productId,
        receivedUnits: sql<number>`coalesce(sum(${grnLines.paidCases} * ${grnLines.caseQty} + ${grnLines.looseUnits}), 0)::int`,
      })
      .from(grnLines)
      .innerJoin(goodsReceipts, eq(grnLines.grnId, goodsReceipts.id))
      .where(eq(goodsReceipts.poId, poId))
      .groupBy(grnLines.productId),
    tx
      .select({
        id: supplierInvoices.id,
      })
      .from(supplierInvoices)
      .where(and(eq(supplierInvoices.poId, poId), ne(supplierInvoices.paymentStatus, "rejected")))
      .orderBy(asc(supplierInvoices.createdAt), asc(supplierInvoices.id)),
  ]);

  let priorInvoiceIds = poInvoiceRows.map((r) => r.id);
  if (currentInvoiceId) {
    const idx = priorInvoiceIds.indexOf(currentInvoiceId);
    priorInvoiceIds = idx >= 0 ? priorInvoiceIds.slice(0, idx) : priorInvoiceIds;
  }

  const priorInvoicedRows =
    priorInvoiceIds.length > 0
      ? await tx
          .select({
            productId: supplierInvoiceLines.productId,
            invoicedUnits: sql<number>`coalesce(sum(${supplierInvoiceLines.invoicedQtyUnits}), 0)::int`,
          })
          .from(supplierInvoiceLines)
          .where(inArray(supplierInvoiceLines.supplierInvoiceId, priorInvoiceIds))
          .groupBy(supplierInvoiceLines.productId)
      : [];

  const grnReceivedMap = new Map(grnAggRows.map((r) => [r.productId, Number(r.receivedUnits ?? 0)]));
  const priorInvoicedMap = new Map(
    priorInvoicedRows.map((r) => [r.productId, Number(r.invoicedUnits ?? 0)])
  );

  const poByProduct = new Map<string, ThreeWayMatchPoLineInput>();
  for (const pl of poLineRows) {
    const orderedUnits = Math.max(0, pl.orderedCases * pl.caseQty);
    const existing = poByProduct.get(pl.productId);
    if (existing) {
      existing.poOrderedUnits += orderedUnits;
      if (pl.unitCostCents > existing.poUnitCostCents) {
        existing.poUnitCostCents = pl.unitCostCents;
      }
    } else {
      poByProduct.set(pl.productId, {
        productId: pl.productId,
        poOrderedUnits: orderedUnits,
        poUnitCostCents: pl.unitCostCents,
        grnReceivedUnits: grnReceivedMap.get(pl.productId) ?? 0,
        priorInvoicedUnits: priorInvoicedMap.get(pl.productId) ?? 0,
        unitMode: (pl.unitMode ?? "each") as UnitMode,
      });
    }
  }
  return Array.from(poByProduct.values());
}

/**
 * Recomputes invoice credit note totals, approved payable, remaining blocking discrepancy count/exposure,
 * and match/payment statuses from the persisted supplier_invoice_discrepancies rows.
 */
async function recomputeInvoiceDiscrepancyStateTx(
  tx: DbOrTx,
  invoice: typeof supplierInvoices.$inferSelect
): Promise<typeof supplierInvoices.$inferSelect> {
  const allDiscs = await tx
    .select()
    .from(supplierInvoiceDiscrepancies)
    .where(eq(supplierInvoiceDiscrepancies.supplierInvoiceId, invoice.id));

  const rawCreditCents = allDiscs.reduce((sum, d) => {
    if (d.status === "credit_note_applied" || d.status === "short_pay_approved") {
      return sum + Math.max(0, Number(d.adjustmentCents ?? 0));
    }
    return sum;
  }, 0);
  const creditNoteCents = Math.min(invoice.totalBilledCents, rawCreditCents);
  const approvedPayableCents = Math.max(0, invoice.totalBilledCents - creditNoteCents);

  const blockingRemaining = allDiscs.filter(
    (d) => d.severity === "blocking" && (d.status === "open" || d.status === "disputed")
  );
  const discrepancyCount = blockingRemaining.length;
  const discrepancyExposureCents = blockingRemaining.reduce(
    (sum, d) => sum + Math.max(0, Number(d.exposureCents ?? 0)),
    0
  );
  const anyOverriddenOrWrittenOff = allDiscs.some(
    (d) => d.status === "overridden" || d.status === "written_off"
  );

  const nextMatchStatus: SupplierInvoiceMatchStatus =
    discrepancyCount > 0 ? "discrepancy_hold" : anyOverriddenOrWrittenOff ? "resolved_override" : "matched";

  let nextPaymentStatus = invoice.paymentStatus as SupplierInvoicePaymentStatus;
  if (
    invoice.paymentStatus !== "paid" &&
    invoice.paymentStatus !== "rejected" &&
    invoice.paymentStatus !== "approved_for_payment"
  ) {
    if (discrepancyCount > 0) {
      nextPaymentStatus = blockingRemaining.every((d) => d.status === "disputed")
        ? "disputed"
        : "blocked_discrepancy";
    } else {
      nextPaymentStatus = "pending_review";
    }
  }

  const [updated] = await tx
    .update(supplierInvoices)
    .set({
      creditNoteCents,
      approvedPayableCents,
      matchStatus: nextMatchStatus,
      paymentStatus: nextPaymentStatus,
      discrepancyCount,
      discrepancyExposureCents,
      updatedAt: new Date(),
    })
    .where(eq(supplierInvoices.id, invoice.id))
    .returning();

  return updated;
}

/**
 * Shared 3-way rematch core for both single-invoice rematch and GRN auto-reconciliation.
 * Caller must already hold row locks on the PO (if linked) and invoice.
 */
async function rematchLockedInvoiceTx(
  tx: DbOrTx,
  lockedInv: typeof supplierInvoices.$inferSelect,
  actorName: string,
  actorUserId: string | null,
  auditAction: "ap_invoice_rematched" | "ap_invoice_auto_reconciled"
): Promise<{
  updatedInvoice: typeof supplierInvoices.$inferSelect;
  autoClearedCount: number;
}> {
  const existingLines = await tx
    .select({
      id: supplierInvoiceLines.id,
      productId: supplierInvoiceLines.productId,
      invoicedQtyUnits: supplierInvoiceLines.invoicedQtyUnits,
      invoicedUnitCostCents: supplierInvoiceLines.invoicedUnitCostCents,
      lineTotalCents: supplierInvoiceLines.lineTotalCents,
      sku: products.sku,
      productName: products.name,
      unitMode: products.unitMode,
    })
    .from(supplierInvoiceLines)
    .innerJoin(products, eq(supplierInvoiceLines.productId, products.id))
    .where(eq(supplierInvoiceLines.supplierInvoiceId, lockedInv.id))
    .orderBy(asc(supplierInvoiceLines.createdAt), asc(supplierInvoiceLines.id));

  const existingDiscs = await tx
    .select()
    .from(supplierInvoiceDiscrepancies)
    .where(eq(supplierInvoiceDiscrepancies.supplierInvoiceId, lockedInv.id))
    .for("update");

  const poLines = lockedInv.poId
    ? await loadPoThreeWayContextTx(tx, lockedInv.poId, lockedInv.id)
    : [];

  const lineInputs: ThreeWayMatchLineInput[] = existingLines.map((l, idx) => ({
    lineId: l.id,
    lineIndex: idx,
    productId: l.productId,
    sku: l.sku,
    productName: l.productName,
    invoicedQtyUnits: l.invoicedQtyUnits,
    invoicedUnitCostCents: l.invoicedUnitCostCents,
    lineTotalCents: l.lineTotalCents,
    unitMode: (l.unitMode ?? "each") as UnitMode,
  }));

  const matchRes = evaluateThreeWayMatch({
    hasPo: Boolean(lockedInv.poId),
    totalBilledCents: lockedInv.totalBilledCents,
    poLines,
    lines: lineInputs,
  });

  for (const lr of matchRes.lineResults) {
    if (!lr.lineId) continue;
    await tx
      .update(supplierInvoiceLines)
      .set({
        poOrderedUnits: lr.poOrderedUnits,
        grnReceivedUnits: lr.grnReceivedUnits,
        priorInvoicedUnits: lr.priorInvoicedUnits,
        poUnitCostCents: lr.poUnitCostCents,
        lineMatchStatus: lr.lineMatchStatus,
      })
      .where(eq(supplierInvoiceLines.id, lr.lineId));
  }

  const newByKey = new Map(
    matchRes.discrepancies.map((d) => [
      discrepancyKey(d.lineId, d.productId, d.discrepancyType),
      d,
    ])
  );
  const handledKeys = new Set<string>();
  const now = new Date();
  let autoClearedCount = 0;

  for (const disc of existingDiscs) {
    const key = discrepancyKey(
      disc.supplierInvoiceLineId,
      disc.productId,
      disc.discrepancyType
    );
    const matchedNew = newByKey.get(key);
    if (matchedNew) {
      handledKeys.add(key);
      if (disc.status === "open" || disc.status === "disputed") {
        await tx
          .update(supplierInvoiceDiscrepancies)
          .set({
            severity: matchedNew.severity,
            exposureCents: matchedNew.exposureCents,
            message: matchedNew.message,
          })
          .where(eq(supplierInvoiceDiscrepancies.id, disc.id));
      } else if (disc.status === "auto_cleared_by_grn") {
        await tx
          .update(supplierInvoiceDiscrepancies)
          .set({
            status: "open",
            severity: matchedNew.severity,
            exposureCents: matchedNew.exposureCents,
            message: matchedNew.message,
            resolvedBy: null,
            resolvedByUserId: null,
            resolvedAt: null,
          })
          .where(eq(supplierInvoiceDiscrepancies.id, disc.id));
      }
    } else if (disc.status === "open" || disc.status === "disputed") {
      await tx
        .update(supplierInvoiceDiscrepancies)
        .set({
          status: "auto_cleared_by_grn",
          resolutionNote:
            disc.resolutionNote ||
            "Auto-cleared after cumulative GRN delivery satisfied billed quantity.",
          resolvedBy: actorName,
          resolvedByUserId: actorUserId,
          resolvedAt: now,
        })
        .where(eq(supplierInvoiceDiscrepancies.id, disc.id));
      autoClearedCount += 1;
    }
  }

  const toInsert: (typeof supplierInvoiceDiscrepancies.$inferInsert)[] = [];
  for (const d of matchRes.discrepancies) {
    const key = discrepancyKey(d.lineId, d.productId, d.discrepancyType);
    if (handledKeys.has(key)) continue;
    toInsert.push({
      supplierInvoiceId: lockedInv.id,
      supplierInvoiceLineId: d.lineId,
      productId: d.productId,
      discrepancyType: d.discrepancyType,
      severity: d.severity,
      status: "open",
      exposureCents: d.exposureCents,
      adjustmentCents: 0,
      message: d.message,
    });
  }
  if (toInsert.length > 0) {
    await tx.insert(supplierInvoiceDiscrepancies).values(toInsert);
  }

  const updatedInvoice = await recomputeInvoiceDiscrepancyStateTx(tx, lockedInv);

  await tx.insert(auditLogs).values({
    actor: actorName,
    actorUserId,
    action: auditAction,
    entityType: "supplier_invoice",
    entityId: lockedInv.id,
    detailsJson: {
      invoiceNumber: lockedInv.invoiceNumber,
      poId: lockedInv.poId,
      previousPaymentStatus: lockedInv.paymentStatus,
      paymentStatus: updatedInvoice.paymentStatus,
      matchStatus: updatedInvoice.matchStatus,
      discrepancyCount: updatedInvoice.discrepancyCount,
      discrepancyExposureCents: updatedInvoice.discrepancyExposureCents,
      autoClearedCount,
      insertedDiscrepancies: toInsert.length,
    },
  });

  return { updatedInvoice, autoClearedCount };
}

/**
 * Re-evaluates blocked or disputed AP invoices linked to a Purchase Order inside an active
 * transaction (typically triggered when a new GRN posts), auto-clearing satisfied holds.
 */
export async function reconcileBlockedApInvoicesForPoTx(
  tx: DbOrTx,
  poId: string,
  actorName: string,
  actorUserId: string | null = null
): Promise<{
  reconciledCount: number;
  clearedCount: number;
  updatedInvoiceIds: string[];
}> {
  const blockedInvoices = await tx
    .select()
    .from(supplierInvoices)
    .where(
      and(
        eq(supplierInvoices.poId, poId),
        inArray(supplierInvoices.paymentStatus, ["blocked_discrepancy", "disputed"])
      )
    )
    .orderBy(asc(supplierInvoices.createdAt), asc(supplierInvoices.id))
    .for("update");

  let reconciledCount = 0;
  let clearedCount = 0;
  const updatedInvoiceIds: string[] = [];

  for (const inv of blockedInvoices) {
    const res = await rematchLockedInvoiceTx(
      tx,
      inv,
      actorName,
      actorUserId,
      "ap_invoice_auto_reconciled"
    );
    reconciledCount += 1;
    updatedInvoiceIds.push(inv.id);
    if (res.updatedInvoice.paymentStatus === "pending_review") {
      clearedCount += 1;
    }
  }

  return { reconciledCount, clearedCount, updatedInvoiceIds };
}

async function loadSupplierInvoiceDetail(
  executor: DbOrTx,
  invoiceId: string
): Promise<SupplierInvoiceDetailDto | null> {
  const [invRow] = await executor
    .select({
      id: supplierInvoices.id,
      supplierId: supplierInvoices.supplierId,
      supplierName: suppliers.name,
      poId: supplierInvoices.poId,
      poNumber: purchaseOrders.poNumber,
      invoiceNumber: supplierInvoices.invoiceNumber,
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
      enteredByUserId: supplierInvoices.enteredByUserId,
      approvedBy: supplierInvoices.approvedBy,
      approvedAt: supplierInvoices.approvedAt,
      paidBy: supplierInvoices.paidBy,
      paidAt: supplierInvoices.paidAt,
      paymentReference: supplierInvoices.paymentReference,
      notes: supplierInvoices.notes,
      createdAt: supplierInvoices.createdAt,
      updatedAt: supplierInvoices.updatedAt,
    })
    .from(supplierInvoices)
    .innerJoin(suppliers, eq(supplierInvoices.supplierId, suppliers.id))
    .leftJoin(purchaseOrders, eq(supplierInvoices.poId, purchaseOrders.id))
    .where(eq(supplierInvoices.id, invoiceId))
    .limit(1);

  if (!invRow) return null;

  const [lineRows, discRows, linkedGrnRows, linkedPoRows] = await Promise.all([
    executor
      .select({
        id: supplierInvoiceLines.id,
        supplierInvoiceId: supplierInvoiceLines.supplierInvoiceId,
        productId: supplierInvoiceLines.productId,
        sku: products.sku,
        productName: products.name,
        unitMode: products.unitMode,
        poOrderedUnits: supplierInvoiceLines.poOrderedUnits,
        grnReceivedUnits: supplierInvoiceLines.grnReceivedUnits,
        priorInvoicedUnits: supplierInvoiceLines.priorInvoicedUnits,
        invoicedQtyUnits: supplierInvoiceLines.invoicedQtyUnits,
        poUnitCostCents: supplierInvoiceLines.poUnitCostCents,
        invoicedUnitCostCents: supplierInvoiceLines.invoicedUnitCostCents,
        lineTotalCents: supplierInvoiceLines.lineTotalCents,
        lineMatchStatus: supplierInvoiceLines.lineMatchStatus,
      })
      .from(supplierInvoiceLines)
      .innerJoin(products, eq(supplierInvoiceLines.productId, products.id))
      .where(eq(supplierInvoiceLines.supplierInvoiceId, invoiceId))
      .orderBy(asc(supplierInvoiceLines.createdAt), asc(products.sku)),
    executor
      .select({
        id: supplierInvoiceDiscrepancies.id,
        supplierInvoiceId: supplierInvoiceDiscrepancies.supplierInvoiceId,
        supplierInvoiceLineId: supplierInvoiceDiscrepancies.supplierInvoiceLineId,
        productId: supplierInvoiceDiscrepancies.productId,
        sku: products.sku,
        productName: products.name,
        discrepancyType: supplierInvoiceDiscrepancies.discrepancyType,
        severity: supplierInvoiceDiscrepancies.severity,
        status: supplierInvoiceDiscrepancies.status,
        exposureCents: supplierInvoiceDiscrepancies.exposureCents,
        adjustmentCents: supplierInvoiceDiscrepancies.adjustmentCents,
        creditNoteNumber: supplierInvoiceDiscrepancies.creditNoteNumber,
        resolutionNote: supplierInvoiceDiscrepancies.resolutionNote,
        message: supplierInvoiceDiscrepancies.message,
        resolvedBy: supplierInvoiceDiscrepancies.resolvedBy,
        resolvedAt: supplierInvoiceDiscrepancies.resolvedAt,
        createdAt: supplierInvoiceDiscrepancies.createdAt,
      })
      .from(supplierInvoiceDiscrepancies)
      .leftJoin(products, eq(supplierInvoiceDiscrepancies.productId, products.id))
      .where(eq(supplierInvoiceDiscrepancies.supplierInvoiceId, invoiceId))
      .orderBy(asc(supplierInvoiceDiscrepancies.createdAt)),
    invRow.poId
      ? executor
          .select({
            id: goodsReceipts.id,
            invoiceNumber: goodsReceipts.invoiceNumber,
            deliveryNoteNumber: goodsReceipts.deliveryNoteNumber,
            receiptMode: goodsReceipts.receiptMode,
            receivedBy: goodsReceipts.receivedBy,
            receivedAt: goodsReceipts.receivedAt,
            totalInvoiceCents: goodsReceipts.totalInvoiceCents,
          })
          .from(goodsReceipts)
          .where(eq(goodsReceipts.poId, invRow.poId))
          .orderBy(desc(goodsReceipts.receivedAt))
      : Promise.resolve([]),
    invRow.poId
      ? executor
          .select({
            id: purchaseOrders.id,
            poNumber: purchaseOrders.poNumber,
            status: purchaseOrders.status,
            totalCases: purchaseOrders.totalCases,
            estimatedCostCents: purchaseOrders.estimatedCostCents,
            createdAt: purchaseOrders.createdAt,
          })
          .from(purchaseOrders)
          .where(eq(purchaseOrders.id, invRow.poId))
          .limit(1)
      : Promise.resolve([]),
  ]);

  const invoice: SupplierInvoiceSummaryDto = {
    id: invRow.id,
    supplierId: invRow.supplierId,
    supplierName: invRow.supplierName,
    poId: invRow.poId,
    poNumber: invRow.poNumber ?? null,
    invoiceNumber: invRow.invoiceNumber,
    invoiceDate: String(invRow.invoiceDate),
    dueDate: invRow.dueDate ? String(invRow.dueDate) : null,
    totalBilledCents: invRow.totalBilledCents,
    creditNoteCents: invRow.creditNoteCents,
    approvedPayableCents: invRow.approvedPayableCents,
    matchStatus: invRow.matchStatus as SupplierInvoiceMatchStatus,
    paymentStatus: invRow.paymentStatus as SupplierInvoicePaymentStatus,
    discrepancyCount: invRow.discrepancyCount,
    discrepancyExposureCents: invRow.discrepancyExposureCents,
    enteredBy: invRow.enteredBy,
    enteredByUserId: invRow.enteredByUserId,
    approvedBy: invRow.approvedBy,
    approvedAt: toIsoStringOrNull(invRow.approvedAt),
    paidBy: invRow.paidBy,
    paidAt: toIsoStringOrNull(invRow.paidAt),
    paymentReference: invRow.paymentReference,
    notes: invRow.notes,
    createdAt: toIsoString(invRow.createdAt),
    updatedAt: toIsoString(invRow.updatedAt),
  };

  const lines: SupplierInvoiceLineDto[] = lineRows.map((l) => ({
    id: l.id,
    supplierInvoiceId: l.supplierInvoiceId,
    productId: l.productId,
    sku: l.sku,
    productName: l.productName,
    unitMode: (l.unitMode ?? "each") as UnitMode,
    poOrderedUnits: l.poOrderedUnits,
    grnReceivedUnits: l.grnReceivedUnits,
    priorInvoicedUnits: l.priorInvoicedUnits,
    invoicedQtyUnits: l.invoicedQtyUnits,
    poUnitCostCents: l.poUnitCostCents,
    invoicedUnitCostCents: l.invoicedUnitCostCents,
    lineTotalCents: l.lineTotalCents,
    lineMatchStatus: l.lineMatchStatus as ApLineMatchStatus,
  }));

  const discrepancies: SupplierInvoiceDiscrepancyDto[] = discRows.map((d) => ({
    id: d.id,
    supplierInvoiceId: d.supplierInvoiceId,
    supplierInvoiceLineId: d.supplierInvoiceLineId,
    productId: d.productId,
    sku: d.sku ?? null,
    productName: d.productName ?? null,
    discrepancyType: d.discrepancyType as ApDiscrepancyType,
    severity: d.severity as ApDiscrepancySeverity,
    status: d.status as SupplierInvoiceDiscrepancyStatus,
    exposureCents: d.exposureCents,
    adjustmentCents: d.adjustmentCents,
    creditNoteNumber: d.creditNoteNumber,
    resolutionNote: d.resolutionNote,
    message: d.message,
    resolvedBy: d.resolvedBy,
    resolvedAt: toIsoStringOrNull(d.resolvedAt),
    createdAt: toIsoString(d.createdAt),
  }));

  const linkedGrns: SupplierInvoiceLinkedGrnDto[] = linkedGrnRows.map((g) => ({
    id: g.id,
    invoiceNumber: g.invoiceNumber,
    deliveryNoteNumber: g.deliveryNoteNumber,
    receiptMode: g.receiptMode,
    receivedBy: g.receivedBy,
    receivedAt: toIsoString(g.receivedAt),
    totalInvoiceCents: g.totalInvoiceCents,
  }));

  const poRow = linkedPoRows[0];
  const purchaseOrder: SupplierInvoiceLinkedPoDto | null = poRow
    ? {
        id: poRow.id,
        poNumber: poRow.poNumber,
        status: poRow.status,
        totalCases: poRow.totalCases,
        estimatedCostCents: poRow.estimatedCostCents,
        createdAt: toIsoString(poRow.createdAt),
      }
    : null;

  return {
    invoice,
    lines,
    discrepancies,
    linkedGrns,
    purchaseOrder,
  };
}

export async function apRoutes(app: FastifyInstance) {
  const apReadRoles = [requireRole(["owner", "manager", "accountant"])];
  const financeApproveRoles = [requireRole(["owner", "accountant"])];

  // 1. AP Invoice Register with KPI Summary
  app.get("/api/ap/invoices", { preHandler: apReadRoles }, async (req, reply) => {
    const q = req.query as {
      paymentStatus?: string;
      matchStatus?: string;
      supplierId?: string;
      poId?: string;
    };

    const conditions: SQL[] = [];
    if (q.paymentStatus && q.paymentStatus !== "all") {
      if (!VALID_PAYMENT_STATUSES.has(q.paymentStatus as SupplierInvoicePaymentStatus)) {
        return reply.status(400).send({ error: "Invalid paymentStatus filter." });
      }
      conditions.push(eq(supplierInvoices.paymentStatus, q.paymentStatus));
    }
    if (q.matchStatus && q.matchStatus !== "all") {
      if (!VALID_MATCH_STATUSES.has(q.matchStatus as SupplierInvoiceMatchStatus)) {
        return reply.status(400).send({ error: "Invalid matchStatus filter." });
      }
      conditions.push(eq(supplierInvoices.matchStatus, q.matchStatus));
    }
    if (q.supplierId && q.supplierId !== "all") {
      if (!UuidSchema.safeParse(q.supplierId).success) {
        return reply.status(400).send({ error: "Invalid supplierId filter." });
      }
      conditions.push(eq(supplierInvoices.supplierId, q.supplierId));
    }
    if (q.poId && q.poId !== "all") {
      if (!UuidSchema.safeParse(q.poId).success) {
        return reply.status(400).send({ error: "Invalid poId filter." });
      }
      conditions.push(eq(supplierInvoices.poId, q.poId));
    }

    const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

    const [rows, summaryRows] = await Promise.all([
      db
        .select({
          id: supplierInvoices.id,
          supplierId: supplierInvoices.supplierId,
          supplierName: suppliers.name,
          poId: supplierInvoices.poId,
          poNumber: purchaseOrders.poNumber,
          invoiceNumber: supplierInvoices.invoiceNumber,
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
          enteredByUserId: supplierInvoices.enteredByUserId,
          approvedBy: supplierInvoices.approvedBy,
          approvedAt: supplierInvoices.approvedAt,
          paidBy: supplierInvoices.paidBy,
          paidAt: supplierInvoices.paidAt,
          paymentReference: supplierInvoices.paymentReference,
          notes: supplierInvoices.notes,
          createdAt: supplierInvoices.createdAt,
          updatedAt: supplierInvoices.updatedAt,
        })
        .from(supplierInvoices)
        .innerJoin(suppliers, eq(supplierInvoices.supplierId, suppliers.id))
        .leftJoin(purchaseOrders, eq(supplierInvoices.poId, purchaseOrders.id))
        .where(whereClause)
        .orderBy(desc(supplierInvoices.createdAt))
        .limit(200),
      db
        .select({
          paymentStatus: supplierInvoices.paymentStatus,
          cnt: sql<number>`count(*)::int`,
          billedCents: sql<number>`coalesce(sum(${supplierInvoices.totalBilledCents}), 0)::bigint`,
          payableCents: sql<number>`coalesce(sum(${supplierInvoices.approvedPayableCents}), 0)::bigint`,
          exposureCents: sql<number>`coalesce(sum(${supplierInvoices.discrepancyExposureCents}), 0)::bigint`,
        })
        .from(supplierInvoices)
        .groupBy(supplierInvoices.paymentStatus),
    ]);

    const summary = {
      totalCount: 0,
      blockedCount: 0,
      pendingReviewCount: 0,
      approvedForPaymentCount: 0,
      paidCount: 0,
      disputedCount: 0,
      rejectedCount: 0,
      blockedExposureCents: 0,
      unresolvedExposureCents: 0,
      pendingReviewPayableCents: 0,
      approvedPayableCents: 0,
      paidTotalCents: 0,
      totalBilledCents: 0,
    };

    for (const s of summaryRows) {
      const cnt = Number(s.cnt ?? 0);
      const billed = Number(s.billedCents ?? 0);
      const payable = Number(s.payableCents ?? 0);
      const exposure = Number(s.exposureCents ?? 0);
      summary.totalCount += cnt;
      if (s.paymentStatus !== "rejected") {
        summary.totalBilledCents += billed;
      }
      if (s.paymentStatus === "blocked_discrepancy") {
        summary.blockedCount += cnt;
        summary.blockedExposureCents += exposure;
        summary.unresolvedExposureCents += exposure;
      } else if (s.paymentStatus === "disputed") {
        summary.disputedCount += cnt;
        summary.unresolvedExposureCents += exposure;
      } else if (s.paymentStatus === "pending_review") {
        summary.pendingReviewCount += cnt;
        summary.pendingReviewPayableCents += payable;
      } else if (s.paymentStatus === "approved_for_payment") {
        summary.approvedForPaymentCount += cnt;
        summary.approvedPayableCents += payable;
      } else if (s.paymentStatus === "paid") {
        summary.paidCount += cnt;
        summary.paidTotalCents += payable;
      } else if (s.paymentStatus === "rejected") {
        summary.rejectedCount += cnt;
      }
    }

    const invoices: SupplierInvoiceSummaryDto[] = rows.map((r) => ({
      id: r.id,
      supplierId: r.supplierId,
      supplierName: r.supplierName,
      poId: r.poId,
      poNumber: r.poNumber ?? null,
      invoiceNumber: r.invoiceNumber,
      invoiceDate: String(r.invoiceDate),
      dueDate: r.dueDate ? String(r.dueDate) : null,
      totalBilledCents: r.totalBilledCents,
      creditNoteCents: r.creditNoteCents,
      approvedPayableCents: r.approvedPayableCents,
      matchStatus: r.matchStatus as SupplierInvoiceMatchStatus,
      paymentStatus: r.paymentStatus as SupplierInvoicePaymentStatus,
      discrepancyCount: r.discrepancyCount,
      discrepancyExposureCents: r.discrepancyExposureCents,
      enteredBy: r.enteredBy,
      enteredByUserId: r.enteredByUserId,
      approvedBy: r.approvedBy,
      approvedAt: toIsoStringOrNull(r.approvedAt),
      paidBy: r.paidBy,
      paidAt: toIsoStringOrNull(r.paidAt),
      paymentReference: r.paymentReference,
      notes: r.notes,
      createdAt: toIsoString(r.createdAt),
      updatedAt: toIsoString(r.updatedAt),
    }));

    return { summary, invoices };
  });

  // 2. AP Invoice Detail (lines, discrepancies, linked GRNs, linked PO)
  app.get("/api/ap/invoices/:id", { preHandler: apReadRoles }, async (req, reply) => {
    const { id } = req.params as { id: string };
    if (!UuidSchema.safeParse(id).success) {
      return reply.status(400).send({ error: "Invalid supplier invoice ID format." });
    }
    const detail = await loadSupplierInvoiceDetail(db, id);
    if (!detail) {
      return reply.status(404).send({ error: "Supplier invoice not found." });
    }
    return detail;
  });

  // 3. Enter Supplier Invoice & Execute 3-Way Match (PO vs. Cumulative GRNs vs. Invoice)
  app.post("/api/ap/invoices", { preHandler: apReadRoles }, async (req, reply) => {
    const parsed = CreateSupplierInvoiceSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: parsed.error.flatten() });
    }
    const data = parsed.data;
    const actorName = req.authUser!.fullName;
    const actorUserId = req.authUser!.id;

    const [sup] = await db
      .select({ id: suppliers.id })
      .from(suppliers)
      .where(eq(suppliers.id, data.supplierId))
      .limit(1);
    if (!sup) {
      return reply.status(404).send({ error: "Supplier not found." });
    }

    const uniquePids = Array.from(new Set(data.lines.map((l) => l.productId)));
    const prodRows = await db
      .select({
        id: products.id,
        sku: products.sku,
        name: products.name,
        unitMode: products.unitMode,
      })
      .from(products)
      .where(inArray(products.id, uniquePids));
    if (prodRows.length !== uniquePids.length) {
      return reply
        .status(400)
        .send({ error: "One or more invoice line productId values do not exist." });
    }
    const prodMap = new Map(prodRows.map((p) => [p.id, p]));

    for (const l of data.lines) {
      if (l.lineTotalCents !== undefined) {
        const prod = prodMap.get(l.productId)!;
        const expectedLineTotalCents = computeInventoryValueCents(
          l.invoicedQtyUnits,
          l.invoicedUnitCostCents,
          prod.unitMode ?? "each"
        );
        if (l.lineTotalCents < expectedLineTotalCents - 1) {
          return reply.status(400).send({
            error: `Line total (${l.lineTotalCents}c) for ${prod.sku} is below quantity × unit cost (${expectedLineTotalCents}c).`,
          });
        }
      }
    }

    let outcome:
      | { errorStatus: 404 | 409; error: string }
      | { errorStatus: null; detail: SupplierInvoiceDetailDto };

    try {
      outcome = await db.transaction(async (tx) => {
        if (data.poId) {
          const [lockedPo] = await tx
            .select({
              id: purchaseOrders.id,
              supplierId: purchaseOrders.supplierId,
              status: purchaseOrders.status,
            })
            .from(purchaseOrders)
            .where(eq(purchaseOrders.id, data.poId))
            .for("update");
          if (!lockedPo) {
            return { errorStatus: 404 as const, error: "Referenced purchase order not found." };
          }
          if (lockedPo.supplierId !== data.supplierId) {
            return {
              errorStatus: 409 as const,
              error: "Supplier invoice supplierId does not match the referenced purchase order supplier.",
            };
          }
        }

        const poLines = data.poId ? await loadPoThreeWayContextTx(tx, data.poId) : [];

        const lineInputs: ThreeWayMatchLineInput[] = data.lines.map((l, idx) => {
          const prod = prodMap.get(l.productId)!;
          return {
            lineId: generateUuidV7(),
            lineIndex: idx,
            productId: l.productId,
            sku: prod.sku,
            productName: prod.name,
            invoicedQtyUnits: l.invoicedQtyUnits,
            invoicedUnitCostCents: l.invoicedUnitCostCents,
            lineTotalCents: l.lineTotalCents,
            unitMode: (prod.unitMode ?? "each") as UnitMode,
          };
        });

        const matchRes = evaluateThreeWayMatch({
          hasPo: Boolean(data.poId),
          poLines,
          lines: lineInputs,
        });

        const [createdInvoice] = await tx
          .insert(supplierInvoices)
          .values({
            supplierId: data.supplierId,
            poId: data.poId ?? null,
            invoiceNumber: data.invoiceNumber,
            invoiceDate: data.invoiceDate,
            dueDate: data.dueDate ?? null,
            totalBilledCents: matchRes.totalBilledCents,
            creditNoteCents: 0,
            approvedPayableCents: matchRes.totalBilledCents,
            matchStatus: matchRes.matchStatus,
            paymentStatus: matchRes.paymentStatus,
            discrepancyCount: matchRes.blockingCount,
            discrepancyExposureCents: matchRes.discrepancyExposureCents,
            enteredBy: actorName,
            enteredByUserId: actorUserId,
            notes: data.notes ?? null,
          })
          .returning();

        await tx.insert(supplierInvoiceLines).values(
          matchRes.lineResults.map((lr) => ({
            id: lr.lineId!,
            supplierInvoiceId: createdInvoice.id,
            productId: lr.productId,
            poOrderedUnits: lr.poOrderedUnits,
            grnReceivedUnits: lr.grnReceivedUnits,
            priorInvoicedUnits: lr.priorInvoicedUnits,
            invoicedQtyUnits: lr.invoicedQtyUnits,
            poUnitCostCents: lr.poUnitCostCents,
            invoicedUnitCostCents: lr.invoicedUnitCostCents,
            lineTotalCents: lr.lineTotalCents,
            lineMatchStatus: lr.lineMatchStatus,
          }))
        );

        if (matchRes.discrepancies.length > 0) {
          await tx.insert(supplierInvoiceDiscrepancies).values(
            matchRes.discrepancies.map((d) => ({
              supplierInvoiceId: createdInvoice.id,
              supplierInvoiceLineId: d.lineId,
              productId: d.productId,
              discrepancyType: d.discrepancyType,
              severity: d.severity,
              status: "open" as const,
              exposureCents: d.exposureCents,
              adjustmentCents: 0,
              message: d.message,
            }))
          );
        }

        await tx.insert(auditLogs).values({
          actor: actorName,
          actorUserId,
          action: "ap_invoice_created",
          entityType: "supplier_invoice",
          entityId: createdInvoice.id,
          detailsJson: {
            supplierId: data.supplierId,
            poId: data.poId ?? null,
            invoiceNumber: data.invoiceNumber,
            totalBilledCents: matchRes.totalBilledCents,
            matchStatus: matchRes.matchStatus,
            paymentStatus: matchRes.paymentStatus,
            discrepancyCount: matchRes.blockingCount,
            discrepancyExposureCents: matchRes.discrepancyExposureCents,
          },
        });

        const detail = await loadSupplierInvoiceDetail(tx, createdInvoice.id);
        return { errorStatus: null, detail: detail! };
      });
    } catch (err) {
      if (getPgErrorCode(err) === "23505") {
        return reply.status(409).send({
          error: `Supplier invoice "${data.invoiceNumber}" already exists for this supplier.`,
        });
      }
      throw err;
    }

    if (outcome.errorStatus) {
      return reply.status(outcome.errorStatus).send({ error: outcome.error });
    }
    return reply.status(201).send(outcome.detail);
  });

  // 4. Re-Run 3-Way Match Against Latest GRNs
  app.post("/api/ap/invoices/:id/rematch", { preHandler: apReadRoles }, async (req, reply) => {
    const { id } = req.params as { id: string };
    if (!UuidSchema.safeParse(id).success) {
      return reply.status(400).send({ error: "Invalid supplier invoice ID format." });
    }
    const actorName = req.authUser!.fullName;
    const actorUserId = req.authUser!.id;

    const outcome = await db.transaction(async (tx) => {
      const [invMeta] = await tx
        .select({ id: supplierInvoices.id, poId: supplierInvoices.poId })
        .from(supplierInvoices)
        .where(eq(supplierInvoices.id, id))
        .limit(1);
      if (!invMeta) {
        return { errorStatus: 404 as const, error: "Supplier invoice not found." };
      }

      // Lock PO before invoice (consistent lock ordering with GRN posting to avoid 40P01 deadlocks)
      if (invMeta.poId) {
        await tx
          .select({ id: purchaseOrders.id })
          .from(purchaseOrders)
          .where(eq(purchaseOrders.id, invMeta.poId))
          .for("update");
      }

      const [lockedInv] = await tx
        .select()
        .from(supplierInvoices)
        .where(eq(supplierInvoices.id, id))
        .for("update");
      if (!lockedInv) {
        return { errorStatus: 404 as const, error: "Supplier invoice not found." };
      }
      if (
        lockedInv.paymentStatus === "paid" ||
        lockedInv.paymentStatus === "rejected" ||
        lockedInv.paymentStatus === "approved_for_payment"
      ) {
        return {
          errorStatus: 409 as const,
          error: `Cannot re-match invoice in "${lockedInv.paymentStatus}" status.`,
        };
      }

      await rematchLockedInvoiceTx(tx, lockedInv, actorName, actorUserId, "ap_invoice_rematched");
      const detail = await loadSupplierInvoiceDetail(tx, lockedInv.id);
      return { errorStatus: null, detail: detail! };
    });

    if (outcome.errorStatus) {
      return reply.status(outcome.errorStatus).send({ error: outcome.error });
    }
    return outcome.detail;
  });

  // 5. Resolve or Dispute an Individual AP Discrepancy
  app.patch(
    "/api/ap/discrepancies/:id/resolve",
    { preHandler: apReadRoles },
    async (req, reply) => {
      const { id } = req.params as { id: string };
      if (!UuidSchema.safeParse(id).success) {
        return reply.status(400).send({ error: "Invalid discrepancy ID format." });
      }
      const parsed = ResolveApDiscrepancySchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.status(400).send({ error: parsed.error.flatten() });
      }
      const data = parsed.data;
      const role = req.authUser!.role;
      const actorName = req.authUser!.fullName;
      const actorUserId = req.authUser!.id;

      if (data.status !== "disputed" && role !== "owner" && role !== "accountant") {
        return reply.status(403).send({
          error: `Only Store Owner or Accountant may resolve an AP discrepancy as "${data.status}".`,
        });
      }

      const outcome = await db.transaction(async (tx) => {
        const [discMeta] = await tx
          .select({
            id: supplierInvoiceDiscrepancies.id,
            supplierInvoiceId: supplierInvoiceDiscrepancies.supplierInvoiceId,
          })
          .from(supplierInvoiceDiscrepancies)
          .where(eq(supplierInvoiceDiscrepancies.id, id))
          .limit(1);
        if (!discMeta) {
          return { errorStatus: 404 as const, error: "AP discrepancy not found." };
        }

        // Lock parent invoice before discrepancy row
        const [lockedInv] = await tx
          .select()
          .from(supplierInvoices)
          .where(eq(supplierInvoices.id, discMeta.supplierInvoiceId))
          .for("update");
        if (!lockedInv) {
          return { errorStatus: 404 as const, error: "Parent supplier invoice not found." };
        }
        if (
          lockedInv.paymentStatus === "paid" ||
          lockedInv.paymentStatus === "rejected" ||
          lockedInv.paymentStatus === "approved_for_payment"
        ) {
          return {
            errorStatus: 409 as const,
            error: `Cannot resolve discrepancies on an invoice with status "${lockedInv.paymentStatus}".`,
          };
        }

        const [lockedDisc] = await tx
          .select()
          .from(supplierInvoiceDiscrepancies)
          .where(eq(supplierInvoiceDiscrepancies.id, id))
          .for("update");
        if (!lockedDisc) {
          return { errorStatus: 404 as const, error: "AP discrepancy not found." };
        }

        let adjustmentCents = 0;
        if (data.status === "credit_note_applied" || data.status === "short_pay_approved") {
          adjustmentCents = data.adjustmentCents ?? lockedDisc.exposureCents;
          if (adjustmentCents <= 0) {
            return {
              errorStatus: 400 as const,
              error: `Resolution "${data.status}" requires a positive adjustmentCents (>= 1c); got ${adjustmentCents}c.`,
            };
          }
          if (lockedDisc.exposureCents > 0 && adjustmentCents < lockedDisc.exposureCents) {
            return {
              errorStatus: 400 as const,
              error: `Resolution "${data.status}" adjustment (${adjustmentCents}c) cannot be less than discrepancy exposure (${lockedDisc.exposureCents}c).`,
            };
          }
        }

        const isDisputed = data.status === "disputed";
        const [updatedDisc] = await tx
          .update(supplierInvoiceDiscrepancies)
          .set({
            status: data.status,
            creditNoteNumber:
              data.status === "credit_note_applied"
                ? data.creditNoteNumber?.trim() ?? null
                : null,
            adjustmentCents,
            resolutionNote: data.resolutionNote?.trim() ?? lockedDisc.resolutionNote,
            resolvedBy: isDisputed ? null : actorName,
            resolvedByUserId: isDisputed ? null : actorUserId,
            resolvedAt: isDisputed ? null : new Date(),
          })
          .where(eq(supplierInvoiceDiscrepancies.id, id))
          .returning();

        const updatedInvoice = await recomputeInvoiceDiscrepancyStateTx(tx, lockedInv);

        await tx.insert(auditLogs).values({
          actor: actorName,
          actorUserId,
          action: "ap_discrepancy_resolved",
          entityType: "supplier_invoice_discrepancy",
          entityId: lockedDisc.id,
          detailsJson: {
            supplierInvoiceId: lockedInv.id,
            invoiceNumber: lockedInv.invoiceNumber,
            discrepancyType: lockedDisc.discrepancyType,
            previousStatus: lockedDisc.status,
            status: data.status,
            creditNoteNumber: updatedDisc.creditNoteNumber,
            adjustmentCents,
            remainingBlockingCount: updatedInvoice.discrepancyCount,
            remainingExposureCents: updatedInvoice.discrepancyExposureCents,
            invoicePaymentStatus: updatedInvoice.paymentStatus,
            invoiceMatchStatus: updatedInvoice.matchStatus,
          },
        });

        const detail = await loadSupplierInvoiceDetail(tx, lockedInv.id);
        const resolvedDiscDto =
          detail?.discrepancies.find((d) => d.id === updatedDisc.id) ?? null;

        return {
          errorStatus: null,
          discrepancy: resolvedDiscDto,
          detail: detail!,
        };
      });

      if (outcome.errorStatus) {
        return reply.status(outcome.errorStatus).send({ error: outcome.error });
      }
      return {
        discrepancy: outcome.discrepancy,
        ...outcome.detail,
      };
    }
  );

  // 6. Finance Hard Gate: Approve Matched Invoice for Payment
  app.post(
    "/api/ap/invoices/:id/approve-payment",
    { preHandler: financeApproveRoles },
    async (req, reply) => {
      const { id } = req.params as { id: string };
      if (!UuidSchema.safeParse(id).success) {
        return reply.status(400).send({ error: "Invalid supplier invoice ID format." });
      }
      const parsed = ApproveApPaymentSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        return reply.status(400).send({ error: parsed.error.flatten() });
      }
      const actorName = req.authUser!.fullName;
      const actorUserId = req.authUser!.id;

      const outcome = await db.transaction(async (tx) => {
        const [lockedInv] = await tx
          .select()
          .from(supplierInvoices)
          .where(eq(supplierInvoices.id, id))
          .for("update");
        if (!lockedInv) {
          return { errorStatus: 404 as const, error: "Supplier invoice not found." };
        }

        const blockingDiscs = await tx
          .select({
            id: supplierInvoiceDiscrepancies.id,
            exposureCents: supplierInvoiceDiscrepancies.exposureCents,
          })
          .from(supplierInvoiceDiscrepancies)
          .where(
            and(
              eq(supplierInvoiceDiscrepancies.supplierInvoiceId, id),
              eq(supplierInvoiceDiscrepancies.severity, "blocking"),
              inArray(supplierInvoiceDiscrepancies.status, ["open", "disputed"])
            )
          );

        if (blockingDiscs.length > 0 || lockedInv.paymentStatus === "blocked_discrepancy") {
          const openCount = Math.max(blockingDiscs.length, lockedInv.discrepancyCount);
          const exposureCents =
            blockingDiscs.length > 0
              ? blockingDiscs.reduce((s, d) => s + Math.max(0, Number(d.exposureCents ?? 0)), 0)
              : lockedInv.discrepancyExposureCents;
          const exposureUsd = (exposureCents / 100).toFixed(2);
          return {
            errorStatus: 409 as const,
            error: `Payment blocked: ${openCount} open blocking discrepancy(ies) with $${exposureUsd} USD exposure must be resolved before payment approval.`,
          };
        }

        if (lockedInv.paymentStatus !== "pending_review") {
          return {
            errorStatus: 409 as const,
            error: `Cannot approve payment for invoice in "${lockedInv.paymentStatus}" status; expected "pending_review".`,
          };
        }

        const now = new Date();
        await tx
          .update(supplierInvoices)
          .set({
            paymentStatus: "approved_for_payment",
            approvedBy: actorName,
            approvedByUserId: actorUserId,
            approvedAt: now,
            updatedAt: now,
          })
          .where(eq(supplierInvoices.id, id));

        await tx.insert(auditLogs).values({
          actor: actorName,
          actorUserId,
          action: "ap_payment_approved",
          entityType: "supplier_invoice",
          entityId: lockedInv.id,
          detailsJson: {
            invoiceNumber: lockedInv.invoiceNumber,
            approvedPayableCents: lockedInv.approvedPayableCents,
            creditNoteCents: lockedInv.creditNoteCents,
            selfApproved: lockedInv.enteredByUserId === actorUserId,
            note: parsed.data.note ?? null,
          },
        });

        const detail = await loadSupplierInvoiceDetail(tx, id);
        return { errorStatus: null, detail: detail! };
      });

      if (outcome.errorStatus) {
        return reply.status(outcome.errorStatus).send({ error: outcome.error });
      }
      return outcome.detail;
    }
  );

  // 7. Record Settlement Payment (Approved Invoices Only)
  app.post(
    "/api/ap/invoices/:id/mark-paid",
    { preHandler: financeApproveRoles },
    async (req, reply) => {
      const { id } = req.params as { id: string };
      if (!UuidSchema.safeParse(id).success) {
        return reply.status(400).send({ error: "Invalid supplier invoice ID format." });
      }
      const parsed = MarkApInvoicePaidSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.status(400).send({ error: parsed.error.flatten() });
      }
      const actorName = req.authUser!.fullName;
      const actorUserId = req.authUser!.id;

      const outcome = await db.transaction(async (tx) => {
        const [lockedInv] = await tx
          .select()
          .from(supplierInvoices)
          .where(eq(supplierInvoices.id, id))
          .for("update");
        if (!lockedInv) {
          return { errorStatus: 404 as const, error: "Supplier invoice not found." };
        }
        if (lockedInv.paymentStatus !== "approved_for_payment") {
          return {
            errorStatus: 409 as const,
            error: `Invoice must be in "approved_for_payment" status before marking paid (current: "${lockedInv.paymentStatus}").`,
          };
        }

        const now = new Date();
        await tx
          .update(supplierInvoices)
          .set({
            paymentStatus: "paid",
            paidBy: actorName,
            paidByUserId: actorUserId,
            paidAt: now,
            paymentReference: parsed.data.paymentReference,
            updatedAt: now,
          })
          .where(eq(supplierInvoices.id, id));

        await tx.insert(auditLogs).values({
          actor: actorName,
          actorUserId,
          action: "ap_payment_paid",
          entityType: "supplier_invoice",
          entityId: lockedInv.id,
          detailsJson: {
            invoiceNumber: lockedInv.invoiceNumber,
            approvedPayableCents: lockedInv.approvedPayableCents,
            paymentReference: parsed.data.paymentReference,
            note: parsed.data.note ?? null,
          },
        });

        const detail = await loadSupplierInvoiceDetail(tx, id);
        return { errorStatus: null, detail: detail! };
      });

      if (outcome.errorStatus) {
        return reply.status(outcome.errorStatus).send({ error: outcome.error });
      }
      return outcome.detail;
    }
  );

  // 8. Reject Unpaid Supplier Invoice
  app.post("/api/ap/invoices/:id/reject", { preHandler: apReadRoles }, async (req, reply) => {
    const { id } = req.params as { id: string };
    if (!UuidSchema.safeParse(id).success) {
      return reply.status(400).send({ error: "Invalid supplier invoice ID format." });
    }
    const parsed = RejectApInvoiceSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return reply.status(400).send({ error: parsed.error.flatten() });
    }
    const role = req.authUser!.role;
    const actorName = req.authUser!.fullName;
    const actorUserId = req.authUser!.id;

    const outcome = await db.transaction(async (tx) => {
      const [invMeta] = await tx
        .select({ id: supplierInvoices.id, poId: supplierInvoices.poId })
        .from(supplierInvoices)
        .where(eq(supplierInvoices.id, id))
        .limit(1);
      if (!invMeta) {
        return { errorStatus: 404 as const, error: "Supplier invoice not found." };
      }

      if (invMeta.poId) {
        await tx
          .select({ id: purchaseOrders.id })
          .from(purchaseOrders)
          .where(eq(purchaseOrders.id, invMeta.poId))
          .for("update");
      }

      const [lockedInv] = await tx
        .select()
        .from(supplierInvoices)
        .where(eq(supplierInvoices.id, id))
        .for("update");
      if (!lockedInv) {
        return { errorStatus: 404 as const, error: "Supplier invoice not found." };
      }
      if (lockedInv.paymentStatus === "paid") {
        return {
          errorStatus: 409 as const,
          error: "Cannot reject a supplier invoice that has already been paid.",
        };
      }
      if (
        lockedInv.paymentStatus === "approved_for_payment" &&
        role !== "owner" &&
        role !== "accountant"
      ) {
        return {
          errorStatus: 403 as const,
          error: "Only Store Owner or Accountant may reject an invoice already approved for payment.",
        };
      }
      if (lockedInv.paymentStatus === "rejected") {
        const detail = await loadSupplierInvoiceDetail(tx, id);
        return { errorStatus: null, detail: detail! };
      }

      await tx
        .update(supplierInvoices)
        .set({
          paymentStatus: "rejected",
          notes: parsed.data.reason
            ? lockedInv.notes
              ? `${lockedInv.notes} | Rejected: ${parsed.data.reason}`
              : `Rejected: ${parsed.data.reason}`
            : lockedInv.notes,
          updatedAt: new Date(),
        })
        .where(eq(supplierInvoices.id, id));

      await tx.insert(auditLogs).values({
        actor: actorName,
        actorUserId,
        action: "ap_invoice_rejected",
        entityType: "supplier_invoice",
        entityId: lockedInv.id,
        detailsJson: {
          invoiceNumber: lockedInv.invoiceNumber,
          previousPaymentStatus: lockedInv.paymentStatus,
          reason: parsed.data.reason ?? null,
        },
      });

      if (lockedInv.poId) {
        await reconcileBlockedApInvoicesForPoTx(tx, lockedInv.poId, actorName, actorUserId);
      }

      const detail = await loadSupplierInvoiceDetail(tx, id);
      return { errorStatus: null, detail: detail! };
    });

    if (outcome.errorStatus) {
      return reply.status(outcome.errorStatus).send({ error: outcome.error });
    }
    return outcome.detail;
  });
}
