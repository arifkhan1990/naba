import assert from "node:assert/strict";
import test from "node:test";
import { defineConfig } from "@nabasolution/core";
import type { Logger } from "@nabasolution/core";
import { createApp } from "@nabasolution/runtime";
import { createInventoryModule } from "../src/index.js";
import { createDurableStore } from "./durable-store.js";

const silent: Logger = {
  debug() {},
  info() {},
  warn() {},
  error() {},
  child() {
    return silent;
  }
};

function config() {
  return defineConfig({
    app: { name: "inventory-persistence", environment: "test" },
    country: { primary: "BD", supported: ["BD"] },
    modules: ["inventory"],
    integrations: { payments: [], shipping: [] }
  });
}

const seed = [
  { sku: "A", productId: "p1", name: "Alpha", quantity: 5 },
  { sku: "B", productId: "p2", name: "Beta", quantity: 2 }
];

test("inventory state survives restart and is not re-seeded", async () => {
  const store = createDurableStore();
  const first = createInventoryModule({ seed, store });
  const firstApp = createApp({ config: config(), modules: [first], logger: silent });
  const initial = await firstApp.handle(new Request("http://localhost/api/inventory"));
  assert.equal(initial.status, 200);
  assert.equal(
    ((await initial.json()) as { items: unknown[] }).items.length,
    2
  );

  const reservation = first.service.reserve([{ sku: "A", quantity: 2 }], "ord_1");
  await first.stop?.();

  const second = createInventoryModule({ seed, store });
  const secondApp = createApp({ config: config(), modules: [second], logger: silent });
  const restored = await secondApp.handle(new Request("http://localhost/api/inventory"));
  assert.equal(restored.status, 200);
  const body = (await restored.json()) as {
    items: Array<{ sku: string; quantity: number; reserved: number }>;
  };
  assert.equal(body.items.length, 2, "seed must not be applied twice");
  assert.equal(body.items.find((item) => item.sku === "A")?.quantity, 5);
  assert.equal(body.items.find((item) => item.sku === "A")?.reserved, 2);
  assert.equal(second.service.available("A"), 3);

  // Reservations survive too: committing after restart is legal.
  second.service.commit(reservation.id);
  assert.equal(second.service.available("A"), 3);
  assert.equal(second.service.get("A")?.reserved, 0);
  assert.equal(second.service.get("A")?.quantity, 3);
  await second.stop?.();
});

test("release and restock after restart persist", async () => {
  const store = createDurableStore();
  const first = createInventoryModule({ seed, store });
  const firstApp = createApp({ config: config(), modules: [first], logger: silent });
  await firstApp.handle(new Request("http://localhost/api/inventory"));
  const reservation = first.service.reserve([{ sku: "B", quantity: 1 }], "ord_2");
  await first.stop?.();

  const second = createInventoryModule({ seed, store });
  const secondApp = createApp({ config: config(), modules: [second], logger: silent });
  await secondApp.handle(new Request("http://localhost/api/inventory"));
  assert.equal(second.service.available("B"), 1);
  second.service.release(reservation.id);
  assert.equal(second.service.available("B"), 2);
  second.service.restock("A", 3);
  await second.stop?.();

  const third = createInventoryModule({ seed, store });
  const thirdApp = createApp({ config: config(), modules: [third], logger: silent });
  await thirdApp.handle(new Request("http://localhost/api/inventory"));
  assert.equal(third.service.available("B"), 2);
  assert.equal(third.service.get("A")?.quantity, 8);
});

test("unknown snapshot versions fail loudly", async () => {
  const store = createDurableStore();
  await store.save("inventory", { version: 99, stock: [], reservations: [] });
  const inventory = createInventoryModule({ seed, store });
  const app = createApp({ config: config(), modules: [inventory], logger: silent });
  const response = await app.handle(new Request("http://localhost/api/health"));
  assert.equal(response.status, 500);
  const body = (await response.json()) as { error: { code: string } };
  assert.equal(body.error.code, "STORE_VERSION_UNSUPPORTED");
});

test("no store keeps the original in-memory behaviour", async () => {
  const inventory = createInventoryModule({ seed });
  assert.equal(inventory.service.available("A"), 5);
  inventory.service.reserve([{ sku: "A", quantity: 1 }], "ord_3");
  assert.equal(inventory.service.available("A"), 4);
  await inventory.stop?.();
});
