-- Migration 0007: Accounts Payable 3-Way Invoice Matching, Blind Dock Receipts & Loose-Unit Receiving.

ALTER TABLE "purchase_order_lines" ADD COLUMN IF NOT EXISTS "received_units" integer NOT NULL DEFAULT 0;
--> statement-breakpoint
UPDATE "purchase_order_lines"
SET "received_units" = "received_cases" * "case_qty"
WHERE "received_units" = 0 AND "received_cases" > 0;
--> statement-breakpoint
ALTER TABLE "goods_receipts" ADD COLUMN IF NOT EXISTS "receipt_mode" text NOT NULL DEFAULT 'invoiced';
--> statement-breakpoint
ALTER TABLE "goods_receipts" ADD COLUMN IF NOT EXISTS "delivery_note_number" text;
--> statement-breakpoint
ALTER TABLE "grn_lines" ADD COLUMN IF NOT EXISTS "loose_units" integer NOT NULL DEFAULT 0;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "supplier_invoices" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "supplier_id" uuid NOT NULL REFERENCES "suppliers"("id") ON DELETE RESTRICT,
  "po_id" uuid REFERENCES "purchase_orders"("id") ON DELETE SET NULL,
  "invoice_number" text NOT NULL,
  "invoice_date" date NOT NULL,
  "due_date" date,
  "total_billed_cents" bigint NOT NULL,
  "credit_note_cents" bigint NOT NULL DEFAULT 0,
  "approved_payable_cents" bigint NOT NULL,
  "match_status" text NOT NULL DEFAULT 'discrepancy_hold',
  "payment_status" text NOT NULL DEFAULT 'blocked_discrepancy',
  "discrepancy_count" integer NOT NULL DEFAULT 0,
  "discrepancy_exposure_cents" bigint NOT NULL DEFAULT 0,
  "entered_by" text NOT NULL,
  "entered_by_user_id" uuid REFERENCES "users"("id") ON DELETE RESTRICT,
  "approved_by" text,
  "approved_by_user_id" uuid REFERENCES "users"("id") ON DELETE RESTRICT,
  "approved_at" timestamptz,
  "paid_by" text,
  "paid_by_user_id" uuid REFERENCES "users"("id") ON DELETE RESTRICT,
  "paid_at" timestamptz,
  "payment_reference" text,
  "notes" text,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "chk_supplier_invoices_valid" CHECK (
    "total_billed_cents" >= 0
    AND "credit_note_cents" >= 0
    AND "approved_payable_cents" >= 0
    AND "credit_note_cents" <= "total_billed_cents"
    AND "discrepancy_count" >= 0
    AND "discrepancy_exposure_cents" >= 0
    AND "match_status" IN ('pending', 'matched', 'discrepancy_hold', 'resolved_override')
    AND "payment_status" IN ('blocked_discrepancy', 'pending_review', 'approved_for_payment', 'paid', 'disputed', 'rejected')
  )
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "uq_supplier_invoices_supplier_number" ON "supplier_invoices" ("supplier_id", "invoice_number");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_supplier_invoices_supplier" ON "supplier_invoices" ("supplier_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_supplier_invoices_po" ON "supplier_invoices" ("po_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_supplier_invoices_payment_status" ON "supplier_invoices" ("payment_status", "created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_supplier_invoices_match_status" ON "supplier_invoices" ("match_status");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_supplier_invoices_entered_by_user" ON "supplier_invoices" ("entered_by_user_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "supplier_invoice_lines" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "supplier_invoice_id" uuid NOT NULL REFERENCES "supplier_invoices"("id") ON DELETE CASCADE,
  "product_id" uuid NOT NULL REFERENCES "products"("id") ON DELETE RESTRICT,
  "po_ordered_units" integer NOT NULL DEFAULT 0,
  "grn_received_units" integer NOT NULL DEFAULT 0,
  "prior_invoiced_units" integer NOT NULL DEFAULT 0,
  "invoiced_qty_units" integer NOT NULL,
  "po_unit_cost_cents" bigint NOT NULL DEFAULT 0,
  "invoiced_unit_cost_cents" bigint NOT NULL,
  "line_total_cents" bigint NOT NULL,
  "line_match_status" text NOT NULL,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "chk_supplier_invoice_lines_valid" CHECK (
    "po_ordered_units" >= 0
    AND "grn_received_units" >= 0
    AND "prior_invoiced_units" >= 0
    AND "invoiced_qty_units" >= 1
    AND "po_unit_cost_cents" >= 0
    AND "invoiced_unit_cost_cents" >= 0
    AND "line_total_cents" >= 0
    AND "line_match_status" IN ('matched', 'qty_mismatch', 'price_mismatch', 'qty_and_price_mismatch', 'unmatched_po_line', 'no_grn_receipt')
  )
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_supplier_invoice_lines_invoice" ON "supplier_invoice_lines" ("supplier_invoice_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_supplier_invoice_lines_product" ON "supplier_invoice_lines" ("product_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "supplier_invoice_discrepancies" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "supplier_invoice_id" uuid NOT NULL REFERENCES "supplier_invoices"("id") ON DELETE CASCADE,
  "supplier_invoice_line_id" uuid REFERENCES "supplier_invoice_lines"("id") ON DELETE CASCADE,
  "product_id" uuid REFERENCES "products"("id") ON DELETE RESTRICT,
  "discrepancy_type" text NOT NULL,
  "severity" text NOT NULL,
  "status" text NOT NULL DEFAULT 'open',
  "exposure_cents" bigint NOT NULL DEFAULT 0,
  "adjustment_cents" bigint NOT NULL DEFAULT 0,
  "credit_note_number" text,
  "resolution_note" text,
  "message" text NOT NULL DEFAULT '',
  "resolved_by" text,
  "resolved_by_user_id" uuid REFERENCES "users"("id") ON DELETE RESTRICT,
  "resolved_at" timestamptz,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "chk_supplier_invoice_discrepancies_valid" CHECK (
    "exposure_cents" >= 0
    AND "adjustment_cents" >= 0
    AND "discrepancy_type" IN (
      'billed_exceeds_received',
      'billed_exceeds_ordered',
      'no_goods_received',
      'price_overcharge',
      'price_undercharge',
      'unmatched_po_line',
      'duplicate_billing',
      'missing_po'
    )
    AND "severity" IN ('blocking', 'warning')
    AND "status" IN (
      'open',
      'disputed',
      'credit_note_applied',
      'short_pay_approved',
      'overridden',
      'written_off',
      'auto_cleared_by_grn'
    )
  )
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_ap_discrepancies_invoice" ON "supplier_invoice_discrepancies" ("supplier_invoice_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_ap_discrepancies_line" ON "supplier_invoice_discrepancies" ("supplier_invoice_line_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_ap_discrepancies_product" ON "supplier_invoice_discrepancies" ("product_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_ap_discrepancies_status" ON "supplier_invoice_discrepancies" ("status", "severity");
--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_po_lines_received_units_nonneg') THEN
    ALTER TABLE "purchase_order_lines"
      ADD CONSTRAINT "chk_po_lines_received_units_nonneg" CHECK ("received_units" >= 0);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_goods_receipts_mode_valid') THEN
    ALTER TABLE "goods_receipts"
      ADD CONSTRAINT "chk_goods_receipts_mode_valid" CHECK ("receipt_mode" IN ('invoiced', 'blind_dock'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_grn_lines_loose_units_nonneg') THEN
    ALTER TABLE "grn_lines"
      ADD CONSTRAINT "chk_grn_lines_loose_units_nonneg" CHECK ("loose_units" >= 0);
  END IF;
END $$;
