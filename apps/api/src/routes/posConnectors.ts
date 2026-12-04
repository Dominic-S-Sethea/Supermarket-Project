import crypto from "node:crypto";
import {
  CreatePosConnectorSchema,
  ExternalPosBatchSchema,
  ExternalPosSaleEventSchema,
  type PosConnectorDto,
  type PosConnectorHealth,
  type PosConnectorProvider,
  type PosConnectorStatus,
  type PosSyncEventDto,
  type PosSyncEventStatus,
  type PosSyncEventType,
  SimulatePosConnectorSaleSchema,
  type UnitMode,
  UpdatePosConnectorStatusSchema,
} from "@supermarket/shared";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { getPgErrorCode } from "../app.js";
import { env } from "../config/env.js";
import {
  auditLogs,
  db,
  inventoryLocations,
  posConnectors,
  posSyncEvents,
  productBarcodes,
  products,
  promotions,
  stockMovements,
} from "../db/index.js";
import { emitStockUpdated } from "../lib/liveEvents.js";
import { adjustLocationStockTx, getDefaultSellingLocationIdTx } from "../lib/locationStock.js";
import { depleteFefoBatchesTx } from "../lib/stockLedger.js";
import { requireRole } from "../plugins/auth.js";
import { createRateLimiter } from "../plugins/security.js";
import {
  evaluateLowStockAlertsForProductsTx,
  type LowStockEvaluationResult,
  publishLowStockEvalEvents,
} from "../services/lowStock.js";

const UuidSchema = z.string().uuid();
const ONLINE_WINDOW_MS = 5 * 60_000;

export function hashPosApiKeyWithSecret(rawKey: string, secret: string): string {
  return crypto.createHmac("sha256", secret).update(rawKey.trim()).digest("hex");
}

export function hashPosApiKey(rawKey: string): string {
  return hashPosApiKeyWithSecret(rawKey, env.authSecret);
}

function generateConnectorApiKey(): {
  apiKey: string;
  apiKeyPrefix: string;
  apiKeyHash: string;
} {
  const apiKey = `pos_live_${crypto.randomBytes(24).toString("hex")}`;
  return {
    apiKey,
    apiKeyPrefix: apiKey.slice(0, 14),
    apiKeyHash: hashPosApiKey(apiKey),
  };
}

function toIsoString(val: Date | string): string {
  return val instanceof Date ? val.toISOString() : String(val);
}

function toIsoStringOrNull(val: Date | string | null | undefined): string | null {
  if (!val) return null;
  return val instanceof Date ? val.toISOString() : String(val);
}

function computeConnectorHealth(row: typeof posConnectors.$inferSelect): PosConnectorHealth {
  if (row.status === "revoked") return "revoked";
  if (row.status === "paused") return "paused";
  const lastActivityMs = Math.max(
    row.lastHeartbeatAt ? new Date(row.lastHeartbeatAt).getTime() : 0,
    row.lastSaleAt ? new Date(row.lastSaleAt).getTime() : 0
  );
  if (lastActivityMs > 0 && Date.now() - lastActivityMs <= ONLINE_WINDOW_MS) {
    return "online";
  }
  return "idle";
}

function toConnectorDto(
  row: typeof posConnectors.$inferSelect,
  loc?: { code: string; name: string } | null
): PosConnectorDto {
  return {
    id: row.id,
    name: row.name,
    code: row.code,
    provider: row.provider as PosConnectorProvider,
    status: row.status as PosConnectorStatus,
    health: computeConnectorHealth(row),
    apiKeyPrefix: row.apiKeyPrefix,
    locationId: row.locationId ?? null,
    locationCode: loc?.code ?? null,
    locationName: loc?.name ?? null,
    lastHeartbeatAt: toIsoStringOrNull(row.lastHeartbeatAt),
    lastSaleAt: toIsoStringOrNull(row.lastSaleAt),
    totalEventsIngested: Number(row.totalEventsIngested ?? 0),
    failedEventsCount: Number(row.failedEventsCount ?? 0),
    createdBy: row.createdBy,
    createdAt: toIsoString(row.createdAt),
    updatedAt: toIsoString(row.updatedAt),
  };
}

