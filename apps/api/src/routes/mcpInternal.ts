import crypto from "node:crypto";
import { generateUuidV7, LoginSchema, type UserRole } from "@supermarket/shared";
import { and, desc, eq } from "drizzle-orm";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { executeCopilotTool } from "../ai/tools.js";
import { sanitizeMetricsForExternalAi } from "../ai/triage.js";
import { env } from "../config/env.js";
import { aiConversations, auditLogs, db, users } from "../db/index.js";
import { runDummyPinWork, verifyPin } from "../plugins/auth.js";
import {
  checkLoginLockout,
  clearLoginFailures,
  createRateLimiter,
  recordFailedLogin,
} from "../plugins/security.js";

export type McpScope =
  | "kpis:read"
  | "catalog:read"
  | "ops:read"
  | "lp:read"
  | "proposals:write";

interface InternalToolPolicy {
  requiredScope: McpScope;
  allowedRoles: readonly UserRole[];
  featureFlag?: "lp" | "proposal";
}

const INTERNAL_TOOL_POLICY: Record<string, InternalToolPolicy> = {
  get_store_kpis: { requiredScope: "kpis:read", allowedRoles: ["accountant", "manager", "owner"] },
  get_department_profitability: {
    requiredScope: "kpis:read",
    allowedRoles: ["accountant", "manager", "owner"],
  },
  search_catalog: {
    requiredScope: "catalog:read",
    allowedRoles: ["cashier", "stock_clerk", "accountant", "manager", "owner"],
  },
  get_reorder_alerts: {
    requiredScope: "ops:read",
    allowedRoles: ["stock_clerk", "accountant", "manager", "owner"],
  },
  get_expiry_risks: {
    requiredScope: "ops:read",
    allowedRoles: ["stock_clerk", "accountant", "manager", "owner"],
  },
  get_margin_alerts: {
    requiredScope: "kpis:read",
    allowedRoles: ["accountant", "manager", "owner"],
  },
  get_basket_associations: {
    requiredScope: "kpis:read",
    allowedRoles: ["accountant", "manager", "owner"],
  },
  diagnose_shift_performance: {
    requiredScope: "kpis:read",
    allowedRoles: ["accountant", "manager", "owner"],
  },
  get_supplier_scorecards: {
    requiredScope: "ops:read",
    allowedRoles: ["accountant", "manager", "owner"],
  },
  get_phantom_stock_alerts: {
    requiredScope: "ops:read",
    allowedRoles: ["stock_clerk", "accountant", "manager", "owner"],
  },
  get_dynamic_markdowns: {
    requiredScope: "ops:read",
    allowedRoles: ["manager", "owner"],
  },
  get_floor_tasks: {
    requiredScope: "ops:read",
    allowedRoles: ["stock_clerk", "accountant", "manager", "owner"],
  },
  get_loss_prevention_report: {
    requiredScope: "lp:read",
    allowedRoles: ["accountant", "manager", "owner"],
    featureFlag: "lp",
  },
  propose_purchase_order: {
    requiredScope: "proposals:write",
    allowedRoles: ["manager", "owner"],
    featureFlag: "proposal",
  },
  propose_price_update: {
    requiredScope: "proposals:write",
    allowedRoles: ["manager", "owner"],
    featureFlag: "proposal",
  },
  propose_promotion: {
    requiredScope: "proposals:write",
    allowedRoles: ["manager", "owner"],
    featureFlag: "proposal",
  },
};

const RESTRICTED_COST_KEYS = new Set([
  "cost",
  "oldCost",
  "newCost",
  "netMargin",
  "actualMargin",
  "targetMargin",
  "resultingMargin",
  "floorMargin",
  "estCostCents",
  "estCostUsd",
  "unitCostCents",
  "avgCostCents",
  "atRiskCostUsd",
  "atRiskUsd",
  "totalAtRiskUsd",
  "invCostCents",
  "cogsCents",
  "tiedCapitalUsd",
  "costVariancePct",
  "marginBp",
  "marginPct",
]);

