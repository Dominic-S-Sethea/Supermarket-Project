import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { UserRole } from "@supermarket/shared";
import type { UpstreamCredentialVerifier, VerifiedMcpAuthContext } from "../auth/oauth.js";
import type { McpConfig } from "../config.js";
import { wrapUntrustedToolOutput } from "../security/guards.js";
import { isToolAuthorized, SUPERMARKET_MCP_TOOLS } from "./catalog.js";

export interface UpstreamApiClient extends UpstreamCredentialVerifier {
  checkHealth(): Promise<boolean>;
  executeTool(input: {
    toolName: string;
    userId: string;
    clientId: string;
    scopes: string[];
    args: Record<string, unknown>;
  }): Promise<{ ok: true; result: Record<string, unknown> } | { ok: false; status: number; error: string }>;
}

export class HttpUpstreamApiClient implements UpstreamApiClient {
  constructor(private readonly config: McpConfig) {}

  async checkHealth(): Promise<boolean> {
    try {
      const res = await fetch(`${this.config.apiUrl}/api/health`, {
        signal: AbortSignal.timeout(4000),
      });
      return res.ok;
    } catch {
      return false;
    }
  }

  async verifyCredentials(input: {
    username: string;
    pin: string;
    clientIp?: string;
  }): Promise<
    | { ok: true; user: { id: string; username: string; fullName: string; role: UserRole } }
    | { ok: false; status: number; error: string; retryAfterSec?: number }
  > {
    try {
      const res = await fetch(`${this.config.apiUrl}/internal/mcp/verify-credentials`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-mcp-gateway-secret": this.config.gatewaySecret,
        },
        body: JSON.stringify(input),
        signal: AbortSignal.timeout(10_000),
      });
      const json = (await res.json().catch(() => ({}))) as {
        user?: { id: string; username: string; fullName: string; role: UserRole };
        error?: string;
      };
      if (!res.ok || !json.user) {
        const retryHeader = res.headers.get("retry-after");
        return {
          ok: false,
          status: res.status,
          error: json.error || "Authentication failed.",
          retryAfterSec: retryHeader ? Number(retryHeader) || undefined : undefined,
        };
      }
      return { ok: true, user: json.user };
    } catch {
      return {
        ok: false,
        status: 502,
        error: "SupermarketOS backend authentication service unavailable.",
      };
    }
  }

  async executeTool(input: {
    toolName: string;
    userId: string;
    clientId: string;
    scopes: string[];
    args: Record<string, unknown>;
  }): Promise<{ ok: true; result: Record<string, unknown> } | { ok: false; status: number; error: string }> {
    try {
      const res = await fetch(
        `${this.config.apiUrl}/internal/mcp/tools/${encodeURIComponent(input.toolName)}`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-mcp-gateway-secret": this.config.gatewaySecret,
          },
          body: JSON.stringify({
            userId: input.userId,
            clientId: input.clientId,
            scopes: input.scopes,
            args: input.args,
          }),
          signal: AbortSignal.timeout(25_000),
        }
      );
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        result?: Record<string, unknown>;
        error?: string;
      };
      if (!res.ok || !json.result) {
        return {
          ok: false,
          status: res.status,
          error: json.error || `Tool execution rejected (HTTP ${res.status}).`,
        };
      }
      return { ok: true, result: json.result };
    } catch {
      return {
        ok: false,
        status: 502,
        error: "SupermarketOS backend tool execution unavailable.",
      };
    }
  }
}

export function createScopedMcpServer(
  auth: VerifiedMcpAuthContext,
  config: McpConfig,
  upstream: UpstreamApiClient
): McpServer {
  const server = new McpServer(
    {
      name: "supermarket-os-mcp",
      version: "0.1.0",
    },
    {
      maxToolInputElements: 200,
    }
  );

  for (const spec of SUPERMARKET_MCP_TOOLS) {
    if (!isToolAuthorized(spec, auth.scopes, auth.role, config)) {
      continue;
    }
    server.registerTool(
      spec.name,
      {
        title: spec.title,
        description: spec.description,
        inputSchema: spec.inputSchema,
        annotations: spec.annotations,
      },
      async (rawArgs) => {
        // Independent defense-in-depth authorization check on invocation
        if (!isToolAuthorized(spec, auth.scopes, auth.role, config)) {
          return {
            isError: true,
            content: [
              {
                type: "text",
                text: `Authorization denied for tool "${spec.name}".`,
              },
            ],
          };
        }

        const args = (rawArgs && typeof rawArgs === "object" ? rawArgs : {}) as Record<
          string,
          unknown
        >;
        const out = await upstream.executeTool({
          toolName: spec.name,
          userId: auth.userId,
          clientId: auth.clientId,
          scopes: auth.scopes,
          args,
        });

        if (!out.ok) {
          return {
            isError: true,
            content: [{ type: "text", text: out.error }],
          };
        }

        const hasToolErr =
          typeof out.result.error === "string" && out.result.error.length > 0;
        return {
          isError: hasToolErr,
          content: [
            {
              type: "text",
              text: wrapUntrustedToolOutput(spec.name, out.result),
            },
          ],
        };
      }
    );
  }

  return server;
}