function toSyncEventDto(
  row: typeof posSyncEvents.$inferSelect,
  connector?: { code: string; name: string } | null
): PosSyncEventDto {
  return {
    id: row.id,
    connectorId: row.connectorId,
    connectorCode: connector?.code ?? null,
    connectorName: connector?.name ?? null,
    externalReceiptId: row.externalReceiptId,
    eventType: row.eventType as PosSyncEventType,
    registerCode: row.registerCode,
    status: row.status as PosSyncEventStatus,
    linesCount: row.linesCount,
    totalUnitsDelta: row.totalUnitsDelta,
    lowStockAlertsTriggered: row.lowStockAlertsTriggered,
    errorMessage: row.errorMessage ?? null,
    processedAt: toIsoStringOrNull(row.processedAt),
    createdAt: toIsoString(row.createdAt),
  };
}

async function authenticatePosConnector(
  req: FastifyRequest,
  reply: FastifyReply
): Promise<typeof posConnectors.$inferSelect | null> {
  const rawHeader = req.headers["x-pos-api-key"];
  const presentedKey = (Array.isArray(rawHeader) ? rawHeader[0] : rawHeader)?.trim();
  if (!presentedKey) {
    await reply.status(401).send({ error: "Missing X-POS-API-Key header." });
    return null;
  }

  const candidateHashes = [hashPosApiKey(presentedKey)];
  if (env.authSecretPrevious) {
    const prevHash = hashPosApiKeyWithSecret(presentedKey, env.authSecretPrevious);
    if (prevHash !== candidateHashes[0]) {
      candidateHashes.push(prevHash);
    }
  }
  const [connector] = await db
    .select()
    .from(posConnectors)
    .where(
      candidateHashes.length > 1
        ? inArray(posConnectors.apiKeyHash, candidateHashes)
        : eq(posConnectors.apiKeyHash, candidateHashes[0]!)
    )
    .limit(1);

  if (!connector) {
    await reply.status(401).send({ error: "Invalid POS connector API key." });
    return null;
  }

  const storedBuf = Buffer.from(connector.apiKeyHash, "utf8");
  let matchedCount = 0;
  for (const h of candidateHashes) {
    const candidateBuf = Buffer.from(h, "utf8");
    if (storedBuf.length === candidateBuf.length && crypto.timingSafeEqual(storedBuf, candidateBuf)) {
      matchedCount += 1;
    }
  }
  if (matchedCount === 0) {
    await reply.status(401).send({ error: "Invalid POS connector API key." });
    return null;
  }

  if (connector.status === "paused" || connector.status === "revoked") {
    await reply.status(403).send({
      error: `POS connector "${connector.code}" is ${connector.status} and cannot ingest events.`,
    });
    return null;
  }

  return connector;
}

type ParsedExternalEvent = z.infer<typeof ExternalPosSaleEventSchema>;

type IngestOutcome =
  | {
      outcome: "duplicate";
      statusCode: 200;
      duplicate: true;
      eventId: string;
      externalReceiptId: string;
      lowStockAlertsTriggered: 0;
    }
  | {
      outcome: "dead_letter";
      statusCode: 422;
      duplicate: false;
      eventId: string;
      externalReceiptId: string;
      error: string;
    }
  | {
      outcome: "processed";
      statusCode: 201;
      duplicate: false;
      eventId: string;
      externalReceiptId: string;
      totalUnitsDelta: number;
      lowStockAlertsTriggered: number;
      resolvedAlertsCount: number;
      stockSnapshots: LowStockEvaluationResult["stockSnapshots"];
    };

