import { sql } from "drizzle-orm";
import { db, pool } from "./index.js";

/**
 * Applies idempotent PostgreSQL CHECK constraints, partial unique indexes,
 * and live inventory SQL views that Drizzle schema builder does not express natively.
 */
export async function applyDatabaseConstraintsAndViews() {
  await db.execute(sql`
    CREATE UNIQUE INDEX IF NOT EXISTS uq_product_primary_barcode
      ON product_barcodes (product_id)
      WHERE is_primary = true;
  `);

  await db.execute(sql`
    CREATE INDEX IF NOT EXISTS idx_stock_movements_unfolded
      ON stock_movements (product_id)
      WHERE folded = false;
  `);

  await db.execute(sql`
    CREATE UNIQUE INDEX IF NOT EXISTS uq_pos_shifts_open_register
      ON pos_shifts (register_code)
      WHERE closed_at IS NULL;
  `);

  await db.execute(sql`
    CREATE INDEX IF NOT EXISTS idx_sales_kind_sold_at
      ON sales (kind, sold_at);
  `);

  await db.execute(sql`
    CREATE INDEX IF NOT EXISTS idx_sales_original_sale
      ON sales (original_sale_id)
      WHERE original_sale_id IS NOT NULL;
  `);

  await db.execute(sql`
    CREATE UNIQUE INDEX IF NOT EXISTS uq_sales_single_void_per_original
      ON sales (original_sale_id)
      WHERE kind = 'void' AND original_sale_id IS NOT NULL;
  `);

  await db.execute(sql`
    CREATE UNIQUE INDEX IF NOT EXISTS uq_targeted_coupons_upper_code
      ON targeted_coupons (upper(code));
  `);

  await db.execute(sql`
    CREATE UNIQUE INDEX IF NOT EXISTS uq_sale_payments_intent_not_null
      ON sale_payments (payment_intent_id)
      WHERE payment_intent_id IS NOT NULL;
  `);

  await db.execute(sql`
    CREATE UNIQUE INDEX IF NOT EXISTS uq_pos_shifts_z_report_no
      ON pos_shifts (z_report_no)
      WHERE z_report_no IS NOT NULL;
  `);

  await db.execute(sql`
    CREATE INDEX IF NOT EXISTS idx_inventory_batches_fefo_active
      ON inventory_batches (product_id, best_before_date, id)
      WHERE qty_remaining > 0 AND status IN ('active', 'clearance');
  `);

  await db.execute(sql`
    ALTER TABLE parked_baskets DROP CONSTRAINT IF EXISTS parked_baskets_hold_code_unique;
  `);

  await db.execute(sql`
    CREATE UNIQUE INDEX IF NOT EXISTS uq_parked_baskets_active_hold_code
      ON parked_baskets (hold_code)
      WHERE status = 'parked';
  `);

  await db.execute(sql`
    CREATE UNIQUE INDEX IF NOT EXISTS uq_supplier_products_primary
      ON supplier_products (product_id)
      WHERE is_primary = true;
  `);

  await db.execute(sql`
    CREATE UNIQUE INDEX IF NOT EXISTS uq_low_stock_alerts_active_product
      ON low_stock_alerts (product_id)
      WHERE status IN ('open', 'acknowledged', 'po_created');
  `);

  // Drop redundant indexes superseded by column-level UNIQUE constraints (M-09)
  await db.execute(sql`DROP INDEX IF EXISTS uq_stock_baselines_product;`);
  await db.execute(sql`DROP INDEX IF EXISTS idx_store_footfall_bucket;`);

  // PostgreSQL pg_trgm GIN indexes for fast wildcard ILIKE catalog/barcode search (M-06)
  // Guarded so non-superuser managed PostgreSQL instances do not crash on CREATE EXTENSION
  await db.execute(sql`
    DO $$
    BEGIN
      CREATE EXTENSION IF NOT EXISTS pg_trgm;
      CREATE INDEX IF NOT EXISTS idx_products_name_trgm
        ON products USING gin (name gin_trgm_ops);
      CREATE INDEX IF NOT EXISTS idx_products_sku_trgm
        ON products USING gin (sku gin_trgm_ops);
      CREATE INDEX IF NOT EXISTS idx_products_brand_trgm
        ON products USING gin (brand gin_trgm_ops);
      CREATE INDEX IF NOT EXISTS idx_product_barcodes_barcode_trgm
        ON product_barcodes USING gin (barcode gin_trgm_ops);
    EXCEPTION
      WHEN insufficient_privilege OR undefined_object OR feature_not_supported THEN
        RAISE WARNING 'pg_trgm extension unavailable: %', SQLERRM;
    END $$;
  `);

  // Idempotent CHECK constraint helper statements
  await db.execute(sql`
    DO $$
    BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'chk_inventory_batches_qty_nonneg'
      ) THEN
        ALTER TABLE inventory_batches
          ADD CONSTRAINT chk_inventory_batches_qty_nonneg CHECK (qty_remaining >= 0);
      END IF;

      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'chk_sales_totals_nonneg'
      ) THEN
        ALTER TABLE sales
          ADD CONSTRAINT chk_sales_totals_nonneg CHECK (subtotal_cents >= 0 AND total_cents >= 0 AND discount_cents >= 0 AND tax_cents >= 0);
      END IF;

      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'chk_sales_kind_valid'
      ) THEN
        ALTER TABLE sales
          ADD CONSTRAINT chk_sales_kind_valid CHECK (kind IN ('sale', 'refund', 'void'));
      END IF;

      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'chk_sale_lines_qty_pos'
      ) THEN
        ALTER TABLE sale_lines
          ADD CONSTRAINT chk_sale_lines_qty_pos CHECK (pack_qty >= 1 AND qty_packs >= 1 AND base_units_sold >= 1);
      END IF;

      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'chk_product_barcodes_valid'
      ) THEN
        ALTER TABLE product_barcodes
          ADD CONSTRAINT chk_product_barcodes_valid CHECK (pack_qty >= 1 AND sell_price_cents >= 1);
      END IF;

      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'chk_products_costs_valid'
      ) THEN
        ALTER TABLE products
          ADD CONSTRAINT chk_products_costs_valid CHECK (avg_cost_cents >= 0 AND min_margin_bp BETWEEN 0 AND 9500);
      END IF;

      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'chk_sale_payments_amount_nonneg'
      ) THEN
        ALTER TABLE sale_payments
          ADD CONSTRAINT chk_sale_payments_amount_nonneg CHECK (amount_cents >= 0);
      END IF;

      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'chk_po_lines_cases_valid'
      ) THEN
        ALTER TABLE purchase_order_lines
          ADD CONSTRAINT chk_po_lines_cases_valid CHECK (ordered_cases >= 1 AND received_cases >= 0);
      END IF;

      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'chk_purchase_orders_status_valid'
      ) THEN
        ALTER TABLE purchase_orders
          ADD CONSTRAINT chk_purchase_orders_status_valid CHECK (
            status IN ('draft', 'approved', 'sent', 'partially_received', 'received', 'cancelled')
          );
      END IF;

      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'chk_grn_lines_valid'
      ) THEN
        ALTER TABLE grn_lines
          ADD CONSTRAINT chk_grn_lines_valid CHECK (
            case_qty >= 1 AND paid_cases >= 0 AND free_bonus_cases >= 0
            AND base_units_received >= 1 AND invoice_line_total_cents >= 0
          );
      END IF;

      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'chk_targeted_coupons_valid'
      ) THEN
        ALTER TABLE targeted_coupons
          ADD CONSTRAINT chk_targeted_coupons_valid CHECK (
            discount_cents >= 1 AND min_basket_cents >= 0 AND valid_until >= valid_from
          );
      END IF;

      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'chk_pos_shifts_float_nonneg'
      ) THEN
        ALTER TABLE pos_shifts
          ADD CONSTRAINT chk_pos_shifts_float_nonneg CHECK (
            opening_float_cents >= 0 AND cash_drops_cents >= 0
          );
      END IF;

      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'chk_store_footfall_nonneg'
      ) THEN
        ALTER TABLE store_footfall
          ADD CONSTRAINT chk_store_footfall_nonneg CHECK (
            entries >= 0 AND exits >= 0 AND open_lanes >= 1
          );
      END IF;

      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'chk_users_role_valid'
      ) THEN
        ALTER TABLE users
          ADD CONSTRAINT chk_users_role_valid CHECK (
            role IN ('owner', 'manager', 'stock_clerk', 'cashier', 'accountant')
          );
      END IF;

      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'chk_promotions_window'
      ) THEN
        ALTER TABLE promotions
          ADD CONSTRAINT chk_promotions_window CHECK (ends_at >= starts_at);
      END IF;

      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'chk_promotions_daypart_hours'
      ) THEN
        ALTER TABLE promotions
          ADD CONSTRAINT chk_promotions_daypart_hours CHECK (
            (daypart_start_hour IS NULL AND daypart_end_hour IS NULL)
            OR (daypart_start_hour BETWEEN 0 AND 23 AND daypart_end_hour BETWEEN 1 AND 24)
          );
      END IF;

      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'chk_products_unit_mode_valid'
      ) THEN
        ALTER TABLE products
          ADD CONSTRAINT chk_products_unit_mode_valid CHECK (
            unit_mode IN ('each', 'weight_g', 'volume_ml') AND default_tare_grams >= 0
          );
      END IF;

      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'chk_sale_lines_weight_valid'
      ) THEN
        ALTER TABLE sale_lines
          ADD CONSTRAINT chk_sale_lines_weight_valid CHECK (
            (weight_grams IS NULL OR weight_grams >= 1) AND (tare_grams IS NULL OR tare_grams >= 0)
          );
      END IF;

      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'chk_recipes_valid'
      ) THEN
        ALTER TABLE recipes
          ADD CONSTRAINT chk_recipes_valid CHECK (
            expected_yield_base_units >= 1 AND shelf_life_days >= 1
          );
      END IF;

      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'chk_production_batches_valid'
      ) THEN
        ALTER TABLE production_batches
          ADD CONSTRAINT chk_production_batches_valid CHECK (
            batch_multiplier >= 1 AND expected_output_units >= 1 AND actual_output_units >= 1 AND trim_waste_units >= 0
          );
      END IF;

      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'chk_store_settings_valid'
      ) THEN
        ALTER TABLE store_settings
          ADD CONSTRAINT chk_store_settings_valid CHECK (
            secondary_fx_rate > 0 AND secondary_rounding_step >= 1 AND cash_skim_limit_cents >= 1000
            AND default_qr_rail IN ('khqr', 'promptpay', 'paynow')
          );
      END IF;

      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'chk_payment_intents_valid'
      ) THEN
        ALTER TABLE payment_intents
          ADD CONSTRAINT chk_payment_intents_valid CHECK (
            amount_cents >= 1
            AND rail IN ('khqr', 'promptpay', 'paynow', 'card_terminal')
            AND status IN ('pending', 'paid', 'expired', 'failed', 'cancelled')
          );
      END IF;

      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'chk_parked_baskets_valid'
      ) THEN
        ALTER TABLE parked_baskets
          ADD CONSTRAINT chk_parked_baskets_valid CHECK (
            subtotal_cents >= 0 AND item_count >= 1
            AND status IN ('parked', 'recalled', 'cancelled')
          );
      END IF;

      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'chk_pos_cash_drops_amount_pos'
      ) THEN
        ALTER TABLE pos_cash_drops
          ADD CONSTRAINT chk_pos_cash_drops_amount_pos CHECK (amount_cents >= 1);
      END IF;

      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'chk_mcp_oauth_codes_pkce_s256'
      ) THEN
        ALTER TABLE mcp_oauth_codes
          ADD CONSTRAINT chk_mcp_oauth_codes_pkce_s256 CHECK (code_challenge_method = 'S256');
      END IF;

      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'chk_mcp_oauth_tokens_type'
      ) THEN
        ALTER TABLE mcp_oauth_tokens
          ADD CONSTRAINT chk_mcp_oauth_tokens_type CHECK (token_type IN ('access', 'refresh'));
      END IF;

      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'chk_po_lines_received_units_nonneg'
      ) THEN
        ALTER TABLE purchase_order_lines
          ADD CONSTRAINT chk_po_lines_received_units_nonneg CHECK (received_units >= 0);
      END IF;

      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'chk_goods_receipts_mode_valid'
      ) THEN
        ALTER TABLE goods_receipts
          ADD CONSTRAINT chk_goods_receipts_mode_valid CHECK (receipt_mode IN ('invoiced', 'blind_dock'));
      END IF;

      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'chk_grn_lines_loose_units_nonneg'
      ) THEN
        ALTER TABLE grn_lines
          ADD CONSTRAINT chk_grn_lines_loose_units_nonneg CHECK (loose_units >= 0);
      END IF;

      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'chk_supplier_invoices_valid'
      ) THEN
        ALTER TABLE supplier_invoices
          ADD CONSTRAINT chk_supplier_invoices_valid CHECK (
            total_billed_cents >= 0
            AND credit_note_cents >= 0
            AND approved_payable_cents >= 0
            AND credit_note_cents <= total_billed_cents
            AND discrepancy_count >= 0
            AND discrepancy_exposure_cents >= 0
            AND match_status IN ('pending', 'matched', 'discrepancy_hold', 'resolved_override')
            AND payment_status IN ('blocked_discrepancy', 'pending_review', 'approved_for_payment', 'paid', 'disputed', 'rejected')
          );
      END IF;

      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'chk_supplier_invoice_lines_valid'
      ) THEN
        ALTER TABLE supplier_invoice_lines
          ADD CONSTRAINT chk_supplier_invoice_lines_valid CHECK (
            po_ordered_units >= 0
            AND grn_received_units >= 0
            AND prior_invoiced_units >= 0
            AND invoiced_qty_units >= 1
            AND po_unit_cost_cents >= 0
            AND invoiced_unit_cost_cents >= 0
            AND line_total_cents >= 0
            AND line_match_status IN ('matched', 'qty_mismatch', 'price_mismatch', 'qty_and_price_mismatch', 'unmatched_po_line', 'no_grn_receipt')
          );
      END IF;

      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'chk_supplier_invoice_discrepancies_valid'
      ) THEN
        ALTER TABLE supplier_invoice_discrepancies
          ADD CONSTRAINT chk_supplier_invoice_discrepancies_valid CHECK (
            exposure_cents >= 0
            AND adjustment_cents >= 0
            AND discrepancy_type IN (
              'billed_exceeds_received',
              'billed_exceeds_ordered',
              'no_goods_received',
              'price_overcharge',
              'price_undercharge',
              'unmatched_po_line',
              'duplicate_billing',
              'missing_po'
            )
            AND severity IN ('blocking', 'warning')
            AND status IN (
              'open',
              'disputed',
              'credit_note_applied',
              'short_pay_approved',
              'overridden',
              'written_off',
              'auto_cleared_by_grn'
            )
          );
      END IF;

      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'chk_fiscal_journal_entries_valid'
      ) THEN
        ALTER TABLE fiscal_journal_entries
          ADD CONSTRAINT chk_fiscal_journal_entries_valid CHECK (
            fiscal_seq >= 1
            AND subtotal_cents >= 0
            AND discount_cents >= 0
            AND tax_cents >= 0
            AND total_cents >= 0
            AND kind IN ('sale', 'refund', 'void')
          );
      END IF;

      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'chk_stored_value_accounts_valid'
      ) THEN
        ALTER TABLE stored_value_accounts
          ADD CONSTRAINT chk_stored_value_accounts_valid CHECK (
            initial_balance_cents >= 1
            AND current_balance_cents >= 0
            AND account_type IN ('gift_card', 'store_credit', 'paper_voucher')
            AND status IN ('active', 'depleted', 'frozen', 'expired')
          );
      END IF;

      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'chk_stored_value_ledger_valid'
      ) THEN
        ALTER TABLE stored_value_ledger
          ADD CONSTRAINT chk_stored_value_ledger_valid CHECK (
            balance_after_cents >= 0
            AND entry_type IN ('issue', 'reload', 'redeem', 'refund_issue', 'void_reversal', 'expire', 'freeze')
          );
      END IF;

      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'chk_inventory_locations_valid'
      ) THEN
        ALTER TABLE inventory_locations
          ADD CONSTRAINT chk_inventory_locations_valid CHECK (
            location_type IN ('sales_floor', 'backroom', 'quarantine', 'warehouse')
          );
      END IF;

      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'chk_location_stock_balances_valid'
      ) THEN
        ALTER TABLE location_stock_balances
          ADD CONSTRAINT chk_location_stock_balances_valid CHECK (
            quantity >= 0 AND min_shelf_units >= 0
          );
      END IF;

      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'chk_stock_transfers_valid'
      ) THEN
        ALTER TABLE stock_transfers
          ADD CONSTRAINT chk_stock_transfers_valid CHECK (
            source_location_id <> destination_location_id
            AND discrepancy_count >= 0
            AND shrink_exposure_cents >= 0
            AND status IN ('draft', 'dispatched', 'partially_received', 'discrepancy_hold', 'closed', 'cancelled')
          );
      END IF;

      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'chk_stock_transfer_lines_valid'
      ) THEN
        ALTER TABLE stock_transfer_lines
          ADD CONSTRAINT chk_stock_transfer_lines_valid CHECK (
            requested_units >= 1
            AND dispatched_units >= 0
            AND received_units >= 0
            AND damaged_units >= 0
            AND unit_cost_cents >= 0
          );
      END IF;

      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'chk_stock_transfer_discrepancies_valid'
      ) THEN
        ALTER TABLE stock_transfer_discrepancies
          ADD CONSTRAINT chk_stock_transfer_discrepancies_valid CHECK (
            variance_units >= 1
            AND unit_cost_cents >= 0
            AND exposure_cents >= 0
            AND discrepancy_type IN ('short_in_transit', 'over_received_in_transit', 'damaged_in_transit')
            AND status IN ('open', 'found_and_received', 'written_off_transit_shrink', 'recounted')
          );
      END IF;

      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'chk_products_reorder_thresholds'
      ) THEN
        ALTER TABLE products
          ADD CONSTRAINT chk_products_reorder_thresholds CHECK (
            (reorder_point_units IS NULL OR reorder_point_units >= 0)
            AND (target_stock_units IS NULL OR target_stock_units >= 1)
          );
      END IF;

      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'chk_pos_connectors_valid'
      ) THEN
        ALTER TABLE pos_connectors
          ADD CONSTRAINT chk_pos_connectors_valid CHECK (
            provider IN ('generic_webhook', 'loyverse', 'square', 'odoo_pos', 'custom_rest')
            AND status IN ('active', 'paused', 'revoked')
            AND total_events_ingested >= 0
            AND failed_events_count >= 0
          );
      END IF;

      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'chk_pos_sync_events_valid'
      ) THEN
        ALTER TABLE pos_sync_events
          ADD CONSTRAINT chk_pos_sync_events_valid CHECK (
            event_type IN ('sale', 'refund', 'void')
            AND status IN ('processed', 'duplicate', 'dead_letter', 'failed')
            AND lines_count >= 0
            AND low_stock_alerts_triggered >= 0
          );
      END IF;

      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'chk_low_stock_alerts_valid'
      ) THEN
        ALTER TABLE low_stock_alerts
          ADD CONSTRAINT chk_low_stock_alerts_valid CHECK (
            severity IN ('out_of_stock', 'critical', 'low')
            AND status IN ('open', 'acknowledged', 'po_created', 'resolved', 'snoozed')
            AND trigger_source IN ('pos_sale', 'external_pos', 'manual_scan', 'cycle_count', 'transfer')
            AND reorder_point_units >= 0
            AND suggested_order_cases >= 1
            AND estimated_order_cost_cents >= 0
          );
      END IF;

      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'chk_ux_telemetry_events_valid'
      ) THEN
        ALTER TABLE ux_telemetry_events
          ADD CONSTRAINT chk_ux_telemetry_events_valid CHECK (
            event_type IN (
              'view_visit',
              'subtab_switch',
              'interaction',
              'rage_click',
              'dead_click',
              'slow_interaction',
              'ui_error',
              'search_zero_results',
              'flow_abandoned',
              'dwell_exit'
            )
            AND user_role IN ('owner', 'manager', 'stock_clerk', 'cashier', 'accountant')
            AND viewport_class IN ('mobile', 'tablet', 'desktop', 'wide')
            AND (duration_ms IS NULL OR (duration_ms >= 0 AND duration_ms <= 3600000))
            AND (status_code IS NULL OR (status_code >= 100 AND status_code <= 599))
          );
      END IF;

      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'chk_user_ui_preferences_key_valid'
      ) THEN
        ALTER TABLE user_ui_preferences
          ADD CONSTRAINT chk_user_ui_preferences_key_valid CHECK (
            pref_key ~ '^[a-zA-Z0-9_-]{1,64}$'
          );
      END IF;

      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'chk_user_feedback_valid'
      ) THEN
        ALTER TABLE user_feedback
          ADD CONSTRAINT chk_user_feedback_valid CHECK (
            category IN ('bug', 'ui_polish', 'feature_idea', 'qa_task', 'opinion')
            AND priority IN ('low', 'normal', 'high', 'urgent')
            AND status IN ('open', 'triaged', 'in_progress', 'resolved', 'dismissed', 'archived', 'new', 'reviewed')
          );
      END IF;

      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'chk_ui_visual_overrides_rev_pos'
      ) THEN
        ALTER TABLE ui_visual_overrides
          ADD CONSTRAINT chk_ui_visual_overrides_rev_pos CHECK (revision_number >= 1);
      END IF;

      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'chk_ui_visual_proposals_valid'
      ) THEN
        ALTER TABLE ui_visual_proposals
          ADD CONSTRAINT chk_ui_visual_proposals_valid CHECK (
            base_revision >= 0
            AND scope IN ('instance', 'component', 'page')
            AND edit_type IN ('config', 'source_required')
            AND status IN ('proposed', 'applied', 'discarded', 'failed')
          );
      END IF;

      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'chk_ui_visual_revisions_rev_pos'
      ) THEN
        ALTER TABLE ui_visual_revisions
          ADD CONSTRAINT chk_ui_visual_revisions_rev_pos CHECK (revision_number >= 1);
      END IF;
    END $$;
  `);

  await db.execute(sql`
    CREATE OR REPLACE FUNCTION unit_cost_divisor(mode text)
    RETURNS numeric
    LANGUAGE sql
    IMMUTABLE
    AS $$
      SELECT CASE WHEN mode IN ('weight_g', 'volume_ml') THEN 1000.0 ELSE 1.0 END;
    $$;
  `);

  await db.execute(sql`
    CREATE OR REPLACE VIEW v_product_live_stock AS
    SELECT
      p.id AS product_id,
      COALESCE(sb.quantity, 0) + COALESCE(unfolded.delta_sum, 0) AS on_hand_units
    FROM products p
    LEFT JOIN stock_baselines sb ON sb.product_id = p.id
    LEFT JOIN (
      SELECT product_id, SUM(qty_delta)::int AS delta_sum
      FROM stock_movements
      WHERE folded = false
      GROUP BY product_id
    ) unfolded ON unfolded.product_id = p.id;
  `);
}

// Run directly when invoked as a standalone CLI script
const entryPath = process.argv[1]?.replace(/\\/g, "/");
const isMain =
  Boolean(entryPath?.endsWith("/applyConstraints.ts") || entryPath?.endsWith("/applyConstraints.js"));
if (isMain) {
  applyDatabaseConstraintsAndViews()
    .then(async () => {
      console.log("Applied PostgreSQL constraints, partial indexes, and v_product_live_stock view.");
      await pool.end();
    })
    .catch(async (err) => {
      console.error("Failed to apply constraints/views:", err);
      await pool.end();
      process.exit(1);
    });
}
