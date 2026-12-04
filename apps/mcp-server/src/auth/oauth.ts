import crypto from "node:crypto";
import type { UserRole } from "@supermarket/shared";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import type { McpConfig } from "../config.js";
import {
  buildWwwAuthenticateHeader,
  createBoundedRateLimiter,
  escapeHtml,
  isAllowedRedirectUri,
} from "../security/guards.js";
import { hashOpaqueSecret, type McpOAuthStore, type OAuthClientRecord } from "./store.js";

export type McpScope =
  | "kpis:read"
  | "catalog:read"
  | "ops:read"
  | "lp:read"
  | "proposals:write";

const ALL_SCOPES: readonly McpScope[] = [
  "kpis:read",
  "catalog:read",
  "ops:read",
  "lp:read",
  "proposals:write",
];

const ROLE_ALLOWED_BASE_SCOPES: Record<UserRole, readonly McpScope[]> = {
  cashier: ["catalog:read"],
  stock_clerk: ["catalog:read", "ops:read"],
  accountant: ["kpis:read", "catalog:read", "ops:read", "lp:read"],
  manager: ["kpis:read", "catalog:read", "ops:read", "lp:read", "proposals:write"],
  owner: ["kpis:read", "catalog:read", "ops:read", "lp:read", "proposals:write"],
};

export interface VerifiedMcpAuthContext {
  clientId: string;
  userId: string;
  username: string;
  fullName: string;
  role: UserRole;
  scopes: McpScope[];
  resource: string;
}

export interface UpstreamCredentialVerifier {
  verifyCredentials(input: {
    username: string;
    pin: string;
    clientIp?: string;
  }): Promise<
    | { ok: true; user: { id: string; username: string; fullName: string; role: UserRole } }
    | { ok: false; status: number; error: string; retryAfterSec?: number }
  >;
}

export function parseScopeList(raw?: string): string[] {
  if (!raw) return [];
  const seen = new Set<string>();
  for (const part of raw.split(/[\s,]+/)) {
    const clean = part.trim();
    if (clean) seen.add(clean);
  }
  return Array.from(seen);
}

export function getSupportedScopes(config: McpConfig): McpScope[] {
  const scopes: McpScope[] = [];
  if (config.readToolsEnabled) {
    scopes.push("kpis:read", "catalog:read", "ops:read");
    if (config.lpToolsEnabled) scopes.push("lp:read");
  }
  if (config.proposalToolsEnabled && config.writeToolsEnabled) {
    scopes.push("proposals:write");
  }
  return scopes;
}

/**
 * Authoritative server-side scope resolver.
 * Never grants proposals:write unless BOTH MCP_PROPOSAL_TOOLS_ENABLED=true AND MCP_WRITE_TOOLS_ENABLED=true,
 * and never grants lp:read unless MCP_LP_TOOLS_ENABLED=true — regardless of role or requested scope.
 */
export function resolveGrantedScopes(
  requestedScopes: readonly string[],
  userRole: UserRole,
  config: McpConfig
): McpScope[] {
  const roleBase = new Set<McpScope>(ROLE_ALLOWED_BASE_SCOPES[userRole] ?? []);
  const serverSupported = new Set<McpScope>(getSupportedScopes(config));

  const effectiveDefault: McpScope[] = (["kpis:read", "catalog:read", "ops:read"] as McpScope[]).filter(
    (s) => roleBase.has(s) && serverSupported.has(s)
  );
  if (requestedScopes.length === 0) {
    return effectiveDefault;
  }

  const out: McpScope[] = [];
  for (const raw of requestedScopes) {
    const s = raw as McpScope;
    if (!ALL_SCOPES.includes(s)) continue;
    if (!roleBase.has(s)) continue;
    if (!serverSupported.has(s)) continue;
    if (!out.includes(s)) out.push(s);
  }
  return out;
}

export function canonicalResourceUrl(config: McpConfig): string {
  return `${config.publicOrigin}/mcp`;
}