async function ingestPosEvent(
  connector: typeof posConnectors.$inferSelect,
  event: ParsedExternalEvent,
  actorLabel?: string
): Promise<IngestOutcome> {
  const [existingPre] = await db
    .select()
    .from(posSyncEvents)
    .where(
      and(
        eq(posSyncEvents.connectorId, connector.id),
        eq(posSyncEvents.externalReceiptId, event.externalReceiptId)
      )
    )
    .limit(1);

  if (existingPre && existingPre.status === "processed") {
    return {
      outcome: "duplicate",
      statusCode: 200,
      duplicate: true,
      eventId: existingPre.id,
      externalReceiptId: existingPre.externalReceiptId,
      lowStockAlertsTriggered: 0,
    };
  }

  const barcodeHints = Array.from(
    new Set(event.lines.map((l) => l.barcode?.trim()).filter((v): v is string => Boolean(v)))
  );
  const skuHints = Array.from(
    new Set(event.lines.map((l) => l.sku?.trim().toUpperCase()).filter((v): v is string => Boolean(v)))
  );

  const [bcRows, skuRows] = await Promise.all([
    barcodeHints.length > 0
      ? db
          .select({
            barcode: productBarcodes.barcode,
            packQty: productBarcodes.packQty,
            productId: products.id,
            sku: products.sku,
            name: products.name,
            active: products.active,
            avgCostCents: products.avgCostCents,
            unitMode: products.unitMode,
          })
          .from(productBarcodes)
          .innerJoin(products, eq(productBarcodes.productId, products.id))
          .where(inArray(productBarcodes.barcode, barcodeHints))
      : Promise.resolve([]),
    skuHints.length > 0
      ? db
          .select({
            productId: products.id,
            sku: products.sku,
            name: products.name,
            active: products.active,
            avgCostCents: products.avgCostCents,
            unitMode: products.unitMode,
          })
          .from(products)
          .where(sql`upper(${products.sku}) IN (${sql.join(skuHints.map((s) => sql`${s}`), sql`, `)})`)
      : Promise.resolve([]),
  ]);

  const bcMap = new Map(bcRows.map((r) => [r.barcode, r]));
  const skuMap = new Map(skuRows.map((r) => [r.sku.toUpperCase(), r]));

  const missingRefs: string[] = [];
  const aggUnits = new Map<string, number>();
  const unitCostByProduct = new Map<string, number>();

  for (const line of event.lines) {
    const bcVal = line.barcode?.trim();
    const skuVal = line.sku?.trim().toUpperCase();
    let matched:
      | { productId: string; packQty: number; active: boolean; avgCostCents: number; sku: string }
      | undefined;

    if (bcVal) {
      const hit = bcMap.get(bcVal);
      if (hit) matched = hit;
    }
    if (!matched && skuVal) {
      const hit = skuMap.get(skuVal);
      if (hit) matched = { ...hit, packQty: 1 };
    }

    if (!matched || !matched.active) {
      missingRefs.push(bcVal ? `barcode:${bcVal}` : `sku:${skuVal ?? "unknown"}`);
      continue;
    }

    const units = line.qty * Math.max(1, matched.packQty);
    aggUnits.set(matched.productId, (aggUnits.get(matched.productId) ?? 0) + units);
    unitCostByProduct.set(matched.productId, matched.avgCostCents);
  }

  if (missingRefs.length > 0) {
    const errMsg = `Unrecognized or inactive POS item(s): ${missingRefs.join(", ")}`;
    const now = new Date();
    const deadRow = await db.transaction(async (tx) => {
      const [existingDead] = await tx
        .select({ id: posSyncEvents.id })
        .from(posSyncEvents)
        .where(
          and(
            eq(posSyncEvents.connectorId, connector.id),
            eq(posSyncEvents.externalReceiptId, event.externalReceiptId)
          )
        )
        .limit(1);

      const [upserted] = await tx
        .insert(posSyncEvents)
        .values({
          connectorId: connector.id,
          externalReceiptId: event.externalReceiptId,
          eventType: event.eventType,
          registerCode: event.registerCode,
          status: "dead_letter",
          linesCount: event.lines.length,
          totalUnitsDelta: 0,
          lowStockAlertsTriggered: 0,
          payloadJson: event as unknown as Record<string, unknown>,
          errorMessage: errMsg,
          processedAt: null,
        })
        .onConflictDoUpdate({
          target: [posSyncEvents.connectorId, posSyncEvents.externalReceiptId],
          set: {
            status: "dead_letter",
            linesCount: event.lines.length,
            totalUnitsDelta: 0,
            lowStockAlertsTriggered: 0,
            payloadJson: event as unknown as Record<string, unknown>,
            errorMessage: errMsg,
            processedAt: null,
          },
        })
        .returning();

      if (!existingDead) {
        await tx
          .update(posConnectors)
          .set({
            failedEventsCount: sql`${posConnectors.failedEventsCount} + 1`,
            updatedAt: now,
          })
          .where(eq(posConnectors.id, connector.id));
      }

      return upserted;
    });

    return {
      outcome: "dead_letter",
      statusCode: 422,
      duplicate: false,
      eventId: deadRow.id,
      externalReceiptId: event.externalReceiptId,
      error: errMsg,
    };
  }

  const sortedProductIds = Array.from(aggUnits.keys()).sort();
  const sign = event.eventType === "sale" ? -1 : 1;
  const soldAtDate = event.soldAt ? new Date(event.soldAt) : new Date();
  const totalUnitsDelta = sortedProductIds.reduce(
    (sum, pid) => sum + sign * (aggUnits.get(pid) ?? 0),
    0
  );

  const txRes = await db.transaction(async (tx) => {
    await tx.execute(
      sql`SELECT pg_advisory_xact_lock(hashtextextended(${`${connector.id}::${event.externalReceiptId}`}, 0))`
    );

    const [existingInTx] = await tx
      .select()
      .from(posSyncEvents)
      .where(
        and(
          eq(posSyncEvents.connectorId, connector.id),
          eq(posSyncEvents.externalReceiptId, event.externalReceiptId)
        )
      )
      .limit(1);

    if (existingInTx && existingInTx.status === "processed") {
      return {
        duplicate: true as const,
        eventId: existingInTx.id,
        evalResult: null,
        locationId: connector.locationId ?? null,
        locationCode: null as string | null,
      };
    }

    await tx
      .select({ id: products.id })
      .from(products)
      .where(inArray(products.id, sortedProductIds))
      .orderBy(asc(products.id))
      .for("update");

    let targetLocationId = connector.locationId;
    if (targetLocationId) {
      const [locRow] = await tx
        .select({ id: inventoryLocations.id, active: inventoryLocations.active })
        .from(inventoryLocations)
        .where(eq(inventoryLocations.id, targetLocationId))
        .limit(1);
      if (!locRow || !locRow.active) {
        targetLocationId = await getDefaultSellingLocationIdTx(tx);
      }
    } else {
      targetLocationId = await getDefaultSellingLocationIdTx(tx);
    }

    const [locMeta] = await tx
      .select({ code: inventoryLocations.code })
      .from(inventoryLocations)
      .where(eq(inventoryLocations.id, targetLocationId))
      .limit(1);

    const movementRows: (typeof stockMovements.$inferInsert)[] = [];
    for (const pid of sortedProductIds) {
      const units = aggUnits.get(pid) ?? 0;
      if (units <= 0) continue;
      const unitCostCents = unitCostByProduct.get(pid) ?? 0;

      if (sign === -1) {
        const fefoRes = await depleteFefoBatchesTx(tx, pid, units);
        for (const alloc of fefoRes.allocations) {
          movementRows.push({
            id: crypto.randomUUID(),
            productId: pid,
            batchId: alloc.batchId,
            locationId: targetLocationId,
            qtyDelta: -alloc.qty,
            unitCostCents,
            reason: "sale",
            refId: null,
            folded: false,
            createdAt: soldAtDate,
          });
          if (alloc.depletedClearance) {
            await tx
              .update(promotions)
              .set({ active: false })
              .where(
                and(
                  eq(promotions.promoType, "clearance"),
                  eq(promotions.active, true),
                  sql`${promotions.rulesJson}->>'batchId' = ${alloc.batchId}`
                )
              );
          }
        }
        if (fefoRes.unbatchedRemainder > 0) {
          movementRows.push({
            id: crypto.randomUUID(),
            productId: pid,
            batchId: null,
            locationId: targetLocationId,
            qtyDelta: -fefoRes.unbatchedRemainder,
            unitCostCents,
            reason: "sale",
            refId: null,
            folded: false,
            createdAt: soldAtDate,
          });
        }
      } else {
        movementRows.push({
          id: crypto.randomUUID(),
          productId: pid,
          batchId: null,
          locationId: targetLocationId,
          qtyDelta: units,
          unitCostCents,
          reason: event.eventType,
          refId: null,
          folded: false,
          createdAt: soldAtDate,
        });
      }

      await adjustLocationStockTx(tx, {
        locationId: targetLocationId,
        productId: pid,
        qtyDelta: sign * units,
        clampAtZero: true,
      });
    }

    if (movementRows.length > 0) {
      await tx.insert(stockMovements).values(movementRows);
    }

    const evalResult = await evaluateLowStockAlertsForProductsTx(
      tx,
      sortedProductIds,
      "external_pos",
      event.externalReceiptId
    );

    const now = new Date();
    const [syncRow] = await tx
      .insert(posSyncEvents)
      .values({
        connectorId: connector.id,
        externalReceiptId: event.externalReceiptId,
        eventType: event.eventType,
        registerCode: event.registerCode,
        status: "processed",
        linesCount: event.lines.length,
        totalUnitsDelta,
        lowStockAlertsTriggered: evalResult.lowStockAlertsTriggered,
        payloadJson: event as unknown as Record<string, unknown>,
        errorMessage: null,
        processedAt: now,
      })
      .onConflictDoUpdate({
        target: [posSyncEvents.connectorId, posSyncEvents.externalReceiptId],
        set: {
          status: "processed",
          linesCount: event.lines.length,
          totalUnitsDelta,
          lowStockAlertsTriggered: evalResult.lowStockAlertsTriggered,
          payloadJson: event as unknown as Record<string, unknown>,
          errorMessage: null,
          processedAt: now,
        },
      })
      .returning();

    await tx
      .update(posConnectors)
      .set({
        lastSaleAt: now,
        lastHeartbeatAt: now,
        totalEventsIngested: sql`${posConnectors.totalEventsIngested} + 1`,
        updatedAt: now,
      })
      .where(eq(posConnectors.id, connector.id));

    await tx.insert(auditLogs).values({
      actor: actorLabel ?? event.cashierName ?? connector.name,
      action: "external_pos_sync",
      entityType: "pos_connector",
      entityId: connector.id,
      detailsJson: {
        connectorCode: connector.code,
        externalReceiptId: event.externalReceiptId,
        eventType: event.eventType,
        registerCode: event.registerCode,
        totalUnitsDelta,
        lowStockAlertsTriggered: evalResult.lowStockAlertsTriggered,
      },
    });

    return {
      duplicate: false as const,
      eventId: syncRow.id,
      evalResult,
      locationId: targetLocationId,
      locationCode: locMeta?.code ?? null,
    };
  });

  if (txRes.duplicate || !txRes.evalResult) {
    return {
      outcome: "duplicate",
      statusCode: 200,
      duplicate: true,
      eventId: txRes.eventId,
      externalReceiptId: event.externalReceiptId,
      lowStockAlertsTriggered: 0,
    };
  }

  const nowIso = new Date().toISOString();
  for (const snap of txRes.evalResult.stockSnapshots) {
    emitStockUpdated({
      productId: snap.productId,
      sku: snap.sku,
      productName: snap.productName,
      unitMode: snap.unitMode as UnitMode,
      qtyDelta: sign * (aggUnits.get(snap.productId) ?? 0),
      newStockUnits: snap.currentStockUnits,
      reorderPointUnits: snap.reorderPointUnits,
      locationId: txRes.locationId,
      locationCode: txRes.locationCode,
      triggerSource: "external_pos",
      triggerRef: event.externalReceiptId,
      timestamp: nowIso,
    });
  }
  publishLowStockEvalEvents(txRes.evalResult);

  return {
    outcome: "processed",
    statusCode: 201,
    duplicate: false,
    eventId: txRes.eventId,
    externalReceiptId: event.externalReceiptId,
    totalUnitsDelta,
    lowStockAlertsTriggered: txRes.evalResult.lowStockAlertsTriggered,
    resolvedAlertsCount: txRes.evalResult.resolvedCount,
    stockSnapshots: txRes.evalResult.stockSnapshots,
  };
}

