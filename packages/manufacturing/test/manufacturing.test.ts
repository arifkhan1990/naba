import assert from "node:assert/strict";
import test from "node:test";
import { defineConfig, NabaError } from "@nabasolution/core";
import type { EventBus, Logger, NabaModule } from "@nabasolution/core";
import { createApp } from "@nabasolution/runtime";
import { createInventoryModule } from "@nabasolution/inventory";
import { createManufacturingModule } from "../src/index.js";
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
    app: { name: "manufacturing-test", environment: "test" },
    country: { primary: "US", supported: ["US"] },
    modules: ["manufacturing"],
    integrations: { payments: [], shipping: [] }
  });
}

function code(error: unknown): string | undefined {
  return error instanceof NabaError ? error.code : undefined;
}

function bomInput(productId = "FG-1") {
  return {
    productId,
    name: `BOM ${productId}`,
    outputQuantity: 1,
    lines: [
      { componentId: "MAT-A", description: "Steel", quantity: 2, scrapPercent: 10 },
      { componentId: "MAT-B", description: "Paint", quantity: 1 }
    ]
  };
}

test("BOM activation, material requirements and routing validation", () => {
  const manufacturing = createManufacturingModule();
  const center = manufacturing.service.createWorkCenter({
    name: "Assembly",
    capacityPerDay: 16,
    costPerHour: 5000
  });
  const bom = manufacturing.service.createBom(bomInput());
  assert.equal(bom.status, "draft");
  assert.equal(bom.lines.length, 2);

  const second = manufacturing.service.createBom({
    ...bomInput(),
    version: "2"
  });
  manufacturing.service.activateBom(bom.id);
  assert.equal(manufacturing.service.getBom(bom.id)?.status, "active");
  manufacturing.service.activateBom(second.id);
  assert.equal(manufacturing.service.getBom(bom.id)?.status, "archived");
  assert.equal(manufacturing.service.getBom(second.id)?.status, "active");

  const requirements = manufacturing.service.materialRequirements(second.id, 10);
  assert.deepEqual(requirements, [
    { componentId: "MAT-A", description: "Steel", quantity: 22 },
    { componentId: "MAT-B", description: "Paint", quantity: 10 }
  ]);

  const routing = manufacturing.service.createRouting({
    productId: "FG-1",
    name: "FG-1 route",
    operations: [
      { name: "Cut", workCenterId: center.id, setupMinutes: 10, runMinutesPerUnit: 2 },
      { name: "Assemble", workCenterId: center.id, setupMinutes: 5, runMinutesPerUnit: 4 }
    ]
  });
  assert.equal(routing.operations[0]?.sequence, 10);
  assert.equal(routing.operations[1]?.sequence, 20);

  assert.throws(
    () =>
      manufacturing.service.createRouting({
        productId: "FG-1",
        name: "Bad route",
        operations: [
          { sequence: 10, name: "A", workCenterId: center.id },
          { sequence: 10, name: "B", workCenterId: center.id }
        ]
      }),
    (error: unknown) => code(error) === "DUPLICATE_OPERATION_SEQUENCE"
  );
  assert.throws(
    () =>
      manufacturing.service.createRouting({
        productId: "FG-1",
        name: "Missing center",
        operations: [{ name: "A", workCenterId: "wc_missing" }]
      }),
    (error: unknown) => code(error) === "WORK_CENTER_NOT_FOUND"
  );
  assert.throws(
    () => manufacturing.service.createBom({ ...bomInput(), lines: [] }),
    (error: unknown) => code(error) === "VALIDATION_ERROR"
  );
});