function stripRestrictedCostFields(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => stripRestrictedCostFields(item));
  }
  if (!value || typeof value !== "object") {
    return value;
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (RESTRICTED_COST_KEYS.has(k)) continue;
    out[k] = stripRestrictedCostFields(v);
  }
  return out;
}

function timingSafeSecretEqual(presented: string, expected: string): boolean {
  const digestA = crypto.createHash("sha256").update(presented).digest();
  const digestB = crypto.createHash("sha256").update(expected).digest();
  return crypto.timingSafeEqual(digestA, digestB);
}

async function verifyGatewaySecret(req: FastifyRequest, reply: FastifyReply) {
  if (!env.mcpGatewaySecret) {
    return reply.status(503).send({
      error: "MCP internal delegation is disabled (MCP_GATEWAY_SECRET is not configured).",
    });
  }
  const raw = req.headers["x-mcp-gateway-secret"];
  const presented = Array.isArray(raw) ? raw[0] : raw;
  if (!presented || typeof presented !== "string" || !timingSafeSecretEqual(presented, env.mcpGatewaySecret)) {
    return reply.status(401).send({ error: "Invalid MCP gateway credentials." });
  }
}

const VerifyCredentialsBodySchema = LoginSchema.extend({
  clientIp: z.string().trim().max(64).optional(),
});

const ExecuteToolBodySchema = z.object({
  userId: z.string().uuid(),
  clientId: z.string().trim().min(1).max(128),
  scopes: z.array(z.string().trim().min(1).max(64)).max(16),
  args: z.record(z.string(), z.unknown()).default({}),
});

const ToolParamsSchema = z.object({
  toolName: z.string().trim().min(1).max(64),
});

