import {
  ChangePinSchema,
  generateUuidV7,
  LoginSchema,
  validateCredentialStrength,
  VerifySupervisorOverrideSchema,
  type UserRole,
} from "@supermarket/shared";
import { and, eq, gt, isNull, ne } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { env } from "../config/env.js";
import {
  auditLogs,
  db,
  mcpOauthCodes,
  mcpOauthTokens,
  supervisorOverrides,
  userSessions,
  users,
} from "../db/index.js";
import {
  hashPin,
  requireAuth,
  requireRole,
  runDummyPinWork,
  SESSION_COOKIE_NAME,
  signSessionToken,
  verifyPin,
} from "../plugins/auth.js";
import {
  checkLoginLockout,
  clearLoginFailures,
  createRateLimiter,
  recordFailedLogin,
} from "../plugins/security.js";

export async function authRoutes(app: FastifyInstance) {
  const loginLimiter = createRateLimiter({
    keyPrefix: "auth_login",
    windowMs: 60_000,
    max: env.isTest ? 200 : 30,
  });

  const changePinLimiter = createRateLimiter({
    keyPrefix: "auth_change_pin",
    windowMs: 15 * 60_000,
    max: env.isTest ? 100 : 5,
  });

  app.post("/api/auth/login", { preHandler: [loginLimiter] }, async (req, reply) => {
    const parsed = LoginSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: parsed.error.flatten() });
    }

    const username = parsed.data.username.trim().toLowerCase();
    const lockState = checkLoginLockout(username, req.ip);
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
      const failState = recordFailedLogin(username, req.ip);
      if (failState.newlyLocked) {
        await db.insert(auditLogs).values({
          actor: found?.fullName ?? username,
          action: "auth_lockout",
          entityType: "user",
          entityId: found?.id ?? null,
          detailsJson: {
            username,
            ip: req.ip,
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

    clearLoginFailures(username, req.ip);

    const user = {
      id: found.id,
      username: found.username,
      fullName: found.fullName,
      role: found.role as UserRole,
    };
    const { token, jti, expiresAt } = signSessionToken(user);

    await db.insert(userSessions).values({
      jti,
      userId: found.id,
      expiresAt,
    });

    const secureAttr = env.cookieSecure || req.protocol === "https" ? "; Secure" : "";
    reply.header(
      "Set-Cookie",
      `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=43200${secureAttr}`
    );

    // Only emit raw bearer token when explicitly requested by non-browser API/POS clients;
    // browser sessions stay strictly isolated inside the HttpOnly cookie.
    const wantsBearerToken =
      parsed.data.includeToken === true ||
      String(req.headers["x-auth-mode"] ?? "").toLowerCase() === "bearer";

    return wantsBearerToken ? { user, token } : { user };
  });

  app.post("/api/auth/logout", async (req, reply) => {
    if (req.sessionJti) {
      await db
        .update(userSessions)
        .set({ revokedAt: new Date() })
        .where(eq(userSessions.jti, req.sessionJti));
    }
    const secureAttr = env.cookieSecure || req.protocol === "https" ? "; Secure" : "";
    reply.header(
      "Set-Cookie",
      `${SESSION_COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secureAttr}`
    );
    return { ok: true };
  });

  app.get("/api/auth/me", async (req) => {
    return { user: req.authUser };
  });

  app.post(
    "/api/auth/change-pin",
    { preHandler: [requireAuth, changePinLimiter] },
    async (req, reply) => {
      const parsed = ChangePinSchema.safeParse(req.body);
      if (!parsed.success) return reply.status(400).send({ error: parsed.error.flatten() });
      if (parsed.data.currentPin === parsed.data.newPin) {
        return reply.status(400).send({ error: "New PIN must be different from current PIN." });
      }

      const actor = req.authUser!;
      const strengthError = validateCredentialStrength(parsed.data.newPin, actor.role);
      if (strengthError) {
        return reply.status(400).send({ error: strengthError });
      }

      const lockState = checkLoginLockout(actor.username, req.ip);
      if (lockState.locked) {
        reply.header("Retry-After", String(lockState.retryAfterSec));
        return reply.status(429).send({
          error: `Account temporarily locked due to repeated failed PIN attempts. Retry in ${lockState.retryAfterSec}s.`,
        });
      }

      const [dbUser] = await db.select().from(users).where(eq(users.id, actor.id)).limit(1);
      if (!dbUser || !(await verifyPin(parsed.data.currentPin, dbUser.pinHash))) {
        const failState = recordFailedLogin(actor.username, req.ip);
        if (failState.newlyLocked) {
          await db.transaction(async (tx) => {
            if (req.sessionJti) {
              await tx
                .update(userSessions)
                .set({ revokedAt: new Date() })
                .where(eq(userSessions.jti, req.sessionJti));
            }
            await tx.insert(auditLogs).values({
              actor: actor.fullName,
              action: "auth_lockout",
              entityType: "user",
              entityId: actor.id,
              detailsJson: {
                source: "change_pin",
                username: actor.username,
                ip: req.ip,
                scope: failState.scope ?? "ip",
                failures: failState.failures,
                lockoutSeconds: failState.retryAfterSec,
              },
            });
          });
        }
        if (failState.locked) {
          reply.header("Retry-After", String(failState.retryAfterSec));
          return reply.status(429).send({
            error: `Account temporarily locked due to repeated failed PIN attempts. Retry in ${failState.retryAfterSec}s.`,
          });
        }
        return reply.status(401).send({ error: "Current PIN is incorrect." });
      }

      clearLoginFailures(actor.username, req.ip);
      const nextHash = await hashPin(parsed.data.newPin);
      const revokedCount = await db.transaction(async (tx) => {
        const now = new Date();
        await tx.update(users).set({ pinHash: nextHash }).where(eq(users.id, actor.id));
        const otherCond = req.sessionJti
          ? and(
              eq(userSessions.userId, actor.id),
              isNull(userSessions.revokedAt),
              ne(userSessions.jti, req.sessionJti)
            )
          : and(eq(userSessions.userId, actor.id), isNull(userSessions.revokedAt));
        const revoked = await tx
          .update(userSessions)
          .set({ revokedAt: now })
          .where(otherCond)
          .returning({ jti: userSessions.jti });

        const revokedMcpTokens = await tx
          .update(mcpOauthTokens)
          .set({ revokedAt: now })
          .where(and(eq(mcpOauthTokens.userId, actor.id), isNull(mcpOauthTokens.revokedAt)))
          .returning({ jti: mcpOauthTokens.jti });

        const expiredMcpCodes = await tx
          .update(mcpOauthCodes)
          .set({ expiresAt: now })
          .where(
            and(
              eq(mcpOauthCodes.userId, actor.id),
              isNull(mcpOauthCodes.consumedAt),
              gt(mcpOauthCodes.expiresAt, now)
            )
          )
          .returning({ codeHash: mcpOauthCodes.codeHash });

        await tx.insert(auditLogs).values({
          actor: actor.fullName,
          action: "pin_change",
          entityType: "user",
          entityId: actor.id,
          detailsJson: {
            username: actor.username,
            otherSessionsRevoked: revoked.length,
            mcpOauthTokensRevoked: revokedMcpTokens.length,
            mcpOauthCodesExpired: expiredMcpCodes.length,
          },
        });
        return revoked.length;
      });

      return { ok: true, otherSessionsRevoked: revokedCount };
    }
  );

  // In-lane Supervisor PIN Override (authorizes manager/owner action without logging out cashier)
  app.post(
    "/api/auth/verify-override",
    { preHandler: [requireRole(["owner", "manager", "cashier"]), loginLimiter] },
    async (req, reply) => {
      const parsed = VerifySupervisorOverrideSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.status(400).send({ error: parsed.error.flatten() });
      }
      const data = parsed.data;
      const cashier = req.authUser!;

      // Hard food-safety guard: recalled items can NEVER be overridden in-lane
      if (data.actionType === "recall_override") {
        await db.insert(auditLogs).values({
          actor: cashier.fullName,
          action: "recall_override_denied",
          entityType: "pos_override",
          entityId: data.registerCode,
          detailsJson: {
            cashier: cashier.fullName,
            requestedSupervisor: data.username.trim().toLowerCase(),
            reason: data.reason,
          },
        });
        return reply.status(403).send({
          error:
            "FOOD-SAFETY GUARD: Recalled products cannot be overridden in-lane. Clear the recall from Catalog after QA inspection.",
        });
      }

      const supUsername = data.username.trim().toLowerCase();
      const lockState = checkLoginLockout(supUsername, req.ip);
      if (lockState.locked) {
        reply.header("Retry-After", String(lockState.retryAfterSec));
        return reply.status(429).send({
          error: `Supervisor account temporarily locked due to repeated failed PIN attempts. Retry in ${lockState.retryAfterSec}s.`,
        });
      }

      const [found] = await db
        .select()
        .from(users)
        .where(and(eq(users.username, supUsername), eq(users.active, true)))
        .limit(1);

      // Eliminate 401 vs 403 PIN oracle: ineligible roles run constant-time dummy scrypt without checking PIN
      const isEligibleSupervisor = Boolean(
        found && (found.role === "owner" || found.role === "manager")
      );
      let pinValid = false;
      if (!isEligibleSupervisor || !found) {
        await runDummyPinWork(data.pin);
      } else {
        pinValid = await verifyPin(data.pin, found.pinHash);
      }

      if (!isEligibleSupervisor || !found || !pinValid) {
        const failState = recordFailedLogin(supUsername, req.ip);
        if (failState.newlyLocked) {
          await db.insert(auditLogs).values({
            actor: found?.fullName ?? supUsername,
            action: "auth_lockout",
            entityType: "user",
            entityId: found?.id ?? null,
            detailsJson: {
              source: "verify_override",
              username: supUsername,
              requestedBy: cashier.username,
              ip: req.ip,
              scope: failState.scope ?? "ip",
              failures: failState.failures,
              lockoutSeconds: failState.retryAfterSec,
            },
          });
        }
        if (failState.locked) {
          reply.header("Retry-After", String(failState.retryAfterSec));
          return reply.status(429).send({
            error: `Supervisor account temporarily locked. Retry in ${failState.retryAfterSec}s.`,
          });
        }
        return reply
          .status(401)
          .send({ error: "Invalid supervisor credentials or insufficient privileges." });
      }

      clearLoginFailures(supUsername, req.ip);
      const overrideId = generateUuidV7();
      const now = new Date();
      const expiresAt = new Date(now.getTime() + 5 * 60_000);

      await db.transaction(async (tx) => {
        await tx.insert(supervisorOverrides).values({
          id: overrideId,
          actionType: data.actionType,
          reason: data.reason,
          registerCode: data.registerCode,
          cashierUserId: cashier.id,
          supervisorUserId: found.id,
          supervisorName: found.fullName,
          supervisorRole: found.role,
          // no_sale_drawer takes effect immediately and cannot be replayed onto a later sale
          consumedAt: data.actionType === "no_sale_drawer" ? now : null,
          expiresAt,
        });

        await tx.insert(auditLogs).values({
          actor: found.fullName,
          action: data.actionType === "no_sale_drawer" ? "no_sale_drawer" : "supervisor_override",
          entityType: "pos_override",
          entityId: overrideId,
          detailsJson: {
            overrideId,
            actionType: data.actionType,
            reason: data.reason,
            registerCode: data.registerCode,
            cashierId: cashier.id,
            cashierName: cashier.fullName,
            cashierRole: cashier.role,
            supervisorId: found.id,
            supervisorName: found.fullName,
            supervisorRole: found.role,
            expiresAt: expiresAt.toISOString(),
            metadata: data.metadata ?? null,
          },
        });
      });

      return {
        approved: true,
        overrideId,
        supervisorId: found.id,
        supervisorName: found.fullName,
        supervisorRole: found.role as UserRole,
        actionType: data.actionType,
        approvedAt: now.toISOString(),
        expiresAt: expiresAt.toISOString(),
      };
    }
  );
}

