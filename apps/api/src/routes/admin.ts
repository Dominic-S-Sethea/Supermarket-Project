import type { FastifyInstance } from "fastify";
import {
  CreateUserSchema,
  PRIVILEGED_ROLES,
  UpdateStoreSettingsSchema,
  UpdateUserSchema,
  type UserRole,
  validateCredentialStrength,
} from "@supermarket/shared";
import { and, desc, eq, gt, ilike, inArray, isNotNull, isNull, lt, or, sql } from "drizzle-orm";
import { z } from "zod";
import { getPgErrorCode } from "../app.js";
import { env } from "../config/env.js";
import {
  aiBriefings,
  aiConversations,
  aiMessages,
  analyticsPipelineRuns,
  auditLogs,
  customers,
  db,
  mcpOauthCodes,
  mcpOauthTokens,
  parkedBaskets,
  paymentIntents,
  posShifts,
  storeSettings,
  supervisorOverrides,
  targetedCoupons,
  userSessions,
  users,
  uxTelemetryEvents,
} from "../db/index.js";
import { escapeLikePattern } from "../lib/helpers.js";
import { hashPin, requireAuth, requireRole } from "../plugins/auth.js";
import { createRateLimiter, unlockUserLogin } from "../plugins/security.js";
import { getOrCreateStoreSettings } from "../services/payments.js";
import { invalidatePosBootstrapCache } from "./pos.js";

const UuidSchema = z.string().uuid();

