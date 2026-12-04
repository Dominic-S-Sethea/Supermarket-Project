import { and, asc, eq, inArray, or, sql } from "drizzle-orm";
import type { db as dbClient } from "../db/index.js";
import { inventoryLocations, locationStockBalances } from "../db/index.js";

type DbOrTx = Pick<typeof dbClient, "execute" | "select" | "update" | "insert">;

export class InsufficientLocationStockError extends Error {
  readonly statusCode = 409;
  readonly locationId: string;
  readonly productId: string;
  readonly availableUnits: number;
  readonly requestedDelta: number;

  constructor(params: {
    locationId: string;
    productId: string;
    availableUnits: number;
    requestedDelta: number;
  }) {
    super(
      `Insufficient location stock for product ${params.productId}: available ${params.availableUnits} units, requested change ${params.requestedDelta}.`
    );
    this.name = "InsufficientLocationStockError";
    this.locationId = params.locationId;
    this.productId = params.productId;
    this.availableUnits = params.availableUnits;
    this.requestedDelta = params.requestedDelta;
  }
}

/**
 * Look up an inventory location by its uppercase code inside an active transaction.
 */
export async function getLocationByCodeTx(
  tx: DbOrTx,
  code: string
): Promise<typeof inventoryLocations.$inferSelect | null> {
  const normalized = code.trim().toUpperCase();
  if (!normalized) return null;
  const [loc] = await tx
    .select()
    .from(inventoryLocations)
    .where(eq(inventoryLocations.code, normalized))
    .limit(1);
  return loc ?? null;
}

/**
 * Resolve the primary POS selling location (`SALES_FLOOR` or active `isPosSelling = true` location).
 */
export async function getDefaultSellingLocationIdTx(tx: DbOrTx): Promise<string> {
  const [loc] = await tx
    .select({ id: inventoryLocations.id })
    .from(inventoryLocations)
    .where(
      and(
        eq(inventoryLocations.active, true),
        or(eq(inventoryLocations.code, "SALES_FLOOR"), eq(inventoryLocations.isPosSelling, true))
      )
    )
    .orderBy(
      sql`CASE WHEN ${inventoryLocations.code} = 'SALES_FLOOR' THEN 0 ELSE 1 END`,
      asc(inventoryLocations.createdAt)
    )
    .limit(1);

  if (!loc) {
    throw new Error("Default POS selling location (SALES_FLOOR) is missing.");
  }
  return loc.id;
}

/**
 * Resolve the default GRN receiving location (`BACKROOM`, falling back to `SALES_FLOOR`).
 */
export async function getDefaultReceivingLocationIdTx(tx: DbOrTx): Promise<string> {
  const [loc] = await tx
    .select({ id: inventoryLocations.id })
    .from(inventoryLocations)
    .where(
      and(
        eq(inventoryLocations.active, true),
        inArray(inventoryLocations.code, ["BACKROOM", "SALES_FLOOR"])
      )
    )
    .orderBy(
      sql`CASE WHEN ${inventoryLocations.code} = 'BACKROOM' THEN 0 ELSE 1 END`,
      asc(inventoryLocations.createdAt)
    )
    .limit(1);

  if (!loc) {
    throw new Error("Default GRN receiving location (BACKROOM / SALES_FLOOR) is missing.");
  }
  return loc.id;
}

export interface AdjustLocationStockParams {
  locationId: string;
  productId: string;
  qtyDelta: number;
  allowNegative?: boolean;
  clampAtZero?: boolean;
}

/**
 * Atomically upsert + lock (`FOR UPDATE`) and adjust a `(locationId, productId)` stock balance row.
 * Prevents negative-stock races unless `clampAtZero` (clamps floor at 0) is enabled.
 */
export async function adjustLocationStockTx(
  tx: DbOrTx,
  params: AdjustLocationStockParams
): Promise<{
  locationId: string;
  productId: string;
  previousQty: number;
  newQty: number;
}> {
  const delta = Number.isFinite(params.qtyDelta) ? Math.round(params.qtyDelta) : 0;

  await tx
    .insert(locationStockBalances)
    .values({
      locationId: params.locationId,
      productId: params.productId,
      quantity: 0,
      minShelfUnits: 5,
    })
    .onConflictDoNothing({
      target: [locationStockBalances.locationId, locationStockBalances.productId],
    });

  const [locked] = await tx
    .select()
    .from(locationStockBalances)
    .where(
      and(
        eq(locationStockBalances.locationId, params.locationId),
        eq(locationStockBalances.productId, params.productId)
      )
    )
    .for("update");

  const previousQty = locked?.quantity ?? 0;
  if (delta === 0) {
    return {
      locationId: params.locationId,
      productId: params.productId,
      previousQty,
      newQty: previousQty,
    };
  }

  let newQty = previousQty + delta;
  if (newQty < 0) {
    if (params.clampAtZero) {
      newQty = 0;
    } else if (!params.allowNegative) {
      throw new InsufficientLocationStockError({
        locationId: params.locationId,
        productId: params.productId,
        availableUnits: previousQty,
        requestedDelta: delta,
      });
    } else {
      // location_stock_balances enforces quantity >= 0 at DB constraint level
      newQty = 0;
    }
  }

  await tx
    .update(locationStockBalances)
    .set({
      quantity: newQty,
      updatedAt: new Date(),
    })
    .where(eq(locationStockBalances.id, locked.id));

  return {
    locationId: params.locationId,
    productId: params.productId,
    previousQty,
    newQty,
  };
}
