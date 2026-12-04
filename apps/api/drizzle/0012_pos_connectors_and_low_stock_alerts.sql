-- Migration 0012: Live External POS Connectors & Real-Time Low-Stock Auto-Alert Engine.

ALTER TABLE "products" ADD COLUMN IF NOT EXISTS "reorder_point_units" integer;
--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN IF NOT EXISTS "target_stock_units" integer;
--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_products_reorder_thresholds'
  ) THEN
    ALTER TABLE "products"
      ADD CONSTRAINT "chk_products_reorder_thresholds" CHECK (
        ("reorder_point_units" IS NULL OR "reorder_point_units" >= 0)
        AND ("target_stock_units" IS NULL OR "target_stock_units" >= 1)
      );
  END IF;
END $$;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "pos_connectors" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "name" text NOT NULL,
  "code" text NOT NULL UNIQUE,
  "provider" text NOT NULL,
  "status" text NOT NULL DEFAULT 'active',
  "api_key_hash" text NOT NULL UNIQUE,
  "api_key_prefix" text NOT NULL,
  "location_id" uuid REFERENCES "inventory_locations"("id") ON DELETE SET NULL,
  "last_heartbeat_at" timestamptz,
  "last_sale_at" timestamptz,
  "total_events_ingested" bigint NOT NULL DEFAULT 0,
  "failed_events_count" bigint NOT NULL DEFAULT 0,
  "created_by" text NOT NULL,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "chk_pos_connectors_valid" CHECK (
    "provider" IN ('generic_webhook', 'loyverse', 'square', 'odoo_pos', 'custom_rest')
    AND "status" IN ('active', 'paused', 'revoked')
    AND "total_events_ingested" >= 0
    AND "failed_events_count" >= 0
  )
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_pos_connectors_status" ON "pos_connectors" ("status", "updated_at");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "pos_sync_events" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "connector_id" uuid NOT NULL REFERENCES "pos_connectors"("id") ON DELETE CASCADE,
  "external_receipt_id" text NOT NULL,
  "event_type" text NOT NULL,
  "register_code" text NOT NULL,
  "status" text NOT NULL,
  "lines_count" integer NOT NULL,
  "total_units_delta" integer NOT NULL,
  "low_stock_alerts_triggered" integer NOT NULL DEFAULT 0,
  "payload_json" jsonb,
  "error_message" text,
  "processed_at" timestamptz,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "chk_pos_sync_events_valid" CHECK (
    "event_type" IN ('sale', 'refund', 'void')
    AND "status" IN ('processed', 'duplicate', 'dead_letter', 'failed')
    AND "lines_count" >= 0
    AND "low_stock_alerts_triggered" >= 0
  )
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "uq_pos_sync_events_connector_receipt"
  ON "pos_sync_events" ("connector_id", "external_receipt_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_pos_sync_events_connector_created"
  ON "pos_sync_events" ("connector_id", "created_at");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "low_stock_alerts" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "product_id" uuid NOT NULL REFERENCES "products"("id") ON DELETE CASCADE,
  "supplier_id" uuid REFERENCES "suppliers"("id") ON DELETE SET NULL,
  "linked_po_id" uuid REFERENCES "purchase_orders"("id") ON DELETE SET NULL,
  "severity" text NOT NULL,
  "status" text NOT NULL DEFAULT 'open',
  "current_stock_units" integer NOT NULL,
  "reorder_point_units" integer NOT NULL,
  "suggested_order_cases" integer NOT NULL DEFAULT 1,
  "estimated_order_cost_cents" bigint NOT NULL DEFAULT 0,
  "trigger_source" text NOT NULL,
  "trigger_ref" text,
  "acknowledged_by" text,
  "resolved_at" timestamptz,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "chk_low_stock_alerts_valid" CHECK (
    "severity" IN ('out_of_stock', 'critical', 'low')
    AND "status" IN ('open', 'acknowledged', 'po_created', 'resolved', 'snoozed')
    AND "trigger_source" IN ('pos_sale', 'external_pos', 'manual_scan', 'cycle_count', 'transfer')
    AND "reorder_point_units" >= 0
    AND "suggested_order_cases" >= 1
    AND "estimated_order_cost_cents" >= 0
  )
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "uq_low_stock_alerts_active_product"
  ON "low_stock_alerts" ("product_id")
  WHERE "status" IN ('open', 'acknowledged', 'po_created');
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_low_stock_alerts_status_severity"
  ON "low_stock_alerts" ("status", "severity", "updated_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_low_stock_alerts_supplier"
  ON "low_stock_alerts" ("supplier_id", "status");
