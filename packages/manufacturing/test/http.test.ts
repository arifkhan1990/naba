import assert from "node:assert/strict";
import test from "node:test";
import { defineConfig } from "@nabasolution/core";
import type { Logger } from "@nabasolution/core";
import { createApp } from "@nabasolution/runtime";
import { createManufacturingModule } from "../src/index.js";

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
    app: { name: "manufacturing-http", environment: "test" },
    country: { primary: "US", supported: ["US"] },
    modules: ["manufacturing"],
    integrations: { payments: [], shipping: [] }
  });
}

async function call(
  app: ReturnType<typeof createApp>,
  method: string,
  path: string,
  body?: unknown
): Promise<{ status: number; body: Record<string, unknown> }> {
  const init: RequestInit = { method };
  if (body !== undefined) {
    init.headers = { "content-type": "application/json" };
    init.body = JSON.stringify(body);
  }
  const response = await app.handle(new Request(`http://localhost${path}`, init));
  return {
    status: response.status,
    body: (await response.json()) as Record<string, unknown>
  };
}

test("manufacturing REST flow: work center -> BOM -> routing -> work order -> inspection", async () => {
  const manufacturing = createManufacturingModule();
  const app = createApp({ config: config(), modules: [manufacturing], logger: silent });

  const center = await call(app, "POST", "/api/manufacturing/work-centers", {
    name: "Assembly",
    capacityPerDay: 8
  });
  assert.equal(center.status, 201);
  const centerId = (center.body.workCenter as { id: string }).id;

  const bom = await call(app, "POST", "/api/manufacturing/boms", {
    productId: "FG-1",
    name: "Finished good BOM",
    lines: [
      { componentId: "MAT-A", quantity: 2, scrapPercent: 5 },
      { componentId: "MAT-B", quantity: 1 }
    ]
  });
  assert.equal(bom.status, 201);
  const bomId = (bom.body.bom as { id: string }).id;

  const activated = await call(app, "POST", `/api/manufacturing/boms/${bomId}/activate`);
  assert.equal(activated.status, 200);
  assert.equal((activated.body.bom as { status: string }).status, "active");

  const materials = await call(
    app,
    "GET",
    `/api/manufacturing/boms/${bomId}/materials?quantity=10`
  );
  assert.equal(materials.status, 200);
  assert.equal(
    (materials.body.materials as Array<{ componentId: string; quantity: number }>)[0]?.quantity,
    21
  );

  const routing = await call(app, "POST", "/api/manufacturing/routings", {
    productId: "FG-1",
    name: "Standard route",
    operations: [{ name: "Assemble", workCenterId: centerId, runMinutesPerUnit: 5 }]
  });
  assert.equal(routing.status, 201);
  const routingId = (routing.body.routing as { id: string }).id;

  const order = await call(app, "POST", "/api/manufacturing/work-orders", {
    productId: "FG-1",
    bomId,
    routingId,
    quantity: 10,
    plannedStart: "2026-12-05"
  });
  assert.equal(order.status, 201);
  const orderId = (order.body.workOrder as { id: string }).id;
  assert.equal((order.body.workOrder as { number: string }).number, "WO-0001");

  const released = await call(app, "POST", `/api/manufacturing/work-orders/${orderId}/release`);
  assert.equal(released.status, 200);
  const started = await call(app, "POST", `/api/manufacturing/work-orders/${orderId}/start`);
  assert.equal(started.status, 200);
  assert.equal((started.body.workOrder as { status: string }).status, "in_progress");

  const report = await call(app, "POST", `/api/manufacturing/work-orders/${orderId}/reports`, {
    quantityProduced: 4,
    quantityScrapped: 1
  });
  assert.equal(report.status, 201);

  const final = await call(app, "POST", `/api/manufacturing/work-orders/${orderId}/reports`, {
    quantityProduced: 5
  });
  assert.equal(final.status, 201);

  const completed = await call(app, "GET", `/api/manufacturing/work-orders/${orderId}`);
  assert.equal(completed.status, 200);
  assert.equal((completed.body.workOrder as { status: string }).status, "completed");

  const inspection = await call(app, "POST", "/api/manufacturing/quality-inspections", {
    workOrderId: orderId,
    type: "final",
    sampleSize: 5
  });
  assert.equal(inspection.status, 201);
  const inspectionId = (inspection.body.inspection as { id: string }).id;
  const passed = await call(
    app,
    "POST",
    `/api/manufacturing/quality-inspections/${inspectionId}/complete`,
    { status: "passed" }
  );
  assert.equal(passed.status, 200);
  assert.equal((passed.body.inspection as { status: string }).status, "passed");

  const summary = await call(app, "GET", "/api/manufacturing/summary");
  assert.equal(summary.status, 200);
  assert.equal((summary.body as { completed: number }).completed, 1);
  assert.equal((summary.body as { producedQuantity: number }).producedQuantity, 9);
});

test("manufacturing routes return stable validation and state errors", async () => {
  const manufacturing = createManufacturingModule();
  const app = createApp({ config: config(), modules: [manufacturing], logger: silent });

  const invalid = await call(app, "POST", "/api/manufacturing/work-centers", { name: "" });
  assert.equal(invalid.status, 400);
  assert.equal((invalid.body.error as { code: string }).code, "VALIDATION_ERROR");

  const missing = await call(app, "GET", "/api/manufacturing/work-orders/wo_missing");
  assert.equal(missing.status, 404);

  const noBody = await call(app, "POST", "/api/manufacturing/work-centers", undefined);
  assert.equal(noBody.status, 400);

  const bom = await call(app, "POST", "/api/manufacturing/boms", {
    productId: "FG-X",
    name: "Draft BOM",
    lines: [{ componentId: "MAT-X", quantity: 1 }]
  });
  const bomId = (bom.body.bom as { id: string }).id;
  const order = await call(app, "POST", "/api/manufacturing/work-orders", {
    productId: "FG-X",
    bomId,
    quantity: 1
  });
  const orderId = (order.body.workOrder as { id: string }).id;
  const release = await call(app, "POST", `/api/manufacturing/work-orders/${orderId}/release`);
  assert.equal(release.status, 409);
  assert.equal((release.body.error as { code: string }).code, "BOM_NOT_ACTIVE");

  const report = await call(app, "POST", `/api/manufacturing/work-orders/${orderId}/reports`, {
    quantityProduced: 1
  });
  assert.equal(report.status, 409);
  assert.equal((report.body.error as { code: string }).code, "INVALID_WORK_ORDER_STATE");
});
