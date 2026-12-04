import {
  computeUxFrictionInsights,
  getUxFeatureDefinition,
  IngestUxTelemetryBatchSchema,
  isUxViewportClass,
  PurgeUxTelemetrySchema,
  sanitizeTelemetryIdentifier,
  sanitizeTelemetryMetadata,
  UX_PLATFORM_FEATURES,
  UxTelemetryQuerySchema,
  type FeedbackStatus,
  type UserRole,
  type UxRawFeatureInput,
  type UxTelemetryDashboardDto,
  type UxTelemetryEventType,
  type UxTelemetryHotspotDto,
  type UxTelemetryRecentEventDto,
  type UxTelemetryRoleUsageDto,
  type UxTelemetryTrendPointDto,
  type UxViewportClass,
} from "@supermarket/shared";
import { and, desc, eq, gte, inArray, lt, sql, type SQL } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { auditLogs, db, userFeedback, uxTelemetryEvents } from "../db/index.js";
import { requireAuth, requireRole } from "../plugins/auth.js";
import { createRateLimiter } from "../plugins/security.js";

const FRICTION_EVENT_TYPES: readonly UxTelemetryEventType[] = [
  "rage_click",
  "dead_click",
  "ui_error",
  "slow_interaction",
  "search_zero_results",
  "flow_abandoned",
];

const HOTSPOT_EVENT_TYPES: readonly UxTelemetryEventType[] = [
  "rage_click",
  "dead_click",
  "ui_error",
  "slow_interaction",
  "search_zero_results",
  "flow_abandoned",
];

const KNOWN_FEATURE_KEY_SET = new Set(UX_PLATFORM_FEATURES.map((f) => f.featureKey));

function clampOccurredAt(rawIso: string | undefined, nowMs: number): Date {
  const minMs = nowMs - 24 * 3_600_000;
  const maxMs = nowMs + 5 * 60_000;
  if (!rawIso) return new Date(nowMs);
  const parsedMs = Date.parse(rawIso);
  if (!Number.isFinite(parsedMs)) return new Date(nowMs);
  return new Date(Math.min(maxMs, Math.max(minMs, parsedMs)));
}

function buildRoleTimeFilter(cutoff: Date, roleFilter: UserRole | "all"): SQL {
  if (roleFilter === "all") {
    return gte(uxTelemetryEvents.occurredAt, cutoff);
  }
  return and(gte(uxTelemetryEvents.occurredAt, cutoff), eq(uxTelemetryEvents.userRole, roleFilter))!;
}

