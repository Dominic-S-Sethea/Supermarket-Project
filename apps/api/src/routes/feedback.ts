import {
  CreateFeedbackSchema,
  type FeedbackCategory,
  FeedbackCategorySchema,
  type FeedbackItemDto,
  type FeedbackPriority,
  type FeedbackStatus,
  FeedbackStatusSchema,
  type FeedbackSummaryDto,
  UpdateFeedbackSchema,
  type UserRole,
} from "@supermarket/shared";
import { and, desc, eq, ilike, or, sql, type SQL } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { env } from "../config/env.js";
import { auditLogs, db, userFeedback, users } from "../db/index.js";
import { escapeLikePattern } from "../lib/helpers.js";
import { requireAuth, requireRole } from "../plugins/auth.js";
import { createRateLimiter } from "../plugins/security.js";

const UuidSchema = z.string().uuid();

const MAX_TITLE_LENGTH = 90;
const MAX_SUMMARY_LENGTH = 180;
const MAX_CLIENT_META_BYTES = 2_048;
const MAX_CLIENT_META_KEYS = 25;
const SECRET_KEY_RE = /(?:api[_-]?key|token|secret|password|pin|auth|cookie|credential)/i;
const SECRET_VAL_RE = /(?:AIza[0-9A-Za-z_-]{10,}|Bearer\s+[A-Za-z0-9._~+/=-]{8,})/i;

function stripControlCharsKeepNewlines(raw: string): string {
  let out = "";
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i]!;
    if (ch === "\r") {
      if (raw[i + 1] !== "\n") out += "\n";
      continue;
    }
    const code = raw.charCodeAt(i);
    const disallowed =
      (code >= 0 && code <= 8) ||
      code === 11 ||
      code === 12 ||
      (code >= 14 && code <= 31) ||
      code === 127;
    if (!disallowed) out += ch;
  }
  return out;
}

function sanitizeSingleLine(raw: string, maxLength: number): string {
  let out = "";
  for (let i = 0; i < raw.length; i++) {
    const code = raw.charCodeAt(i);
    out += code <= 31 || code === 127 ? " " : raw[i]!;
  }
  const cleaned = out.replace(/\s+/g, " ").trim();
  return cleaned.length <= maxLength ? cleaned : cleaned.slice(0, maxLength).trimEnd();
}

function deriveTitle(prompt: string, explicitTitle?: string | null): string {
  if (typeof explicitTitle === "string") {
    const clean = sanitizeSingleLine(explicitTitle, MAX_TITLE_LENGTH);
    if (clean.length > 0) return clean;
  }
  const firstLine =
    prompt
      .split("\n")
      .map((line) => sanitizeSingleLine(line, MAX_TITLE_LENGTH + 32))
      .find((line) => line.length > 0) ?? sanitizeSingleLine(prompt, MAX_TITLE_LENGTH + 32);

  if (!firstLine) return "Feedback item";
  if (firstLine.length <= MAX_TITLE_LENGTH) return firstLine;
  return `${firstLine.slice(0, MAX_TITLE_LENGTH - 3).trimEnd()}...`;
}

function derivePromptSummary(prompt: string): string {
  const single = sanitizeSingleLine(prompt, MAX_SUMMARY_LENGTH + 32);
  if (single.length <= MAX_SUMMARY_LENGTH) return single;
  return `${single.slice(0, MAX_SUMMARY_LENGTH - 3).trimEnd()}...`;
}

function sanitizeClientMeta(
  raw: Record<string, unknown> | null | undefined
): { ok: true; value: Record<string, unknown> | null } | { ok: false; error: string } {
  if (raw === undefined || raw === null) return { ok: true, value: null };
  let serialized = "";
  try {
    serialized = JSON.stringify(raw);
  } catch {
    return { ok: false, error: "client_meta must be serializable JSON." };
  }
  if (Buffer.byteLength(serialized, "utf8") > MAX_CLIENT_META_BYTES) {
    return { ok: false, error: "client_meta exceeds 2 KiB limit." };
  }

  const sanitized: Record<string, unknown> = {};
  let count = 0;
  for (const rawKey of Object.getOwnPropertyNames(raw)) {
    if (count >= MAX_CLIENT_META_KEYS) break;
    if (rawKey === "__proto__" || rawKey === "constructor" || rawKey === "prototype") continue;
    const key = sanitizeSingleLine(rawKey, 64);
    if (!key) continue;

    const rawVal = raw[rawKey];
    if (SECRET_KEY_RE.test(key)) {
      sanitized[key] = "[REDACTED]";
      count += 1;
      continue;
    }
    if (typeof rawVal === "string") {
      sanitized[key] = SECRET_VAL_RE.test(rawVal)
        ? "[REDACTED]"
        : sanitizeSingleLine(rawVal, 256);
      count += 1;
    } else if (typeof rawVal === "number" && Number.isFinite(rawVal)) {
      sanitized[key] = rawVal;
      count += 1;
    } else if (typeof rawVal === "boolean" || rawVal === null) {
      sanitized[key] = rawVal;
      count += 1;
    }
  }
  return { ok: true, value: Object.keys(sanitized).length > 0 ? sanitized : null };
}

