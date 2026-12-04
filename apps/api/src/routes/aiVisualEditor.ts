import {
  type ActiveComponentOverride,
  type AnnotationItem,
  type ComponentPropsMap,
  generateUuidV7,
  type PatchOperation,
  VisualEditApplySchema,
  type VisualEditProposalRecord,
  VisualEditProposeSchema,
  VisualEditRefineSchema,
  type VisualEditRevisionRecord,
  type VisualEditScope,
  type VisualEditSessionRecord,
  type VisualEditSourceProvider,
  type VisualEditType,
} from "@supermarket/shared";
import { and, desc, eq, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { isGeminiConfigured } from "../ai/copilot.js";
import { env } from "../config/env.js";
import {
  auditLogs,
  db,
  uiVisualOverrides,
  uiVisualProposals,
  uiVisualRevisions,
} from "../db/index.js";
import { requireAuth, requireRole } from "../plugins/auth.js";
import { createRateLimiter } from "../plugins/security.js";
import {
  getDefaultPropsForComponent,
  getRegisteredComponent,
  isProtectedPosTarget,
  listRegisteredComponents,
} from "../services/aiVisualEditor/componentRegistry.js";
import {
  compactOverridesForStorage,
  generateVisualEditProposal,
  normalizeComponentProps,
  sanitizeAnnotations,
  validatePatchOperations,
} from "../services/aiVisualEditor/proposalEngine.js";

const UuidSchema = z.string().uuid();
type DbOrTx = Pick<typeof db, "select" | "insert" | "update" | "delete" | "execute">;

class VisualEditorHttpError extends Error {
  readonly statusCode: 400 | 404 | 409;
  constructor(statusCode: 400 | 404 | 409, message: string) {
    super(message);
    this.name = "VisualEditorHttpError";
    this.statusCode = statusCode;
  }
}

function toIso(val: Date | string): string {
  return val instanceof Date ? val.toISOString() : String(val);
}

async function loadActiveOverridesMap(
  tx: DbOrTx = db
): Promise<Record<string, ActiveComponentOverride>> {
  const rows = await tx.select().from(uiVisualOverrides);
  const map: Record<string, ActiveComponentOverride> = {};
  for (const row of rows) {
    const def = getRegisteredComponent(row.componentId);
    if (!def) continue;
    const rawProps = row.propsJson ?? {};
    if (Object.keys(rawProps).length === 0) continue;
    map[row.componentId] = {
      revision_id: row.revisionId,
      revision_number: row.revisionNumber,
      props: normalizeComponentProps(def, rawProps),
      updated_at: toIso(row.updatedAt),
    };
  }
  return map;
}

async function loadCurrentComponentState(
  componentId: string,
  tx: DbOrTx = db
): Promise<{ revisionNumber: number; revisionId: string | null; props: ComponentPropsMap }> {
  const def = getRegisteredComponent(componentId);
  if (!def) {
    throw new VisualEditorHttpError(400, `Unknown editable component: ${componentId}`);
  }
  const [overrideRow] = await tx
    .select()
    .from(uiVisualOverrides)
    .where(eq(uiVisualOverrides.componentId, componentId))
    .limit(1);

  if (!overrideRow) {
    const [latestActiveRev] = await tx
      .select()
      .from(uiVisualRevisions)
      .where(and(eq(uiVisualRevisions.componentId, componentId), eq(uiVisualRevisions.isActive, true)))
      .limit(1);
    return {
      revisionNumber: latestActiveRev?.revisionNumber ?? 0,
      revisionId: latestActiveRev?.id ?? null,
      props: getDefaultPropsForComponent(def),
    };
  }

  return {
    revisionNumber: overrideRow.revisionNumber,
    revisionId: overrideRow.revisionId,
    props: normalizeComponentProps(def, overrideRow.propsJson),
  };
}

function mapProposalRow(row: typeof uiVisualProposals.$inferSelect): VisualEditProposalRecord {
  return {
    proposal_id: row.id,
    session_id: row.sessionId,
    user_id: row.userId ?? "",
    component_id: row.componentId,
    route: row.route,
    scope: row.scope as VisualEditScope,
    prompt: row.prompt,
    annotations: (row.annotationsJson ?? []) as AnnotationItem[],
    source_provider: row.sourceProvider as VisualEditSourceProvider,
    edit_type: row.editType as VisualEditType,
    summary: row.summary,
    before_props: (row.beforePropsJson ?? {}) as ComponentPropsMap,
    after_props: (row.afterPropsJson ?? {}) as ComponentPropsMap,
    operations: (row.operationsJson ?? []) as PatchOperation[],
    warnings: (row.warningsJson ?? []) as string[],
    base_revision: row.baseRevision,
    status: row.status as VisualEditProposalRecord["status"],
    created_at: toIso(row.createdAt),
    updated_at: toIso(row.updatedAt),
  };
}

function mapRevisionRow(row: typeof uiVisualRevisions.$inferSelect): VisualEditRevisionRecord {
  const def = getRegisteredComponent(row.componentId);
  const stored = (row.propsJson ?? {}) as Record<string, unknown>;
  return {
    revision_id: row.id,
    created_by_user_id: row.createdByUserId ?? null,
    component_id: row.componentId,
    revision_number: row.revisionNumber,
    proposal_id: row.proposalId ?? null,
    props: def ? normalizeComponentProps(def, stored) : (stored as ComponentPropsMap),
    summary: row.summary,
    is_active: row.isActive,
    created_at: toIso(row.createdAt),
  };
}

async function applyDefaultResetTx(
  tx: DbOrTx,
  componentId: string,
  actor: { id: string; fullName: string },
  summary: string,
  auditAction: "visual_editor_reset" | "visual_editor_rollback"
): Promise<VisualEditRevisionRecord> {
  const def = getRegisteredComponent(componentId);
  if (!def) {
    throw new VisualEditorHttpError(400, `Unknown editable component: ${componentId}`);
  }

  const [existingOverride] = await tx
    .select()
    .from(uiVisualOverrides)
    .where(eq(uiVisualOverrides.componentId, componentId))
    .for("update");

  const [maxRow] = await tx
    .select({
      maxRev: sql<number>`coalesce(max(${uiVisualRevisions.revisionNumber}), 0)::int`,
    })
    .from(uiVisualRevisions)
    .where(eq(uiVisualRevisions.componentId, componentId));

  const nextRev = Number(maxRow?.maxRev ?? 0) + 1;

  await tx
    .update(uiVisualRevisions)
    .set({ isActive: false })
    .where(and(eq(uiVisualRevisions.componentId, componentId), eq(uiVisualRevisions.isActive, true)));

  const [inserted] = await tx
    .insert(uiVisualRevisions)
    .values({
      componentId,
      revisionNumber: nextRev,
      proposalId: null,
      propsJson: {},
      summary,
      isActive: true,
      createdByUserId: actor.id,
    })
    .returning();

  await tx.delete(uiVisualOverrides).where(eq(uiVisualOverrides.componentId, componentId));

  await tx.insert(auditLogs).values({
    actor: actor.fullName,
    actorUserId: actor.id,
    action: auditAction,
    entityType: "ui_visual_override",
    entityId: componentId,
    detailsJson: {
      revisionId: inserted!.id,
      revisionNumber: nextRev,
      beforeProps: existingOverride?.propsJson ?? {},
      afterProps: {},
    },
  });

  return {
    revision_id: inserted!.id,
    created_by_user_id: actor.id,
    component_id: componentId,
    revision_number: nextRev,
    proposal_id: null,
    props: getDefaultPropsForComponent(def),
    summary,
    is_active: true,
    created_at: toIso(inserted!.createdAt),
  };
}

export async function aiVisualEditorRoutes(app: FastifyInstance) {
  const ownerOnly = [requireRole(["owner"])];
  const aiVisualLimiter = createRateLimiter({
    keyPrefix: "ai_visual_editor",
    windowMs: 60_000,
    max: env.isTest ? 300 : 60,
  });

  // =========================================================================
  // READ ROUTES (ALL 5 AUTHENTICATED ROLES READ STORE-WIDE OVERRIDES)
  // =========================================================================

  app.get("/api/v1/ai-visual-editor/status", { preHandler: [requireAuth] }, async () => {
    const overrides = await loadActiveOverridesMap();
    return {
      enabled: true,
      componentCount: listRegisteredComponents().length,
      configuredGemini: isGeminiConfigured(),
      configuredModelRouter: isGeminiConfigured(),
      activeOverrideCount: Object.keys(overrides).length,
    };
  });

  app.get("/api/v1/ai-visual-editor/components", { preHandler: [requireAuth] }, async () => {
    const overrides = await loadActiveOverridesMap();
    return {
      components: listRegisteredComponents(),
      overrides,
    };
  });

  app.get("/api/v1/ai-visual-editor/overrides", { preHandler: [requireAuth] }, async () => {
    const overrides = await loadActiveOverridesMap();
    return { overrides };
  });

  app.get("/api/v1/ai-visual-editor/revisions", { preHandler: ownerOnly }, async (req, reply) => {
    const q = req.query as { componentId?: string };
    const componentId = q.componentId?.trim();
    if (componentId) {
      if (isProtectedPosTarget(componentId) || !getRegisteredComponent(componentId)) {
        return reply.status(400).send({ error: `Unknown or protected component: ${componentId}` });
      }
    }

    const rows = await db
      .select()
      .from(uiVisualRevisions)
      .where(componentId ? eq(uiVisualRevisions.componentId, componentId) : undefined)
      .orderBy(desc(uiVisualRevisions.createdAt), desc(uiVisualRevisions.revisionNumber))
      .limit(50);

    return { revisions: rows.map(mapRevisionRow) };
  });

  // =========================================================================
  // OWNER-ONLY PROPOSAL, APPLY, DISCARD, ROLLBACK & RESET ROUTES
  // =========================================================================

  app.post(
    "/api/v1/ai-visual-editor/propose",
    { preHandler: [...ownerOnly, aiVisualLimiter] },
    async (req, reply) => {
      const parsed = VisualEditProposeSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.status(400).send({ error: parsed.error.flatten() });
      }

      const { componentId, route, scope, prompt, annotations, mode } = parsed.data;
      if (isProtectedPosTarget(componentId)) {
        return reply.status(400).send({
          error: `Component "${componentId}" is protected: POS checkout lane safety controls cannot be overridden.`,
        });
      }
      const def = getRegisteredComponent(componentId);
      if (!def) {
        return reply.status(400).send({ error: `Unknown editable component: ${componentId}` });
      }

      const current = await loadCurrentComponentState(componentId);
      const cleanAnnotations = sanitizeAnnotations(annotations);
      const proposalAbort = new AbortController();
      const onClientClose = () => proposalAbort.abort();
      req.raw.once("close", onClientClose);
      let generated: Awaited<ReturnType<typeof generateVisualEditProposal>>;
      try {
        generated = await generateVisualEditProposal({
          componentId,
          beforeProps: current.props,
          prompt,
          annotations: cleanAnnotations,
          mode,
          signal: proposalAbort.signal,
        });
      } finally {
        req.raw.off("close", onClientClose);
      }

      const sessionId = generateUuidV7();
      const actor = req.authUser!;
      const inserted = await db.transaction(async (tx) => {
        const [row] = await tx
          .insert(uiVisualProposals)
          .values({
            sessionId,
            userId: actor.id,
            componentId: def.componentId,
            route,
            scope,
            prompt,
            annotationsJson: cleanAnnotations,
            sourceProvider: generated.sourceProvider,
            editType: generated.editType,
            summary: generated.summary,
            beforePropsJson: generated.beforeProps,
            afterPropsJson: generated.afterProps,
            operationsJson: generated.operations,
            warningsJson: generated.warnings,
            baseRevision: current.revisionNumber,
            status: "proposed",
          })
          .returning();

        await tx.insert(auditLogs).values({
          actor: actor.fullName,
          actorUserId: actor.id,
          action: "visual_editor_propose",
          entityType: "ui_visual_proposal",
          entityId: row!.id,
          detailsJson: {
            componentId: def.componentId,
            route,
            scope,
            sourceProvider: generated.sourceProvider,
            editType: generated.editType,
            operationsCount: generated.operations.length,
          },
        });

        return row!;
      });

      const proposal = mapProposalRow(inserted);
      const session: VisualEditSessionRecord = {
        session_id: sessionId,
        user_id: actor.id,
        route,
        component_id: def.componentId,
        component_label: def.label,
        scope,
        status: "proposed",
        created_at: proposal.created_at,
        updated_at: proposal.updated_at,
      };

      return reply.status(201).send({ session, proposal });
    }
  );

  app.get(
    "/api/v1/ai-visual-editor/proposals/:proposalId",
    { preHandler: ownerOnly },
    async (req, reply) => {
      const { proposalId } = req.params as { proposalId: string };
      if (!UuidSchema.safeParse(proposalId).success) {
        return reply.status(400).send({ error: "Invalid proposal ID format." });
      }

      const [row] = await db
        .select()
        .from(uiVisualProposals)
        .where(eq(uiVisualProposals.id, proposalId))
        .limit(1);

      if (!row) {
        return reply.status(404).send({ error: "Visual edit proposal not found." });
      }

      return { proposal: mapProposalRow(row) };
    }
  );

  app.post(
    "/api/v1/ai-visual-editor/proposals/:proposalId/refine",
    { preHandler: [...ownerOnly, aiVisualLimiter] },
    async (req, reply) => {
      const { proposalId } = req.params as { proposalId: string };
      if (!UuidSchema.safeParse(proposalId).success) {
        return reply.status(400).send({ error: "Invalid proposal ID format." });
      }

      const parsed = VisualEditRefineSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.status(400).send({ error: parsed.error.flatten() });
      }

      const [prev] = await db
        .select()
        .from(uiVisualProposals)
        .where(eq(uiVisualProposals.id, proposalId))
        .limit(1);

      if (!prev) {
        return reply.status(404).send({ error: "Visual edit proposal not found." });
      }

      const def = getRegisteredComponent(prev.componentId);
      if (!def) {
        return reply.status(400).send({ error: "Component is no longer editable." });
      }

      const current = await loadCurrentComponentState(prev.componentId);
      const contextProps = normalizeComponentProps(
        def,
        (prev.afterPropsJson ?? current.props) as Record<string, unknown>
      );
      const cleanAnnotations = sanitizeAnnotations(parsed.data.annotations);
      const iterateAbort = new AbortController();
      const onIterateClientClose = () => iterateAbort.abort();
      req.raw.once("close", onIterateClientClose);
      let generated: Awaited<ReturnType<typeof generateVisualEditProposal>>;
      try {
        generated = await generateVisualEditProposal({
          componentId: prev.componentId,
          beforeProps: contextProps,
          prompt: parsed.data.prompt,
          annotations: cleanAnnotations,
          mode: parsed.data.mode,
          signal: iterateAbort.signal,
        });
      } finally {
        req.raw.off("close", onIterateClientClose);
      }

      const prevOps = (prev.operationsJson ?? []) as PatchOperation[];
      const mergedMap = new Map<string, PatchOperation>();
      for (const op of [...prevOps, ...generated.operations]) {
        mergedMap.set(op.property, op);
      }
      const revalidated = validatePatchOperations(
        prev.componentId,
        current.props,
        Array.from(mergedMap.values())
      );
      const finalOps = revalidated.valid ? revalidated.operations : generated.operations;
      const finalAfterProps = revalidated.valid ? revalidated.afterProps : generated.afterProps;

      const actor = req.authUser!;
      const inserted = await db.transaction(async (tx) => {
        await tx
          .update(uiVisualProposals)
          .set({ status: "discarded", updatedAt: new Date() })
          .where(and(eq(uiVisualProposals.id, prev.id), eq(uiVisualProposals.status, "proposed")));

        const [row] = await tx
          .insert(uiVisualProposals)
          .values({
            sessionId: prev.sessionId,
            userId: actor.id,
            componentId: prev.componentId,
            route: prev.route,
            scope: prev.scope,
            prompt: parsed.data.prompt,
            annotationsJson: cleanAnnotations,
            sourceProvider: generated.sourceProvider,
            editType: generated.editType,
            summary: generated.summary,
            beforePropsJson: current.props,
            afterPropsJson: finalAfterProps,
            operationsJson: finalOps,
            warningsJson: generated.warnings,
            baseRevision: current.revisionNumber,
            status: "proposed",
          })
          .returning();

        await tx.insert(auditLogs).values({
          actor: actor.fullName,
          actorUserId: actor.id,
          action: "visual_editor_refine",
          entityType: "ui_visual_proposal",
          entityId: row!.id,
          detailsJson: {
            previousProposalId: prev.id,
            componentId: prev.componentId,
            sourceProvider: generated.sourceProvider,
          },
        });

        return row!;
      });

      return reply.status(201).send({ proposal: mapProposalRow(inserted) });
    }
  );

  app.post(
    "/api/v1/ai-visual-editor/proposals/:proposalId/apply",
    { preHandler: [...ownerOnly, aiVisualLimiter] },
    async (req, reply) => {
      const { proposalId } = req.params as { proposalId: string };
      if (!UuidSchema.safeParse(proposalId).success) {
        return reply.status(400).send({ error: "Invalid proposal ID format." });
      }

      const parsedBody = VisualEditApplySchema.safeParse(req.body ?? {});
      if (!parsedBody.success) {
        return reply.status(400).send({ error: parsedBody.error.flatten() });
      }

      const actor = req.authUser!;
      try {
        const result = await db.transaction(async (tx) => {
          const [proposal] = await tx
            .select()
            .from(uiVisualProposals)
            .where(eq(uiVisualProposals.id, proposalId))
            .for("update");

          if (!proposal) {
            throw new VisualEditorHttpError(404, "Visual edit proposal not found.");
          }
          if (proposal.status !== "proposed") {
            throw new VisualEditorHttpError(
              409,
              `Proposal cannot be applied in status "${proposal.status}".`
            );
          }
          if (proposal.editType !== "config") {
            throw new VisualEditorHttpError(
              400,
              "Source-code edit proposals cannot be applied automatically."
            );
          }

          if (isProtectedPosTarget(proposal.componentId)) {
            throw new VisualEditorHttpError(
              400,
              "POS checkout lane safety controls cannot be visually overridden."
            );
          }
          const def = getRegisteredComponent(proposal.componentId);
          if (!def) {
            throw new VisualEditorHttpError(400, "Unknown editable component.");
          }

          const [existingOverride] = await tx
            .select()
            .from(uiVisualOverrides)
            .where(eq(uiVisualOverrides.componentId, proposal.componentId))
            .for("update");

          const [currentActiveRev] = await tx
            .select()
            .from(uiVisualRevisions)
            .where(
              and(
                eq(uiVisualRevisions.componentId, proposal.componentId),
                eq(uiVisualRevisions.isActive, true)
              )
            )
            .limit(1);

          const currentRevNumber =
            existingOverride?.revisionNumber ?? currentActiveRev?.revisionNumber ?? 0;
          const previousRevisionId =
            existingOverride?.revisionId ?? currentActiveRev?.id ?? null;

          const expectedRev = parsedBody.data.baseRevision ?? proposal.baseRevision;
          if (currentRevNumber !== expectedRev) {
            throw new VisualEditorHttpError(
              409,
              `Component "${proposal.componentId}" changed since preview (expected rev ${expectedRev}, active rev ${currentRevNumber}).`
            );
          }

          const operations = (proposal.operationsJson ?? []) as PatchOperation[];
          const storedAfter = (proposal.afterPropsJson ?? {}) as Record<string, unknown>;
          const validation =
            operations.length > 0
              ? validatePatchOperations(
                  proposal.componentId,
                  existingOverride?.propsJson ?? {},
                  operations
                )
              : {
                  valid: true,
                  errors: [],
                  afterProps: normalizeComponentProps(def, storedAfter),
                };

          if (!validation.valid) {
            throw new VisualEditorHttpError(400, validation.errors.join("; "));
          }

          const compacted = compactOverridesForStorage(def, validation.afterProps);

          const [maxRow] = await tx
            .select({
              maxRev: sql<number>`coalesce(max(${uiVisualRevisions.revisionNumber}), 0)::int`,
            })
            .from(uiVisualRevisions)
            .where(eq(uiVisualRevisions.componentId, proposal.componentId));
          const nextRevisionNumber = Number(maxRow?.maxRev ?? 0) + 1;

          await tx
            .update(uiVisualRevisions)
            .set({ isActive: false })
            .where(
              and(
                eq(uiVisualRevisions.componentId, proposal.componentId),
                eq(uiVisualRevisions.isActive, true)
              )
            );

          const [insertedRev] = await tx
            .insert(uiVisualRevisions)
            .values({
              componentId: proposal.componentId,
              revisionNumber: nextRevisionNumber,
              proposalId: proposal.id,
              propsJson: compacted,
              summary: proposal.summary,
              isActive: true,
              createdByUserId: actor.id,
            })
            .returning();

          const now = new Date();
          if (Object.keys(compacted).length > 0) {
            await tx
              .insert(uiVisualOverrides)
              .values({
                componentId: proposal.componentId,
                revisionId: insertedRev!.id,
                revisionNumber: nextRevisionNumber,
                propsJson: compacted,
                updatedByUserId: actor.id,
                updatedAt: now,
              })
              .onConflictDoUpdate({
                target: uiVisualOverrides.componentId,
                set: {
                  revisionId: insertedRev!.id,
                  revisionNumber: nextRevisionNumber,
                  propsJson: compacted,
                  updatedByUserId: actor.id,
                  updatedAt: now,
                },
              });
          } else {
            await tx
              .delete(uiVisualOverrides)
              .where(eq(uiVisualOverrides.componentId, proposal.componentId));
          }

          await tx
            .update(uiVisualProposals)
            .set({ status: "applied", updatedAt: now })
            .where(eq(uiVisualProposals.id, proposal.id));

          await tx.insert(auditLogs).values({
            actor: actor.fullName,
            actorUserId: actor.id,
            action: "visual_editor_apply",
            entityType: "ui_visual_override",
            entityId: proposal.componentId,
            detailsJson: {
              proposalId: proposal.id,
              revisionId: insertedRev!.id,
              revisionNumber: nextRevisionNumber,
              beforeProps: existingOverride?.propsJson ?? {},
              afterProps: compacted,
            },
          });

          const overrides = await loadActiveOverridesMap(tx);
          return {
            revision: mapRevisionRow(insertedRev!),
            previousRevisionId,
            overrides,
          };
        });

        return result;
      } catch (err) {
        if (err instanceof VisualEditorHttpError) {
          return reply.status(err.statusCode).send({ error: err.message });
        }
        throw err;
      }
    }
  );

  app.post(
    "/api/v1/ai-visual-editor/proposals/:proposalId/discard",
    { preHandler: [...ownerOnly, aiVisualLimiter] },
    async (req, reply) => {
      const { proposalId } = req.params as { proposalId: string };
      if (!UuidSchema.safeParse(proposalId).success) {
        return reply.status(400).send({ error: "Invalid proposal ID format." });
      }

      const actor = req.authUser!;
      try {
        await db.transaction(async (tx) => {
          const [proposal] = await tx
            .select()
            .from(uiVisualProposals)
            .where(eq(uiVisualProposals.id, proposalId))
            .for("update");
          if (!proposal) {
            throw new VisualEditorHttpError(404, "Visual edit proposal not found.");
          }
          if (proposal.status === "applied") {
            throw new VisualEditorHttpError(409, "Applied proposals cannot be discarded.");
          }

          await tx
            .update(uiVisualProposals)
            .set({ status: "discarded", updatedAt: new Date() })
            .where(eq(uiVisualProposals.id, proposal.id));

          await tx.insert(auditLogs).values({
            actor: actor.fullName,
            actorUserId: actor.id,
            action: "visual_editor_discard",
            entityType: "ui_visual_proposal",
            entityId: proposal.id,
            detailsJson: { componentId: proposal.componentId },
          });
        });

        return { discarded: true };
      } catch (err) {
        if (err instanceof VisualEditorHttpError) {
          return reply.status(err.statusCode).send({ error: err.message });
        }
        throw err;
      }
    }
  );

  app.post(
    "/api/v1/ai-visual-editor/revisions/:revisionId/rollback",
    { preHandler: [...ownerOnly, aiVisualLimiter] },
    async (req, reply) => {
      const { revisionId } = req.params as { revisionId: string };
      const actor = req.authUser!;

      if (revisionId.startsWith("default:")) {
        const componentId = revisionId.slice("default:".length);
        if (isProtectedPosTarget(componentId) || !getRegisteredComponent(componentId)) {
          return reply.status(400).send({ error: `Unknown or protected component: ${componentId}` });
        }

        const result = await db.transaction(async (tx) => {
          const revision = await applyDefaultResetTx(
            tx,
            componentId,
            actor,
            "Rolled back to store default styling",
            "visual_editor_rollback"
          );
          const overrides = await loadActiveOverridesMap(tx);
          return { revision, overrides };
        });
        return result;
      }

      if (!UuidSchema.safeParse(revisionId).success) {
        return reply.status(400).send({ error: "Invalid revision ID format." });
      }

      try {
        const result = await db.transaction(async (tx) => {
          const [target] = await tx
            .select()
            .from(uiVisualRevisions)
            .where(eq(uiVisualRevisions.id, revisionId))
            .limit(1);

          if (!target) {
            throw new VisualEditorHttpError(404, "Visual edit revision not found.");
          }
          const def = getRegisteredComponent(target.componentId);
          if (!def) {
            throw new VisualEditorHttpError(400, "Unknown or protected component.");
          }

          const [existingOverride] = await tx
            .select()
            .from(uiVisualOverrides)
            .where(eq(uiVisualOverrides.componentId, target.componentId))
            .for("update");

          const normalized = normalizeComponentProps(def, target.propsJson);
          const compacted = compactOverridesForStorage(def, normalized);

          const [maxRow] = await tx
            .select({
              maxRev: sql<number>`coalesce(max(${uiVisualRevisions.revisionNumber}), 0)::int`,
            })
            .from(uiVisualRevisions)
            .where(eq(uiVisualRevisions.componentId, target.componentId));
          const nextRev = Number(maxRow?.maxRev ?? 0) + 1;

          await tx
            .update(uiVisualRevisions)
            .set({ isActive: false })
            .where(
              and(
                eq(uiVisualRevisions.componentId, target.componentId),
                eq(uiVisualRevisions.isActive, true)
              )
            );

          const summary = `Rolled back to revision #${target.revisionNumber}`;
          const [inserted] = await tx
            .insert(uiVisualRevisions)
            .values({
              componentId: target.componentId,
              revisionNumber: nextRev,
              proposalId: null,
              propsJson: compacted,
              summary,
              isActive: true,
              createdByUserId: actor.id,
            })
            .returning();

          const now = new Date();
          if (Object.keys(compacted).length > 0) {
            await tx
              .insert(uiVisualOverrides)
              .values({
                componentId: target.componentId,
                revisionId: inserted!.id,
                revisionNumber: nextRev,
                propsJson: compacted,
                updatedByUserId: actor.id,
                updatedAt: now,
              })
              .onConflictDoUpdate({
                target: uiVisualOverrides.componentId,
                set: {
                  revisionId: inserted!.id,
                  revisionNumber: nextRev,
                  propsJson: compacted,
                  updatedByUserId: actor.id,
                  updatedAt: now,
                },
              });
          } else {
            await tx
              .delete(uiVisualOverrides)
              .where(eq(uiVisualOverrides.componentId, target.componentId));
          }

          await tx.insert(auditLogs).values({
            actor: actor.fullName,
            actorUserId: actor.id,
            action: "visual_editor_rollback",
            entityType: "ui_visual_override",
            entityId: target.componentId,
            detailsJson: {
              targetRevisionId: target.id,
              targetRevisionNumber: target.revisionNumber,
              newRevisionId: inserted!.id,
              newRevisionNumber: nextRev,
              beforeProps: existingOverride?.propsJson ?? {},
              afterProps: compacted,
            },
          });

          const overrides = await loadActiveOverridesMap(tx);
          return { revision: mapRevisionRow(inserted!), overrides };
        });

        return result;
      } catch (err) {
        if (err instanceof VisualEditorHttpError) {
          return reply.status(err.statusCode).send({ error: err.message });
        }
        throw err;
      }
    }
  );

  app.post(
    "/api/v1/ai-visual-editor/components/:componentId/reset",
    { preHandler: [...ownerOnly, aiVisualLimiter] },
    async (req, reply) => {
      const { componentId } = req.params as { componentId: string };
      if (isProtectedPosTarget(componentId) || !getRegisteredComponent(componentId)) {
        return reply.status(400).send({
          error: isProtectedPosTarget(componentId)
            ? `Component "${componentId}" is protected: POS checkout safety controls cannot be overridden.`
            : `Unknown editable component: ${componentId}`,
        });
      }

      const actor = req.authUser!;
      const result = await db.transaction(async (tx) => {
        const revision = await applyDefaultResetTx(
          tx,
          componentId,
          actor,
          "Reset component styling to store defaults",
          "visual_editor_reset"
        );
        const overrides = await loadActiveOverridesMap(tx);
        return { revision, overrides };
      });

      return result;
    }
  );
}