export async function buildUxTelemetryDashboard(
  days: number,
  roleFilter: UserRole | "all"
): Promise<UxTelemetryDashboardDto> {
  const cutoff = new Date(Date.now() - days * 86_400_000);
  const whereClause = buildRoleTimeFilter(cutoff, roleFilter);

  const openFeedbackStatuses: FeedbackStatus[] = ["open", "triaged", "in_progress", "new"];
  const feedbackConds: SQL[] = [inArray(userFeedback.status, openFeedbackStatuses)];
  if (roleFilter !== "all") {
    feedbackConds.push(eq(userFeedback.authorRole, roleFilter));
  }

  const [
    summaryRows,
    featureRows,
    feedbackRows,
    hotspotRows,
    trendRows,
    roleAggRows,
    roleFeatureRows,
    recentRows,
  ] = await Promise.all([
    db
      .select({
        totalEvents: sql<number>`count(*)::int`,
        totalVisits: sql<number>`count(*) FILTER (WHERE ${uxTelemetryEvents.eventType} IN ('view_visit', 'subtab_switch'))::int`,
        totalInteractions: sql<number>`count(*) FILTER (WHERE ${uxTelemetryEvents.eventType} = 'interaction')::int`,
        activeSessions: sql<number>`count(DISTINCT ${uxTelemetryEvents.sessionKey})::int`,
        activeUsers: sql<number>`count(DISTINCT ${uxTelemetryEvents.userId}) FILTER (WHERE ${uxTelemetryEvents.userId} IS NOT NULL)::int`,
        medianDwellMs: sql<number>`coalesce(round((percentile_cont(0.5) WITHIN GROUP (ORDER BY ${uxTelemetryEvents.durationMs}) FILTER (WHERE ${uxTelemetryEvents.eventType} = 'dwell_exit' AND ${uxTelemetryEvents.durationMs} IS NOT NULL))::numeric)::int, 0)`,
        rageClicks: sql<number>`count(*) FILTER (WHERE ${uxTelemetryEvents.eventType} = 'rage_click')::int`,
        deadClicks: sql<number>`count(*) FILTER (WHERE ${uxTelemetryEvents.eventType} = 'dead_click')::int`,
        uiErrors: sql<number>`count(*) FILTER (WHERE ${uxTelemetryEvents.eventType} = 'ui_error')::int`,
        slowInteractions: sql<number>`count(*) FILTER (WHERE ${uxTelemetryEvents.eventType} = 'slow_interaction')::int`,
        searchZeroResults: sql<number>`count(*) FILTER (WHERE ${uxTelemetryEvents.eventType} = 'search_zero_results')::int`,
        flowAbandoned: sql<number>`count(*) FILTER (WHERE ${uxTelemetryEvents.eventType} = 'flow_abandoned')::int`,
      })
      .from(uxTelemetryEvents)
      .where(whereClause),

    db
      .select({
        featureKey: uxTelemetryEvents.featureKey,
        visits: sql<number>`count(*) FILTER (WHERE ${uxTelemetryEvents.eventType} IN ('view_visit', 'subtab_switch'))::int`,
        interactions: sql<number>`count(*) FILTER (WHERE ${uxTelemetryEvents.eventType} = 'interaction')::int`,
        uniqueSessions: sql<number>`count(DISTINCT ${uxTelemetryEvents.sessionKey})::int`,
        uniqueUsers: sql<number>`count(DISTINCT ${uxTelemetryEvents.userId}) FILTER (WHERE ${uxTelemetryEvents.userId} IS NOT NULL)::int`,
        medianDwellMs: sql<number>`coalesce(round((percentile_cont(0.5) WITHIN GROUP (ORDER BY ${uxTelemetryEvents.durationMs}) FILTER (WHERE ${uxTelemetryEvents.eventType} = 'dwell_exit' AND ${uxTelemetryEvents.durationMs} IS NOT NULL))::numeric)::int, 0)`,
        rageClicks: sql<number>`count(*) FILTER (WHERE ${uxTelemetryEvents.eventType} = 'rage_click')::int`,
        deadClicks: sql<number>`count(*) FILTER (WHERE ${uxTelemetryEvents.eventType} = 'dead_click')::int`,
        uiErrors: sql<number>`count(*) FILTER (WHERE ${uxTelemetryEvents.eventType} = 'ui_error')::int`,
        slowInteractions: sql<number>`count(*) FILTER (WHERE ${uxTelemetryEvents.eventType} = 'slow_interaction')::int`,
        searchZeroResults: sql<number>`count(*) FILTER (WHERE ${uxTelemetryEvents.eventType} = 'search_zero_results')::int`,
        flowAbandoned: sql<number>`count(*) FILTER (WHERE ${uxTelemetryEvents.eventType} = 'flow_abandoned')::int`,
      })
      .from(uxTelemetryEvents)
      .where(whereClause)
      .groupBy(uxTelemetryEvents.featureKey),

    db
      .select({
        sourceView: userFeedback.sourceView,
        openCount: sql<number>`count(*)::int`,
      })
      .from(userFeedback)
      .where(and(...feedbackConds))
      .groupBy(userFeedback.sourceView),

    db
      .select({
        featureKey: uxTelemetryEvents.featureKey,
        eventType: uxTelemetryEvents.eventType,
        targetId: uxTelemetryEvents.targetId,
        targetLabel: uxTelemetryEvents.targetLabel,
        errorCode: uxTelemetryEvents.errorCode,
        occurrences: sql<number>`count(*)::int`,
        affectedUsers: sql<number>`count(DISTINCT coalesce(${uxTelemetryEvents.userId}::text, ${uxTelemetryEvents.sessionKey}))::int`,
        lastSeenAt: sql<Date>`max(${uxTelemetryEvents.occurredAt})`,
      })
      .from(uxTelemetryEvents)
      .where(
        and(
          whereClause,
          inArray(uxTelemetryEvents.eventType, [...HOTSPOT_EVENT_TYPES]),
          sql`(${uxTelemetryEvents.targetId} IS NOT NULL OR ${uxTelemetryEvents.errorCode} IS NOT NULL)`
        )
      )
      .groupBy(
        uxTelemetryEvents.featureKey,
        uxTelemetryEvents.eventType,
        uxTelemetryEvents.targetId,
        uxTelemetryEvents.targetLabel,
        uxTelemetryEvents.errorCode
      )
      .orderBy(
        desc(sql`count(*)`),
        desc(sql`max(${uxTelemetryEvents.occurredAt})`)
      )
      .limit(15),

    db
      .select({
        date: sql<string>`DATE_TRUNC('day', ${uxTelemetryEvents.occurredAt} AT TIME ZONE 'UTC')::date::text`,
        visits: sql<number>`count(*) FILTER (WHERE ${uxTelemetryEvents.eventType} IN ('view_visit', 'subtab_switch'))::int`,
        interactions: sql<number>`count(*) FILTER (WHERE ${uxTelemetryEvents.eventType} = 'interaction')::int`,
        frictionCount: sql<number>`count(*) FILTER (WHERE ${uxTelemetryEvents.eventType} IN ('rage_click', 'dead_click', 'ui_error', 'slow_interaction', 'search_zero_results', 'flow_abandoned'))::int`,
        uiErrors: sql<number>`count(*) FILTER (WHERE ${uxTelemetryEvents.eventType} = 'ui_error')::int`,
        rageClicks: sql<number>`count(*) FILTER (WHERE ${uxTelemetryEvents.eventType} = 'rage_click')::int`,
        deadClicks: sql<number>`count(*) FILTER (WHERE ${uxTelemetryEvents.eventType} = 'dead_click')::int`,
        slowInteractions: sql<number>`count(*) FILTER (WHERE ${uxTelemetryEvents.eventType} = 'slow_interaction')::int`,
      })
      .from(uxTelemetryEvents)
      .where(whereClause)
      .groupBy(sql`DATE_TRUNC('day', ${uxTelemetryEvents.occurredAt} AT TIME ZONE 'UTC')::date::text`)
      .orderBy(sql`DATE_TRUNC('day', ${uxTelemetryEvents.occurredAt} AT TIME ZONE 'UTC')::date::text ASC`),

    db
      .select({
        role: uxTelemetryEvents.userRole,
        visits: sql<number>`count(*) FILTER (WHERE ${uxTelemetryEvents.eventType} IN ('view_visit', 'subtab_switch'))::int`,
        interactions: sql<number>`count(*) FILTER (WHERE ${uxTelemetryEvents.eventType} = 'interaction')::int`,
        frictionCount: sql<number>`count(*) FILTER (WHERE ${uxTelemetryEvents.eventType} IN ('rage_click', 'dead_click', 'ui_error', 'slow_interaction', 'search_zero_results', 'flow_abandoned'))::int`,
        uniqueUsers: sql<number>`count(DISTINCT ${uxTelemetryEvents.userId}) FILTER (WHERE ${uxTelemetryEvents.userId} IS NOT NULL)::int`,
      })
      .from(uxTelemetryEvents)
      .where(whereClause)
      .groupBy(uxTelemetryEvents.userRole),

    db
      .select({
        role: uxTelemetryEvents.userRole,
        featureKey: uxTelemetryEvents.featureKey,
        visits: sql<number>`count(*) FILTER (WHERE ${uxTelemetryEvents.eventType} IN ('view_visit', 'subtab_switch'))::int`,
        frictionCount: sql<number>`count(*) FILTER (WHERE ${uxTelemetryEvents.eventType} IN ('rage_click', 'dead_click', 'ui_error', 'slow_interaction', 'search_zero_results', 'flow_abandoned'))::int`,
      })
      .from(uxTelemetryEvents)
      .where(whereClause)
      .groupBy(uxTelemetryEvents.userRole, uxTelemetryEvents.featureKey),

    db
      .select({
        id: uxTelemetryEvents.id,
        sessionKey: uxTelemetryEvents.sessionKey,
        userRole: uxTelemetryEvents.userRole,
        eventType: uxTelemetryEvents.eventType,
        featureKey: uxTelemetryEvents.featureKey,
        viewKey: uxTelemetryEvents.viewKey,
        subTab: uxTelemetryEvents.subTab,
        targetId: uxTelemetryEvents.targetId,
        targetLabel: uxTelemetryEvents.targetLabel,
        durationMs: uxTelemetryEvents.durationMs,
        statusCode: uxTelemetryEvents.statusCode,
        errorCode: uxTelemetryEvents.errorCode,
        viewportClass: uxTelemetryEvents.viewportClass,
        themeId: uxTelemetryEvents.themeId,
        occurredAt: uxTelemetryEvents.occurredAt,
      })
      .from(uxTelemetryEvents)
      .where(and(whereClause, inArray(uxTelemetryEvents.eventType, [...FRICTION_EVENT_TYPES])))
      .orderBy(desc(uxTelemetryEvents.occurredAt))
      .limit(40),
  ]);

  const feedbackByFeature = new Map<string, number>();
  for (const fb of feedbackRows) {
    const rawView = fb.sourceView?.trim();
    if (!rawView) continue;
    const matchedFeature = KNOWN_FEATURE_KEY_SET.has(rawView)
      ? rawView
      : UX_PLATFORM_FEATURES.find((f) => f.viewKey === rawView)?.featureKey ?? rawView;
    feedbackByFeature.set(
      matchedFeature,
      (feedbackByFeature.get(matchedFeature) ?? 0) + Number(fb.openCount ?? 0)
    );
  }

  const rawFeatureMap = new Map<string, UxRawFeatureInput>();
  for (const row of featureRows) {
    rawFeatureMap.set(row.featureKey, {
      featureKey: row.featureKey,
      visits: Number(row.visits ?? 0),
      interactions: Number(row.interactions ?? 0),
      uniqueSessions: Number(row.uniqueSessions ?? 0),
      uniqueUsers: Number(row.uniqueUsers ?? 0),
      medianDwellMs: Number(row.medianDwellMs ?? 0),
      rageClicks: Number(row.rageClicks ?? 0),
      deadClicks: Number(row.deadClicks ?? 0),
      uiErrors: Number(row.uiErrors ?? 0),
      slowInteractions: Number(row.slowInteractions ?? 0),
      searchZeroResults: Number(row.searchZeroResults ?? 0),
      flowAbandoned: Number(row.flowAbandoned ?? 0),
      openFeedbackCount: feedbackByFeature.get(row.featureKey) ?? 0,
    });
  }

  for (const [featureKey, openCount] of feedbackByFeature.entries()) {
    if (!rawFeatureMap.has(featureKey) && openCount > 0) {
      rawFeatureMap.set(featureKey, {
        featureKey,
        visits: 0,
        interactions: 0,
        uniqueSessions: 0,
        uniqueUsers: 0,
        medianDwellMs: 0,
        rageClicks: 0,
        deadClicks: 0,
        uiErrors: 0,
        slowInteractions: 0,
        searchZeroResults: 0,
        flowAbandoned: 0,
        openFeedbackCount: openCount,
      });
    }
  }

  const insights = computeUxFrictionInsights({
    features: Array.from(rawFeatureMap.values()),
    roleFilter,
  });

  const s = summaryRows[0];
  const totalEvents = Number(s?.totalEvents ?? 0);
  const totalVisits = Number(s?.totalVisits ?? 0);
  const totalInteractions = Number(s?.totalInteractions ?? 0);
  const rageClicks = Number(s?.rageClicks ?? 0);
  const deadClicks = Number(s?.deadClicks ?? 0);
  const uiErrors = Number(s?.uiErrors ?? 0);
  const slowInteractions = Number(s?.slowInteractions ?? 0);
  const searchZeroResults = Number(s?.searchZeroResults ?? 0);
  const flowAbandoned = Number(s?.flowAbandoned ?? 0);
  const totalFrictionEvents =
    rageClicks + deadClicks + uiErrors + slowInteractions + searchZeroResults + flowAbandoned;
  const frictionRatePct = Number(
    ((totalFrictionEvents / Math.max(1, totalVisits + totalInteractions)) * 100).toFixed(1)
  );

  const hotspots: UxTelemetryHotspotDto[] = hotspotRows.map((r) => ({
    featureKey: r.featureKey,
    label: getUxFeatureDefinition(r.featureKey).label,
    eventType: r.eventType as UxTelemetryEventType,
    targetId: r.targetId ?? null,
    targetLabel: r.targetLabel ?? null,
    errorCode: r.errorCode ?? null,
    occurrences: Number(r.occurrences ?? 0),
    affectedUsers: Number(r.affectedUsers ?? 0),
    lastSeenAt: r.lastSeenAt ? new Date(r.lastSeenAt).toISOString() : new Date().toISOString(),
  }));

  const trend: UxTelemetryTrendPointDto[] = trendRows.map((r) => ({
    date: r.date,
    visits: Number(r.visits ?? 0),
    interactions: Number(r.interactions ?? 0),
    frictionCount: Number(r.frictionCount ?? 0),
    uiErrors: Number(r.uiErrors ?? 0),
    rageClicks: Number(r.rageClicks ?? 0),
    deadClicks: Number(r.deadClicks ?? 0),
    slowInteractions: Number(r.slowInteractions ?? 0),
  }));

  const topFeatureByRole = new Map<string, { featureKey: string; frictionCount: number; visits: number }>();
  for (const rf of roleFeatureRows) {
    const fc = Number(rf.frictionCount ?? 0);
    const v = Number(rf.visits ?? 0);
    const cur = topFeatureByRole.get(rf.role);
    if (
      !cur ||
      fc > cur.frictionCount ||
      (fc === cur.frictionCount && v > cur.visits)
    ) {
      topFeatureByRole.set(rf.role, {
        featureKey: rf.featureKey,
        frictionCount: fc,
        visits: v,
      });
    }
  }

  const roleBreakdown: UxTelemetryRoleUsageDto[] = roleAggRows
    .map((r) => {
      const visits = Number(r.visits ?? 0);
      const interactions = Number(r.interactions ?? 0);
      const frictionCount = Number(r.frictionCount ?? 0);
      const top = topFeatureByRole.get(r.role) ?? null;
      return {
        role: r.role as UserRole,
        visits,
        interactions,
        frictionCount,
        frictionRatePct: Number(
          ((frictionCount / Math.max(1, visits + interactions)) * 100).toFixed(1)
        ),
        uniqueUsers: Number(r.uniqueUsers ?? 0),
        topFeatureKey: top ? top.featureKey : null,
        topFeatureLabel: top ? getUxFeatureDefinition(top.featureKey).label : null,
      };
    })
    .sort(
      (a, b) =>
        b.visits + b.interactions + b.frictionCount - (a.visits + a.interactions + a.frictionCount)
    );

  const recentFrictionEvents: UxTelemetryRecentEventDto[] = recentRows.map((r) => ({
    id: r.id,
    sessionKey: r.sessionKey.slice(0, 8),
    userRole: r.userRole as UserRole,
    eventType: r.eventType as UxTelemetryEventType,
    featureKey: r.featureKey,
    featureLabel: getUxFeatureDefinition(r.featureKey).label,
    viewKey: r.viewKey,
    subTab: r.subTab ?? null,
    targetId: r.targetId ?? null,
    targetLabel: r.targetLabel ?? null,
    durationMs: r.durationMs !== null && r.durationMs !== undefined ? Number(r.durationMs) : null,
    statusCode: r.statusCode !== null && r.statusCode !== undefined ? Number(r.statusCode) : null,
    errorCode: r.errorCode ?? null,
    viewportClass: (isUxViewportClass(r.viewportClass)
      ? r.viewportClass
      : "desktop") as UxViewportClass,
    themeId: r.themeId ?? null,
    occurredAt: new Date(r.occurredAt).toISOString(),
  }));

  return {
    windowDays: days,
    roleFilter,
    generatedAt: new Date().toISOString(),
    overallHealthScore: insights.overallHealthScore,
    overallGrade: insights.overallGrade,
    summary: {
      totalEvents,
      totalVisits,
      totalInteractions,
      totalFrictionEvents,
      frictionRatePct,
      activeSessions: Number(s?.activeSessions ?? 0),
      activeUsers: Number(s?.activeUsers ?? 0),
      medianDwellMs: Number(s?.medianDwellMs ?? 0),
      rageClicks,
      deadClicks,
      uiErrors,
      slowInteractions,
      searchZeroResults,
      flowAbandoned,
    },
    features: insights.features,
    hotspots,
    roleBreakdown,
    trend,
    underutilizedFeatures: insights.underutilizedFeatures,
    recentFrictionEvents,
  };
}