function toFeedbackDto(
  row: typeof userFeedback.$inferSelect,
  username?: string | null
): FeedbackItemDto {
  const createdIso =
    row.createdAt instanceof Date ? row.createdAt.toISOString() : String(row.createdAt);
  const updatedIso =
    row.updatedAt instanceof Date ? row.updatedAt.toISOString() : String(row.updatedAt);

  return {
    id: row.id,
    opinion_id: row.id,
    user_id: row.userId,
    author_id: row.userId,
    author_name: row.authorName,
    author_username: username ?? row.authorName,
    author_display_name: row.authorName,
    author_role: row.authorRole as UserRole,
    title: row.title,
    prompt: row.prompt,
    full_prompt: row.prompt,
    prompt_summary: derivePromptSummary(row.prompt),
    category: row.category as FeedbackCategory,
    priority: row.priority as FeedbackPriority,
    status: row.status as FeedbackStatus,
    source_view: row.sourceView ?? null,
    source_route: row.sourceView ?? null,
    department_scope: row.departmentScope ?? null,
    viewport: row.viewport ?? null,
    triage_note: row.triageNote ?? null,
    triaged_by_user_id: row.triagedByUserId ?? null,
    reviewed_by: row.triagedByUserId ?? null,
    client_meta: row.clientMetaJson ?? null,
    client_meta_json: row.clientMetaJson ?? null,
    created_at: createdIso,
    updated_at: updatedIso,
  };
}

function canTriageAll(role: UserRole): boolean {
  return role === "owner" || role === "manager";
}

