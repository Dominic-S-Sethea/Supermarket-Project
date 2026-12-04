-- Migration 0010: Multi-Location Stock Balances & In-Transit Transfer Discrepancy Gate.

CREATE TABLE IF NOT EXISTS "inventory_locations" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "code" text NOT NULL UNIQUE,
  "name" text NOT NULL,
  "location_type" text NOT NULL,
  "is_pos_selling" boolean NOT NULL DEFAULT false,
  "active" boolean NOT NULL DEFAULT true,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "chk_inventory_locations_valid" CHECK (
    "location_type" IN ('sales_floor', 'backroom', 'quarantine', 'warehouse')
  )
);
--> statement-breakpoint
INSERT INTO "inventory_locations" ("code", "name", "location_type", "is_pos_selling", "active")
VALUES
  ('SALES_FLOOR', 'Main Sales Floor', 'sales_floor', true, true),
  ('BACKROOM', 'Backroom Warehouse', 'backroom', false, true),
  ('QUARANTINE', 'Quarantine & Damaged Hold', 'quarantine', false, true)
ON CONFLICT ("code") DO NOTHING;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "location_stock_balances" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "location_id" uuid NOT NULL REFERENCES "inventory_locations"("id") ON DELETE RESTRICT,
  "product_id" uuid NOT NULL REFERENCES "products"("id") ON DELETE CASCADE,
  "quantity" integer NOT NULL DEFAULT 0,
  "min_shelf_units" integer NOT NULL DEFAULT 5,
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "chk_location_stock_balances_valid" CHECK (
    "quantity" >= 0 AND "min_shelf_units" >= 0
  )
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "uq_location_stock_balance" ON "location_stock_balances" ("location_id", "product_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_location_stock_balances_product" ON "location_stock_balances" ("product_id");
--> statement-breakpoint
INSERT INTO "location_stock_balances" ("location_id", "product_id", "quantity", "min_shelf_units")
SELECT
  loc."id",
  v."product_id",
  GREATEST(0, COALESCE(v."on_hand_units", 0)),
  5
FROM "inventory_locations" loc
CROSS JOIN "v_product_live_stock" v
WHERE loc."code" = 'SALES_FLOOR'
ON CONFLICT ("location_id", "product_id") DO NOTHING;
--> statement-breakpoint
ALTER TABLE "stock_movements" ADD COLUMN IF NOT EXISTS "location_id" uuid REFERENCES "inventory_locations"("id") ON DELETE SET NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_stock_movements_location" ON "stock_movements" ("location_id");
--> statement-breakpoint
ALTER TABLE "inventory_batches" ADD COLUMN IF NOT EXISTS "location_id" uuid REFERENCES "inventory_locations"("id") ON DELETE SET NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_inventory_batches_location" ON "inventory_batches" ("location_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "stock_transfers" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "transfer_number" text NOT NULL UNIQUE,
  "source_location_id" uuid NOT NULL REFERENCES "inventory_locations"("id") ON DELETE RESTRICT,
  "destination_location_id" uuid NOT NULL REFERENCES "inventory_locations"("id") ON DELETE RESTRICT,
  "status" text NOT NULL DEFAULT 'draft',
  "discrepancy_count" integer NOT NULL DEFAULT 0,
  "shrink_exposure_cents" bigint NOT NULL DEFAULT 0,
  "notes" text,
  "created_by" text NOT NULL,
  "created_by_user_id" uuid REFERENCES "users"("id") ON DELETE RESTRICT,
  "dispatched_by" text,
  "dispatched_by_user_id" uuid REFERENCES "users"("id") ON DELETE RESTRICT,
  "dispatched_at" timestamptz,
  "received_by" text,
  "received_by_user_id" uuid REFERENCES "users"("id") ON DELETE RESTRICT,
  "received_at" timestamptz,
  "closed_by" text,
  "closed_by_user_id" uuid REFERENCES "users"("id") ON DELETE RESTRICT,
  "closed_at" timestamptz,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "chk_stock_transfers_valid" CHECK (
    "source_location_id" <> "destination_location_id"
    AND "discrepancy_count" >= 0
    AND "shrink_exposure_cents" >= 0
    AND "status" IN ('draft', 'dispatched', 'partially_received', 'discrepancy_hold', 'closed', 'cancelled')
  )
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_stock_transfers_status" ON "stock_transfers" ("status", "created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_stock_transfers_source" ON "stock_transfers" ("source_location_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_stock_transfers_destination" ON "stock_transfers" ("destination_location_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "stock_transfer_lines" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "transfer_id" uuid NOT NULL REFERENCES "stock_transfers"("id") ON DELETE CASCADE,
  "product_id" uuid NOT NULL REFERENCES "products"("id") ON DELETE RESTRICT,
  "requested_units" integer NOT NULL,
  "dispatched_units" integer NOT NULL DEFAULT 0,
  "received_units" integer NOT NULL DEFAULT 0,
  "damaged_units" integer NOT NULL DEFAULT 0,
  "unit_cost_cents" bigint NOT NULL DEFAULT 0,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "chk_stock_transfer_lines_valid" CHECK (
    "requested_units" >= 1
    AND "dispatched_units" >= 0
    AND "received_units" >= 0
    AND "damaged_units" >= 0
    AND "unit_cost_cents" >= 0
  )
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "uq_stock_transfer_lines_transfer_product" ON "stock_transfer_lines" ("transfer_id", "product_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_stock_transfer_lines_transfer" ON "stock_transfer_lines" ("transfer_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_stock_transfer_lines_product" ON "stock_transfer_lines" ("product_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "stock_transfer_discrepancies" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "transfer_id" uuid NOT NULL REFERENCES "stock_transfers"("id") ON DELETE CASCADE,
  "transfer_line_id" uuid REFERENCES "stock_transfer_lines"("id") ON DELETE CASCADE,
  "product_id" uuid NOT NULL REFERENCES "products"("id") ON DELETE RESTRICT,
  "discrepancy_type" text NOT NULL,
  "variance_units" integer NOT NULL,
  "unit_cost_cents" bigint NOT NULL DEFAULT 0,
  "exposure_cents" bigint NOT NULL DEFAULT 0,
  "status" text NOT NULL DEFAULT 'open',
  "message" text NOT NULL DEFAULT '',
  "resolution_note" text,
  "resolved_by" text,
  "resolved_by_user_id" uuid REFERENCES "users"("id") ON DELETE RESTRICT,
  "resolved_at" timestamptz,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "chk_stock_transfer_discrepancies_valid" CHECK (
    "variance_units" >= 1
    AND "unit_cost_cents" >= 0
    AND "exposure_cents" >= 0
    AND "discrepancy_type" IN ('short_in_transit', 'over_received_in_transit', 'damaged_in_transit')
    AND "status" IN ('open', 'found_and_received', 'written_off_transit_shrink', 'recounted')
  )
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_stock_transfer_discrepancies_transfer" ON "stock_transfer_discrepancies" ("transfer_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_stock_transfer_discrepancies_product" ON "stock_transfer_discrepancies" ("product_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_stock_transfer_discrepancies_status" ON "stock_transfer_discrepancies" ("status");
