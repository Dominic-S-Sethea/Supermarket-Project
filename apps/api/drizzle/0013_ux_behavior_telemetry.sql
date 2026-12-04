-- Migration 0013: Privacy-First Product UX Behavior Telemetry & Friction Analytics.

CREATE TABLE IF NOT EXISTS "ux_telemetry_events" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "session_key" text NOT NULL,
  "user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "user_role" text NOT NULL,
  "event_type" text NOT NULL,
  "feature_key" text NOT NULL,
  "view_key" text NOT NULL,
  "sub_tab" text,
  "target_id" text,
  "target_label" text,
  "duration_ms" integer,
  "status_code" integer,
  "error_code" text,
  "viewport_class" text NOT NULL DEFAULT 'desktop',
  "theme_id" text,
  "metadata_json" jsonb,
  "occurred_at" timestamptz NOT NULL DEFAULT now(),
  "created_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "chk_ux_telemetry_events_valid" CHECK (
    "event_type" IN (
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
    AND "user_role" IN ('owner', 'manager', 'stock_clerk', 'cashier', 'accountant')
    AND "viewport_class" IN ('mobile', 'tablet', 'desktop', 'wide')
    AND ("duration_ms" IS NULL OR ("duration_ms" >= 0 AND "duration_ms" <= 3600000))
    AND ("status_code" IS NULL OR ("status_code" >= 100 AND "status_code" <= 599))
  )
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_ux_telemetry_occurred"
  ON "ux_telemetry_events" ("occurred_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_ux_telemetry_feature_time"
  ON "ux_telemetry_events" ("feature_key", "occurred_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_ux_telemetry_event_type_time"
  ON "ux_telemetry_events" ("event_type", "occurred_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_ux_telemetry_role_time"
  ON "ux_telemetry_events" ("user_role", "occurred_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_ux_telemetry_user_time"
  ON "ux_telemetry_events" ("user_id", "occurred_at");