export async function feedbackRoutes(app: FastifyInstance) {
  const feedbackMutationLimiter = createRateLimiter({
    keyPrefix: "feedback_mutation",
    windowMs: 60_000,
    max: env.isTest ? 300 : 60,
  });

  app.get("/api/v1/feedback", { preHandler: [requireAuth] }, async (req, reply) => {
    const q = req.query as {
      status?: string;
      category?: string;
      q?: string;
      mine?: string;
      limit?: string;
    };

    let statusFilter: FeedbackStatus | undefined;
    if (q.status !== undefined && q.status.trim() !== "") {
      const parsedStatus = FeedbackStatusSchema.safeParse(q.status.trim());
      if (!parsedStatus.success) {
        return reply.status(400).send({ error: "Invalid feedback status filter." });
      }
      statusFilter = parsedStatus.data;
    }

    let categoryFilter: FeedbackCategory | undefined;
    if (q.category !== undefined && q.category.trim() !== "") {
      const parsedCat = FeedbackCategorySchema.safeParse(q.category.trim());
      if (!parsedCat.success) {
        return reply.status(400).send({ error: "Invalid feedback category filter." });
      }
      categoryFilter = parsedCat.data;
    }

    let mine = false;
    if (q.mine !== undefined && q.mine.trim() !== "") {
      const norm = q.mine.trim().toLowerCase();
      if (norm === "true" || norm === "1") mine = true;
      else if (norm !== "false" && norm !== "0") {
        return reply.status(400).send({ error: "mine must be true or false." });
      }
    }

    let limit = 200;
    if (q.limit !== undefined && q.limit.trim() !== "") {
      if (!/^\d+$/.test(q.limit.trim())) {
        return reply.status(400).send({ error: "limit must be a positive integer." });
      }
      const n = Number(q.limit.trim());
      if (n < 1) return reply.status(400).send({ error: "limit must be >= 1." });
      limit = Math.min(500, n);
    }

    const baseConds: SQL[] = [];
    if (!canTriageAll(req.authUser!.role) || mine) {
      baseConds.push(eq(userFeedback.userId, req.authUser!.id));
    }
    if (categoryFilter) {
      baseConds.push(eq(userFeedback.category, categoryFilter));
    }

    const search = (q.q ?? "").trim().slice(0, 200);
    if (search.length > 0) {
      const pat = `%${escapeLikePattern(search)}%`;
      baseConds.push(
        or(
          ilike(userFeedback.title, pat),
          ilike(userFeedback.prompt, pat),
          ilike(userFeedback.authorName, pat),
          ilike(sql`coalesce(${userFeedback.sourceView}, '')`, pat),
          ilike(sql`coalesce(${userFeedback.departmentScope}, '')`, pat)
        )!
      );
    }

    const baseWhere = baseConds.length > 0 ? and(...baseConds) : undefined;
    const listConds = statusFilter ? [...baseConds, eq(userFeedback.status, statusFilter)] : baseConds;
    const listWhere = listConds.length > 0 ? and(...listConds) : undefined;

    const [rows, countRows] = await Promise.all([
      db
        .select({
          feedback: userFeedback,
          username: users.username,
        })
        .from(userFeedback)
        .leftJoin(users, eq(userFeedback.userId, users.id))
        .where(listWhere)
        .orderBy(desc(userFeedback.createdAt), desc(userFeedback.id))
        .limit(limit),
      db
        .select({
          status: userFeedback.status,
          cnt: sql<number>`count(*)::int`,
        })
        .from(userFeedback)
        .where(baseWhere)
        .groupBy(userFeedback.status),
    ]);

    const countsByStatus = new Map(countRows.map((r) => [r.status, Number(r.cnt ?? 0)]));
    let total = 0;
    for (const c of countsByStatus.values()) total += c;

    const summary: FeedbackSummaryDto = {
      total,
      open: countsByStatus.get("open") ?? 0,
      triaged: countsByStatus.get("triaged") ?? 0,
      in_progress: countsByStatus.get("in_progress") ?? 0,
      resolved: countsByStatus.get("resolved") ?? 0,
      dismissed: countsByStatus.get("dismissed") ?? 0,
      archived: countsByStatus.get("archived") ?? 0,
      new: (countsByStatus.get("open") ?? 0) + (countsByStatus.get("new") ?? 0),
      reviewed: (countsByStatus.get("triaged") ?? 0) + (countsByStatus.get("reviewed") ?? 0),
      promoted: 0,
    };

    const items = rows.map((r) => toFeedbackDto(r.feedback, r.username));
    return {
      opinions: items,
      items,
      summary,
      counts: summary,
    };
  });

  app.get("/api/v1/feedback/:id", { preHandler: [requireAuth] }, async (req, reply) => {
    const { id } = req.params as { id: string };
    if (!UuidSchema.safeParse(id).success) {
      return reply.status(400).send({ error: "Invalid feedback ID format." });
    }

    const [row] = await db
      .select({
        feedback: userFeedback,
        username: users.username,
      })
      .from(userFeedback)
      .leftJoin(users, eq(userFeedback.userId, users.id))
      .where(eq(userFeedback.id, id))
      .limit(1);

    if (!row) {
      return reply.status(404).send({ error: "Feedback item not found." });
    }
    if (!canTriageAll(req.authUser!.role) && row.feedback.userId !== req.authUser!.id) {
      return reply.status(403).send({ error: "Insufficient permissions to view this feedback item." });
    }

    const item = toFeedbackDto(row.feedback, row.username);
    return { opinion: item, item };
  });

  app.post(
    "/api/v1/feedback",
    { preHandler: [requireAuth, feedbackMutationLimiter] },
    async (req, reply) => {
    const parsed = CreateFeedbackSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: parsed.error.flatten() });
    }

    const rawPrompt = parsed.data.full_prompt ?? parsed.data.prompt ?? "";
    const cleanPrompt = stripControlCharsKeepNewlines(rawPrompt).trim();
    if (!cleanPrompt) {
      return reply.status(400).send({ error: "prompt is required." });
    }

    const rawMeta = parsed.data.client_meta_json ?? parsed.data.client_meta ?? null;
    const metaCheck = sanitizeClientMeta(rawMeta);
    if (!metaCheck.ok) {
      return reply.status(400).send({ error: metaCheck.error });
    }

    const title = deriveTitle(cleanPrompt, parsed.data.title);
    const sourceViewRaw = parsed.data.source_view ?? parsed.data.source_route ?? null;
    const sourceView = sourceViewRaw ? sanitizeSingleLine(sourceViewRaw, 256) || null : null;
    const departmentScope = parsed.data.department_scope
      ? sanitizeSingleLine(parsed.data.department_scope, 120) || null
      : null;
    const viewport = parsed.data.viewport
      ? sanitizeSingleLine(parsed.data.viewport, 64) || null
      : null;

    const actor = req.authUser!;
    const created = await db.transaction(async (tx) => {
      const [row] = await tx
        .insert(userFeedback)
        .values({
          userId: actor.id,
          authorName: actor.fullName,
          authorRole: actor.role,
          title,
          prompt: cleanPrompt,
          category: parsed.data.category,
          priority: parsed.data.priority,
          status: "open",
          sourceView,
          departmentScope,
          viewport,
          clientMetaJson: metaCheck.value,
        })
        .returning();

      await tx.insert(auditLogs).values({
        actor: actor.fullName,
        actorUserId: actor.id,
        action: "feedback_created",
        entityType: "user_feedback",
        entityId: row!.id,
        detailsJson: {
          title: row!.title,
          category: row!.category,
          priority: row!.priority,
          sourceView: row!.sourceView,
          departmentScope: row!.departmentScope,
        },
      });

      return row!;
    });

    const item = toFeedbackDto(created, actor.username);
    return reply.status(201).send({ opinion: item, item, task: null });
  });

  app.patch(
    "/api/v1/feedback/:id",
    { preHandler: [requireRole(["owner", "manager"]), feedbackMutationLimiter] },
    async (req, reply) => {
      const { id } = req.params as { id: string };
      if (!UuidSchema.safeParse(id).success) {
        return reply.status(400).send({ error: "Invalid feedback ID format." });
      }

      const parsed = UpdateFeedbackSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.status(400).send({ error: parsed.error.flatten() });
      }

      const actor = req.authUser!;
      const outcome = await db.transaction(async (tx) => {
        const [existing] = await tx
          .select()
          .from(userFeedback)
          .where(eq(userFeedback.id, id))
          .for("update");
        if (!existing) return null;

        const patch: Partial<typeof userFeedback.$inferInsert> = {
          triagedByUserId: actor.id,
          updatedAt: new Date(),
        };
        if (parsed.data.title !== undefined) {
          patch.title = sanitizeSingleLine(parsed.data.title, MAX_TITLE_LENGTH);
        }
        if (parsed.data.status !== undefined) patch.status = parsed.data.status;
        if (parsed.data.priority !== undefined) patch.priority = parsed.data.priority;
        if (parsed.data.category !== undefined) patch.category = parsed.data.category;
        if (parsed.data.triage_note !== undefined) {
          patch.triageNote =
            parsed.data.triage_note === null
              ? null
              : stripControlCharsKeepNewlines(parsed.data.triage_note).trim() || null;
        }
        if (parsed.data.department_scope !== undefined) {
          patch.departmentScope =
            parsed.data.department_scope === null
              ? null
              : sanitizeSingleLine(parsed.data.department_scope, 120) || null;
        }

        const [updated] = await tx
          .update(userFeedback)
          .set(patch)
          .where(eq(userFeedback.id, id))
          .returning();

        await tx.insert(auditLogs).values({
          actor: actor.fullName,
          actorUserId: actor.id,
          action: "feedback_updated",
          entityType: "user_feedback",
          entityId: id,
          detailsJson: {
            before: {
              status: existing.status,
              priority: existing.priority,
              category: existing.category,
              triageNote: existing.triageNote,
            },
            after: {
              status: updated!.status,
              priority: updated!.priority,
              category: updated!.category,
              triageNote: updated!.triageNote,
            },
          },
        });

        const [authorRow] = await tx
          .select({ username: users.username })
          .from(users)
          .where(eq(users.id, updated!.userId))
          .limit(1);

        return { updated: updated!, username: authorRow?.username ?? null };
      });

      if (!outcome) {
        return reply.status(404).send({ error: "Feedback item not found." });
      }

      const item = toFeedbackDto(outcome.updated, outcome.username);
      return { opinion: item, item };
    }
  );

  app.delete(
    "/api/v1/feedback/:id",
    { preHandler: [requireAuth, feedbackMutationLimiter] },
    async (req, reply) => {
    const { id } = req.params as { id: string };
    if (!UuidSchema.safeParse(id).success) {
      return reply.status(400).send({ error: "Invalid feedback ID format." });
    }

    const actor = req.authUser!;
    const result = await db.transaction(async (tx) => {
      const [existing] = await tx
        .select()
        .from(userFeedback)
        .where(eq(userFeedback.id, id))
        .for("update");
      if (!existing) return { status: 404 as const };

      const privileged = canTriageAll(actor.role);
      const isOwnOpen = existing.userId === actor.id && existing.status === "open";
      if (!privileged && !isOwnOpen) {
        return {
          status: 403 as const,
          error:
            existing.userId !== actor.id
              ? "Insufficient permissions to delete another user's feedback."
              : "Only owners or managers can delete feedback after triage.",
        };
      }

      await tx.delete(userFeedback).where(eq(userFeedback.id, id));
      await tx.insert(auditLogs).values({
        actor: actor.fullName,
        actorUserId: actor.id,
        action: "feedback_deleted",
        entityType: "user_feedback",
        entityId: id,
        detailsJson: {
          title: existing.title,
          previousStatus: existing.status,
          ownerId: existing.userId,
        },
      });

      return { status: 200 as const };
    });

    if (result.status === 404) {
      return reply.status(404).send({ error: "Feedback item not found." });
    }
    if (result.status === 403) {
      return reply.status(403).send({ error: result.error });
    }
    return { deleted: true, id, opinion_id: id };
  });
}
