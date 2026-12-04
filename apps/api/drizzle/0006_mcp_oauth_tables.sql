-- Migration 0006: MCP Gateway OAuth 2.1 clients, PKCE S256 authorization codes, and rotated/revoked tokens.

CREATE TABLE IF NOT EXISTS "mcp_oauth_clients" (
  "client_id" text PRIMARY KEY NOT NULL,
  "client_name" text NOT NULL,
  "redirect_uris_json" jsonb NOT NULL,
  "grant_types_json" jsonb NOT NULL,
  "token_endpoint_auth_method" text NOT NULL DEFAULT 'none',
  "client_secret_hash" text,
  "created_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "mcp_oauth_codes" (
  "code_hash" text PRIMARY KEY NOT NULL,
  "client_id" text NOT NULL REFERENCES "mcp_oauth_clients"("client_id") ON DELETE CASCADE,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "redirect_uri" text NOT NULL,
  "code_challenge" text NOT NULL,
  "code_challenge_method" text NOT NULL DEFAULT 'S256',
  "scopes_json" jsonb NOT NULL,
  "resource" text NOT NULL,
  "expires_at" timestamptz NOT NULL,
  "consumed_at" timestamptz,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "chk_mcp_oauth_codes_pkce_s256" CHECK ("code_challenge_method" = 'S256')
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_mcp_oauth_codes_expires" ON "mcp_oauth_codes" ("expires_at");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "mcp_oauth_tokens" (
  "jti" text PRIMARY KEY NOT NULL,
  "token_hash" text NOT NULL UNIQUE,
  "token_type" text NOT NULL,
  "family_id" text NOT NULL,
  "client_id" text NOT NULL REFERENCES "mcp_oauth_clients"("client_id") ON DELETE CASCADE,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "scopes_json" jsonb NOT NULL,
  "resource" text NOT NULL,
  "expires_at" timestamptz NOT NULL,
  "revoked_at" timestamptz,
  "rotated_at" timestamptz,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "chk_mcp_oauth_tokens_type" CHECK ("token_type" IN ('access', 'refresh'))
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_mcp_oauth_tokens_family" ON "mcp_oauth_tokens" ("family_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_mcp_oauth_tokens_user" ON "mcp_oauth_tokens" ("user_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_mcp_oauth_tokens_expires" ON "mcp_oauth_tokens" ("expires_at");