export async function posConnectorRoutes(app: FastifyInstance) {
  const externalIngestLimiter = createRateLimiter({
    keyPrefix: "pos_connector_ingest",
    windowMs: 60_000,
    max: env.isTest ? 500 : 180,
  });
  const readRoles = [requireRole(["owner", "manager", "accountant"])];
  const manageRoles = [requireRole(["owner", "manager"])];

  // 1. External POS Terminal Heartbeat
  app.post(
    "/api/integrations/pos/heartbeat",
    { preHandler: [externalIngestLimiter] },
    async (req, reply) => {
      const connector = await authenticatePosConnector(req, reply);
      if (!connector) return;

      const now = new Date();
      await db
        .update(posConnectors)
        .set({ lastHeartbeatAt: now, updatedAt: now })
        .where(eq(posConnectors.id, connector.id));

      return {
        ok: true,
        connectorCode: connector.code,
        serverTime: now.toISOString(),
      };
    }
  );

  // 2. External POS Single Sale / Refund / Void Event Ingestion
  app.post(
    "/api/integrations/pos/sales",
    { preHandler: [externalIngestLimiter] },
    async (req, reply) => {
      const connector = await authenticatePosConnector(req, reply);
      if (!connector) return;

      const parsed = ExternalPosSaleEventSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.status(400).send({ error: parsed.error.flatten() });
      }

      const result = await ingestPosEvent(connector, parsed.data);
      return reply.status(result.statusCode).send(result);
    }
  );

  // 3. External POS Batch Events Ingestion
  app.post(
    "/api/integrations/pos/events/batch",
    { preHandler: [externalIngestLimiter] },
    async (req, reply) => {
      const connector = await authenticatePosConnector(req, reply);
      if (!connector) return;

      const parsed = ExternalPosBatchSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.status(400).send({ error: parsed.error.flatten() });
      }

      const results: IngestOutcome[] = [];
      let processedCount = 0;
      let duplicateCount = 0;
      let failedCount = 0;

      for (const evt of parsed.data.events) {
        const res = await ingestPosEvent(connector, evt);
        results.push(res);
        if (res.outcome === "processed") processedCount += 1;
        else if (res.outcome === "duplicate") duplicateCount += 1;
        else failedCount += 1;
      }

      return reply.status(200).send({
        totalEvents: parsed.data.events.length,
        processedCount,
        duplicateCount,
        failedCount,
        results,
      });
    }
  );

  // 4. Staff Management: List Connectors + Recent Sync Events
  app.get("/api/pos-connectors", { preHandler: readRoles }, async () => {
    const [connectorRows, locs, eventRows] = await Promise.all([
      db.select().from(posConnectors).orderBy(desc(posConnectors.createdAt)),
      db.select({ id: inventoryLocations.id, code: inventoryLocations.code, name: inventoryLocations.name }).from(inventoryLocations),
      db
        .select({
          event: posSyncEvents,
          connectorCode: posConnectors.code,
          connectorName: posConnectors.name,
        })
        .from(posSyncEvents)
        .innerJoin(posConnectors, eq(posSyncEvents.connectorId, posConnectors.id))
        .orderBy(desc(posSyncEvents.createdAt))
        .limit(60),
    ]);

    const locMap = new Map(locs.map((l) => [l.id, { code: l.code, name: l.name }]));
    const connectors = connectorRows.map((c) =>
      toConnectorDto(c, c.locationId ? locMap.get(c.locationId) ?? null : null)
    );
    const recentEvents = eventRows.map((r) =>
      toSyncEventDto(r.event, { code: r.connectorCode, name: r.connectorName })
    );

    const summary = {
      totalConnectors: connectors.length,
      activeConnectors: connectors.filter((c) => c.status === "active").length,
      onlineConnectors: connectors.filter((c) => c.health === "online").length,
      totalEventsIngested: connectors.reduce((s, c) => s + c.totalEventsIngested, 0),
      deadLetterEvents: recentEvents.filter(
        (e) => e.status === "dead_letter" || e.status === "failed"
      ).length,
      totalLowStockTriggered: recentEvents.reduce((s, e) => s + e.lowStockAlertsTriggered, 0),
    };

    return { summary, connectors, recentEvents };
  });

  // 5. Staff Management: Register New External Cashier POS Connector
  app.post("/api/pos-connectors", { preHandler: manageRoles }, async (req, reply) => {
    const parsed = CreatePosConnectorSchema.safeParse(req.body);
    if (!parsed.success) return reply.status(400).send({ error: parsed.error.flatten() });
    const data = parsed.data;
    const actor = req.authUser!;

    let locMeta: { code: string; name: string } | null = null;
    if (data.locationId) {
      const [loc] = await db
        .select({ id: inventoryLocations.id, code: inventoryLocations.code, name: inventoryLocations.name })
        .from(inventoryLocations)
        .where(eq(inventoryLocations.id, data.locationId))
        .limit(1);
      if (!loc) return reply.status(404).send({ error: "Referenced locationId not found." });
      locMeta = { code: loc.code, name: loc.name };
    }

    const { apiKey, apiKeyPrefix, apiKeyHash } = generateConnectorApiKey();
    const normalizedCode = data.code.trim().toUpperCase();

    try {
      const created = await db.transaction(async (tx) => {
        const [row] = await tx
          .insert(posConnectors)
          .values({
            name: data.name,
            code: normalizedCode,
            provider: data.provider,
            status: "active",
            apiKeyHash,
            apiKeyPrefix,
            locationId: data.locationId ?? null,
            createdBy: actor.fullName,
          })
          .returning();

        await tx.insert(auditLogs).values({
          actor: actor.fullName,
          actorUserId: actor.id,
          action: "pos_connector_create",
          entityType: "pos_connector",
          entityId: row.id,
          detailsJson: {
            code: normalizedCode,
            provider: data.provider,
            apiKeyPrefix,
            locationId: data.locationId ?? null,
          },
        });

        return row;
      });

      return reply.status(201).send({
        connector: toConnectorDto(created, locMeta),
        apiKey,
      });
    } catch (err) {
      if (getPgErrorCode(err) === "23505") {
        return reply.status(409).send({
          error: `POS connector code "${normalizedCode}" already exists.`,
        });
      }
      throw err;
    }
  });

  // 6. Staff Management: Rotate POS Connector API Key
  app.post("/api/pos-connectors/:id/rotate-key", { preHandler: manageRoles }, async (req, reply) => {
    const { id } = req.params as { id: string };
    if (!UuidSchema.safeParse(id).success) {
      return reply.status(400).send({ error: "Invalid POS connector ID format." });
    }
    const actor = req.authUser!;
    const { apiKey, apiKeyPrefix, apiKeyHash } = generateConnectorApiKey();

    const updated = await db.transaction(async (tx) => {
      const [existing] = await tx
        .select()
        .from(posConnectors)
        .where(eq(posConnectors.id, id))
        .for("update");
      if (!existing) return null;

      const [row] = await tx
        .update(posConnectors)
        .set({
          apiKeyHash,
          apiKeyPrefix,
          updatedAt: new Date(),
        })
        .where(eq(posConnectors.id, id))
        .returning();

      await tx.insert(auditLogs).values({
        actor: actor.fullName,
        actorUserId: actor.id,
        action: "pos_connector_rotate_key",
        entityType: "pos_connector",
        entityId: row.id,
        detailsJson: {
          code: row.code,
          apiKeyPrefix,
        },
      });

      return row;
    });

    if (!updated) return reply.status(404).send({ error: "POS connector not found." });

    let locMeta: { code: string; name: string } | null = null;
    if (updated.locationId) {
      const [loc] = await db
        .select({ code: inventoryLocations.code, name: inventoryLocations.name })
        .from(inventoryLocations)
        .where(eq(inventoryLocations.id, updated.locationId))
        .limit(1);
      if (loc) locMeta = loc;
    }

    return {
      connector: toConnectorDto(updated, locMeta),
      apiKey,
    };
  });

  // 7. Staff Management: Update Connector Status (Active / Paused / Revoked)
  app.patch("/api/pos-connectors/:id/status", { preHandler: manageRoles }, async (req, reply) => {
    const { id } = req.params as { id: string };
    if (!UuidSchema.safeParse(id).success) {
      return reply.status(400).send({ error: "Invalid POS connector ID format." });
    }
    const parsed = UpdatePosConnectorStatusSchema.safeParse(req.body);
    if (!parsed.success) return reply.status(400).send({ error: parsed.error.flatten() });
    const actor = req.authUser!;

    const updated = await db.transaction(async (tx) => {
      const [existing] = await tx
        .select()
        .from(posConnectors)
        .where(eq(posConnectors.id, id))
        .for("update");
      if (!existing) return null;

      const [row] = await tx
        .update(posConnectors)
        .set({
          status: parsed.data.status,
          updatedAt: new Date(),
        })
        .where(eq(posConnectors.id, id))
        .returning();

      await tx.insert(auditLogs).values({
        actor: actor.fullName,
        actorUserId: actor.id,
        action: "pos_connector_status_update",
        entityType: "pos_connector",
        entityId: row.id,
        detailsJson: {
          code: row.code,
          previousStatus: existing.status,
          status: parsed.data.status,
        },
      });

      return row;
    });

    if (!updated) return reply.status(404).send({ error: "POS connector not found." });
    return { connector: toConnectorDto(updated) };
  });

  // 8. Staff Management: Simulate External POS Sale Event (uses live ingest pipeline)
  app.post("/api/pos-connectors/:id/test-sale", { preHandler: manageRoles }, async (req, reply) => {
    const { id } = req.params as { id: string };
    if (!UuidSchema.safeParse(id).success) {
      return reply.status(400).send({ error: "Invalid POS connector ID format." });
    }
    const parsed = SimulatePosConnectorSaleSchema.safeParse(req.body);
    if (!parsed.success) return reply.status(400).send({ error: parsed.error.flatten() });
    const data = parsed.data;

    const [connector] = await db
      .select()
      .from(posConnectors)
      .where(eq(posConnectors.id, id))
      .limit(1);
    if (!connector) return reply.status(404).send({ error: "POS connector not found." });
    if (connector.status !== "active") {
      return reply.status(409).send({
        error: `Connector "${connector.code}" is ${connector.status} and cannot simulate sales.`,
      });
    }

    let targetSku = data.sku?.trim();
    if (!targetSku && data.productId) {
      const [prod] = await db
        .select({ sku: products.sku })
        .from(products)
        .where(eq(products.id, data.productId))
        .limit(1);
      if (!prod) return reply.status(404).send({ error: "Referenced productId not found." });
      targetSku = prod.sku;
    }

    const simReceiptId = `SIM-${connector.code}-${Date.now()}-${crypto.randomBytes(3).toString("hex").toUpperCase()}`;
    const eventPayload: ParsedExternalEvent = {
      externalReceiptId: simReceiptId,
      eventType: data.eventType,
      registerCode: data.registerCode?.trim() || connector.code,
      soldAt: new Date().toISOString(),
      cashierName: req.authUser!.fullName,
      lines: [
        {
          ...(data.barcode ? { barcode: data.barcode.trim() } : { sku: targetSku! }),
          qty: data.qty,
        },
      ],
    };

    const result = await ingestPosEvent(connector, eventPayload, req.authUser!.fullName);
    return reply.status(result.statusCode).send(result);
  });

  // 9. Staff Management: Replay Dead-Letter or Failed Sync Event
  app.post(
    "/api/pos-connectors/events/:eventId/replay",
    { preHandler: manageRoles },
    async (req, reply) => {
      const { eventId } = req.params as { eventId: string };
      if (!UuidSchema.safeParse(eventId).success) {
        return reply.status(400).send({ error: "Invalid sync event ID format." });
      }

      const [row] = await db
        .select({
          event: posSyncEvents,
          connector: posConnectors,
        })
        .from(posSyncEvents)
        .innerJoin(posConnectors, eq(posSyncEvents.connectorId, posConnectors.id))
        .where(eq(posSyncEvents.id, eventId))
        .limit(1);

      if (!row) return reply.status(404).send({ error: "POS sync event not found." });
      if (row.event.status === "processed") {
        return reply.status(409).send({ error: "POS sync event has already been processed." });
      }
      if (row.connector.status !== "active") {
        return reply.status(409).send({
          error: `Connector "${row.connector.code}" is ${row.connector.status}; activate it before replaying.`,
        });
      }

      const parsedPayload = ExternalPosSaleEventSchema.safeParse(row.event.payloadJson);
      if (!parsedPayload.success) {
        return reply.status(400).send({
          error: "Stored dead-letter event payload is invalid and cannot be replayed.",
        });
      }

      const result = await ingestPosEvent(
        row.connector,
        parsedPayload.data,
        req.authUser!.fullName
      );
      return reply.status(result.statusCode).send(result);
    }
  );
}