test("work order lifecycle, production reports and quality inspections", () => {
  const manufacturing = createManufacturingModule();
  const bom = manufacturing.service.createBom(bomInput());
  manufacturing.service.activateBom(bom.id);

  const order = manufacturing.service.createWorkOrder({
    productId: "FG-1",
    bomId: bom.id,
    quantity: 10,
    plannedStart: "2026-12-05"
  });
  assert.equal(order.number, "WO-0001");
  assert.equal(order.status, "draft");
  assert.equal(order.materials[0]?.quantity, 22);

  assert.throws(
    () => manufacturing.service.reportProduction({ workOrderId: order.id, quantityProduced: 1 }),
    (error: unknown) => code(error) === "INVALID_WORK_ORDER_STATE"
  );

  manufacturing.service.releaseWorkOrder(order.id);
  assert.equal(manufacturing.service.getWorkOrder(order.id)?.status, "released");
  assert.equal(manufacturing.service.releaseWorkOrder(order.id).status, "released");

  manufacturing.service.startWorkOrder(order.id);
  assert.equal(manufacturing.service.getWorkOrder(order.id)?.status, "in_progress");
  assert.throws(
    () => manufacturing.service.reportProduction({ workOrderId: order.id, quantityProduced: 11 }),
    (error: unknown) => code(error) === "OVER_PRODUCTION"
  );

  const first = manufacturing.service.reportProduction({
    workOrderId: order.id,
    quantityProduced: 4,
    quantityScrapped: 1
  });
  assert.equal(first.quantityProduced, 4);
  assert.equal(manufacturing.service.getWorkOrder(order.id)?.producedQuantity, 4);
  assert.equal(manufacturing.service.getWorkOrder(order.id)?.scrappedQuantity, 1);
  assert.equal(manufacturing.service.getWorkOrder(order.id)?.status, "in_progress");

  const second = manufacturing.service.reportProduction({
    workOrderId: order.id,
    quantityProduced: 5
  });
  assert.equal(second.quantityProduced, 5);
  const completed = manufacturing.service.getWorkOrder(order.id);
  assert.equal(completed?.status, "completed");
  assert.equal(completed?.producedQuantity, 9);
  assert.equal(completed?.scrappedQuantity, 1);
  assert.ok(completed?.actualEnd);

  assert.throws(
    () => manufacturing.service.cancelWorkOrder(order.id),
    (error: unknown) => code(error) === "WORK_ORDER_COMPLETED"
  );

  const inspection = manufacturing.service.createInspection({
    workOrderId: order.id,
    type: "final",
    sampleSize: 5
  });
  assert.equal(inspection.status, "pending");
  const passed = manufacturing.service.completeInspection(inspection.id, "passed");
  assert.equal(passed.status, "passed");
  assert.equal(manufacturing.service.completeInspection(inspection.id, "failed").status, "passed");

  const summary = manufacturing.service.summary();
  assert.equal(summary.completed, 1);
  assert.equal(summary.producedQuantity, 9);
  assert.equal(summary.scrappedQuantity, 1);
  assert.equal(summary.scrapRate, 10);
  assert.equal(summary.activeBoms, 1);
});

test("inventory integration reserves materials and restocks finished goods", () => {
  const inventory = createInventoryModule({
    seed: [
      { sku: "MAT-A", productId: "mat_a", name: "Steel", quantity: 20 },
      { sku: "MAT-B", productId: "mat_b", name: "Paint", quantity: 10 },
      { sku: "FG-1", productId: "FG-1", name: "Finished", quantity: 0 }
    ]
  });
  const manufacturing = createManufacturingModule({ inventory: inventory.service });
  const bom = manufacturing.service.createBom({
    productId: "FG-1",
    name: "FG BOM",
    lines: [
      { componentId: "MAT-A", quantity: 2 },
      { componentId: "MAT-B", quantity: 1 }
    ]
  });
  manufacturing.service.activateBom(bom.id);
  const order = manufacturing.service.createWorkOrder({
    productId: "FG-1",
    bomId: bom.id,
    quantity: 5
  });
  manufacturing.service.releaseWorkOrder(order.id);

  const started = manufacturing.service.startWorkOrder(order.id);
  assert.ok(started.materialReservationId);
  assert.equal(inventory.service.available("MAT-A"), 10);
  assert.equal(inventory.service.available("MAT-B"), 5);

  manufacturing.service.reportProduction({
    workOrderId: order.id,
    quantityProduced: 5
  });
  assert.equal(manufacturing.service.getWorkOrder(order.id)?.status, "completed");
  assert.equal(inventory.service.get("MAT-A")?.quantity, 10);
  assert.equal(inventory.service.get("MAT-B")?.quantity, 5);
  assert.equal(inventory.service.get("FG-1")?.quantity, 5);
});

