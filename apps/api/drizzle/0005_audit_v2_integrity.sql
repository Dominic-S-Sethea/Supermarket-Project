-- Migration 0005: Audit V2 Integrity — parked_baskets unique drop, payment_intents owner FK,
-- primary supplier uniqueness, AI conversation model default & safe action detachment.

ALTER TABLE "parked_baskets" DROP CONSTRAINT IF EXISTS "parked_baskets_hold_code_unique";
--> statement-breakpoint
ALTER TABLE "payment_intents" ADD COLUMN IF NOT EXISTS "created_by_user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_payment_intents_created_by_user" ON "payment_intents" ("created_by_user_id");
--> statement-breakpoint
WITH ranked_primary_suppliers AS (
  SELECT id, ROW_NUMBER() OVER (PARTITION BY product_id ORDER BY id ASC) AS rn
  FROM supplier_products
  WHERE is_primary = true
)
UPDATE supplier_products sp
SET is_primary = false
FROM ranked_primary_suppliers r
WHERE sp.id = r.id AND r.rn > 1;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "uq_supplier_products_primary" ON "supplier_products" ("product_id") WHERE is_primary = true;
--> statement-breakpoint
ALTER TABLE "ai_conversations" ALTER COLUMN "model" SET DEFAULT 'gemini-2.5-flash';
--> statement-breakpoint
ALTER TABLE "ai_proposed_actions" ALTER COLUMN "conversation_id" DROP NOT NULL;
--> statement-breakpoint
DO $$
DECLARE
  cname text;
BEGIN
  SELECT conname INTO cname
  FROM pg_constraint
  WHERE conrelid = 'ai_proposed_actions'::regclass
    AND contype = 'f'
    AND conkey = (
      SELECT ARRAY[attnum]
      FROM pg_attribute
      WHERE attrelid = 'ai_proposed_actions'::regclass
        AND attname = 'conversation_id'
    );
  IF cname IS NOT NULL THEN
    EXECUTE format('ALTER TABLE ai_proposed_actions DROP CONSTRAINT %I', cname);
  END IF;
  ALTER TABLE ai_proposed_actions
    ADD CONSTRAINT ai_proposed_actions_conversation_id_ai_conversations_id_fk
    FOREIGN KEY (conversation_id) REFERENCES ai_conversations(id) ON DELETE SET NULL;
END $$;