export async function adminRoutes(app: FastifyInstance) {
  const adminMutationLimiter = createRateLimiter({
    keyPrefix: "admin_mutations",
    windowMs: 60_000,
    max: env.isTest ? 200 : 30,
  });
  // =========================================================================
  // STAFF USER GOVERNANCE & SESSION REVOCATION (OWNER ONLY)
  // =========================================================================
  app.get(
    "/api/admin/users",
    { preHandler: [requireRole(["owner"])] },
    async () => {
      const now = new Date();
      const [userRows, sessRows] = await Promise.all([
        db
          .select({
            id: users.id,
            username: users.username,
            fullName: users.fullName,
            role: users.role,
            active: users.active,
            createdAt: users.createdAt,
          })
          .from(users)
          .orderBy(desc(users.active), users.role, users.username),
        db
          .select({
            userId: userSessions.userId,
            activeCount: sql<number>`count(*) FILTER (WHERE ${userSessions.revokedAt} IS NULL AND ${userSessions.expiresAt} > ${now})::int`,
            lastLoginAt: sql<string | null>`max(${userSessions.createdAt})::text`,
          })
          .from(userSessions)
          .groupBy(userSessions.userId),
      ]);

      const sessMap = new Map(
        sessRows.map((s) => [
          s.userId,
          { activeSessions: Number(s.activeCount ?? 0), lastLoginAt: s.lastLoginAt },
        ])
      );

      return {
        users: userRows.map((u) => {
          const st = sessMap.get(u.id) ?? { activeSessions: 0, lastLoginAt: null };
          return { ...u, ...st };
        }),
      };
    }
  );

  app.post(
    "/api/admin/users",
    { preHandler: [requireRole(["owner"]), adminMutationLimiter] },
    async (req, reply) => {
      const parsed = CreateUserSchema.safeParse(req.body);
      if (!parsed.success) return reply.status(400).send({ error: parsed.error.flatten() });

      const username = parsed.data.username.trim().toLowerCase();
      const pinHash = await hashPin(parsed.data.pin);

      try {
        const actor = req.authUser!;
        const created = await db.transaction(async (tx) => {
          const [row] = await tx
            .insert(users)
            .values({
              username,
              fullName: parsed.data.fullName.trim(),
              role: parsed.data.role,
              pinHash,
              active: true,
            })
            .returning({
              id: users.id,
              username: users.username,
              fullName: users.fullName,
              role: users.role,
              active: users.active,
              createdAt: users.createdAt,
            });

          await tx.insert(auditLogs).values({
            actor: actor.fullName,
            actorUserId: actor.id,
            action: "user_create",
            entityType: "user",
            entityId: row.id,
            detailsJson: { username: row.username, role: row.role },
          });
          return row;
        });

        return reply.status(201).send({ user: created });
      } catch (err) {
        if (getPgErrorCode(err) === "23505") {
          return reply.status(409).send({ error: `Username "${username}" already exists.` });
        }
        throw err;
      }
    }
  );

  app.patch(
    "/api/admin/users/:id",
    { preHandler: [requireRole(["owner"]), adminMutationLimiter] },
    async (req, reply) => {
      const { id } = req.params as { id: string };
      if (!UuidSchema.safeParse(id).success) {
        return reply.status(400).send({ error: "Invalid user ID format." });
      }
      const parsed = UpdateUserSchema.safeParse(req.body);
      if (!parsed.success) return reply.status(400).send({ error: parsed.error.flatten() });

      const data = parsed.data;
      if (
        data.fullName === undefined &&
        data.role === undefined &&
        data.active === undefined &&
        data.pin === undefined
      ) {
        return reply.status(400).send({ error: "Provide at least one field to update." });
      }

      const pinHash = data.pin !== undefined ? await hashPin(data.pin) : undefined;
      const actor = req.authUser!;

      const txResult = await db.transaction(async (tx) => {
        const [lockedTarget] = await tx
          .select()
          .from(users)
          .where(eq(users.id, id))
          .for("update");
        if (!lockedTarget) return { status: 404 as const, error: "Staff user not found." };

        const currentRole = lockedTarget.role as UserRole;
        const nextRole = (data.role ?? lockedTarget.role) as UserRole;
        const promotingToPrivileged =
          !PRIVILEGED_ROLES.has(currentRole) && PRIVILEGED_ROLES.has(nextRole);
        if (promotingToPrivileged && data.pin === undefined) {
          return {
            status: 400 as const,
            error: `Promoting a user to privileged role "${nextRole}" requires setting a new credential of at least 8 characters.`,
          };
        }
        if (data.pin !== undefined) {
          const credErr = validateCredentialStrength(data.pin, nextRole);
          if (credErr) return { status: 400 as const, error: credErr };
        }

        const patch: Partial<typeof users.$inferInsert> = {};
        if (data.fullName !== undefined) patch.fullName = data.fullName.trim();
        if (data.role !== undefined) patch.role = data.role;
        if (data.active !== undefined) patch.active = data.active;
        if (pinHash !== undefined) patch.pinHash = pinHash;

        const roleChanged = data.role !== undefined && data.role !== lockedTarget.role;
        const shouldRevokeSessions = data.active === false || data.pin !== undefined || roleChanged;

        // Lock active owner rows inside the transaction to prevent concurrent last-owner lockout TOCTOU
        const demotingOrDisablingOwner =
          lockedTarget.role === "owner" &&
          lockedTarget.active &&
          (data.active === false || (data.role !== undefined && data.role !== "owner"));
        if (demotingOrDisablingOwner) {
          const activeOwners = await tx
            .select({ id: users.id })
            .from(users)
            .where(and(eq(users.role, "owner"), eq(users.active, true)))
            .for("update");
          if (activeOwners.length <= 1) {
            return {
              status: 409 as const,
              error: "Cannot deactivate or demote the last active owner account.",
            };
          }
        }

        const [row] = await tx
          .update(users)
          .set(patch)
          .where(eq(users.id, id))
          .returning({
            id: users.id,
            username: users.username,
            fullName: users.fullName,
            role: users.role,
            active: users.active,
            createdAt: users.createdAt,
          });

        let revokedCount = 0;
        let revokedMcpTokensCount = 0;
        let expiredMcpCodesCount = 0;
        if (shouldRevokeSessions) {
          const now = new Date();
          const revoked = await tx
            .update(userSessions)
            .set({ revokedAt: now })
            .where(and(eq(userSessions.userId, id), isNull(userSessions.revokedAt)))
            .returning({ jti: userSessions.jti });
          revokedCount = revoked.length;

          const revokedMcpTokens = await tx
            .update(mcpOauthTokens)
            .set({ revokedAt: now })
            .where(and(eq(mcpOauthTokens.userId, id), isNull(mcpOauthTokens.revokedAt)))
            .returning({ jti: mcpOauthTokens.jti });
          revokedMcpTokensCount = revokedMcpTokens.length;

          const expiredMcpCodes = await tx
            .update(mcpOauthCodes)
            .set({ expiresAt: now })
            .where(
              and(
                eq(mcpOauthCodes.userId, id),
                isNull(mcpOauthCodes.consumedAt),
                gt(mcpOauthCodes.expiresAt, now)
              )
            )
            .returning({ codeHash: mcpOauthCodes.codeHash });
          expiredMcpCodesCount = expiredMcpCodes.length;
        }

        await tx.insert(auditLogs).values({
          actor: actor.fullName,
          actorUserId: actor.id,
          action: data.pin !== undefined ? "user_pin_reset" : "user_update",
          entityType: "user",
          entityId: id,
          detailsJson: {
            username: row.username,
            role: row.role,
            active: row.active,
            pinReset: data.pin !== undefined,
            roleChanged,
            sessionsRevoked: revokedCount,
            mcpOauthTokensRevoked: revokedMcpTokensCount,
            mcpOauthCodesExpired: expiredMcpCodesCount,
          },
        });

        return { status: 200 as const, user: row, sessionsRevoked: revokedCount };
      });

      if (txResult.status !== 200) {
        return reply.status(txResult.status).send({ error: txResult.error });
      }
      return { user: txResult.user, sessionsRevoked: txResult.sessionsRevoked };
    }
  );

  app.post(
    "/api/admin/users/:id/revoke-sessions",
    { preHandler: [requireRole(["owner"]), adminMutationLimiter] },
    async (req, reply) => {
      const { id } = req.params as { id: string };
      if (!UuidSchema.safeParse(id).success) {
        return reply.status(400).send({ error: "Invalid user ID format." });
      }
      const actor = req.authUser!;
      const txRes = await db.transaction(async (tx) => {
        const [target] = await tx
          .select({ id: users.id, username: users.username })
          .from(users)
          .where(eq(users.id, id))
          .limit(1);
        if (!target) return null;

        const now = new Date();
        const revoked = await tx
          .update(userSessions)
          .set({ revokedAt: now })
          .where(
            and(
              eq(userSessions.userId, id),
              isNull(userSessions.revokedAt),
              gt(userSessions.expiresAt, now)
            )
          )
          .returning({ jti: userSessions.jti });

        const revokedMcpTokens = await tx
          .update(mcpOauthTokens)
          .set({ revokedAt: now })
          .where(and(eq(mcpOauthTokens.userId, id), isNull(mcpOauthTokens.revokedAt)))
          .returning({ jti: mcpOauthTokens.jti });

        const expiredMcpCodes = await tx
          .update(mcpOauthCodes)
          .set({ expiresAt: now })
          .where(
            and(
              eq(mcpOauthCodes.userId, id),
              isNull(mcpOauthCodes.consumedAt),
              gt(mcpOauthCodes.expiresAt, now)
            )
          )
          .returning({ codeHash: mcpOauthCodes.codeHash });

        await tx.insert(auditLogs).values({
          actor: actor.fullName,
          actorUserId: actor.id,
          action: "user_sessions_revoke",
          entityType: "user",
          entityId: id,
          detailsJson: {
            username: target.username,
            sessionsRevoked: revoked.length,
            mcpOauthTokensRevoked: revokedMcpTokens.length,
            mcpOauthCodesExpired: expiredMcpCodes.length,
          },
        });
        return {
          userId: id,
          sessionsRevoked: revoked.length,
          mcpOauthTokensRevoked: revokedMcpTokens.length,
          mcpOauthCodesExpired: expiredMcpCodes.length,
        };
      });
      if (!txRes) return reply.status(404).send({ error: "Staff user not found." });

      return txRes;
    }
  );

  app.post(
    "/api/admin/users/:id/unlock",
    { preHandler: [requireRole(["owner", "manager"]), adminMutationLimiter] },
    async (req, reply) => {
      const { id } = req.params as { id: string };
      if (!UuidSchema.safeParse(id).success) {
        return reply.status(400).send({ error: "Invalid user ID format." });
      }
      const actor = req.authUser!;
      const unlocked = await db.transaction(async (tx) => {
        const [target] = await tx
          .select({ id: users.id, username: users.username, fullName: users.fullName })
          .from(users)
          .where(eq(users.id, id))
          .limit(1);
        if (!target) return null;

        await tx.insert(auditLogs).values({
          actor: actor.fullName,
          actorUserId: actor.id,
          action: "auth_unlock",
          entityType: "user",
          entityId: target.id,
          detailsJson: { username: target.username },
        });
        return target;
      });
      if (!unlocked) return reply.status(404).send({ error: "Staff user not found." });

      unlockUserLogin(unlocked.username);
      return { ok: true, userId: unlocked.id, username: unlocked.username };
    }
  );

  // =========================================================================
  // IMMUTABLE AUDIT LOG EXPLORER
  // =========================================================================
  let auditFacetsCache: { actions: string[]; entityTypes: string[]; cachedAt: number } | null = null;
  const AUDIT_FACETS_TTL_MS = 60_000;

  app.get(
    "/api/admin/audit-logs",
    { preHandler: [requireRole(["owner", "manager", "accountant"])] },
    async (req) => {
      const q = req.query as {
        actor?: string;
        action?: string;
        entityType?: string;
        search?: string;
        page?: string;
        pageSize?: string;
      };
      const rawPage = Number(q.page);
      const rawSize = Number(q.pageSize);
      const page = Number.isFinite(rawPage) ? Math.max(1, Math.trunc(rawPage)) : 1;
      const pageSize = Number.isFinite(rawSize)
        ? Math.min(100, Math.max(10, Math.trunc(rawSize)))
        : 30;
      const offset = (page - 1) * pageSize;

      const conditions = [];
      if (q.actor?.trim()) {
        conditions.push(ilike(auditLogs.actor, `%${escapeLikePattern(q.actor.trim().slice(0, 120))}%`));
      }
      if (q.action?.trim() && q.action !== "all") conditions.push(eq(auditLogs.action, q.action.trim().slice(0, 80)));
      if (q.entityType?.trim() && q.entityType !== "all") {
        conditions.push(eq(auditLogs.entityType, q.entityType.trim().slice(0, 80)));
      }
      const cleanSearch = q.search?.trim().slice(0, 120) ?? "";
      if (cleanSearch) {
        const pat = `%${escapeLikePattern(cleanSearch)}%`;
        conditions.push(
          or(
            ilike(auditLogs.actor, pat),
            ilike(auditLogs.action, pat),
            ilike(auditLogs.entityType, pat),
            sql`${auditLogs.detailsJson}::text ILIKE ${pat}`
          )
        );
      }

      const facetsFresh =
        auditFacetsCache !== null && Date.now() - auditFacetsCache.cachedAt < AUDIT_FACETS_TTL_MS;

      const whereClause = conditions.length > 0 ? and(...conditions) : undefined;
      const [rows, countRes, facetActions, facetEntities] = await Promise.all([
        db
          .select()
          .from(auditLogs)
          .where(whereClause)
          .orderBy(desc(auditLogs.createdAt))
          .limit(pageSize)
          .offset(offset),
        db
          .select({ total: sql<number>`count(*)::int` })
          .from(auditLogs)
          .where(whereClause),
        facetsFresh
          ? Promise.resolve(null)
          : db.selectDistinct({ action: auditLogs.action }).from(auditLogs).orderBy(auditLogs.action),
        facetsFresh
          ? Promise.resolve(null)
          : db
              .selectDistinct({ entityType: auditLogs.entityType })
              .from(auditLogs)
              .orderBy(auditLogs.entityType),
      ]);

      const facets = facetsFresh && auditFacetsCache
        ? { actions: auditFacetsCache.actions, entityTypes: auditFacetsCache.entityTypes }
        : {
            actions: (facetActions ?? []).map((a) => a.action),
            entityTypes: (facetEntities ?? []).map((e) => e.entityType),
          };
      if (!facetsFresh) {
        auditFacetsCache = { ...facets, cachedAt: Date.now() };
      }

      return {
        page,
        pageSize,
        total: Number(countRes[0]?.total ?? 0),
        facets,
        logs: rows,
      };
    }
  );

  // =========================================================================
  // Z-REPORT SHIFT RECONCILIATION SUMMARY
  // =========================================================================
  app.get(
    "/api/pos/shifts/summary",
    { preHandler: [requireRole(["owner", "manager", "accountant"])] },
    async () => {
      const shifts = await db
        .select()
        .from(posShifts)
        .orderBy(desc(posShifts.openedAt))
        .limit(50);

      const closed = shifts.filter((s) => s.closedAt !== null);
      const totalVarianceCents = closed.reduce((sum, s) => sum + (s.varianceCents ?? 0), 0);
      const flaggedShifts = closed.filter((s) => Math.abs(s.varianceCents ?? 0) >= 500).length;

      const byCashierMap = new Map<
        string,
        { cashierName: string; closedShifts: number; netVarianceCents: number; maxAbsVarianceCents: number }
      >();
      for (const s of closed) {
        const cur = byCashierMap.get(s.cashierName) ?? {
          cashierName: s.cashierName,
          closedShifts: 0,
          netVarianceCents: 0,
          maxAbsVarianceCents: 0,
        };
        const v = s.varianceCents ?? 0;
        cur.closedShifts += 1;
        cur.netVarianceCents += v;
        cur.maxAbsVarianceCents = Math.max(cur.maxAbsVarianceCents, Math.abs(v));
        byCashierMap.set(s.cashierName, cur);
      }

      return {
        summary: {
          totalShifts: shifts.length,
          openShifts: shifts.length - closed.length,
          closedShifts: closed.length,
          flaggedShifts,
          netVarianceCents: totalVarianceCents,
        },
        byCashier: Array.from(byCashierMap.values()).sort(
          (a, b) => b.maxAbsVarianceCents - a.maxAbsVarianceCents
        ),
        shifts,
      };
    }
  );

  // =========================================================================
  // ML PIPELINE RUN TELEMETRY & 12-CHECK DATA-QUALITY CONTRACTS
  // =========================================================================
  app.get(
    "/api/admin/pipeline-runs",
    { preHandler: [requireRole(["owner", "manager", "accountant"])] },
    async () => {
      const runs = await db
        .select()
        .from(analyticsPipelineRuns)
        .orderBy(desc(analyticsPipelineRuns.finishedAt))
        .limit(20);

      const latest = runs[0] ?? null;
      return {
        latest,
        runs,
      };
    }
  );

  // =========================================================================
  // FLAGSHIP STORE SETTINGS (MULTI-CURRENCY, DUAL-CASH FX & SE ASIA QR RAILS)
  // =========================================================================
  app.get("/api/store-settings", { preHandler: [requireAuth] }, async () => {
    const settings = await getOrCreateStoreSettings();
    return { settings };
  });

  app.patch(
    "/api/store-settings",
    { preHandler: [requireRole(["owner", "manager"]), adminMutationLimiter] },
    async (req, reply) => {
      const parsed = UpdateStoreSettingsSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.status(400).send({ error: parsed.error.flatten() });
      }
      const updates = parsed.data;
      if (Object.keys(updates).length === 0) {
        return reply.status(400).send({ error: "Provide at least one setting field to update." });
      }

      const existing = await getOrCreateStoreSettings();
      const ownerOnlySettlementFields = new Set([
        "taxId",
        "primaryCurrency",
        "secondaryCurrency",
        "secondaryFxRate",
        "secondaryRoundingStep",
        "railFxRatesJson",
        "defaultQrRail",
        "storeTimezone",
        "paymentProvider",
        "khqrAccountId",
        "khqrMerchantId",
        "khqrAcquiringBank",
        "khqrCity",
        "promptpayProxy",
        "paynowUen",
        "fiscalProvider",
      ]);
      const updatedKeys = Object.keys(updates) as (keyof typeof updates)[];
      if (
        req.authUser!.role !== "owner" &&
        updatedKeys.some((k) => ownerOnlySettlementFields.has(String(k)))
      ) {
        return reply.status(403).send({
          error:
            "Only the Store Owner can modify payment settlement accounts, currency/FX rates, timezone, tax ID, or fiscal providers.",
        });
      }

      const changes: Record<string, { before: unknown; after: unknown }> = {};
      for (const k of updatedKeys) {
        changes[String(k)] = {
          before: (existing as Record<string, unknown>)[String(k)] ?? null,
          after: updates[k] ?? null,
        };
      }

      const updated = await db.transaction(async (tx) => {
        const [row] = await tx
          .update(storeSettings)
          .set({
            ...updates,
            updatedAt: new Date(),
          })
          .where(eq(storeSettings.id, existing.id))
          .returning();

        await tx.insert(auditLogs).values({
          actor: req.authUser!.fullName,
          action: "store_settings_update",
          entityType: "store_settings",
          entityId: row.id,
          detailsJson: { updatedFields: updatedKeys, changes },
        });
        return row;
      });

      invalidatePosBootstrapCache();

      return { settings: updated };
    }
  );

  // =========================================================================
  // PRIVACY & DATA GOVERNANCE (OWNER-ONLY ERASURE & RETENTION PURGE)
  // =========================================================================
  app.post(
    "/api/admin/customers/:id/anonymize",
    { preHandler: [requireRole(["owner"]), adminMutationLimiter] },
    async (req, reply) => {
      const { id } = req.params as { id: string };
      if (!UuidSchema.safeParse(id).success) {
        return reply.status(400).send({ error: "Invalid customer ID format." });
      }
      const bodySchema = z.object({ reason: z.string().trim().max(300).optional() });
      const parsedBody = bodySchema.safeParse(req.body ?? {});
      if (!parsedBody.success) {
        return reply.status(400).send({ error: parsedBody.error.flatten() });
      }

      const outcome = await db.transaction(async (tx) => {
        const [existing] = await tx
          .select({ id: customers.id })
          .from(customers)
          .where(eq(customers.id, id))
          .for("update");
        if (!existing) return null;

        const [updated] = await tx
          .update(customers)
          .set({
            fullName: "Anonymized Customer",
            phone: `ANON-${id}`,
            email: null,
            pointsBalance: 0,
          })
          .where(eq(customers.id, id))
          .returning({
            id: customers.id,
            fullName: customers.fullName,
            phone: customers.phone,
            email: customers.email,
            pointsBalance: customers.pointsBalance,
            rfmSegment: customers.rfmSegment,
          });

        // Scrub PII from parked baskets, unlink/expire unredeemed targeted coupons, and redact historical customer_enroll audit PII (SEC-03)
        await tx
          .update(parkedBaskets)
          .set({ customerLabel: null, note: null, customerId: null })
          .where(eq(parkedBaskets.customerId, id));

        await tx
          .update(targetedCoupons)
          .set({ customerId: null, validFrom: new Date(0), validUntil: new Date(0) })
          .where(and(eq(targetedCoupons.customerId, id), isNull(targetedCoupons.redeemedSaleId)));

        await tx
          .update(auditLogs)
          .set({
            detailsJson: sql`COALESCE(${auditLogs.detailsJson}, '{}'::jsonb) - 'phone' - 'fullName' - 'email' || jsonb_build_object('piiScrubbed', true)`,
          })
          .where(and(eq(auditLogs.entityType, "customer"), eq(auditLogs.entityId, id)));

        await tx.insert(auditLogs).values({
          actor: req.authUser!.fullName,
          actorUserId: req.authUser!.id,
          action: "customer_anonymize",
          entityType: "customer",
          entityId: id,
          detailsJson: {
            reason: parsedBody.data.reason || "Customer privacy anonymization request",
          },
        });
        return updated;
      });

      if (!outcome) return reply.status(404).send({ error: "Customer not found." });
      return { customer: outcome };
    }
  );

  app.post(
    "/api/admin/retention/purge",
    { preHandler: [requireRole(["owner"]), adminMutationLimiter] },
    async (req, reply) => {
      const schema = z.object({
        sessionRetentionDays: z.coerce.number().int().min(1).max(365).default(30),
        aiMessageRetentionDays: z.coerce.number().int().min(7).max(730).default(90),
        telemetryRetentionDays: z.coerce.number().int().min(7).max(365).default(90),
      });
      const parsed = schema.safeParse(req.body ?? {});
      if (!parsed.success) {
        return reply.status(400).send({ error: parsed.error.flatten() });
      }

      const { sessionRetentionDays, aiMessageRetentionDays, telemetryRetentionDays } = parsed.data;
      const now = new Date();
      const sessionCutoff = new Date(now.getTime() - sessionRetentionDays * 86400_000);
      const aiMsgCutoff = new Date(now.getTime() - aiMessageRetentionDays * 86400_000);
      const telemetryCutoff = new Date(now.getTime() - telemetryRetentionDays * 86400_000);

      const result = await db.transaction(async (tx) => {
        const deletedSess = await tx
          .delete(userSessions)
          .where(
            and(
              lt(userSessions.createdAt, sessionCutoff),
              or(lt(userSessions.expiresAt, now), isNotNull(userSessions.revokedAt))
            )
          )
          .returning({ jti: userSessions.jti });

        const deletedMcpOauthTokens = await tx
          .delete(mcpOauthTokens)
          .where(
            and(
              lt(mcpOauthTokens.createdAt, sessionCutoff),
              or(lt(mcpOauthTokens.expiresAt, now), isNotNull(mcpOauthTokens.revokedAt))
            )
          )
          .returning({ jti: mcpOauthTokens.jti });

        const deletedMcpOauthCodes = await tx
          .delete(mcpOauthCodes)
          .where(
            and(
              lt(mcpOauthCodes.createdAt, sessionCutoff),
              or(lt(mcpOauthCodes.expiresAt, now), isNotNull(mcpOauthCodes.consumedAt))
            )
          )
          .returning({ codeHash: mcpOauthCodes.codeHash });

        const deletedMsgs = await tx
          .delete(aiMessages)
          .where(
            and(
              lt(aiMessages.createdAt, aiMsgCutoff),
              sql`NOT EXISTS (SELECT 1 FROM ai_proposed_actions a WHERE a.message_id = ${aiMessages.id})`
            )
          )
          .returning({ id: aiMessages.id });

        const deletedConvs = await tx
          .delete(aiConversations)
          .where(
            and(
              lt(aiConversations.updatedAt, aiMsgCutoff),
              sql`NOT EXISTS (SELECT 1 FROM ai_messages m WHERE m.conversation_id = ${aiConversations.id})`,
              sql`NOT EXISTS (SELECT 1 FROM ai_proposed_actions a WHERE a.conversation_id = ${aiConversations.id})`
            )
          )
          .returning({ id: aiConversations.id });

        const deletedBriefings = await tx
          .delete(aiBriefings)
          .where(lt(aiBriefings.generatedAt, aiMsgCutoff))
          .returning({ id: aiBriefings.id });

        const deletedOverrides = await tx
          .delete(supervisorOverrides)
          .where(
            and(
              lt(supervisorOverrides.expiresAt, sessionCutoff),
              isNull(supervisorOverrides.consumedBySaleId)
            )
          )
          .returning({ id: supervisorOverrides.id });

        const deletedIntents = await tx
          .delete(paymentIntents)
          .where(
            and(
              lt(paymentIntents.createdAt, sessionCutoff),
              isNull(paymentIntents.saleId),
              inArray(paymentIntents.status, ["expired", "cancelled", "failed"])
            )
          )
          .returning({ id: paymentIntents.id });

        const deletedParked = await tx
          .delete(parkedBaskets)
          .where(
            and(
              lt(parkedBaskets.parkedAt, sessionCutoff),
              inArray(parkedBaskets.status, ["recalled", "cancelled"])
            )
          )
          .returning({ id: parkedBaskets.id });

        const deletedTelemetry = await tx
          .delete(uxTelemetryEvents)
          .where(lt(uxTelemetryEvents.occurredAt, telemetryCutoff))
          .returning({ id: uxTelemetryEvents.id });

        await tx.insert(auditLogs).values({
          actor: req.authUser!.fullName,
          actorUserId: req.authUser!.id,
          action: "retention_purge",
          entityType: "system",
          entityId: "retention",
          detailsJson: {
            sessionRetentionDays,
            aiMessageRetentionDays,
            telemetryRetentionDays,
            deletedSessions: deletedSess.length,
            deletedMcpOauthTokens: deletedMcpOauthTokens.length,
            deletedMcpOauthCodes: deletedMcpOauthCodes.length,
            deletedAiMessages: deletedMsgs.length,
            deletedAiConversations: deletedConvs.length,
            deletedAiBriefings: deletedBriefings.length,
            deletedSupervisorOverrides: deletedOverrides.length,
            deletedPaymentIntents: deletedIntents.length,
            deletedParkedBaskets: deletedParked.length,
            deletedTelemetryEvents: deletedTelemetry.length,
          },
        });

        return {
          deletedSessions: deletedSess.length,
          deletedMcpOauthTokens: deletedMcpOauthTokens.length,
          deletedMcpOauthCodes: deletedMcpOauthCodes.length,
          deletedAiMessages: deletedMsgs.length,
          deletedAiConversations: deletedConvs.length,
          deletedAiBriefings: deletedBriefings.length,
          deletedSupervisorOverrides: deletedOverrides.length,
          deletedPaymentIntents: deletedIntents.length,
          deletedParkedBaskets: deletedParked.length,
          deletedTelemetryEvents: deletedTelemetry.length,
        };
      });

      return result;
    }
  );
}

