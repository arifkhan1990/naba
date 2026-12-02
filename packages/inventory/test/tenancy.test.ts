import assert from "node:assert/strict";
import test from "node:test";
import { DEFAULT_TENANT, defineConfig, NabaError } from "@nabasolution/core";
import type { EventBus, Logger, NabaModule } from "@nabasolution/core";
import { createApp } from "@nabasolution/runtime";
import { createInventoryModule } from "../src/index.js";
import { createDurableStore } from "./durable-store.js";

process.env.NABA_ALLOW_TENANT_HEADER = "1";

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
    app: { name: "inventory-tenancy", environment: "test" },
    country: { primary: "BD", supported: ["BD"] },
    modules: ["inventory"],
    integrations: { payments: [], shipping: [] }
  });
}

const seed = [{ sku: "A", productId: "p1", name: "Alpha", quantity: 5 }];

function code(error: unknown): string | undefined {
  return error instanceof NabaError ? error.code : undefined;
}

test("inventory reservations and stock are isolated per tenant", () => {
  const inventory = createInventoryModule({ seed });

  assert.equal(inventory.service.available("A"), 5);
  assert.equal(inventory.service.available("A", "acme"), 5);

  const reservation = inventory.service.reserve([{ sku: "A", quantity: 2 }], "ord_acme", "acme");
  assert.equal(reservation.tenantId, "acme");
  assert.equal(inventory.service.available("A", "acme"), 3);
  assert.equal(inventory.service.available("A"), 5, "default stock must not change");
  assert.equal(inventory.service.get("A", "acme")?.reserved, 2);
  assert.equal(inventory.service.get("A")?.reserved, 0);
  assert.equal(inventory.service.list("acme").length, 1);
  assert.equal(inventory.service.list().length, 1);

  // Case/whitespace normalization maps to the same tenant.
  assert.equal(inventory.service.available("A", " ACME "), 3);

  // A reservation id from one tenant is a 404 for another.
  assert.throws(
    () => inventory.service.commit(reservation.id, "other"),
    (error: unknown) => code(error) === "RESERVATION_NOT_FOUND"
  );
  assert.throws(
    () => inventory.service.release(reservation.id),
    (error: unknown) => code(error) === "RESERVATION_NOT_FOUND"
  );
  assert.throws(
    () => inventory.service.commit(reservation.id, DEFAULT_TENANT),
    (error: unknown) => code(error) === "RESERVATION_NOT_FOUND"
  );

  inventory.service.commit(reservation.id, "acme");
  assert.equal(inventory.service.available("A", "acme"), 3);
  assert.equal(inventory.service.get("A", "acme")?.quantity, 3);
  assert.equal(inventory.service.get("A")?.quantity, 5);

  inventory.service.restock("A", 4, "acme");
  assert.equal(inventory.service.available("A", "acme"), 7);
  assert.equal(inventory.service.available("A"), 5);

  inventory.service.restock("A", 1);
  assert.equal(inventory.service.available("A"), 6);
  assert.equal(inventory.service.available("A", "acme"), 7);
});

test("inventory events carry the operation tenant", async () => {
  let bus: EventBus | undefined;
  const capture: NabaModule = {
    name: "event-capture",
    register(context) {
      bus = context.events;
    }
  };
  const inventory = createInventoryModule({ seed });
  const app = createApp({ config: config(), modules: [capture, inventory], logger: silent });
  await app.handle(new Request("http://localhost/api/health"));

  inventory.service.reserve([{ sku: "A", quantity: 1 }], "ord_acme", "acme");
  inventory.service.reserve([{ sku: "A", quantity: 1 }], "ord_default");
  const events = bus?.history().filter((event) => event.type === "inventory.reserved") ?? [];
  assert.equal(events.length, 2);
  assert.equal(events[0]?.tenantId, "acme");
  assert.equal(events[1]?.tenantId, "default");
});

