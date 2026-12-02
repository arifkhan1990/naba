import test from "node:test";
import assert from "node:assert/strict";
import { EventBus, NabaError, type DomainEvent } from "../src/index.js";

function event<T>(type: string, data?: T): DomainEvent<T> {
  return {
    id: `evt_${type}_${Math.random().toString(36).slice(2)}`,
    type,
    version: 1,
    tenantId: "tenant_test",
    occurredAt: new Date().toISOString(),
    source: "test",
    correlationId: "corr_1",
    data: data as T
  };
}

test("publish delivers synchronously in subscription order (exact then wildcard)", () => {
  const bus = new EventBus();
  const seen: string[] = [];
  bus.subscribe("order.created", (e) => { seen.push(`first:${String(e.data)}`); });
  bus.subscribe("order.created", (e) => { seen.push(`second:${String(e.data)}`); });
  bus.subscribe("*", (e) => { seen.push(`wild:${e.type}`); });

  bus.publish(event("order.created", "order_1"));
  assert.deepEqual(seen, ["first:order_1", "second:order_1", "wild:order.created"]);
  assert.equal(bus.history().length, 1);
});

test("re-entrant publishes queue behind the current event", () => {
  const bus = new EventBus();
  const order: string[] = [];
  bus.subscribe("a", (e) => {
    order.push("a1");
    bus.publish(event("b", e.data));
  });
  bus.subscribe("a", () => { order.push("a2"); });
  bus.subscribe("b", () => { order.push("b"); });

  bus.publish(event("a"));
  assert.deepEqual(order, ["a1", "a2", "b"]);
});

test("async handlers are awaited by drain", async () => {
  const bus = new EventBus();
  let resolved = false;
  bus.subscribe("slow", async () => {
    await Promise.resolve();
    resolved = true;
  });
  bus.publish(event("slow"));
  assert.equal(resolved, false);
  await bus.drain();
  assert.equal(resolved, true);
});

test("drain also waits for events published by async handlers", async () => {
  const bus = new EventBus();
  bus.subscribe("kick", async () => {
    await Promise.resolve();
    bus.publish(event("next"));
  });
  bus.subscribe("next", () => undefined);

  bus.publish(event("kick"));
  await bus.drain();
  assert.deepEqual(bus.history().map((entry) => entry.type), ["kick", "next"]);
});

test("handler errors are isolated, recorded and visible via errors()", async () => {
  const bus = new EventBus();
  const seen: string[] = [];
  bus.subscribe("x", () => {
    throw new Error("sync boom");
  });
  bus.subscribe("x", async () => {
    throw new Error("async boom");
  });
  bus.subscribe("x", () => { seen.push("still-ran"); });

  assert.doesNotThrow(() => bus.publish(event("x")));
  await assert.doesNotReject(bus.drain());

  assert.deepEqual(seen, ["still-ran"]);
  assert.equal(bus.errors().length, 2);
  assert.ok(bus.errors().every((entry) => entry.event.type === "x"));
  bus.clearErrors();
  assert.equal(bus.errors().length, 0);
});

test("subscribe returns an idempotent unsubscribe", () => {
  const bus = new EventBus();
  const seen: string[] = [];
  const unsubscribe = bus.subscribe("x", () => { seen.push("hit"); });
  bus.publish(event("x"));
  unsubscribe();
  unsubscribe();
  bus.publish(event("x"));
  assert.deepEqual(seen, ["hit"]);
});

test("history is a snapshot and normalizes missing envelope fields", () => {
  const bus = new EventBus();
  bus.publish({ type: "bare", data: { ok: true } } as unknown as DomainEvent);
  const snapshot = bus.history();
  assert.equal(snapshot.length, 1);
  const first = snapshot[0];
  assert.ok(first);
  assert.match(first.id, /^evt_/);
  assert.equal(first.version, 1);
  assert.equal(first.tenantId, "default");
  assert.equal(first.source, "naba");
  assert.equal(first.correlationId, first.id);

  (snapshot as DomainEvent[]).push(event("extra"));
  assert.equal(bus.history().length, 1);
});

test("publishing without a type fails with EVENT_TYPE_REQUIRED", () => {
  const bus = new EventBus();
  assert.throws(
    () => bus.publish({ data: 1 } as unknown as DomainEvent),
    (error: unknown) => error instanceof NabaError && error.code === "EVENT_TYPE_REQUIRED"
  );
});

test("historyLimit caps retained history", () => {
  const bus = new EventBus({ historyLimit: 2 });
  bus.publish(event("a"));
  bus.publish(event("b"));
  bus.publish(event("c"));
  assert.deepEqual(bus.history().map((entry) => entry.type), ["b", "c"]);
});
