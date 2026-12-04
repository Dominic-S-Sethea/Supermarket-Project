import {
  SaveUiLayoutSchema,
  type UiLayoutElementDto,
  UiLayoutKeySchema,
  type UiLayoutRecordDto,
} from "@supermarket/shared";
import { and, eq } from "drizzle-orm";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { env } from "../config/env.js";
import { db, userUiPreferences } from "../db/index.js";
import { requireAuth } from "../plugins/auth.js";
import { createRateLimiter } from "../plugins/security.js";

const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);

function sanitizeJsonValue(value: unknown, depth = 0): unknown {
  if (depth > 16) return null;
  if (value === null || value === undefined) return value;
  if (typeof value === "string" || typeof value === "boolean") return value;
  if (typeof value === "number") return Number.isFinite(value) ? value : 0;
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeJsonValue(item, depth + 1));
  }
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    const rec = value as Record<string, unknown>;
    for (const key of Object.getOwnPropertyNames(rec)) {
      if (FORBIDDEN_KEYS.has(key)) continue;
      out[key] = sanitizeJsonValue(rec[key], depth + 1);
    }
    return out;
  }
  return null;
}

function toLayoutDto(
  prefKey: string,
  payloadJson: Record<string, unknown>,
  isLocked: boolean,
  updatedAt: Date | string
): UiLayoutRecordDto {
  const rawElements = payloadJson.elements;
  const elements: UiLayoutElementDto[] = Array.isArray(rawElements)
    ? (rawElements as UiLayoutElementDto[])
    : [];
  const rawPrefs = payloadJson.preferences;
  const hasPrefs =
    rawPrefs !== undefined &&
    rawPrefs !== null &&
    typeof rawPrefs === "object" &&
    !Array.isArray(rawPrefs);

  return {
    page: prefKey,
    elements,
    is_locked: isLocked,
    updated_at: updatedAt instanceof Date ? updatedAt.toISOString() : String(updatedAt),
    ...(hasPrefs ? { preferences: rawPrefs as Record<string, unknown> } : {}),
  };
}

export async function uiPreferencesRoutes(app: FastifyInstance) {
  const uiLayoutMutationLimiter = createRateLimiter({
    keyPrefix: "ui_layout_mutation",
    windowMs: 60_000,
    max: env.isTest ? 300 : 120,
  });

  app.get("/api/ui-layout/:key", { preHandler: [requireAuth] }, async (req, reply) => {
    const { key } = req.params as { key: string };
    const keyParsed = UiLayoutKeySchema.safeParse(key);
    if (!keyParsed.success) {
      return reply.status(400).send({ error: "Invalid layout key." });
    }

    const [row] = await db
      .select()
      .from(userUiPreferences)
      .where(
        and(
          eq(userUiPreferences.userId, req.authUser!.id),
          eq(userUiPreferences.prefKey, keyParsed.data)
        )
      )
      .limit(1);

    if (!row) {
      return { layout: null };
    }

    return {
      layout: toLayoutDto(row.prefKey, row.payloadJson, row.isLocked, row.updatedAt),
    };
  });

  const handleSaveLayout = async (req: FastifyRequest, reply: FastifyReply) => {
    const { key } = req.params as { key: string };
    const keyParsed = UiLayoutKeySchema.safeParse(key);
    if (!keyParsed.success) {
      return reply.status(400).send({ error: "Invalid layout key." });
    }

    const parsed = SaveUiLayoutSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: parsed.error.flatten() });
    }

    const cleanPrefs =
      parsed.data.preferences !== undefined
        ? (sanitizeJsonValue(parsed.data.preferences) as Record<string, unknown>)
        : undefined;

    const cleanElements =
      parsed.data.elements !== undefined
        ? (sanitizeJsonValue(parsed.data.elements) as UiLayoutElementDto[])
        : [
            {
              id: "workspace-preferences-v1",
              type: "settings",
              label: "Workspace Preferences",
              x: 0,
              y: 0,
              width: 0,
              height: 0,
              zIndex: 0,
              locked: false,
              style: cleanPrefs ?? {},
            },
          ];

    const payloadJson: Record<string, unknown> = {
      elements: cleanElements,
      ...(cleanPrefs !== undefined ? { preferences: cleanPrefs } : {}),
    };

    if (Buffer.byteLength(JSON.stringify(payloadJson), "utf8") > 65_536) {
      return reply.status(400).send({
        error: "UI layout payload exceeds 65536 bytes (64 KiB) limit.",
      });
    }

    const now = new Date();
    const [saved] = await db
      .insert(userUiPreferences)
      .values({
        userId: req.authUser!.id,
        prefKey: keyParsed.data,
        payloadJson,
        isLocked: parsed.data.is_locked,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: [userUiPreferences.userId, userUiPreferences.prefKey],
        set: {
          payloadJson,
          isLocked: parsed.data.is_locked,
          updatedAt: now,
        },
      })
      .returning();

    return {
      layout: toLayoutDto(saved.prefKey, saved.payloadJson, saved.isLocked, saved.updatedAt),
    };
  };

  app.put(
    "/api/ui-layout/:key",
    { preHandler: [requireAuth, uiLayoutMutationLimiter] },
    handleSaveLayout
  );
  app.post(
    "/api/ui-layout/:key",
    { preHandler: [requireAuth, uiLayoutMutationLimiter] },
    handleSaveLayout
  );

  app.delete(
    "/api/ui-layout/:key",
    { preHandler: [requireAuth, uiLayoutMutationLimiter] },
    async (req, reply) => {
    const { key } = req.params as { key: string };
    const keyParsed = UiLayoutKeySchema.safeParse(key);
    if (!keyParsed.success) {
      return reply.status(400).send({ error: "Invalid layout key." });
    }

    const deleted = await db
      .delete(userUiPreferences)
      .where(
        and(
          eq(userUiPreferences.userId, req.authUser!.id),
          eq(userUiPreferences.prefKey, keyParsed.data)
        )
      )
      .returning({ prefKey: userUiPreferences.prefKey });

    return {
      deleted: deleted.length > 0,
      message: deleted.length > 0 ? "Layout reset" : "No layout found",
    };
  });
}
