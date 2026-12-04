import crypto from "node:crypto";
import type { UserRole } from "@supermarket/shared";
import type { Pool } from "pg";

export interface OAuthClientRecord {
  clientId: string;
  clientName: string;
  redirectUris: string[];
  grantTypes: string[];
  tokenEndpointAuthMethod: "none" | "client_secret_post";
  clientSecretHash: string | null;
  createdAt: Date;
}

export interface OAuthCodeRecord {
  codeHash: string;
  clientId: string;
  userId: string;
  username: string;
  fullName: string;
  role: UserRole;
  redirectUri: string;
  codeChallenge: string;
  codeChallengeMethod: "S256";
  scopes: string[];
  resource: string;
  expiresAt: Date;
  consumedAt: Date | null;
}

export interface OAuthTokenRecord {
  jti: string;
  tokenHash: string;
  tokenType: "access" | "refresh";
  familyId: string;
  clientId: string;
  userId: string;
  username: string;
  fullName: string;
  role: UserRole;
  scopes: string[];
  resource: string;
  expiresAt: Date;
  revokedAt: Date | null;
  rotatedAt: Date | null;
}

export interface CreateAuthCodeInput {
  codeHash: string;
  clientId: string;
  userId: string;
  redirectUri: string;
  codeChallenge: string;
  scopes: string[];
  resource: string;
  expiresAt: Date;
}

export interface CreateTokenInput {
  jti: string;
  tokenHash: string;
  tokenType: "access" | "refresh";
  familyId: string;
  clientId: string;
  userId: string;
  scopes: string[];
  resource: string;
  expiresAt: Date;
}

export interface RotateRefreshOutcome {
  status: "rotated" | "not_found" | "revoked" | "reused" | "expired" | "client_mismatch";
  record?: OAuthTokenRecord;
}

export interface McpOAuthStore {
  createClient(client: Omit<OAuthClientRecord, "createdAt">): Promise<OAuthClientRecord>;
  getClient(clientId: string): Promise<OAuthClientRecord | null>;
  createAuthCode(input: CreateAuthCodeInput): Promise<void>;
  consumeAuthCode(codeHash: string): Promise<OAuthCodeRecord | null>;
  createToken(input: CreateTokenInput): Promise<void>;
  getTokenByHash(tokenHash: string): Promise<OAuthTokenRecord | null>;
  rotateRefreshToken(tokenHash: string, clientId: string): Promise<RotateRefreshOutcome>;
  revokeTokenByHash(tokenHash: string): Promise<boolean>;
  revokeTokenFamily(familyId: string): Promise<void>;
}

export function hashOpaqueSecret(raw: string): string {
  return crypto.createHash("sha256").update(raw).digest("hex");
}

function parseJsonStringArray(raw: unknown): string[] {
  if (Array.isArray(raw)) return raw.map((x) => String(x));
  if (typeof raw === "string") {
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed.map((x) => String(x)) : [];
    } catch {
      return [];
    }
  }
  return [];
}

export class PostgresMcpOAuthStore implements McpOAuthStore {
  constructor(private readonly pool: Pool) {}

  async createClient(client: Omit<OAuthClientRecord, "createdAt">): Promise<OAuthClientRecord> {
    const res = await this.pool.query(
      `INSERT INTO mcp_oauth_clients (
        client_id, client_name, redirect_uris_json, grant_types_json, token_endpoint_auth_method, client_secret_hash
      ) VALUES ($1, $2, $3::jsonb, $4::jsonb, $5, $6)
      RETURNING client_id, client_name, redirect_uris_json, grant_types_json, token_endpoint_auth_method, client_secret_hash, created_at`,
      [
        client.clientId,
        client.clientName,
        JSON.stringify(client.redirectUris),
        JSON.stringify(client.grantTypes),
        client.tokenEndpointAuthMethod,
        client.clientSecretHash,
      ]
    );
    const r = res.rows[0] as Record<string, unknown>;
    return {
      clientId: String(r.client_id),
      clientName: String(r.client_name),
      redirectUris: parseJsonStringArray(r.redirect_uris_json),
      grantTypes: parseJsonStringArray(r.grant_types_json),
      tokenEndpointAuthMethod:
        r.token_endpoint_auth_method === "client_secret_post" ? "client_secret_post" : "none",
      clientSecretHash: r.client_secret_hash ? String(r.client_secret_hash) : null,
      createdAt: new Date(String(r.created_at)),
    };
  }