test("inventory route stock is scoped by the runtime tenant header", async () => {
  const inventory = createInventoryModule({ seed });
  const app = createApp({ config: config(), modules: [inventory], logger: silent });

  const acme = await app.handle(
    new Request("http://localhost/api/inventory", {
      headers: { "x-naba-tenant": "acme" }
    })
  );
  assert.equal(acme.status, 200);
  const acmeBody = (await acme.json()) as { items: Array<{ sku: string; quantity: number }> };
  assert.equal(acmeBody.items.find((item) => item.sku === "A")?.quantity, 5);

  inventory.service.restock("A", 2, "acme");
  const after = await app.handle(
    new Request("http://localhost/api/inventory", {
      headers: { "x-naba-tenant": "acme" }
    })
  );
  assert.equal(
    ((await after.json()) as { items: Array<{ sku: string; quantity: number }> }).items.find(
      (item) => item.sku === "A"
    )?.quantity,
    7
  );

  const fallback = await app.handle(new Request("http://localhost/api/inventory"));
  assert.equal(
    ((await fallback.json()) as { items: Array<{ sku: string; quantity: number }> }).items.find(
      (item) => item.sku === "A"
    )?.quantity,
    5
  );
});

test("two tenants survive restart independently", async () => {
  const store = createDurableStore();
  const first = createInventoryModule({ seed, store });
  const firstApp = createApp({ config: config(), modules: [first], logger: silent });
  await firstApp.handle(new Request("http://localhost/api/health"));

  const reservation = first.service.reserve([{ sku: "A", quantity: 2 }], "ord_acme", "acme");
  first.service.restock("A", 1);
  await first.stop?.();

  const second = createInventoryModule({ seed, store });
  const secondApp = createApp({ config: config(), modules: [second], logger: silent });
  await secondApp.handle(new Request("http://localhost/api/health"));

  assert.equal(second.service.list().length, 1, "seed must not be applied twice");
  assert.equal(second.service.get("A")?.quantity, 6);
  assert.equal(second.service.get("A")?.reserved, 0);
  assert.equal(second.service.get("A", "acme")?.quantity, 5);
  assert.equal(second.service.get("A", "acme")?.reserved, 2);
  assert.equal(second.service.available("A"), 6);
  assert.equal(second.service.available("A", "acme"), 3);

  // Reservations remain scoped across restart.
  assert.throws(
    () => second.service.release(reservation.id, "other"),
    (error: unknown) => code(error) === "RESERVATION_NOT_FOUND"
  );
  second.service.release(reservation.id, "acme");
  assert.equal(second.service.available("A", "acme"), 5);
  assert.equal(second.service.available("A"), 6);
  await second.stop?.();
});

test("version 1 snapshots migrate into the default tenant", async () => {
  const store = createDurableStore();
  await store.save("inventory", {
    version: 1,
    stock: [{ sku: "A", productId: "p1", name: "Alpha", quantity: 4, reserved: 1 }],
    reservations: [
      {
        id: "rsv_legacy",
        reference: "ord_legacy",
        items: [{ sku: "A", quantity: 1 }],
        status: "reserved",
        createdAt: "2026-01-01T00:00:00.000Z"
      }
    ]
  });

  const inventory = createInventoryModule({ seed, store });
  const app = createApp({ config: config(), modules: [inventory], logger: silent });
  const response = await app.handle(new Request("http://localhost/api/health"));
  assert.equal(response.status, 200);

  assert.equal(inventory.service.get("A")?.quantity, 4);
  assert.equal(inventory.service.get("A")?.reserved, 1);
  assert.equal(inventory.service.available("A"), 3);
  assert.equal(inventory.service.list("acme").length, 1, "a new tenant lazily uses the seed");
  assert.equal(inventory.service.available("A", "acme"), 5);

  // The legacy reservation now belongs to "default" (and only there).
  inventory.service.commit("rsv_legacy");
  assert.equal(inventory.service.available("A"), 3);
  assert.equal(inventory.service.get("A")?.quantity, 3);
  assert.throws(
    () => inventory.service.commit("rsv_legacy", "acme"),
    (error: unknown) => code(error) === "RESERVATION_NOT_FOUND"
  );
  await inventory.stop?.();
});
