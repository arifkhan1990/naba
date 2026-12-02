import { NabaError } from "./errors.js";
import { createId } from "./id.js";
import type { DomainEvent, EventHandler, Logger } from "./types.js";

export interface EventBusOptions {
  logger?: Logger;
  /** Cap retained history. 0 (default) keeps all events. */
  historyLimit?: number;
}

export interface EventBusError {
  event: DomainEvent;
  error: unknown;
}

/**
 * In-process, synchronous, ordered domain event bus.
 *
 * Behaviour contract:
 * - `publish` records the event, then delivers it to subscribed handlers in
 *   subscription order before returning (re-entrant publishes queue behind the
 *   current event so ordering is stable).
 * - Async handlers are started immediately but awaited by `drain()`.
 * - Handler failures are **isolated**: a throw or rejection never stops other
 *   handlers, never rejects `publish`, and never produces an unhandled
 *   rejection. The failure is recorded and available through `errors()`.
 *   `drain()` deliberately does not rethrow, because one bad subscriber must not
 *   roll back an already-persisted checkout.
 */
export class EventBus {
  private readonly handlers = new Map<string, Set<EventHandler<never>>>();
  private readonly delivered: DomainEvent[] = [];
  private readonly queue: DomainEvent[] = [];
  private readonly pending = new Set<Promise<void>>();
  private readonly recordedErrors: EventBusError[] = [];
  private readonly logger?: Logger;
  private readonly historyLimit: number;
  private dispatching = false;

  constructor(options: EventBusOptions = {}) {
    this.logger = options.logger;
    this.historyLimit = options.historyLimit ?? 0;
    if (this.historyLimit < 0) {
      throw new NabaError("EVENT_HISTORY_INVALID", "historyLimit must be >= 0");
    }
  }

  publish<T>(event: DomainEvent<T>): void {
    const normalized = normalizeEvent(event);
    this.delivered.push(normalized);
    if (this.historyLimit > 0 && this.delivered.length > this.historyLimit) {
      this.delivered.splice(0, this.delivered.length - this.historyLimit);
    }
    this.queue.push(normalized);
    if (!this.dispatching) this.flush();
  }

  subscribe<T>(type: string, handler: EventHandler<T>): () => void {
    const key = String(type).trim();
    if (!key) throw new NabaError("EVENT_TYPE_REQUIRED", "Event type is required", { status: 400 });
    if (typeof handler !== "function") {
      throw new NabaError("EVENT_HANDLER_INVALID", "Event handler must be a function", { status: 400 });
    }
    let set = this.handlers.get(key);
    if (!set) {
      set = new Set();
      this.handlers.set(key, set);
    }
    const typed = handler as EventHandler<never>;
    set.add(typed);
    let active = true;
    return () => {
      if (!active) return;
      active = false;
      set?.delete(typed);
      if (set && set.size === 0) this.handlers.delete(key);
    };
  }

  history(): readonly DomainEvent[] {
    return [...this.delivered];
  }

  async drain(): Promise<void> {
    for (;;) {
      if (this.queue.length > 0) {
        this.flush();
        continue;
      }
      if (this.pending.size === 0) break;
      await Promise.allSettled([...this.pending]);
    }
  }

  /** Handler failures captured since the last `clearErrors()`. */
  errors(): readonly EventBusError[] {
    return [...this.recordedErrors];
  }

  clearErrors(): void {
    this.recordedErrors.length = 0;
  }

  private flush(): void {
    this.dispatching = true;
    try {
      while (this.queue.length > 0) {
        const event = this.queue.shift();
        if (!event) break;
        const subscribers = [
          ...(this.handlers.get(event.type) ?? []),
          ...(this.handlers.get("*") ?? [])
        ];
        for (const handler of subscribers) {
          try {
            const result = (handler as EventHandler)(event);
            if (isPromiseLike(result)) {
              const tracked = Promise.resolve(result)
                .then(() => undefined)
                .catch((error: unknown) => {
                  this.recordError(event, error);
                });
              this.pending.add(tracked);
              void tracked.then(() => {
                this.pending.delete(tracked);
              });
            }
          } catch (error) {
            this.recordError(event, error);
          }
        }
      }
    } finally {
      this.dispatching = false;
    }
  }

  private recordError(event: DomainEvent, error: unknown): void {
    const entry: EventBusError = { event, error };
    this.recordedErrors.push(entry);
    this.logger?.error("event handler failed", {
      eventId: event.id,
      eventType: event.type,
      error: error instanceof Error ? error.message : String(error)
    });
  }
}

function isPromiseLike<T>(value: T | Promise<T> | void): value is Promise<T> {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as { then?: unknown }).then === "function"
  );
}

function normalizeEvent<T>(event: DomainEvent<T>): DomainEvent<T> {
  if (!event || typeof event !== "object") {
    throw new NabaError("EVENT_INVALID", "Event must be an object", { status: 400 });
  }
  const source = event as Partial<DomainEvent<T>>;
  if (typeof source.type !== "string" || !source.type.trim()) {
    throw new NabaError("EVENT_TYPE_REQUIRED", "Event type is required", { status: 400 });
  }
  const id = typeof source.id === "string" && source.id ? source.id : createId("evt");
  return {
    id,
    type: source.type.trim(),
    version: typeof source.version === "number" ? source.version : 1,
    tenantId: typeof source.tenantId === "string" ? source.tenantId : "default",
    occurredAt:
      typeof source.occurredAt === "string" ? source.occurredAt : new Date().toISOString(),
    source: typeof source.source === "string" ? source.source : "naba",
    correlationId:
      typeof source.correlationId === "string" && source.correlationId
        ? source.correlationId
        : id,
    data: source.data as T
  };
}