export function isAcceptedResourceTarget(
  resource: string | undefined,
  config: McpConfig
): boolean {
  if (!resource) return true;
  const trimmed = resource.trim().replace(/\/+$/, "");
  return (
    trimmed === config.publicOrigin ||
    trimmed === `${config.publicOrigin}/mcp` ||
    trimmed === `${config.publicOrigin}/v1/mcp`
  );
}

function normalizeResourceTarget(resource: string | undefined, config: McpConfig): string {
  if (!resource) return canonicalResourceUrl(config);
  return resource.trim().replace(/\/+$/, "") || canonicalResourceUrl(config);
}

function parseCookiesMap(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const seg of header.split(";")) {
    const idx = seg.indexOf("=");
    if (idx <= 0) continue;
    const k = seg.slice(0, idx).trim();
    const v = seg.slice(idx + 1).trim();
    if (k) {
      try {
        out[k] = decodeURIComponent(v);
      } catch {
        out[k] = v;
      }
    }
  }
  return out;
}

function signCsrfPayload(payload: Record<string, string>, secret: string): string {
  const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = crypto.createHmac("sha256", secret).update(encoded).digest("base64url");
  return `${encoded}.${sig}`;
}

function verifyCsrfPayload(
  token: string,
  secret: string
): Record<string, string> | null {
  const dot = token.indexOf(".");
  if (dot <= 0) return null;
  const encoded = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  if (!encoded || !sig) return null;
  const expectedSig = crypto.createHmac("sha256", secret).update(encoded).digest("base64url");
  const bufA = Buffer.from(sig);
  const bufB = Buffer.from(expectedSig);
  if (bufA.length !== bufB.length || !crypto.timingSafeEqual(bufA, bufB)) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8")) as Record<
      string,
      unknown
    >;
    const exp = Number(parsed.exp ?? 0);
    if (!Number.isFinite(exp) || exp <= Date.now()) return null;
    const result: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof v === "string") result[k] = v;
    }
    return result;
  } catch {
    return null;
  }
}

const PKCE_RE = /^[A-Za-z0-9_-]{43,128}$/;
const CODE_VERIFIER_RE = /^[A-Za-z0-9._~-]{43,128}$/;

function verifyPkceS256(codeVerifier: string, expectedChallenge: string): boolean {
  if (!CODE_VERIFIER_RE.test(codeVerifier) || !PKCE_RE.test(expectedChallenge)) {
    return false;
  }
  const actual = crypto.createHash("sha256").update(codeVerifier, "ascii").digest("base64url");
  const bufA = Buffer.from(actual);
  const bufB = Buffer.from(expectedChallenge);
  return bufA.length === bufB.length && crypto.timingSafeEqual(bufA, bufB);
}

