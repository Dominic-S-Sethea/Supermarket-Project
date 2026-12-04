# SupermarketOS — Gemini Web, Antigravity & Gemini CLI MCP Setup

SupermarketOS ships a standalone, security-hardened **Model Context Protocol (MCP) Gateway** (`@supermarket/mcp-server`, default `127.0.0.1:8788`) built on `@modelcontextprotocol/sdk` **Streamable HTTP** + **OAuth 2.1 (PKCE S256)** and PostgreSQL-persisted token state (`0006_mcp_oauth_tables.sql`).

---

## 1. Security Model & Read-Only Pilot Policy

- **Read-Only Pilot by Default (`12` Tools):** `get_store_kpis`, `get_department_profitability`, `search_catalog`, `get_reorder_alerts`, `get_expiry_risks`, `get_margin_alerts`, `get_basket_associations`, `diagnose_shift_performance`, `get_supplier_scorecards`, `get_phantom_stock_alerts`, `get_dynamic_markdowns`, and `get_floor_tasks`.
- **Hard Proposal & LP Isolation:**
  - `propose_purchase_order`, `propose_price_update`, and `propose_promotion` require **both** `MCP_PROPOSAL_TOOLS_ENABLED=true` and `MCP_WRITE_TOOLS_ENABLED=true` **and** `proposals:write` OAuth scope **and** `manager`/`owner` role. Otherwise OAuth strips the scope and the server refuses both discovery and invocation — even for `owner`.
  - `get_loss_prevention_report` requires `MCP_LP_TOOLS_ENABLED=true` + `lp:read` and always forces HMAC-SHA256 staff pseudonymization.
- **Role-Based Cost Redaction:** `cashier` and `stock_clerk` OAuth tokens are restricted to permitted operational tools (`cashier` -> `search_catalog` only) and never receive wholesale cost or margin fields.
- **PostgreSQL Token Storage & Family Revocation:** Clients, 5-minute single-use PKCE S256 auth codes, access tokens, and single-use rotating refresh tokens live in `mcp_oauth_*` tables (never synced as plaintext JSON in OneDrive). Reusing an old refresh token immediately revokes the entire token family.
- **Audit Trail & Kill-Switch:** Every login and tool call is logged to `audit_logs` (`mcp_oauth_login`, `mcp_tool_call`). Set `MCP_ENABLED=false` to immediately block `/mcp` with HTTP `503`.

---

## 2. Start Locally (Loopback `127.0.0.1:8788`)

1. Apply database migrations (includes `0006_mcp_oauth_tables.sql`):
   ```powershell
   pnpm db:migrate
   ```
2. Generate a shared internal secret (`>= 32` characters) and start both the API and MCP Gateway:
   ```powershell
   $env:MCP_GATEWAY_SECRET = "dev-local-mcp-gateway-secret-minimum-32-characters"
   pnpm dev:api
   ```
   In a second PowerShell terminal:
   ```powershell
   $env:MCP_GATEWAY_SECRET = "dev-local-mcp-gateway-secret-minimum-32-characters"
   pnpm dev:mcp
   ```
3. Verify discovery metadata (read-only):
   ```powershell
   Invoke-RestMethod http://127.0.0.1:8788/healthz
   Invoke-RestMethod http://127.0.0.1:8788/.well-known/oauth-protected-resource/mcp
   Invoke-RestMethod http://127.0.0.1:8788/.well-known/oauth-authorization-server
   ```

---

## 3. Connect Antigravity IDE / CLI (`agy`)

Merge this entry into your existing `~/.gemini/config/mcp_config.json` (do not overwrite unrelated entries):

```json
{
  "mcpServers": {
    "supermarket-os": {
      "url": "http://127.0.0.1:8788/mcp"
    }
  }
}
```

Then authenticate in Antigravity via `/mcp` using your SupermarketOS credentials (e.g., `owner` / PIN `1111`).

---

## 4. Connect Optional Gemini CLI (`@google/gemini-cli`)

*For Enterprise / paid Gemini API or Vertex AI accounts (personal Google accounts should use Antigravity):*

```powershell
gemini mcp add --scope project --transport http --timeout 30000 `
  --include-tools "get_store_kpis,get_department_profitability,search_catalog,get_reorder_alerts,get_expiry_risks,get_margin_alerts,get_basket_associations,diagnose_shift_performance,get_supplier_scorecards,get_phantom_stock_alerts,get_dynamic_markdowns,get_floor_tasks" `
  supermarket-os http://127.0.0.1:8788/mcp
```

Keep `"trust": false` in `.gemini/settings.json`.

---

## 5. Connecting Gemini Chat Web (`gemini.google.com`) — Gated HTTPS Setup

Google's Gemini Chat Web (**Settings -> Connected Apps -> Custom apps**, or `gemini.google.com/devmode`) runs from Google's servers and **requires a public HTTPS URL** plus a US 18+ Google Account with Gemini Apps Activity ON (or Gemini Enterprise).

When ready and authorized to expose the pilot gateway temporarily over HTTPS:
1. Start a Cloudflare Tunnel (`cloudflared`) pointing strictly to `http://127.0.0.1:8788` (prefer a named tunnel hostname over ephemeral tunnels).
2. Restart `@supermarket/mcp-server` with:
   ```powershell
   $env:MCP_PUBLIC_ORIGIN = "https://your-mcp-hostname.example.com"
   # Only if testing with an ephemeral *.trycloudflare.com domain:
   # $env:MCP_ALLOW_TRYCLOUDFLARE = "true"
   pnpm dev:mcp
   ```
3. In `gemini.google.com/devmode` (or **Settings -> Connected Apps -> Custom apps -> Add a custom app**), enter `https://your-mcp-hostname.example.com/mcp`, complete the SupermarketOS OAuth consent screen, and stop the tunnel immediately after testing.

---

## 6. Emergency Rollback

- **Disable gateway immediately:** set `MCP_ENABLED=false` (returns HTTP `503` on `/mcp` while leaving POS/Web/API untouched).
- **Revoke all issued MCP tokens in PostgreSQL:**
  ```sql
  UPDATE mcp_oauth_tokens SET revoked_at = now() WHERE revoked_at IS NULL;
  ```