export async function mcpInternalRoutes(app: FastifyInstance) {
  const internalAuthLimiter = createRateLimiter({
    keyPrefix: "mcp_internal_auth",
    windowMs: 60_000,
    max: env.isTest ? 300 : 60,
  });

  app.post(
    "/internal/mcp/verify-credentials",
    { preHandler: [verifyGatewaySecret, internalAuthLimiter] },
    async (req, reply) => {
      const parsed = VerifyCredentialsBodySchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.status(400).send({ error: parsed.error.flatten() });
      }

      const username = parsed.data.username.trim().toLowerCase();
      const effectiveIp = parsed.data.clientIp || req.ip;
      const lockState = checkLoginLockout(username, effectiveIp);
      if (lockState.locked) {
        reply.header("Retry-After", String(lockState.retryAfterSec));
        return reply.status(429).send({
          error: `Account temporarily locked due to repeated failed PIN attempts. Retry in ${lockState.retryAfterSec}s.`,
        });
      }

      const [found] = await db
        .select()
        .from(users)
        .where(and(eq(users.username, username), eq(users.active, true)))
        .limit(1);

      let pinValid = false;
      if (!found) {
        await runDummyPinWork(parsed.data.pin);
      } else {
        pinValid = await verifyPin(parsed.data.pin, found.pinHash);
      }

      if (!found || !pinValid) {
        const failState = recordFailedLogin(username, effectiveIp);
        if (failState.newlyLocked) {
          await db.insert(auditLogs).values({
            actor: found?.fullName ?? username,
            action: "auth_lockout",
            entityType: "user",
            entityId: found?.id ?? null,
            detailsJson: {
              source: "mcp_oauth_authorize",
              username,
              ip: effectiveIp,
              scope: failState.scope ?? "ip",
              failures: failState.failures,
              lockoutSeconds: failState.retryAfterSec,
            },
          });
        }
        if (failState.locked) {
          reply.header("Retry-After", String(failState.retryAfterSec));
          return reply.status(429).send({
            error: `Account temporarily locked due to repeated failed PIN attempts. Retry in ${failState.retryAfterSec}s.`,
          });
        }
        return reply.status(401).send({ error: "Invalid username or PIN." });
      }

      clearLoginFailures(username, effectiveIp);

      await db.insert(auditLogs).values({
        actor: found.fullName,
        actorUserId: found.id,
        action: "mcp_oauth_login",
        entityType: "user",
        entityId: found.id,
        detailsJson: { username: found.username, role: found.role, ip: effectiveIp },
      });

      return {
        user: {
          id: found.id,
          username: found.username,
          fullName: found.fullName,
          role: found.role as UserRole,
        },
      };
    }
  );

  app.post(
    "/internal/mcp/tools/:toolName",
    { preHandler: [verifyGatewaySecret] },
    async (req, reply) => {
      const paramParsed = ToolParamsSchema.safeParse(req.params);
      if (!paramParsed.success) {
        return reply.status(400).send({ error: "Invalid MCP tool name." });
      }
      const { toolName } = paramParsed.data;
      const policy = INTERNAL_TOOL_POLICY[toolName];
      if (!policy) {
        return reply.status(404).send({ error: `Unknown MCP tool "${toolName}".` });
      }

      const bodyParsed = ExecuteToolBodySchema.safeParse(req.body);
      if (!bodyParsed.success) {
        return reply.status(400).send({ error: bodyParsed.error.flatten() });
      }
      const { userId, clientId, scopes, args } = bodyParsed.data;

      if (policy.featureFlag === "proposal" && !env.mcpProposalToolsEnabled) {
        return reply.status(403).send({
          error: `Tool "${toolName}" is disabled (MCP_PROPOSAL_TOOLS_ENABLED=false).`,
        });
      }
      if (policy.featureFlag === "lp" && !env.mcpLpToolsEnabled) {
        return reply.status(403).send({
          error: `Tool "${toolName}" is disabled (MCP_LP_TOOLS_ENABLED=false).`,
        });
      }

      if (!scopes.includes(policy.requiredScope)) {
        return reply.status(403).send({
          error: `Missing required OAuth scope "${policy.requiredScope}" for tool "${toolName}".`,
        });
      }

      const [userRow] = await db
        .select({
          id: users.id,
          username: users.username,
          fullName: users.fullName,
          role: users.role,
          active: users.active,
        })
        .from(users)
        .where(eq(users.id, userId))
        .limit(1);

      if (!userRow || !userRow.active) {
        return reply.status(401).send({ error: "MCP token user is inactive or missing." });
      }

      const userRole = userRow.role as UserRole;
      if (!policy.allowedRoles.includes(userRole)) {
        return reply.status(403).send({
          error: `Role "${userRole}" is not authorized to invoke tool "${toolName}".`,
        });
      }

      const startedAt = Date.now();
      let conversationId = generateUuidV7();
      if (policy.featureFlag === "proposal") {
        const [existingConv] = await db
          .select({ id: aiConversations.id })
          .from(aiConversations)
          .where(and(eq(aiConversations.userId, userRow.id), eq(aiConversations.title, "MCP Gateway Proposals")))
          .orderBy(desc(aiConversations.updatedAt))
          .limit(1);
        if (existingConv) {
          conversationId = existingConv.id;
        } else {
          const [createdConv] = await db
            .insert(aiConversations)
            .values({
              userId: userRow.id,
              title: "MCP Gateway Proposals",
              model: "mcp-gateway",
            })
            .returning({ id: aiConversations.id });
          conversationId = createdConv.id;
        }
      }

      const rawResult = await executeCopilotTool(toolName, args, {
        conversationId,
        user: {
          id: userRow.id,
          username: userRow.username,
          fullName: userRow.fullName,
          role: userRole,
        },
      });

      const piiSanitized = sanitizeMetricsForExternalAi(rawResult, true);
      const roleFiltered =
        userRole === "cashier" || userRole === "stock_clerk"
          ? (stripRestrictedCostFields(piiSanitized) as Record<string, unknown>)
          : piiSanitized;

      const hasError = typeof roleFiltered.error === "string" && roleFiltered.error.length > 0;
      await db.insert(auditLogs).values({
        actor: userRow.fullName,
        actorUserId: userRow.id,
        action: "mcp_tool_call",
        entityType: "mcp_tool",
        entityId: userRow.id,
        detailsJson: {
          toolName,
          clientId,
          role: userRole,
          scopes,
          ok: !hasError,
          elapsedMs: Date.now() - startedAt,
        },
      });

      return { ok: !hasError, result: roleFiltered };
    }
  );
}
