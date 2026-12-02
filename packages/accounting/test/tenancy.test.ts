import assert from "node:assert/strict";
import test from "node:test";
import { DEFAULT_TENANT, defineConfig } from "@nabasolution/core";
import type { EventBus, Logger, NabaModule } from "@nabasolution/core";
import { createApp } from "@nabasolution/runtime";
import { createAccountingModule } from "../src/index.js";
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
    app: { name: "accounting-tenancy", environment: "test" },
    country: { primary: "BD", supported: ["BD"] },
    modules: ["accounting"],
    integrations: { payments: [], shipping: [] }
  });
}

const lines = [
  { account: "accounts_receivable", debit: 115_000, credit: 0 },
  { account: "sales_revenue", debit: 0, credit: 100_000 },
  { account: "tax_payable", debit: 0, credit: 15_000 }
];

test("journals and trial balances are isolated per tenant", () => {
  const accounting = createAccountingModule({ currency: "BDT" });

  accounting.service.post("ord_default", lines);
  accounting.service.post("ord_acme", lines, "acme");

  assert.equal(accounting.service.list().length, 1);
  assert.equal(accounting.service.list("acme").length, 1);
  assert.equal(accounting.service.list("other").length, 0);
  assert.equal(accounting.service.list()[0]?.tenantId, "default");
  assert.equal(accounting.service.list("acme")[0]?.tenantId, "acme");

  const fallbackRows = accounting.service.trialBalance();
  const acmeRows = accounting.service.trialBalance("acme");
  assert.equal(fallbackRows.find((row) => row.account === "accounts_receivable")?.debit, 115_000);
  assert.equal(acmeRows.find((row) => row.account === "accounts_receivable")?.debit, 115_000);
  assert.equal(accounting.service.trialBalance("other").length, 0);

  // Case normalization does not create a second tenant.
  assert.equal(accounting.service.list(" ACME ").length, 1);
  accounting.service.post("ord_acme_2", lines, "ACME");
  assert.equal(accounting.service.list("acme").length, 2);
  assert.equal(accounting.service.list().length, 1);
});

test("order.confirmed events post journals under the event tenant", async () => {
  let bus: EventBus | undefined;
  const capture: NabaModule = {
    name: "event-capture",
    register(context) {
      bus = context.events;
    }
  };
  const accounting = createAccountingModule();
  const app = createApp({
    config: config(),
    modules: [capture, accounting],
    logger: silent
  });
  await app.handle(new Request("http://localhost/api/health"));

  assert.ok(bus);
  bus.publish({
    id: "evt_order_acme",
    type: "order.confirmed",
    version: 1,
    tenantId: "acme",
    occurredAt: new Date().toISOString(),
    source: "commerce",
    correlationId: "ord_acme",
    data: {
      orderId: "ord_acme",
      totals: {
        subtotal: { amount: 100_000, currency: "BDT" },
        tax: { amount: 15_000, currency: "BDT" },
        shipping: { amount: 0, currency: "BDT" },
        total: { amount: 115_000, currency: "BDT" }
      }
    }
  });

  assert.equal(accounting.service.list("acme").length, 1);
  assert.equal(accounting.service.list("acme")[0]?.reference, "ord_acme");
  assert.equal(accounting.service.list(DEFAULT_TENANT).length, 0);
  assert.equal(accounting.service.trialBalance(DEFAULT_TENANT).length, 0);
});

test("trial balance routes are scoped by the tenant header", async () => {
  const accounting = createAccountingModule({ currency: "BDT" });
  const app = createApp({ config: config(), modules: [accounting], logger: silent });
  await app.handle(new Request("http://localhost/api/health"));
  accounting.service.post("ord_acme", lines, "acme");

  const acme = await app.handle(
    new Request("http://localhost/api/accounting/trial-balance", {
      headers: { "x-naba-tenant": "acme" }
    })
  );
  const acmeBody = (await acme.json()) as { totalDebit: number; balanced: boolean };
  assert.equal(acmeBody.totalDebit, 115_000);
  assert.equal(acmeBody.balanced, true);

  const fallback = await app.handle(new Request("http://localhost/api/accounting/trial-balance"));
  const fallbackBody = (await fallback.json()) as { rows: unknown[]; totalDebit: number };
  assert.equal(fallbackBody.rows.length, 0);
  assert.equal(fallbackBody.totalDebit, 0);

  const journals = await app.handle(
    new Request("http://localhost/api/accounting/journals", {
      headers: { "x-naba-tenant": "acme" }
    })
  );
  assert.equal(((await journals.json()) as { journals: unknown[] }).journals.length, 1);
});

test("journals for two tenants survive restart independently", async () => {
  const store = createDurableStore();
  const first = createAccountingModule({ currency: "BDT", store });
  const firstApp = createApp({ config: config(), modules: [first], logger: silent });
  await firstApp.handle(new Request("http://localhost/api/health"));

  first.service.post("ord_default", lines);
  first.service.post("ord_acme", lines, "acme");
  await first.stop?.();

  const second = createAccountingModule({ currency: "BDT", store });
  const secondApp = createApp({ config: config(), modules: [second], logger: silent });
  await secondApp.handle(new Request("http://localhost/api/health"));

  assert.equal(second.service.list().length, 1);
  assert.equal(second.service.list("acme").length, 1);
  assert.equal(second.service.list()[0]?.reference, "ord_default");
  assert.equal(second.service.list("acme")[0]?.reference, "ord_acme");
  assert.equal(
    second.service.trialBalance("acme").find((row) => row.account === "accounts_receivable")?.debit,
    115_000
  );
  assert.equal(
    second.service.trialBalance().find((row) => row.account === "accounts_receivable")?.debit,
    115_000
  );
  assert.equal(second.service.trialBalance("other").length, 0);
  await second.stop?.();
});

test("version 1 accounting snapshots migrate into the default tenant", async () => {
  const store = createDurableStore();
  await store.save("accounting", {
    version: 1,
    journals: [
      {
        id: "jrn_legacy",
        reference: "ord_legacy",
        lines: [
          { account: "accounts_receivable", debit: 50_000, credit: 0 },
          { account: "sales_revenue", debit: 0, credit: 50_000 }
        ],
        createdAt: "2026-01-01T00:00:00.000Z"
      }
    ]
  });

  const accounting = createAccountingModule({ store });
  const app = createApp({ config: config(), modules: [accounting], logger: silent });
  const response = await app.handle(new Request("http://localhost/api/health"));
  assert.equal(response.status, 200);

  assert.equal(accounting.service.list().length, 1);
  assert.equal(accounting.service.list()[0]?.tenantId, "default");
  assert.equal(accounting.service.list("acme").length, 0);
  assert.equal(accounting.service.trialBalance("acme").length, 0);
  assert.equal(accounting.service.trialBalance().length, 2);
  await accounting.stop?.();
});
