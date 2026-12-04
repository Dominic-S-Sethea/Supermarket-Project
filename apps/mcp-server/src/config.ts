import crypto from "node:crypto";
import { z } from "zod";

const EPHEMERAL_COOKIE_SECRET = crypto.randomBytes(32).toString("hex");
const EPHEMERAL_DEV_GATEWAY_SECRET = crypto.randomBytes(32).toString("hex");

function isLoopbackHost(hostname: string): boolean {
  const h = hostname.trim().toLowerCase().replace(/^\[|\]$/g, "");
  return h === "127.0.0.1" || h === "localhost" || h === "::1";
}

export function isPrivateOrLoopbackIp(rawIp: string): boolean {
  const ip = rawIp.trim().toLowerCase().replace(/^::ffff:/, "");
  if (ip === "::1" || ip === "127.0.0.1" || ip.startsWith("127.")) return true;
  if (ip.startsWith("10.") || ip.startsWith("192.168.")) return true;
  if (ip.startsWith("172.")) {
    const second = Number(ip.split(".")[1]);
    if (Number.isInteger(second) && second >= 16 && second <= 31) return true;
  }
  if (ip.startsWith("fc") || ip.startsWith("fd") || ip.startsWith("fe80:")) return true;
  return false;
}

type TrustProxyOption = boolean | string | ((address: string, hop: number) => boolean);

export function parseMcpTrustProxy(val: string | undefined): TrustProxyOption {
  if (!val || val === "false") return false;
  const lower = val.toLowerCase();
  if (lower === "true") return true;
  if (/^\d+$/.test(lower)) {
    const maxHops = Number(lower);
    if (maxHops <= 0) return false;
    return (address: string, hop: number) => hop < maxHops && isPrivateOrLoopbackIp(address);
  }
  return val;
}

export function buildDatabaseUrlFromPgEnv(pgEnv: {
  PGHOST?: string;
  PGPORT?: string;
  PGUSER?: string;
  PGPASSWORD?: string;
  PGDATABASE?: string;
}): string | null {
  const host = pgEnv.PGHOST?.trim();
  const user = pgEnv.PGUSER?.trim();
  const database = pgEnv.PGDATABASE?.trim();
  if (!host || !user || !database) return null;
  const rawPort = pgEnv.PGPORT?.trim() || "5432";
  const port = /^\d+$/.test(rawPort) ? rawPort : "5432";
  const auth =
    pgEnv.PGPASSWORD !== undefined && pgEnv.PGPASSWORD !== ""
      ? `${encodeURIComponent(user)}:${encodeURIComponent(pgEnv.PGPASSWORD)}`
      : encodeURIComponent(user);
  return `postgres://${auth}@${host}:${port}/${encodeURIComponent(database)}`;
}

const McpEnvSchema = z.object({
  NODE_ENV: z.string().trim().default("development"),
  LOG_LEVEL: z
    .enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"])
    .default("info"),
  MCP_ENABLED: z.string().trim().optional(),
  MCP_HOST: z.string().trim().min(1).default("127.0.0.1"),
  MCP_PORT: z.coerce.number().int().min(1).max(65535).default(8788),
  MCP_PUBLIC_ORIGIN: z.string().trim().optional(),
  SMOS_API_URL: z.string().trim().default("http://127.0.0.1:4000"),
  MCP_GATEWAY_SECRET: z.string().trim().optional(),
  MCP_COOKIE_SECRET: z.string().trim().optional(),
  MCP_READ_TOOLS_ENABLED: z.string().trim().optional(),
  MCP_LP_TOOLS_ENABLED: z.string().trim().optional(),
  MCP_PROPOSAL_TOOLS_ENABLED: z.string().trim().optional(),
  MCP_WRITE_TOOLS_ENABLED: z.string().trim().optional(),
  MCP_TRUST_PROXY: z.string().trim().optional(),
  MCP_ALLOW_TRYCLOUDFLARE: z.string().trim().optional(),
  MCP_RATE_LIMIT_MAX: z.coerce.number().int().min(5).max(5000).default(120),
  MCP_MAX_BODY_BYTES: z.coerce.number().int().min(4096).max(10_485_760).default(1_048_576),
  MCP_ACCESS_TOKEN_TTL_SEC: z.coerce.number().int().min(60).max(86_400).default(3600),
  MCP_REFRESH_TOKEN_TTL_SEC: z.coerce.number().int().min(300).max(2_592_000).default(1_209_600),
  DATABASE_URL: z.string().trim().optional(),
  PGHOST: z.string().trim().optional(),
  PGPORT: z.string().trim().optional(),
  PGUSER: z.string().trim().optional(),
  PGPASSWORD: z.string().trim().optional(),
  PGDATABASE: z.string().trim().optional(),
});

