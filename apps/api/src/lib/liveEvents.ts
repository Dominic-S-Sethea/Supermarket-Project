import { EventEmitter } from "node:events";
import type {
  LiveLowStockEventDto,
  LiveLowStockResolvedEventDto,
  LiveStockUpdateEventDto,
} from "@supermarket/shared";

export type LiveStockEventType = "stock_updated" | "low_stock_alert" | "low_stock_resolved";

class SafeLiveEventEmitter extends EventEmitter {
  override emit(eventName: string | symbol, ...args: unknown[]): boolean {
    if (eventName === "error" && this.listenerCount("error") === 0) {
      return false;
    }
    const listeners = this.rawListeners(eventName);
    if (listeners.length === 0) {
      return false;
    }
    for (const listener of listeners) {
      try {
        const result = Reflect.apply(listener, this, args) as unknown;
        if (
          result !== null &&
          typeof result === "object" &&
          typeof (result as PromiseLike<unknown>).then === "function"
        ) {
          void Promise.resolve(result).catch((err) => {
            console.error(
              `[liveEvents] isolated async listener error on ${String(eventName)}:`,
              err
            );
          });
        }
      } catch (err) {
        console.error(`[liveEvents] isolated listener error on ${String(eventName)}:`, err);
      }
    }
    return true;
  }
}

export const liveStockEvents: EventEmitter = new SafeLiveEventEmitter();
// Support up to 200 concurrent SSE / test subscribers without listener leak warnings.
liveStockEvents.setMaxListeners(200);
liveStockEvents.on("error", (err) => {
  console.error("[liveEvents] bus error isolated:", err);
});

export function emitStockUpdated(evt: LiveStockUpdateEventDto): void {
  liveStockEvents.emit("stock_updated", evt);
}

export function emitLowStockAlert(evt: LiveLowStockEventDto): void {
  liveStockEvents.emit("low_stock_alert", evt);
}

export function emitLowStockResolved(evt: LiveLowStockResolvedEventDto): void {
  liveStockEvents.emit("low_stock_resolved", evt);
}
