import {
  generateUuidV7,
  type LiveLowStockEventDto,
  type LiveLowStockResolvedEventDto,
  type LiveStockUpdateEventDto,
} from "@supermarket/shared";
import { and, eq, gt, isNull } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { env } from "../config/env.js";
import { db, userSessions, users } from "../db/index.js";
import { liveStockEvents } from "../lib/liveEvents.js";
import { requireAuth } from "../plugins/auth.js";
import { registerActiveSseResponse } from "../plugins/metrics.js";

const SSE_KEEPALIVE_MS = 25_000;
const SSE_SESSION_REVALIDATE_MS = 60_000;
const SSE_MAX_STREAM_TTL_MS = 4 * 60 * 60 * 1000;
const MAX_SSE_GLOBAL_CONNECTIONS = 100;
const MAX_SSE_PER_USER = 5;

export async function liveEventRoutes(app: FastifyInstance) {
  let activeSseGlobal = 0;
  const activeSseByUser = new Map<string, number>();

  /**
   * GET /api/events/stock-stream
   * Live SSE stock & low-stock event bus with CORS/security headers, metrics tracking,
   * role-aware wholesale cost redaction, 25s unref'd keepalive ping, and clean disconnect teardown.
   */
  app.get(
    "/api/events/stock-stream",
    { preHandler: [requireAuth] },
    async (req, reply) => {
      const user = req.authUser!;
      const userCount = activeSseByUser.get(user.id) ?? 0;
      if (activeSseGlobal >= MAX_SSE_GLOBAL_CONNECTIONS || userCount >= MAX_SSE_PER_USER) {
        return reply.status(429).send({
          error: "Too many active live event streams. Close an existing tab or retry shortly.",
        });
      }
      activeSseGlobal += 1;
      activeSseByUser.set(user.id, userCount + 1);

      reply.hijack();
      const rawRes = reply.raw;
      const origin = req.headers.origin;

      const headers: Record<string, string> = {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-store, no-cache, private, no-transform",
        Connection: "keep-alive",
        "X-Accel-Buffering": "no",
        "X-Request-Id": req.correlationId || generateUuidV7(),
        "X-Content-Type-Options": "nosniff",
        "X-Frame-Options": "DENY",
        "Referrer-Policy": "same-origin",
        "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
        "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
      };
      if (req.protocol === "https" || (env.isProduction && env.cookieSecure)) {
        headers["Strict-Transport-Security"] = "max-age=31536000; includeSubDomains";
      }
      if (origin && app.allowedOrigins.has(origin)) {
        headers["Access-Control-Allow-Origin"] = origin;
        headers["Access-Control-Allow-Credentials"] = "true";
        headers.Vary = "Origin";
      }

      rawRes.writeHead(200, headers);
      rawRes.flushHeaders?.();
      const finishSseMetric = registerActiveSseResponse(rawRes, "stock_events");

      const redactCosts = user.role === "cashier" || user.role === "stock_clerk";
      const sessionJti = req.sessionJti;

      let closed = false;
      let revalidatingSession = false;
      let keepAliveTimer: ReturnType<typeof setInterval> | null = null;
      let sessionCheckTimer: ReturnType<typeof setInterval> | null = null;
      let ttlTimer: ReturnType<typeof setTimeout> | null = null;

      const onStockUpdated = (evt: LiveStockUpdateEventDto) => {
        if (closed) return;
        sendNamedEvent("stock_updated", evt);
      };
      const onLowStockAlert = (evt: LiveLowStockEventDto) => {
        if (closed) return;
        sendNamedEvent(
          "low_stock_alert",
          redactCosts && evt ? { ...evt, estimatedOrderCostCents: null } : evt
        );
      };
      const onLowStockResolved = (evt: LiveLowStockResolvedEventDto) => {
        if (closed) return;
        sendNamedEvent("low_stock_resolved", evt);
      };

      const onReqClose = () => {
        cleanup(rawRes.writableEnded ? "completed" : "aborted");
      };
      const onReqError = () => cleanup("error");
      const onResError = () => cleanup("error");
      const onResClose = () => cleanup("completed");
      const onResFinish = () => cleanup("completed");

      const cleanup = (outcome: "completed" | "error" | "aborted") => {
        if (closed) return;
        closed = true;
        activeSseGlobal = Math.max(0, activeSseGlobal - 1);
        const cur = activeSseByUser.get(user.id) ?? 0;
        if (cur <= 1) {
          activeSseByUser.delete(user.id);
        } else {
          activeSseByUser.set(user.id, cur - 1);
        }
        if (keepAliveTimer) {
          clearInterval(keepAliveTimer);
          keepAliveTimer = null;
        }
        if (sessionCheckTimer) {
          clearInterval(sessionCheckTimer);
          sessionCheckTimer = null;
        }
        if (ttlTimer) {
          clearTimeout(ttlTimer);
          ttlTimer = null;
        }
        liveStockEvents.off("stock_updated", onStockUpdated);
        liveStockEvents.off("low_stock_alert", onLowStockAlert);
        liveStockEvents.off("low_stock_resolved", onLowStockResolved);
        req.raw.off("close", onReqClose);
        req.raw.off("error", onReqError);
        rawRes.off("error", onResError);
        rawRes.off("close", onResClose);
        rawRes.off("finish", onResFinish);
        finishSseMetric(outcome);
      };

      function sendNamedEvent(eventName: string, payload: unknown) {
        if (closed || rawRes.writableEnded || rawRes.destroyed) return;
        try {
          rawRes.write(`event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`);
        } catch {
          cleanup("error");
        }
      }

      const closeStream = (
        outcome: "completed" | "error" | "aborted",
        eventName?: string,
        payload?: unknown
      ) => {
        if (closed) return;
        if (eventName) {
          sendNamedEvent(eventName, payload);
        }
        cleanup(outcome);
        try {
          if (!rawRes.writableEnded && !rawRes.destroyed) {
            rawRes.end();
          }
        } catch {
          // ignore socket close errors
        }
      };

      liveStockEvents.on("stock_updated", onStockUpdated);
      liveStockEvents.on("low_stock_alert", onLowStockAlert);
      liveStockEvents.on("low_stock_resolved", onLowStockResolved);

      keepAliveTimer = setInterval(() => {
        if (closed || rawRes.writableEnded || rawRes.destroyed) {
          cleanup("completed");
          return;
        }
        try {
          rawRes.write(": ping\n\n");
        } catch {
          cleanup("error");
        }
      }, SSE_KEEPALIVE_MS);
      keepAliveTimer.unref?.();

      if (sessionJti) {
        sessionCheckTimer = setInterval(() => {
          if (closed || revalidatingSession || rawRes.writableEnded || rawRes.destroyed) {
            return;
          }
          revalidatingSession = true;
          void db
            .select({ jti: userSessions.jti })
            .from(userSessions)
            .innerJoin(users, eq(userSessions.userId, users.id))
            .where(
              and(
                eq(userSessions.jti, sessionJti),
                eq(userSessions.userId, user.id),
                eq(users.active, true),
                isNull(userSessions.revokedAt),
                gt(userSessions.expiresAt, new Date())
              )
            )
            .limit(1)
            .then(([sessionRow]) => {
              if (closed) return;
              if (!sessionRow) {
                closeStream("completed", "session_expired", {
                  reason: "Session expired or revoked. Please sign in again.",
                });
              }
            })
            .catch((err: unknown) => {
              req.log.warn({ err }, "SSE stock stream session revalidation failed");
            })
            .finally(() => {
              revalidatingSession = false;
            });
        }, SSE_SESSION_REVALIDATE_MS);
        sessionCheckTimer.unref?.();
      }

      ttlTimer = setTimeout(() => {
        closeStream("completed", "stream_timeout", {
          reason: "Maximum SSE stream TTL reached. Please reconnect.",
        });
      }, SSE_MAX_STREAM_TTL_MS);
      ttlTimer.unref?.();

      req.raw.on("close", onReqClose);
      req.raw.on("error", onReqError);
      rawRes.on("error", onResError);
      rawRes.on("close", onResClose);
      rawRes.on("finish", onResFinish);

      sendNamedEvent("connected", {
        ok: true,
        userId: user.id,
        role: user.role,
        serverTime: new Date().toISOString(),
      });
    }
  );
}