test("cancelling a released order releases reserved materials", () => {
  const inventory = createInventoryModule({
    seed: [
      { sku: "MAT-A", productId: "mat_a", name: "Steel", quantity: 10 },
      { sku: "FG-1", productId: "FG-1", name: "Finished", quantity: 0 }
    ]
  });
  const manufacturing = createManufacturingModule({ inventory: inventory.service });
  const bom = manufacturing.service.createBom({
    productId: "FG-1",
    name: "FG BOM",
    lines: [{ componentId: "MAT-A", quantity: 2 }]
  });
  manufacturing.service.activateBom(bom.id);
  const order = manufacturing.service.createWorkOrder({
    productId: "FG-1",
    bomId: bom.id,
    quantity: 2
  });
  manufacturing.service.releaseWorkOrder(order.id);
  manufacturing.service.startWorkOrder(order.id);
  assert.equal(inventory.service.available("MAT-A"), 6);
  manufacturing.service.cancelWorkOrder(order.id, "customer cancelled");
  assert.equal(manufacturing.service.getWorkOrder(order.id)?.status, "cancelled");
  assert.equal(inventory.service.available("MAT-A"), 10);
});

test("manufacturing events and persistence", async () => {
  let bus: EventBus | undefined;
  const capture: NabaModule = {
    name: "event-capture",
    register(context) {
      bus = context.events;
    }
  };
  const store = createDurableStore();
  const manufacturing = createManufacturingModule({ store });
  const app = createApp({
    config: config(),
    modules: [capture, manufacturing],
    logger: silent
  });
  await app.handle(new Request("http://localhost/api/health"));

  const bom = manufacturing.service.createBom(bomInput(), "acme");
  manufacturing.service.activateBom(bom.id, "acme");
  const order = manufacturing.service.createWorkOrder(
    { productId: "FG-1", bomId: bom.id, quantity: 2 },
    "acme"
  );
  manufacturing.service.releaseWorkOrder(order.id, "acme");
  manufacturing.service.startWorkOrder(order.id, "acme");
  manufacturing.service.reportProduction(
    { workOrderId: order.id, quantityProduced: 2 },
    "acme"
  );

  const types = bus?.history().map((event) => event.type) ?? [];
  assert.ok(types.includes("manufacturing.bom.created"));
  assert.ok(types.includes("manufacturing.bom.activated"));
  assert.ok(types.includes("manufacturing.work_order.created"));
  assert.ok(types.includes("manufacturing.work_order.released"));
  assert.ok(types.includes("manufacturing.work_order.started"));
  assert.ok(types.includes("manufacturing.production.reported"));
  assert.ok(types.includes("manufacturing.work_order.completed"));
  const event = bus?.history().find((entry) => entry.type === "manufacturing.work_order.completed");
  assert.equal(event?.tenantId, "acme");
  assert.equal(event?.source, "manufacturing");

  await manufacturing.stop?.();
  const restored = createManufacturingModule({ store });
  const restoredApp = createApp({
    config: config(),
    modules: [restored],
    logger: silent
  });
  await restoredApp.handle(new Request("http://localhost/api/health"));
  assert.equal(restored.service.getWorkOrder(order.id, "acme")?.status, "completed");
  assert.equal(restored.service.getBom(bom.id, "acme")?.status, "active");
  assert.equal(restored.service.summary("acme").producedQuantity, 2);
  assert.equal(restored.service.listWorkOrders({}, "default").length, 0);
  await restored.stop?.();
});
