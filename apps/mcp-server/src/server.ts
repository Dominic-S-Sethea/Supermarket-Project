import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import type { UserRole } from "@supermarket/shared";
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from "fastify";
import pg from "pg";
import { parseScopeList, registerOAuthRoutes, resolveGrantedScopes, verifyBearerAccessToken } from "./auth/oauth.js";
import { PostgresMcpOAuthStore, type McpOAuthStore } from "./auth/store.js";
import { loadMcpConfig, type McpConfig } from "./config.js";
import {
  buildWwwAuthenticateHeader,
  createBoundedRateLimiter,
  enforceTransportSecurity,
} from "./security/guards.js";
import {
  createScopedMcpServer,
  HttpUpstreamApiClient,
  type UpstreamApiClient,
} from "./tools/registry.js";

export interface BuildMcpGatewayOptions {
  config?: McpConfig;
  store?: McpOAuthStore;
  upstream?: UpstreamApiClient;
  logger?: boolean;
}

export async function buildMcpGatewayApp(
  opts: BuildMcpGatewayOptions = {}
): Promise<FastifyInstance> {
  const config = opts.config ?? loadMcpConfig();
  if (!opts.store) {
    throw new Error("McpOAuthStore instance is required to build MCP gateway.");
  }
  const store = opts.store;
  const upstream = opts.upstream ?? new HttpUpstreamApiClient(config);

  const app = Fastify({
    trustProxy: config.trustProxy,
    bodyLimit: config.maxBodyBytes,
    logger: opts.logger
      ? {
          level: config.logLevel,
          redact: {
            paths: [
              "req.headers.authorization",
              "req.headers.cookie",
              "req.headers['x-mcp-gateway-secret']",
              "res.headers['set-cookie']",
              "res.headers.location",
              "*.pin",
              "*.token",
              "*.code",
              "*.client_secret",
              "*.code_verifier",
              "*.refresh_token",
              "*.access_token",
            ],
            censor: "[REDACTED]",
          },
        }
      : false,
  });

  // Support standard OAuth 2.1 application/x-www-form-urlencoded POST bodies without extra dependencies
  app.addContentTypeParser(
    "application/x-www-form-urlencoded",
    { parseAs: "string" },
    (_req, body, done) => {
      try {
        const params = new URLSearchParams(typeof body === "string" ? body : String(body));
        const obj: Record<string, string> = {};
        for (const [k, v] of params.entries()) {
          obj[k] = v;
        }
        done(null, obj);
      } catch (err) {
        done(err instanceof Error ? err : new Error("Invalid form body"));
      }
    }
  );

  app.addHook("onSend", async (req, reply, payload) => {
    reply.header("X-Content-Type-Options", "nosniff");
    reply.header("X-Frame-Options", "DENY");
    reply.header("Referrer-Policy", "no-referrer");
    reply.header("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
    if (!reply.hasHeader("Content-Security-Policy")) {
      reply.header("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'");
    }
    if (config.isProduction || req.protocol === "https") {
      reply.header("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
    }
    return payload;
  });

  const transportGuard = enforceTransportSecurity(config);
  app.addHook("onRequest", transportGuard);

  app.get("/healthz", async () => ({
    status: config.mcpEnabled ? "ok" : "disabled",
    service: "supermarket-os-mcp",
    mcpEnabled: config.mcpEnabled,
    uptimeSec: Math.round(process.uptime()),
    timestamp: new Date().toISOString(),
  }));

  app.get("/ready", async (_req, reply) => {
    if (!config.mcpEnabled) {
      return reply.status(503).send({
        status: "disabled",
        service: "supermarket-os-mcp",
        reason: "MCP_ENABLED=false",
      });
    }
    const apiHealthy = await upstream.checkHealth();
    if (!apiHealthy) {
      return reply.status(503).send({
        status: "degraded",
        service: "supermarket-os-mcp",
        upstreamApi: "unreachable",
      });
    }
    return {
      status: "ready",
      service: "supermarket-os-mcp",
      upstreamApi: "ok",
      readToolsEnabled: config.readToolsEnabled,
      lpToolsEnabled: config.lpToolsEnabled,
      proposalToolsEnabled: config.proposalToolsEnabled && config.writeToolsEnabled,
    };
  });

  registerOAuthRoutes(app, { config, store, upstream });

  const mcpLimiter = createBoundedRateLimiter({
    keyPrefix: "mcp_rpc",
    windowMs: 60_000,
    max: config.rateLimitMax,
  });

  const handleMcpPost = async (req: FastifyRequest, reply: FastifyReply) => {
    if (!config.mcpEnabled) {
      return reply.status(503).send({
        jsonrpc: "2.0",
        error: {
          code: -32000,
          message: "MCP gateway disabled by kill-switch (MCP_ENABLED=false).",
        },
        id: null,
      });
    }

    const authHeader = Array.isArray(req.headers.authorization)
      ? req.headers.authorization[0]
      : req.headers.authorization;
    const authCtx = await verifyBearerAccessToken(authHeader, store, config);
    if (!authCtx) {
      reply.header("WWW-Authenticate", buildWwwAuthenticateHeader(config.publicOrigin, "invalid_token"));
      return reply.status(401).send({
        jsonrpc: "2.0",
        error: {
          code: -32001,
          message: "Valid OAuth 2.1 Bearer token required.",
        },
        id: null,
      });
    }

    const mcpServer = createScopedMcpServer(authCtx, config, upstream);
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });

    reply.raw.setHeader("X-Content-Type-Options", "nosniff");
    reply.raw.setHeader("X-Frame-Options", "DENY");
    reply.raw.setHeader("Referrer-Policy", "no-referrer");
    reply.raw.setHeader("Cache-Control", "no-store");
    if (config.isProduction || req.protocol === "https") {
      reply.raw.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
    }

    reply.hijack();
    try {
      await mcpServer.connect(transport);
      await transport.handleRequest(req.raw, reply.raw, req.body);
    } finally {
      await transport.close().catch(() => {});
      await mcpServer.close().catch(() => {});
    }
  };

  const handleUnsupportedMethod = async (_req: FastifyRequest, reply: FastifyReply) => {
    reply.header("Allow", "POST");
    return reply.status(405).send({
      jsonrpc: "2.0",
      error: {
        code: -32000,
        message: "Stateless Streamable HTTP MCP gateway accepts POST /mcp only.",
      },
      id: null,
    });
  };

  app.post("/mcp", { preHandler: [mcpLimiter] }, handleMcpPost);
  app.post("/v1/mcp", { preHandler: [mcpLimiter] }, handleMcpPost);
  app.get("/mcp", handleUnsupportedMethod);
  app.delete("/mcp", handleUnsupportedMethod);
  app.get("/v1/mcp", handleUnsupportedMethod);
  app.delete("/v1/mcp", handleUnsupportedMethod);

  return app;
}

