import assert from "node:assert/strict";
import test from "node:test";
import { defineConfig, NabaError } from "@nabasolution/core";
import type { EventBus, Logger, NabaModule } from "@nabasolution/core";
import { createApp } from "@nabasolution/runtime";
import { createInventoryModule } from "@nabasolution/inventory";
import { createManufacturingModule } from "../src/index.js";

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
    app: { name: "manufacturing-tenancy", environment: "test" },
    country: { primary: "US", supported: ["US"] },
    modules: ["manufacturing"],
    integrations: { payments: [], shipping: [] }
  });
}

function code(error: unknown): string | undefined {
  return error instanceof NabaError ? error.code : undefined;
}

test("manufacturing records are isolated per tenant", () => {
  const manufacturing = createManufacturingModule();
  const acmeBom = manufacturing.service.createBom(
    {
      productId: "FG-1",
      name: "Acme BOM",
      lines: [{ componentId: "MAT-A", quantity: 1 }]
    },
    "acme"
  );
  manufacturing.service.createBom(
    {
      productId: "FG-1",
      name: "Beta BOM",
      lines: [{ componentId: "MAT-B", quantity: 1 }]
    },
    "beta"
  );
  manufacturing.service.activateBom(acmeBom.id, "acme");
  const order = manufacturing.service.createWorkOrder(
    { productId: "FG-1", bomId: acmeBom.id, quantity: 1 },
    "acme"
  );

  assert.equal(manufacturing.service.listBoms({}, "acme").length, 1);
  assert.equal(manufacturing.service.listBoms({}, "beta").length, 1);
  assert.equal(manufacturing.service.listBoms({}).length, 0);
  assert.equal(manufacturing.service.getWorkOrder(order.id, "beta"), undefined);
  assert.throws(
    () => manufacturing.service.releaseWorkOrder(order.id, "beta"),
    (error: unknown) => code(error) === "WORK_ORDER_NOT_FOUND"
  );
  assert.throws(
    () =>
      manufacturing.service.createWorkOrder(
        { productId: "FG-1", bomId: acmeBom.id, quantity: 1 },
        "beta"
      ),
    (error: unknown) => code(error) === "BOM_NOT_FOUND"
  );
  assert.equal(manufacturing.service.summary("acme").openWorkOrders, 1);
  assert.equal(manufacturing.service.summary("beta").openWorkOrders, 0);
});

test("manufacturing events carry the operation tenant", async () => {
  let bus: EventBus | undefined;
  const capture: NabaModule = {
    name: "event-capture",
    register(context) {
      bus = context.events;
    }
  };
  const manufacturing = createManufacturingModule();
  const app = createApp({ config: config(), modules: [capture, manufacturing], logger: silent });
  await app.handle(new Request("http://localhost/api/health"));

  manufacturing.service.createWorkCenter({ name: "Acme" }, "acme");
  manufacturing.service.createWorkCenter({ name: "Beta" }, "beta");
  const events = bus?.history().filter((event) => event.type === "manufacturing.work_center.created") ?? [];
  assert.equal(events.length, 2);
  assert.equal(events[0]?.tenantId, "acme");
  assert.equal(events[1]?.tenantId, "beta");
});

test("manufacturing HTTP routes are scoped by the runtime tenant header", async () => {
  const manufacturing = createManufacturingModule();
  const app = createApp({ config: config(), modules: [manufacturing], logger: silent });

  const acme = await app.handle(
    new Request("http://localhost/api/manufacturing/work-centers", {
      method: "POST",
      headers: { "content-type": "application/json", "x-naba-tenant": "acme" },
      body: JSON.stringify({ name: "Acme Center" })
    })
  );
  assert.equal(acme.status, 201);
  const body = (await acme.json()) as { workCenter: { id: string; tenantId: string } };
  assert.equal(body.workCenter.tenantId, "acme");

  const beta = await app.handle(
    new Request("http://localhost/api/manufacturing/work-centers", {
      headers: { "x-naba-tenant": "beta" }
    })
  );
  assert.equal(beta.status, 200);
  assert.deepEqual(((await beta.json()) as { workCenters: unknown[] }).workCenters, []);

  const crossTenant = await app.handle(
    new Request(`http://localhost/api/manufacturing/work-centers/${body.workCenter.id}`, {
      headers: { "x-naba-tenant": "beta" }
    })
  );
  assert.equal(crossTenant.status, 404);
});

test("manufacturing and inventory stay tenant-scoped together", () => {
  const inventory = createInventoryModule({
    seed: [
      { sku: "MAT-A", productId: "mat_a", name: "Steel", quantity: 10 },
      { sku: "FG-1", productId: "FG-1", name: "Finished", quantity: 0 }
    ]
  });
  const manufacturing = createManufacturingModule({ inventory: inventory.service });
  const bom = manufacturing.service.createBom(
    {
      productId: "FG-1",
      name: "Acme BOM",
      lines: [{ componentId: "MAT-A", quantity: 1 }]
    },
    "acme"
  );
  manufacturing.service.activateBom(bom.id, "acme");
  const order = manufacturing.service.createWorkOrder(
    { productId: "FG-1", bomId: bom.id, quantity: 2 },
    "acme"
  );
  manufacturing.service.releaseWorkOrder(order.id, "acme");
  manufacturing.service.startWorkOrder(order.id, "acme");
  assert.equal(inventory.service.available("MAT-A", "acme"), 8);
  assert.equal(inventory.service.available("MAT-A"), 10);
  manufacturing.service.reportProduction(
    { workOrderId: order.id, quantityProduced: 2 },
    "acme"
  );
  assert.equal(inventory.service.get("MAT-A", "acme")?.quantity, 8);
  assert.equal(inventory.service.get("FG-1", "acme")?.quantity, 2);
  assert.equal(inventory.service.get("MAT-A")?.quantity, 10);
  assert.equal(inventory.service.get("FG-1")?.quantity, 0);
});
