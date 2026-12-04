-- Migration 0011: UI Preferences, User Feedback & AI Visual Editor Overrides.

CREATE TABLE IF NOT EXISTS "user_ui_preferences" (
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "pref_key" text NOT NULL,
  "payload_json" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "is_locked" boolean NOT NULL DEFAULT false,
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY ("user_id", "pref_key"),
  CONSTRAINT "chk_user_ui_preferences_key_valid" CHECK ("pref_key" ~ '^[a-zA-Z0-9_-]{1,64}$')
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "user_feedback" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE RESTRICT,
  "author_name" text NOT NULL,
  "author_role" text NOT NULL,
  "title" text NOT NULL,
  "prompt" text NOT NULL,
  "category" text NOT NULL DEFAULT 'opinion',
  "priority" text NOT NULL DEFAULT 'normal',
  "status" text NOT NULL DEFAULT 'open',
  "source_view" text,
  "department_scope" text,
  "viewport" text,
  "triage_note" text,
  "triaged_by_user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "client_meta_json" jsonb,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "chk_user_feedback_valid" CHECK (
    "category" IN ('bug', 'ui_polish', 'feature_idea', 'qa_task', 'opinion')
    AND "priority" IN ('low', 'normal', 'high', 'urgent')
    AND "status" IN ('open', 'triaged', 'in_progress', 'resolved', 'dismissed', 'archived', 'new', 'reviewed')
  )
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_user_feedback_status_created" ON "user_feedback" ("status", "created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_user_feedback_user_created" ON "user_feedback" ("user_id", "created_at");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "ui_visual_overrides" (
  "component_id" text PRIMARY KEY NOT NULL,
  "revision_id" uuid NOT NULL,
  "revision_number" integer NOT NULL,
  "props_json" jsonb NOT NULL,
  "updated_by_user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "chk_ui_visual_overrides_rev_pos" CHECK ("revision_number" >= 1)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "ui_visual_proposals" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "session_id" uuid NOT NULL,
  "user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "component_id" text NOT NULL,
  "route" text NOT NULL,
  "scope" text NOT NULL,
  "prompt" text NOT NULL,
  "annotations_json" jsonb,
  "source_provider" text NOT NULL,
  "edit_type" text NOT NULL,
  "summary" text NOT NULL,
  "before_props_json" jsonb,
  "after_props_json" jsonb,
  "operations_json" jsonb,
  "warnings_json" jsonb,
  "base_revision" integer NOT NULL,
  "status" text NOT NULL,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "chk_ui_visual_proposals_valid" CHECK (
    "base_revision" >= 0
    AND "scope" IN ('instance', 'component', 'page')
    AND "edit_type" IN ('config', 'source_required')
    AND "status" IN ('proposed', 'applied', 'discarded', 'failed')
  )
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_ui_visual_proposals_component" ON "ui_visual_proposals" ("component_id", "created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_ui_visual_proposals_session" ON "ui_visual_proposals" ("session_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "ui_visual_revisions" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "component_id" text NOT NULL,
  "revision_number" integer NOT NULL,
  "proposal_id" uuid,
  "props_json" jsonb NOT NULL,
  "summary" text NOT NULL,
  "is_active" boolean NOT NULL DEFAULT false,
  "created_by_user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "chk_ui_visual_revisions_rev_pos" CHECK ("revision_number" >= 1)
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "uq_ui_visual_revisions_comp_rev" ON "ui_visual_revisions" ("component_id", "revision_number");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_ui_visual_revisions_comp_active" ON "ui_visual_revisions" ("component_id", "is_active");