  async getClient(clientId: string): Promise<OAuthClientRecord | null> {
    const res = await this.pool.query(
      `SELECT client_id, client_name, redirect_uris_json, grant_types_json, token_endpoint_auth_method, client_secret_hash, created_at
       FROM mcp_oauth_clients WHERE client_id = $1 LIMIT 1`,
      [clientId]
    );
    const r = res.rows[0] as Record<string, unknown> | undefined;
    if (!r) return null;
    return {
      clientId: String(r.client_id),
      clientName: String(r.client_name),
      redirectUris: parseJsonStringArray(r.redirect_uris_json),
      grantTypes: parseJsonStringArray(r.grant_types_json),
      tokenEndpointAuthMethod:
        r.token_endpoint_auth_method === "client_secret_post" ? "client_secret_post" : "none",
      clientSecretHash: r.client_secret_hash ? String(r.client_secret_hash) : null,
      createdAt: new Date(String(r.created_at)),
    };
  }

  async createAuthCode(input: CreateAuthCodeInput): Promise<void> {
    await this.pool.query(
      `INSERT INTO mcp_oauth_codes (
        code_hash, client_id, user_id, redirect_uri, code_challenge, code_challenge_method, scopes_json, resource, expires_at
      ) VALUES ($1, $2, $3::uuid, $4, $5, 'S256', $6::jsonb, $7, $8)`,
      [
        input.codeHash,
        input.clientId,
        input.userId,
        input.redirectUri,
        input.codeChallenge,
        JSON.stringify(input.scopes),
        input.resource,
        input.expiresAt.toISOString(),
      ]
    );
  }

  async consumeAuthCode(codeHash: string): Promise<OAuthCodeRecord | null> {
    const res = await this.pool.query(
      `WITH claimed AS (
        UPDATE mcp_oauth_codes
        SET consumed_at = now()
        WHERE code_hash = $1 AND consumed_at IS NULL AND expires_at > now()
        RETURNING code_hash, client_id, user_id, redirect_uri, code_challenge, code_challenge_method, scopes_json, resource, expires_at, consumed_at
      )
      SELECT c.*, u.username, u.full_name, u.role, u.active
      FROM claimed c
      JOIN users u ON u.id = c.user_id
      LIMIT 1`,
      [codeHash]
    );
    const r = res.rows[0] as Record<string, unknown> | undefined;
    if (!r || r.active !== true) return null;
    return {
      codeHash: String(r.code_hash),
      clientId: String(r.client_id),
      userId: String(r.user_id),
      username: String(r.username),
      fullName: String(r.full_name),
      role: r.role as UserRole,
      redirectUri: String(r.redirect_uri),
      codeChallenge: String(r.code_challenge),
      codeChallengeMethod: "S256",
      scopes: parseJsonStringArray(r.scopes_json),
      resource: String(r.resource),
      expiresAt: new Date(String(r.expires_at)),
      consumedAt: r.consumed_at ? new Date(String(r.consumed_at)) : null,
    };
  }

  async createToken(input: CreateTokenInput): Promise<void> {
    await this.pool.query(
      `INSERT INTO mcp_oauth_tokens (
        jti, token_hash, token_type, family_id, client_id, user_id, scopes_json, resource, expires_at
      ) VALUES ($1, $2, $3, $4, $5, $6::uuid, $7::jsonb, $8, $9)`,
      [
        input.jti,
        input.tokenHash,
        input.tokenType,
        input.familyId,
        input.clientId,
        input.userId,
        JSON.stringify(input.scopes),
        input.resource,
        input.expiresAt.toISOString(),
      ]
    );
  }

