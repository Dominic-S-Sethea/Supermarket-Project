-- Migration 0009: Stored-Value Gift Cards, Store Credit & Voucher POS Ledger.

CREATE TABLE IF NOT EXISTS "stored_value_accounts" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "code_hash" text NOT NULL UNIQUE,
  "code_last4" text NOT NULL,
  "account_type" text NOT NULL,
  "status" text NOT NULL DEFAULT 'active',
  "currency_code" text NOT NULL DEFAULT 'USD',
  "initial_balance_cents" bigint NOT NULL,
  "current_balance_cents" bigint NOT NULL,
  "customer_id" uuid REFERENCES "customers"("id") ON DELETE SET NULL,
  "issued_by" text NOT NULL,
  "issued_by_user_id" uuid REFERENCES "users"("id") ON DELETE RESTRICT,
  "issued_sale_id" uuid REFERENCES "sales"("id") ON DELETE RESTRICT,
  "expires_at" timestamptz,
  "note" text,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "chk_stored_value_accounts_valid" CHECK (
    "initial_balance_cents" >= 1
    AND "current_balance_cents" >= 0
    AND "account_type" IN ('gift_card', 'store_credit', 'paper_voucher')
    AND "status" IN ('active', 'depleted', 'frozen', 'expired')
  )
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_stored_value_accounts_status" ON "stored_value_accounts" ("status");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_stored_value_accounts_customer" ON "stored_value_accounts" ("customer_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_stored_value_accounts_type" ON "stored_value_accounts" ("account_type");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "stored_value_ledger" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "account_id" uuid NOT NULL REFERENCES "stored_value_accounts"("id") ON DELETE CASCADE,
  "entry_type" text NOT NULL,
  "amount_cents" bigint NOT NULL,
  "balance_after_cents" bigint NOT NULL,
  "sale_id" uuid REFERENCES "sales"("id") ON DELETE RESTRICT,
  "actor" text NOT NULL,
  "actor_user_id" uuid REFERENCES "users"("id") ON DELETE RESTRICT,
  "note" text,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "chk_stored_value_ledger_valid" CHECK (
    "balance_after_cents" >= 0
    AND "entry_type" IN ('issue', 'reload', 'redeem', 'refund_issue', 'void_reversal', 'expire', 'freeze')
  )
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_stored_value_ledger_account" ON "stored_value_ledger" ("account_id", "created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_stored_value_ledger_sale" ON "stored_value_ledger" ("sale_id");