export async function telemetryRoutes(app: FastifyInstance) {
  const telemetryIngestLimiter = createRateLimiter({
    keyPrefix: "ux-telemetry",
    windowMs: 60_000,
    max: 120,
  });

  /**
   * POST /api/telemetry/events
   * Authenticated privacy-safe UX behavior & friction ingestion (batch <= 50).
   */
  app.post(
    "/api/telemetry/events",
    { preHandler: [requireAuth, telemetryIngestLimiter] },
    async (req, reply) => {
      const parsed = IngestUxTelemetryBatchSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.status(400).send({ error: parsed.error.flatten() });
      }

      const actor = req.authUser!;
      const nowMs = Date.now();

      const rows = parsed.data.events.map((ev) => {
        const sanitizedSession =
          sanitizeTelemetryIdentifier(ev.sessionKey, 64) ?? ev.sessionKey.trim().slice(0, 64);
        const viewportClass =
          ev.viewportClass && isUxViewportClass(ev.viewportClass) ? ev.viewportClass : "desktop";

        return {
          sessionKey: sanitizedSession,
          userId: actor.id,
          userRole: actor.role,
          eventType: ev.eventType,
          featureKey: ev.featureKey,
          viewKey: ev.viewKey,
          subTab: ev.subTab ? sanitizeTelemetryIdentifier(ev.subTab, 40) : null,
          targetId: sanitizeTelemetryIdentifier(ev.targetId, 80),
          targetLabel: sanitizeTelemetryIdentifier(ev.targetLabel, 80),
          durationMs: ev.durationMs ?? null,
          statusCode: ev.statusCode ?? null,
          errorCode: sanitizeTelemetryIdentifier(ev.errorCode, 48),
          viewportClass,
          themeId: sanitizeTelemetryIdentifier(ev.themeId, 40),
          metadataJson: sanitizeTelemetryMetadata(ev.metadata),
          occurredAt: clampOccurredAt(ev.occurredAt, nowMs),
        };
      });

      await db.insert(uxTelemetryEvents).values(rows);

      return reply.status(202).send({ accepted: rows.length });
    }
  );

  /**
   * GET /api/telemetry/summary
   * Owner-only usability health, feature friction scores, hotspots, trend, and recommendations.
   */
  app.get(
    "/api/telemetry/summary",
    { preHandler: [requireRole(["owner"])] },
    async (req, reply) => {
      const parsed = UxTelemetryQuerySchema.safeParse(req.query);
      if (!parsed.success) {
        return reply.status(400).send({ error: parsed.error.flatten() });
      }
      const { days, role } = parsed.data;
      return buildUxTelemetryDashboard(days, role);
    }
  );

  /**
   * DELETE /api/telemetry/events
   * Owner-only telemetry purge by age (0 = purge all telemetry rows) with audit log.
   */
  app.delete(
    "/api/telemetry/events",
    { preHandler: [requireRole(["owner"])] },
    async (req, reply) => {
      const rawBody =
        req.body && typeof req.body === "object" && Object.keys(req.body as object).length > 0
          ? req.body
          : req.query;
      const parsed = PurgeUxTelemetrySchema.safeParse(rawBody ?? {});
      if (!parsed.success) {
        return reply.status(400).send({ error: parsed.error.flatten() });
      }

      const { olderThanDays } = parsed.data;
      const actor = req.authUser!;

      const deletedCount = await db.transaction(async (tx) => {
        const deleted =
          olderThanDays === 0
            ? await tx.delete(uxTelemetryEvents).returning({ id: uxTelemetryEvents.id })
            : await tx
                .delete(uxTelemetryEvents)
                .where(
                  lt(
                    uxTelemetryEvents.occurredAt,
                    new Date(Date.now() - olderThanDays * 86_400_000)
                  )
                )
                .returning({ id: uxTelemetryEvents.id });

        await tx.insert(auditLogs).values({
          actor: actor.fullName,
          actorUserId: actor.id,
          action: "ux_telemetry_purge",
          entityType: "ux_telemetry_events",
          entityId: "purge",
          detailsJson: {
            olderThanDays,
            deletedCount: deleted.length,
          },
        });

        return deleted.length;
      });

      return {
        deletedCount,
        olderThanDays,
      };
    }
  );
}