async function verifyClientCredentials(
  client: OAuthClientRecord,
  clientSecret: string | undefined
): Promise<boolean> {
  if (client.tokenEndpointAuthMethod === "none") return true;
  if (!clientSecret || !client.clientSecretHash) return false;
  const a = Buffer.from(hashOpaqueSecret(clientSecret), "hex");
  const b = Buffer.from(client.clientSecretHash, "hex");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

const RegisterClientSchema = z.object({
  client_name: z.string().trim().min(1).max(120).default("MCP Client"),
  redirect_uris: z.array(z.string().trim().min(1).max(512)).min(1).max(10),
  grant_types: z
    .array(z.enum(["authorization_code", "refresh_token"]))
    .min(1)
    .max(2)
    .default(["authorization_code", "refresh_token"]),
  response_types: z.array(z.enum(["code"])).optional(),
  token_endpoint_auth_method: z.enum(["none", "client_secret_post"]).default("none"),
  scope: z.string().max(500).optional(),
});

const AuthorizeQuerySchema = z.object({
  response_type: z.literal("code"),
  client_id: z.string().trim().min(1).max(128),
  redirect_uri: z.string().trim().min(1).max(512),
  code_challenge: z.string().regex(PKCE_RE),
  code_challenge_method: z.literal("S256"),
  scope: z.string().max(500).optional(),
  state: z.string().max(512).optional(),
  resource: z.string().max(512).optional(),
});

const TokenBodySchema = z.object({
  grant_type: z.enum(["authorization_code", "refresh_token"]),
  client_id: z.string().trim().min(1).max(128).optional(),
  client_secret: z.string().max(256).optional(),
  code: z.string().trim().min(1).max(512).optional(),
  redirect_uri: z.string().trim().min(1).max(512).optional(),
  code_verifier: z.string().trim().min(43).max(128).optional(),
  refresh_token: z.string().trim().min(1).max(512).optional(),
  resource: z.string().max(512).optional(),
});

function renderConsentHtml(opts: {
  clientName: string;
  clientId: string;
  redirectUri: string;
  codeChallenge: string;
  requestedScopes: string[];
  state: string;
  resource: string;
  csrfToken: string;
  errorMessage?: string;
}): string {
  const scopeListHtml =
    opts.requestedScopes.length > 0
      ? opts.requestedScopes.map((s) => `<li><code>${escapeHtml(s)}</code></li>`).join("")
      : `<li><code>catalog:read</code> / role-scoped read-only access</li>`;

  const errorBanner = opts.errorMessage
    ? `<div role="alert" style="margin-bottom:14px;padding:10px 12px;border-radius:8px;background:#fef2f2;border:1px solid #fecaca;color:#991b1b;font-size:13px;">${escapeHtml(opts.errorMessage)}</div>`
    : "";

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>SupermarketOS MCP Authorization</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; background: #0f172a; color: #e2e8f0; margin: 0; padding: 24px; display: flex; min-height: 100vh; align-items: center; justify-content: center; }
    main { width: 100%; max-width: 460px; background: #1e293b; border: 1px solid #334155; border-radius: 14px; padding: 24px; box-shadow: 0 20px 50px rgba(0,0,0,0.45); }
    h1 { font-size: 18px; margin: 0 0 8px; color: #f8fafc; }
    p { font-size: 13px; color: #cbd5e1; line-height: 1.5; margin: 0 0 14px; }
    ul { margin: 8px 0 16px; padding-left: 20px; font-size: 13px; color: #93c5fd; }
    label { display: block; font-size: 12px; font-weight: 600; color: #cbd5e1; margin-bottom: 4px; }
    input[type=text], input[type=password] { width: 100%; box-sizing: border-box; padding: 10px 12px; margin-bottom: 12px; border-radius: 8px; border: 1px solid #475569; background: #0f172a; color: #f8fafc; font-size: 14px; }
    .actions { display: flex; gap: 10px; margin-top: 8px; }
    button { flex: 1; padding: 10px 14px; border-radius: 8px; border: none; font-size: 14px; font-weight: 600; cursor: pointer; }
    .approve { background: #10b981; color: #052e16; }
    .deny { background: #334155; color: #e2e8f0; }
    code { background: #0f172a; padding: 2px 6px; border-radius: 4px; }
  </style>
</head>
<body>
  <main>
    <h1>Authorize MCP Client</h1>
    <p><strong>${escapeHtml(opts.clientName)}</strong> requests scoped access to SupermarketOS (<code>${escapeHtml(opts.resource)}</code>).</p>
    ${errorBanner}
    <p>Requested scopes (filtered strictly by your SupermarketOS role &amp; pilot policy):</p>
    <ul>${scopeListHtml}</ul>
    <form method="POST" action="/oauth/authorize">
      <input type="hidden" name="csrf_token" value="${escapeHtml(opts.csrfToken)}" />
      <input type="hidden" name="client_id" value="${escapeHtml(opts.clientId)}" />
      <input type="hidden" name="redirect_uri" value="${escapeHtml(opts.redirectUri)}" />
      <input type="hidden" name="code_challenge" value="${escapeHtml(opts.codeChallenge)}" />
      <input type="hidden" name="code_challenge_method" value="S256" />
      <input type="hidden" name="scope" value="${escapeHtml(opts.requestedScopes.join(" "))}" />
      <input type="hidden" name="state" value="${escapeHtml(opts.state)}" />
      <input type="hidden" name="resource" value="${escapeHtml(opts.resource)}" />
      <label for="username">SupermarketOS Username</label>
      <input id="username" name="username" type="text" required autocomplete="username" />
      <label for="pin">Staff PIN</label>
      <input id="pin" name="pin" type="password" required autocomplete="current-password" />
      <div class="actions">
        <button class="deny" type="submit" name="decision" value="deny">Deny</button>
        <button class="approve" type="submit" name="decision" value="approve">Authorize</button>
      </div>
    </form>
  </main>
</body>
</html>`;
}

export async function verifyBearerAccessToken(
  authHeader: string | undefined,
  store: McpOAuthStore,
  config: McpConfig
): Promise<VerifiedMcpAuthContext | null> {
  if (!authHeader || !authHeader.toLowerCase().startsWith("bearer ")) {
    return null;
  }
  const rawToken = authHeader.slice(7).trim();
  if (!rawToken || rawToken.length < 16 || rawToken.length > 512) return null;

  const rec = await store.getTokenByHash(hashOpaqueSecret(rawToken));
  if (!rec || rec.tokenType !== "access") return null;
  if (rec.revokedAt || rec.expiresAt.getTime() <= Date.now()) return null;
  if (!isAcceptedResourceTarget(rec.resource, config)) return null;

  const effectiveScopes = resolveGrantedScopes(rec.scopes, rec.role, config);
  if (effectiveScopes.length === 0) return null;

  return {
    clientId: rec.clientId,
    userId: rec.userId,
    username: rec.username,
    fullName: rec.fullName,
    role: rec.role,
    scopes: effectiveScopes,
    resource: rec.resource,
  };
}

export function registerOAuthRoutes(
  app: FastifyInstance,
  opts: { config: McpConfig; store: McpOAuthStore; upstream: UpstreamCredentialVerifier }
) {
  const { config, store, upstream } = opts;

  const registerLimiter = createBoundedRateLimiter({
    keyPrefix: "mcp_oauth_register",
    windowMs: 60_000,
    max: config.isTest ? 200 : 20,
  });

  const authLimiter = createBoundedRateLimiter({
    keyPrefix: "mcp_oauth_auth",
    windowMs: 60_000,
    max: config.isTest ? 200 : 30,
  });

  const sendProtectedResourceMetadata = async (_req: FastifyRequest, reply: FastifyReply) => {
    reply.header("Cache-Control", "public, max-age=300");
    return {
      resource: canonicalResourceUrl(config),
      authorization_servers: [config.publicOrigin],
      scopes_supported: getSupportedScopes(config),
      bearer_methods_supported: ["header"],
    };
  };

  app.get("/.well-known/oauth-protected-resource", sendProtectedResourceMetadata);
  app.get("/.well-known/oauth-protected-resource/mcp", sendProtectedResourceMetadata);

  app.get("/.well-known/oauth-authorization-server", async (_req, reply) => {
    reply.header("Cache-Control", "public, max-age=300");
    return {
      issuer: config.publicOrigin,
      authorization_endpoint: `${config.publicOrigin}/oauth/authorize`,
      token_endpoint: `${config.publicOrigin}/oauth/token`,
      registration_endpoint: `${config.publicOrigin}/oauth/register`,
      revocation_endpoint: `${config.publicOrigin}/oauth/revoke`,
      response_types_supported: ["code"],
      grant_types_supported: ["authorization_code", "refresh_token"],
      code_challenge_methods_supported: ["S256"],
      token_endpoint_auth_methods_supported: ["none", "client_secret_post"],
      scopes_supported: getSupportedScopes(config),
    };
  });

  app.post("/oauth/register", { preHandler: [registerLimiter] }, async (req, reply) => {
    const parsed = RegisterClientSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.status(400).send({
        error: "invalid_client_metadata",
        error_description: "Invalid dynamic client registration payload.",
      });
    }
    const data = parsed.data;
    for (const uri of data.redirect_uris) {
      if (!isAllowedRedirectUri(uri, config.allowTryCloudflare)) {
        return reply.status(400).send({
          error: "invalid_redirect_uri",
          error_description: `Disallowed redirect_uri: "${uri}". Must be HTTPS or RFC 8252 loopback HTTP.`,
        });
      }
    }

    const clientId = `smos_mcp_${crypto.randomBytes(16).toString("hex")}`;
    const rawSecret =
      data.token_endpoint_auth_method === "client_secret_post"
        ? `smos_sec_${crypto.randomBytes(24).toString("base64url")}`
        : null;

    const created = await store.createClient({
      clientId,
      clientName: data.client_name,
      redirectUris: data.redirect_uris,
      grantTypes: data.grant_types,
      tokenEndpointAuthMethod: data.token_endpoint_auth_method,
      clientSecretHash: rawSecret ? hashOpaqueSecret(rawSecret) : null,
    });

    return reply.status(201).send({
      client_id: created.clientId,
      ...(rawSecret ? { client_secret: rawSecret, client_secret_expires_at: 0 } : {}),
      client_name: created.clientName,
      redirect_uris: created.redirectUris,
      grant_types: created.grantTypes,
      token_endpoint_auth_method: created.tokenEndpointAuthMethod,
      client_id_issued_at: Math.floor(created.createdAt.getTime() / 1000),
    });
  });

  app.get("/oauth/authorize", { preHandler: [authLimiter] }, async (req, reply) => {
    const parsed = AuthorizeQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      return reply.status(400).send({
        error: "invalid_request",
        error_description: "Missing or invalid OAuth authorize parameters (PKCE S256 required).",
      });
    }
    const q = parsed.data;
    const client = await store.getClient(q.client_id);
    if (!client || !client.redirectUris.includes(q.redirect_uri)) {
      return reply.status(400).send({
        error: "invalid_client",
        error_description: "Unknown client_id or unregistered redirect_uri.",
      });
    }
    if (!isAllowedRedirectUri(q.redirect_uri, config.allowTryCloudflare)) {
      return reply.status(400).send({
        error: "invalid_redirect_uri",
        error_description: "Disallowed redirect_uri. Must be HTTPS or RFC 8252 loopback HTTP.",
      });
    }
    if (!isAcceptedResourceTarget(q.resource, config)) {
      return reply.status(400).send({
        error: "invalid_target",
        error_description: "Requested resource does not match this MCP server.",
      });
    }

    const requestedScopes = parseScopeList(q.scope);
    const resourceTarget = normalizeResourceTarget(q.resource, config);
    const csrfNonce = crypto.randomBytes(16).toString("hex");
    const csrfToken = signCsrfPayload(
      {
        nonce: csrfNonce,
        client_id: client.clientId,
        redirect_uri: q.redirect_uri,
        code_challenge: q.code_challenge,
        exp: String(Date.now() + 10 * 60_000),
      },
      config.cookieSecret
    );

    const secureAttr = config.isProduction || req.protocol === "https" ? "; Secure" : "";
    reply.header(
      "Set-Cookie",
      `smos_mcp_csrf=${encodeURIComponent(csrfNonce)}; Path=/oauth/authorize; HttpOnly; SameSite=Lax; Max-Age=600${secureAttr}`
    );
    reply.header(
      "Content-Security-Policy",
      "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'"
    );
    reply.header("Cache-Control", "no-store");
    reply.type("text/html; charset=utf-8");

    return renderConsentHtml({
      clientName: client.clientName,
      clientId: client.clientId,
      redirectUri: q.redirect_uri,
      codeChallenge: q.code_challenge,
      requestedScopes,
      state: q.state ?? "",
      resource: resourceTarget,
      csrfToken,
    });
  });

  app.post("/oauth/authorize", { preHandler: [authLimiter] }, async (req, reply) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const rawParams = {
      response_type: "code" as const,
      client_id: String(body.client_id ?? ""),
      redirect_uri: String(body.redirect_uri ?? ""),
      code_challenge: String(body.code_challenge ?? ""),
      code_challenge_method: String(body.code_challenge_method ?? "") as "S256",
      scope: typeof body.scope === "string" ? body.scope : undefined,
      state: typeof body.state === "string" ? body.state : undefined,
      resource: typeof body.resource === "string" ? body.resource : undefined,
    };

    const parsed = AuthorizeQuerySchema.safeParse(rawParams);
    if (!parsed.success) {
      return reply.status(400).send({ error: "invalid_request" });
    }
    const q = parsed.data;
    const client = await store.getClient(q.client_id);
    if (!client || !client.redirectUris.includes(q.redirect_uri)) {
      return reply.status(400).send({ error: "invalid_client" });
    }
    if (!isAllowedRedirectUri(q.redirect_uri, config.allowTryCloudflare)) {
      return reply.status(400).send({
        error: "invalid_redirect_uri",
        error_description: "Disallowed redirect_uri. Must be HTTPS or RFC 8252 loopback HTTP.",
      });
    }
    if (!isAcceptedResourceTarget(q.resource, config)) {
      return reply.status(400).send({ error: "invalid_target" });
    }

    const cookies = parseCookiesMap(req.headers.cookie);
    const cookieNonce = cookies.smos_mcp_csrf;
    const csrfVerified = verifyCsrfPayload(String(body.csrf_token ?? ""), config.cookieSecret);
    if (
      !cookieNonce ||
      !csrfVerified ||
      csrfVerified.nonce !== cookieNonce ||
      csrfVerified.client_id !== client.clientId ||
      csrfVerified.redirect_uri !== q.redirect_uri ||
      csrfVerified.code_challenge !== q.code_challenge
    ) {
      return reply.status(403).send({
        error: "invalid_request",
        error_description: "CSRF verification failed on OAuth consent submission.",
      });
    }

    const redirectOut = new URL(q.redirect_uri);
    const decision = String(body.decision ?? "approve");
    if (decision === "deny") {
      redirectOut.searchParams.set("error", "access_denied");
      if (q.state) redirectOut.searchParams.set("state", q.state);
      return reply.redirect(redirectOut.toString(), 302);
    }

    const username = String(body.username ?? "").trim();
    const pin = String(body.pin ?? "").trim();
    const requestedScopes = parseScopeList(q.scope);
    const resourceTarget = normalizeResourceTarget(q.resource, config);

    const authRes = await upstream.verifyCredentials({ username, pin, clientIp: req.ip });
    if (!authRes.ok) {
      if (authRes.status === 429 && authRes.retryAfterSec) {
        reply.header("Retry-After", String(authRes.retryAfterSec));
      }
      reply.header(
        "Content-Security-Policy",
        "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'"
      );
      reply.header("Cache-Control", "no-store");
      reply.status(authRes.status === 429 ? 429 : 401);
      reply.type("text/html; charset=utf-8");
      return renderConsentHtml({
        clientName: client.clientName,
        clientId: client.clientId,
        redirectUri: q.redirect_uri,
        codeChallenge: q.code_challenge,
        requestedScopes,
        state: q.state ?? "",
        resource: resourceTarget,
        csrfToken: String(body.csrf_token ?? ""),
        errorMessage: authRes.error,
      });
    }

    const grantedScopes = resolveGrantedScopes(requestedScopes, authRes.user.role, config);
    if (grantedScopes.length === 0) {
      redirectOut.searchParams.set("error", "invalid_scope");
      redirectOut.searchParams.set(
        "error_description",
        "No requested scopes are permitted for your SupermarketOS role under current MCP policy."
      );
      if (q.state) redirectOut.searchParams.set("state", q.state);
      return reply.redirect(redirectOut.toString(), 302);
    }

    const rawCode = `smos_code_${crypto.randomBytes(24).toString("base64url")}`;
    await store.createAuthCode({
      codeHash: hashOpaqueSecret(rawCode),
      clientId: client.clientId,
      userId: authRes.user.id,
      redirectUri: q.redirect_uri,
      codeChallenge: q.code_challenge,
      scopes: grantedScopes,
      resource: resourceTarget,
      expiresAt: new Date(Date.now() + 5 * 60_000),
    });

    redirectOut.searchParams.set("code", rawCode);
    if (q.state) redirectOut.searchParams.set("state", q.state);
    return reply.redirect(redirectOut.toString(), 302);
  });

  app.post("/oauth/token", { preHandler: [authLimiter] }, async (req, reply) => {
    reply.header("Cache-Control", "no-store");
    reply.header("Pragma", "no-cache");

    const parsed = TokenBodySchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.status(400).send({
        error: "invalid_request",
        error_description: "Malformed OAuth token request.",
      });
    }
    const body = parsed.data;

    let clientId = body.client_id;
    let clientSecret = body.client_secret;
    const authHeader = req.headers.authorization;
    if (!clientId && authHeader?.toLowerCase().startsWith("basic ")) {
      try {
        const decoded = Buffer.from(authHeader.slice(6).trim(), "base64").toString("utf8");
        const colon = decoded.indexOf(":");
        if (colon > 0) {
          clientId = decodeURIComponent(decoded.slice(0, colon));
          clientSecret = decodeURIComponent(decoded.slice(colon + 1));
        }
      } catch {
        return reply.status(401).send({ error: "invalid_client" });
      }
    }

    if (!clientId) {
      return reply.status(400).send({ error: "invalid_client", error_description: "client_id required." });
    }
    const client = await store.getClient(clientId);
    if (!client || !(await verifyClientCredentials(client, clientSecret))) {
      return reply.status(401).send({ error: "invalid_client" });
    }

    if (body.grant_type === "authorization_code") {
      if (!body.code || !body.redirect_uri || !body.code_verifier) {
        return reply.status(400).send({
          error: "invalid_request",
          error_description: "code, redirect_uri, and PKCE code_verifier are required.",
        });
      }
      const codeRecord = await store.consumeAuthCode(hashOpaqueSecret(body.code));
      if (!codeRecord) {
        return reply.status(400).send({
          error: "invalid_grant",
          error_description: "Authorization code is invalid, expired, or already used.",
        });
      }
      if (codeRecord.clientId !== client.clientId || codeRecord.redirectUri !== body.redirect_uri) {
        return reply.status(400).send({
          error: "invalid_grant",
          error_description: "client_id or redirect_uri mismatch.",
        });
      }
      if (!verifyPkceS256(body.code_verifier, codeRecord.codeChallenge)) {
        return reply.status(400).send({
          error: "invalid_grant",
          error_description: "PKCE code_verifier check failed.",
        });
      }
      if (body.resource && normalizeResourceTarget(body.resource, config) !== codeRecord.resource) {
        return reply.status(400).send({
          error: "invalid_target",
          error_description: "Requested resource does not match authorized audience.",
        });
      }

      const grantedScopes = resolveGrantedScopes(codeRecord.scopes, codeRecord.role, config);
      if (grantedScopes.length === 0) {
        return reply.status(403).send({ error: "invalid_scope" });
      }

      const familyId = crypto.randomUUID();
      const accessToken = `smos_at_${crypto.randomBytes(32).toString("base64url")}`;
      const refreshToken = `smos_rt_${crypto.randomBytes(32).toString("base64url")}`;

      await store.createToken({
        jti: crypto.randomUUID(),
        tokenHash: hashOpaqueSecret(accessToken),
        tokenType: "access",
        familyId,
        clientId: client.clientId,
        userId: codeRecord.userId,
        scopes: grantedScopes,
        resource: codeRecord.resource,
        expiresAt: new Date(Date.now() + config.accessTokenTtlSec * 1000),
      });
      await store.createToken({
        jti: crypto.randomUUID(),
        tokenHash: hashOpaqueSecret(refreshToken),
        tokenType: "refresh",
        familyId,
        clientId: client.clientId,
        userId: codeRecord.userId,
        scopes: grantedScopes,
        resource: codeRecord.resource,
        expiresAt: new Date(Date.now() + config.refreshTokenTtlSec * 1000),
      });

      return {
        access_token: accessToken,
        token_type: "Bearer",
        expires_in: config.accessTokenTtlSec,
        refresh_token: refreshToken,
        scope: grantedScopes.join(" "),
      };
    }

    // grant_type === "refresh_token" with single-use rotation & reuse family revocation
    if (!body.refresh_token) {
      return reply.status(400).send({ error: "invalid_request", error_description: "refresh_token required." });
    }
    const rotation = await store.rotateRefreshToken(
      hashOpaqueSecret(body.refresh_token),
      client.clientId
    );
    if (rotation.status !== "rotated" || !rotation.record) {
      return reply.status(400).send({
        error: "invalid_grant",
        error_description:
          rotation.status === "reused"
            ? "Refresh token reuse detected; token family revoked."
            : "Refresh token is invalid, revoked, or expired.",
      });
    }
    const prev = rotation.record;
    if (body.resource && normalizeResourceTarget(body.resource, config) !== prev.resource) {
      await store.revokeTokenFamily(prev.familyId);
      return reply.status(400).send({ error: "invalid_target" });
    }

    const effectiveScopes = resolveGrantedScopes(prev.scopes, prev.role, config);
    if (effectiveScopes.length === 0) {
      await store.revokeTokenFamily(prev.familyId);
      return reply.status(403).send({ error: "invalid_scope" });
    }

    const nextAccess = `smos_at_${crypto.randomBytes(32).toString("base64url")}`;
    const nextRefresh = `smos_rt_${crypto.randomBytes(32).toString("base64url")}`;

    await store.createToken({
      jti: crypto.randomUUID(),
      tokenHash: hashOpaqueSecret(nextAccess),
      tokenType: "access",
      familyId: prev.familyId,
      clientId: prev.clientId,
      userId: prev.userId,
      scopes: effectiveScopes,
      resource: prev.resource,
      expiresAt: new Date(Date.now() + config.accessTokenTtlSec * 1000),
    });
    await store.createToken({
      jti: crypto.randomUUID(),
      tokenHash: hashOpaqueSecret(nextRefresh),
      tokenType: "refresh",
      familyId: prev.familyId,
      clientId: prev.clientId,
      userId: prev.userId,
      scopes: effectiveScopes,
      resource: prev.resource,
      expiresAt: new Date(Date.now() + config.refreshTokenTtlSec * 1000),
    });

    return {
      access_token: nextAccess,
      token_type: "Bearer",
      expires_in: config.accessTokenTtlSec,
      refresh_token: nextRefresh,
      scope: effectiveScopes.join(" "),
    };
  });

  app.post("/oauth/revoke", { preHandler: [authLimiter] }, async (req) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const token = typeof body.token === "string" ? body.token.trim() : "";
    if (token) {
      const hash = hashOpaqueSecret(token);
      const existing = await store.getTokenByHash(hash);
      if (existing) {
        await store.revokeTokenFamily(existing.familyId);
      } else {
        await store.revokeTokenByHash(hash);
      }
    }
    return { revoked: true };
  });

  app.addHook("onSend", async (req, reply, payload) => {
    if (req.url.startsWith("/mcp") || req.url.startsWith("/v1/mcp")) {
      if (reply.statusCode === 401 && !reply.hasHeader("WWW-Authenticate")) {
        reply.header("WWW-Authenticate", buildWwwAuthenticateHeader(config.publicOrigin));
      }
    }
    return payload;
  });
}