  async getTokenByHash(tokenHash: string): Promise<OAuthTokenRecord | null> {
    const res = await this.pool.query(
      `SELECT t.*, u.username, u.full_name, u.role, u.active
       FROM mcp_oauth_tokens t
       JOIN users u ON u.id = t.user_id
       WHERE t.token_hash = $1
       LIMIT 1`,
      [tokenHash]
    );
    const r = res.rows[0] as Record<string, unknown> | undefined;
    if (!r || r.active !== true) return null;
    return {
      jti: String(r.jti),
      tokenHash: String(r.token_hash),
      tokenType: r.token_type === "refresh" ? "refresh" : "access",
      familyId: String(r.family_id),
      clientId: String(r.client_id),
      userId: String(r.user_id),
      username: String(r.username),
      fullName: String(r.full_name),
      role: r.role as UserRole,
      scopes: parseJsonStringArray(r.scopes_json),
      resource: String(r.resource),
      expiresAt: new Date(String(r.expires_at)),
      revokedAt: r.revoked_at ? new Date(String(r.revoked_at)) : null,
      rotatedAt: r.rotated_at ? new Date(String(r.rotated_at)) : null,
    };
  }

  async rotateRefreshToken(tokenHash: string, clientId: string): Promise<RotateRefreshOutcome> {
    const conn = await this.pool.connect();
    try {
      await conn.query("BEGIN");
      const res = await conn.query(
        `SELECT t.*, u.username, u.full_name, u.role, u.active
         FROM mcp_oauth_tokens t
         JOIN users u ON u.id = t.user_id
         WHERE t.token_hash = $1 AND t.token_type = 'refresh'
         FOR UPDATE`,
        [tokenHash]
      );
      const r = res.rows[0] as Record<string, unknown> | undefined;
      if (!r || r.active !== true) {
        await conn.query("COMMIT");
        return { status: "not_found" };
      }
      if (String(r.client_id) !== clientId) {
        await conn.query("COMMIT");
        return { status: "client_mismatch" };
      }
      if (r.revoked_at) {
        await conn.query("COMMIT");
        return { status: "revoked" };
      }
      if (r.rotated_at) {
        // Refresh token reuse attack detected: revoke the entire token family immediately
        await conn.query(
          `UPDATE mcp_oauth_tokens SET revoked_at = COALESCE(revoked_at, now()) WHERE family_id = $1`,
          [String(r.family_id)]
        );
        await conn.query("COMMIT");
        return { status: "reused" };
      }
      if (new Date(String(r.expires_at)).getTime() <= Date.now()) {
        await conn.query("COMMIT");
        return { status: "expired" };
      }

      await conn.query(`UPDATE mcp_oauth_tokens SET rotated_at = now() WHERE jti = $1`, [String(r.jti)]);
      await conn.query("COMMIT");
      return {
        status: "rotated",
        record: {
          jti: String(r.jti),
          tokenHash: String(r.token_hash),
          tokenType: "refresh",
          familyId: String(r.family_id),
          clientId: String(r.client_id),
          userId: String(r.user_id),
          username: String(r.username),
          fullName: String(r.full_name),
          role: r.role as UserRole,
          scopes: parseJsonStringArray(r.scopes_json),
          resource: String(r.resource),
          expiresAt: new Date(String(r.expires_at)),
          revokedAt: null,
          rotatedAt: new Date(),
        },
      };
    } catch (err) {
      await conn.query("ROLLBACK").catch(() => {});
      throw err;
    } finally {
      conn.release();
    }
  }

  async revokeTokenByHash(tokenHash: string): Promise<boolean> {
    const res = await this.pool.query(
      `UPDATE mcp_oauth_tokens SET revoked_at = COALESCE(revoked_at, now()) WHERE token_hash = $1 RETURNING jti`,
      [tokenHash]
    );
    return (res.rowCount ?? 0) > 0;
  }

  async revokeTokenFamily(familyId: string): Promise<void> {
    await this.pool.query(
      `UPDATE mcp_oauth_tokens SET revoked_at = COALESCE(revoked_at, now()) WHERE family_id = $1`,
      [familyId]
    );
  }
}

