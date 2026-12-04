-- Migration 0008: Tamper-evident POS Fiscal Hash Chain & HMAC Signature Ledger.

CREATE TABLE IF NOT EXISTS "fiscal_journal_entries" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "register_code" text NOT NULL,
  "fiscal_seq" integer NOT NULL,
  "sale_id" uuid NOT NULL UNIQUE REFERENCES "sales"("id") ON DELETE RESTRICT,
  "receipt_no" text NOT NULL,
  "kind" text NOT NULL,
  "original_sale_id" uuid REFERENCES "sales"("id") ON DELETE RESTRICT,
  "subtotal_cents" bigint NOT NULL,
  "discount_cents" bigint NOT NULL DEFAULT 0,
  "tax_cents" bigint NOT NULL DEFAULT 0,
  "total_cents" bigint NOT NULL,
  "sold_at" timestamptz NOT NULL,
  "store_tax_id" text NOT NULL,
  "prev_entry_hash" text NOT NULL,
  "entry_hash" text NOT NULL,
  "fiscal_signature" text NOT NULL,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "chk_fiscal_journal_entries_valid" CHECK (
    "fiscal_seq" >= 1
    AND "subtotal_cents" >= 0
    AND "discount_cents" >= 0
    AND "tax_cents" >= 0
    AND "total_cents" >= 0
    AND "kind" IN ('sale', 'refund', 'void')
  )
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "uq_fiscal_journal_register_seq" ON "fiscal_journal_entries" ("register_code", "fiscal_seq");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_fiscal_journal_created" ON "fiscal_journal_entries" ("created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_fiscal_journal_sold_at" ON "fiscal_journal_entries" ("sold_at");