async function runStdioMode(config: McpConfig) {
  const userId = (process.env.MCP_STDIO_USER_ID || "").trim();
  const role = (process.env.MCP_STDIO_USER_ROLE || "manager").trim() as UserRole;
  const requestedScopes = parseScopeList(process.env.MCP_STDIO_SCOPES || "kpis:read catalog:read ops:read");
  if (!userId) {
    throw new Error("FATAL: MCP_STDIO_USER_ID is required when launching --stdio mode.");
  }
  const scopes = resolveGrantedScopes(requestedScopes, role, config);
  if (scopes.length === 0) {
    throw new Error("FATAL: No authorized scopes permitted for --stdio mode.");
  }
  const upstream = new HttpUpstreamApiClient(config);
  const server = createScopedMcpServer(
    {
      clientId: "stdio-local",
      userId,
      username: process.env.MCP_STDIO_USERNAME || "stdio-user",
      fullName: process.env.MCP_STDIO_FULLNAME || "Local Stdio Operator",
      role,
      scopes,
      resource: `${config.publicOrigin}/mcp`,
    },
    config,
    upstream
  );
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

const entryPath = process.argv[1]?.replace(/\\/g, "/");
const isMain = Boolean(entryPath?.endsWith("/server.ts") || entryPath?.endsWith("/server.js"));

if (isMain) {
  const config = loadMcpConfig();
  if (process.argv.includes("--stdio")) {
    runStdioMode(config).catch((err) => {
      console.error("[mcp-gateway] stdio startup failed:", err);
      process.exit(1);
    });
  } else {
    if (!config.databaseUrl) {
      console.error("FATAL: DATABASE_URL (or PG*) must be set for PostgreSQL-backed MCP OAuth state.");
      process.exit(1);
    }
    const pool = new pg.Pool({
      connectionString: config.databaseUrl,
      max: 10,
      connectionTimeoutMillis: 5_000,
    });
    const store = new PostgresMcpOAuthStore(pool);
    const upstream = new HttpUpstreamApiClient(config);

    buildMcpGatewayApp({ config, store, upstream, logger: true })
      .then(async (app) => {
        const shutdown = async () => {
          await app.close();
          await pool.end();
          process.exit(0);
        };
        process.on("SIGINT", shutdown);
        process.on("SIGTERM", shutdown);
        await app.listen({ host: config.host, port: config.port });
        app.log.info(
          `SupermarketOS MCP Gateway listening on http://${config.host}:${config.port}/mcp (origin=${config.publicOrigin})`
        );
      })
      .catch(async (err) => {
        console.error("[mcp-gateway] Failed to start:", err);
        await pool.end().catch(() => {});
        process.exit(1);
      });
  }
}