export interface McpConfig {
  nodeEnv: string;
  isProduction: boolean;
  isTest: boolean;
  logLevel: "fatal" | "error" | "warn" | "info" | "debug" | "trace" | "silent";
  mcpEnabled: boolean;
  host: string;
  port: number;
  publicOrigin: string;
  apiUrl: string;
  gatewaySecret: string;
  cookieSecret: string;
  databaseUrl: string | null;
  readToolsEnabled: boolean;
  lpToolsEnabled: boolean;
  proposalToolsEnabled: boolean;
  writeToolsEnabled: boolean;
  trustProxy: TrustProxyOption;
  allowTryCloudflare: boolean;
  rateLimitMax: number;
  maxBodyBytes: number;
  accessTokenTtlSec: number;
  refreshTokenTtlSec: number;
}

export function loadMcpConfig(inputEnv: Record<string, string | undefined> = process.env): McpConfig {
  const raw = McpEnvSchema.parse(inputEnv);
  const nodeEnv = raw.NODE_ENV;
  const isProduction = nodeEnv === "production";
  const isTest = Boolean(inputEnv.VITEST || nodeEnv === "test");
  const allowTryCloudflare = raw.MCP_ALLOW_TRYCLOUDFLARE === "true";

  const rawOrigin = raw.MCP_PUBLIC_ORIGIN || `http://${isLoopbackHost(raw.MCP_HOST) ? raw.MCP_HOST : "127.0.0.1"}:${raw.MCP_PORT}`;
  let originUrl: URL;
  try {
    originUrl = new URL(rawOrigin);
  } catch {
    throw new Error(`FATAL: Invalid MCP_PUBLIC_ORIGIN URL: "${rawOrigin}".`);
  }
  if (originUrl.protocol !== "http:" && originUrl.protocol !== "https:") {
    throw new Error("FATAL: MCP_PUBLIC_ORIGIN must use http:// or https://.");
  }
  if (!allowTryCloudflare && originUrl.hostname.toLowerCase().endsWith(".trycloudflare.com")) {
    throw new Error(
      "FATAL: trycloudflare.com origins are disabled unless MCP_ALLOW_TRYCLOUDFLARE=true."
    );
  }
  if (isProduction && originUrl.protocol !== "https:" && !isLoopbackHost(originUrl.hostname)) {
    throw new Error("FATAL: Non-loopback MCP_PUBLIC_ORIGIN must use https:// in production.");
  }
  const publicOrigin = originUrl.origin;

  let apiUrlParsed: URL;
  try {
    apiUrlParsed = new URL(raw.SMOS_API_URL);
  } catch {
    throw new Error(`FATAL: Invalid SMOS_API_URL: "${raw.SMOS_API_URL}".`);
  }
  if (apiUrlParsed.protocol !== "http:" && apiUrlParsed.protocol !== "https:") {
    throw new Error("FATAL: SMOS_API_URL must use http:// or https://.");
  }

  const configuredGatewaySecret = raw.MCP_GATEWAY_SECRET || undefined;
  if (isProduction && (!configuredGatewaySecret || configuredGatewaySecret.length < 32)) {
    throw new Error("FATAL: MCP_GATEWAY_SECRET (>= 32 chars) is required in production.");
  }
  if (configuredGatewaySecret && configuredGatewaySecret.length < 32) {
    throw new Error("FATAL: MCP_GATEWAY_SECRET must be >= 32 characters when set.");
  }

  const configuredCookieSecret = raw.MCP_COOKIE_SECRET || undefined;
  if (configuredCookieSecret && configuredCookieSecret.length < 32) {
    throw new Error("FATAL: MCP_COOKIE_SECRET must be >= 32 characters when set.");
  }

  const discretePgUrl = buildDatabaseUrlFromPgEnv(raw);
  const databaseUrl =
    raw.DATABASE_URL ||
    discretePgUrl ||
    (isProduction || isTest ? null : "postgres://supermarket:supermarket_dev_password@localhost:5433/supermarket_os");

  return {
    nodeEnv,
    isProduction,
    isTest,
    logLevel: raw.LOG_LEVEL,
    mcpEnabled: raw.MCP_ENABLED !== "false",
    host: raw.MCP_HOST,
    port: raw.MCP_PORT,
    publicOrigin,
    apiUrl: apiUrlParsed.origin,
    gatewaySecret: configuredGatewaySecret ?? EPHEMERAL_DEV_GATEWAY_SECRET,
    cookieSecret: configuredCookieSecret ?? EPHEMERAL_COOKIE_SECRET,
    databaseUrl,
    readToolsEnabled: raw.MCP_READ_TOOLS_ENABLED !== "false",
    lpToolsEnabled: raw.MCP_LP_TOOLS_ENABLED === "true",
    proposalToolsEnabled: raw.MCP_PROPOSAL_TOOLS_ENABLED === "true",
    writeToolsEnabled: raw.MCP_WRITE_TOOLS_ENABLED === "true",
    trustProxy: parseMcpTrustProxy(raw.MCP_TRUST_PROXY),
    allowTryCloudflare,
    rateLimitMax: raw.MCP_RATE_LIMIT_MAX,
    maxBodyBytes: raw.MCP_MAX_BODY_BYTES,
    accessTokenTtlSec: raw.MCP_ACCESS_TOKEN_TTL_SEC,
    refreshTokenTtlSec: raw.MCP_REFRESH_TOKEN_TTL_SEC,
  };
}
