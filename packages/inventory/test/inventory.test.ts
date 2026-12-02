import assert from "node:assert/strict";
import test from "node:test";
import { createInventoryModule } from "../src/index.js";

test("inventory lists seed and reports available stock", () => {
  const inventory = createInventoryModule({
    seed: [{ sku: "A", productId: "p1", name: "A", quantity: 5 }]
  });
  assert.equal(inventory.service.available("A"), 5);
  assert.equal(inventory.service.list().length, 1);
  assert.equal(inventory.service.get("missing"), undefined);
});

test("reserve is atomic and enforces stock", () => {
  const inventory = createInventoryModule({
    seed: [{ sku: "A", productId: "p1", name: "A", quantity: 3 }]
  });
  const reservation = inventory.service.reserve([{ sku: "A", quantity: 2 }], "order_1");
  assert.equal(inventory.service.available("A"), 1);
  assert.equal(reservation.status, "reserved");

  assert.throws(
    () => inventory.service.reserve([{ sku: "A", quantity: 2 }], "order_2"),
    (error: unknown) => (error as { code?: string }).code === "INSUFFICIENT_STOCK"
  );
  assert.equal(inventory.service.available("A"), 1);
});

test("concurrent reservations of the last unit cannot oversell", () => {
  const inventory = createInventoryModule({
    seed: [{ sku: "A", productId: "p1", name: "A", quantity: 1 }]
  });
  const results = ["o1", "o2", "o3"].map((ref) => {
    try {
      inventory.service.reserve([{ sku: "A", quantity: 1 }], ref);
      return "ok";
    } catch {
      return "rejected";
    }
  });
  assert.deepEqual(results, ["ok", "rejected", "rejected"]);
  assert.equal(inventory.service.available("A"), 0);
});

test("commit decrements quantity and release returns stock", () => {
  const inventory = createInventoryModule({
    seed: [{ sku: "A", productId: "p1", name: "A", quantity: 5 }]
  });
  const first = inventory.service.reserve([{ sku: "A", quantity: 2 }], "o1");
  inventory.service.commit(first.id);
  assert.equal(inventory.service.available("A"), 3);
  assert.equal(inventory.service.get("A")?.reserved, 0);

  const second = inventory.service.reserve([{ sku: "A", quantity: 2 }], "o2");
  inventory.service.release(second.id);
  assert.equal(inventory.service.available("A"), 3);

  inventory.service.restock("A", 4);
  assert.equal(inventory.service.available("A"), 7);
  assert.throws(() => inventory.service.commit(first.id));
});
