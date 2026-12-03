import assert from "node:assert/strict";
import test from "node:test";
import { defineConfig, NabaError } from "@nabasolution/core";
import type { EventBus, Logger, NabaModule } from "@nabasolution/core";
import { createApp } from "@nabasolution/runtime";
import { createProcurementModule } from "../src/index.js";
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
    app: { name: "procurement-tenancy", environment: "test" },
    country: { primary: "US", supported: ["US"] },
    modules: ["procurement"],
    integrations: { payments: [], shipping: [] }
  });
}

function code(error: unknown): string | undefined {
  return error instanceof NabaError ? error.code : undefined;
}

test("procurement records are isolated per tenant", () => {
  const procurement = createProcurementModule({ currency: "USD" });
  const acme = procurement.service.createSupplier({ name: "Acme" }, "acme");
  procurement.service.createSupplier({ name: "Beta" }, "beta");

  assert.equal(procurement.service.listSuppliers({}, "acme").length, 1);
  assert.equal(procurement.service.listSuppliers({}, "beta").length, 1);
  assert.equal(procurement.service.listSuppliers({}).length, 0);
  assert.equal(procurement.service.getSupplier(acme.id, "beta"), undefined);

  const requisition = procurement.service.createRequisition(
    { title: "Acme req", lines: [{ description: "Item", quantity: 1, unitPrice: 100 }] },
    "acme"
  );
  assert.throws(
    () => procurement.service.submitRequisition(requisition.id, "beta"),
    (error: unknown) => code(error) === "REQUISITION_NOT_FOUND"
  );
  assert.throws(
    () =>
      procurement.service.createPurchaseOrder(
        { supplierId: acme.id, lines: [{ description: "Item", quantity: 1, unitPrice: 100 }] },
        "beta"
      ),
    (error: unknown) => code(error) === "SUPPLIER_NOT_FOUND"
  );
  assert.equal(procurement.service.summary("acme").suppliers, 1);
  assert.equal(procurement.service.summary("beta").suppliers, 1);
  assert.equal(procurement.service.summary("default").suppliers, 0);
});

test("procurement events carry the operation tenant", async () => {
  let bus: EventBus | undefined;
  const capture: NabaModule = {
    name: "event-capture",
    register(context) {
      bus = context.events;
    }
  };
  const procurement = createProcurementModule({ currency: "USD" });
  const app = createApp({ config: config(), modules: [capture, procurement], logger: silent });
  await app.handle(new Request("http://localhost/api/health"));

  procurement.service.createSupplier({ name: "Acme" }, "acme");
  procurement.service.createSupplier({ name: "Beta" }, "beta");
  const events = bus?.history().filter((event) => event.type === "procurement.supplier.created") ?? [];
  assert.equal(events.length, 2);
  assert.equal(events[0]?.tenantId, "acme");
  assert.equal(events[1]?.tenantId, "beta");
});

test("procurement HTTP routes are scoped by the runtime tenant header", async () => {
  const procurement = createProcurementModule({ currency: "USD" });
  const app = createApp({ config: config(), modules: [procurement], logger: silent });

  const acme = await app.handle(
    new Request("http://localhost/api/procurement/suppliers", {
      method: "POST",
      headers: { "content-type": "application/json", "x-naba-tenant": "acme" },
      body: JSON.stringify({ name: "Acme" })
    })
  );
  assert.equal(acme.status, 201);
  const acmeBody = (await acme.json()) as { supplier: { id: string; tenantId: string } };
  assert.equal(acmeBody.supplier.tenantId, "acme");

  const beta = await app.handle(
    new Request("http://localhost/api/procurement/suppliers", {
      headers: { "x-naba-tenant": "beta" }
    })
  );
  assert.equal(beta.status, 200);
  assert.deepEqual(((await beta.json()) as { suppliers: unknown[] }).suppliers, []);

  const crossTenant = await app.handle(
    new Request(`http://localhost/api/procurement/suppliers/${acmeBody.supplier.id}`, {
      headers: { "x-naba-tenant": "beta" }
    })
  );
  assert.equal(crossTenant.status, 404);
});

test("two tenants survive restart independently", async () => {
  const store = createDurableStore();
  const first = createProcurementModule({ currency: "USD", store });
  const firstApp = createApp({ config: config(), modules: [first], logger: silent });
  await firstApp.handle(new Request("http://localhost/api/health"));

  first.service.createSupplier({ name: "Acme" }, "acme");
  first.service.createSupplier({ name: "Beta" }, "beta");
  const requisition = first.service.createRequisition(
    { title: "Acme req", lines: [{ description: "Item", quantity: 1, unitPrice: 100 }] },
    "acme"
  );
  await first.stop?.();

  const second = createProcurementModule({ currency: "USD", store });
  const secondApp = createApp({ config: config(), modules: [second], logger: silent });
  await secondApp.handle(new Request("http://localhost/api/health"));

  assert.equal(second.service.listSuppliers({}, "acme").length, 1);
  assert.equal(second.service.listSuppliers({}, "beta").length, 1);
  assert.equal(second.service.listSuppliers({}).length, 0);
  assert.equal(second.service.getRequisition(requisition.id, "acme")?.title, "Acme req");
  assert.equal(second.service.getRequisition(requisition.id, "beta"), undefined);
  await second.stop?.();
});