export class InMemoryMcpOAuthStore implements McpOAuthStore {
  private readonly clients = new Map<string, OAuthClientRecord>();
  private readonly codes = new Map<string, OAuthCodeRecord>();
  private readonly tokens = new Map<string, OAuthTokenRecord>();
  private readonly users = new Map<string, { username: string; fullName: string; role: UserRole }>();

  registerTestUser(user: { id: string; username: string; fullName: string; role: UserRole }): void {
    this.users.set(user.id, {
      username: user.username,
      fullName: user.fullName,
      role: user.role,
    });
  }

  async createClient(client: Omit<OAuthClientRecord, "createdAt">): Promise<OAuthClientRecord> {
    const full: OAuthClientRecord = { ...client, createdAt: new Date() };
    this.clients.set(client.clientId, full);
    return full;
  }

  async getClient(clientId: string): Promise<OAuthClientRecord | null> {
    return this.clients.get(clientId) ?? null;
  }

  async createAuthCode(input: CreateAuthCodeInput): Promise<void> {
    const u = this.users.get(input.userId) ?? {
      username: "user",
      fullName: "MCP User",
      role: "cashier" as UserRole,
    };
    this.codes.set(input.codeHash, {
      codeHash: input.codeHash,
      clientId: input.clientId,
      userId: input.userId,
      username: u.username,
      fullName: u.fullName,
      role: u.role,
      redirectUri: input.redirectUri,
      codeChallenge: input.codeChallenge,
      codeChallengeMethod: "S256",
      scopes: [...input.scopes],
      resource: input.resource,
      expiresAt: input.expiresAt,
      consumedAt: null,
    });
  }

  async consumeAuthCode(codeHash: string): Promise<OAuthCodeRecord | null> {
    const rec = this.codes.get(codeHash);
    if (!rec || rec.consumedAt || rec.expiresAt.getTime() <= Date.now()) {
      return null;
    }
    rec.consumedAt = new Date();
    return { ...rec, scopes: [...rec.scopes] };
  }

  async createToken(input: CreateTokenInput): Promise<void> {
    const u = this.users.get(input.userId) ?? {
      username: "user",
      fullName: "MCP User",
      role: "cashier" as UserRole,
    };
    this.tokens.set(input.tokenHash, {
      jti: input.jti,
      tokenHash: input.tokenHash,
      tokenType: input.tokenType,
      familyId: input.familyId,
      clientId: input.clientId,
      userId: input.userId,
      username: u.username,
      fullName: u.fullName,
      role: u.role,
      scopes: [...input.scopes],
      resource: input.resource,
      expiresAt: input.expiresAt,
      revokedAt: null,
      rotatedAt: null,
    });
  }

  async getTokenByHash(tokenHash: string): Promise<OAuthTokenRecord | null> {
    const rec = this.tokens.get(tokenHash);
    if (!rec) return null;
    return { ...rec, scopes: [...rec.scopes] };
  }

  async rotateRefreshToken(tokenHash: string, clientId: string): Promise<RotateRefreshOutcome> {
    const rec = this.tokens.get(tokenHash);
    if (!rec || rec.tokenType !== "refresh") return { status: "not_found" };
    if (rec.clientId !== clientId) return { status: "client_mismatch" };
    if (rec.revokedAt) return { status: "revoked" };
    if (rec.rotatedAt) {
      await this.revokeTokenFamily(rec.familyId);
      return { status: "reused" };
    }
    if (rec.expiresAt.getTime() <= Date.now()) return { status: "expired" };
    rec.rotatedAt = new Date();
    return { status: "rotated", record: { ...rec, scopes: [...rec.scopes] } };
  }

  async revokeTokenByHash(tokenHash: string): Promise<boolean> {
    const rec = this.tokens.get(tokenHash);
    if (!rec) return false;
    rec.revokedAt = rec.revokedAt ?? new Date();
    return true;
  }

  async revokeTokenFamily(familyId: string): Promise<void> {
    const now = new Date();
    for (const rec of this.tokens.values()) {
      if (rec.familyId === familyId && !rec.revokedAt) {
        rec.revokedAt = now;
      }
    }
  }
}
