import assert from "node:assert/strict";
import test from "node:test";
import { defineConfig } from "@nabasolution/core";
import type { Logger } from "@nabasolution/core";
import { createApp } from "@nabasolution/runtime";
import { createAccountingModule } from "../src/index.js";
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
    app: { name: "accounting-persistence", environment: "test" },
    country: { primary: "BD", supported: ["BD"] },
    modules: ["accounting"],
    integrations: { payments: [], shipping: [] }
  });
}

const lines = [
  { account: "accounts_receivable", debit: 237_000, credit: 0 },
  { account: "sales_revenue", debit: 0, credit: 200_000 },
  { account: "tax_payable", debit: 0, credit: 30_000 },
  { account: "shipping_income", debit: 0, credit: 7_000 }
];

test("journals survive restart and the trial balance is rebuilt", async () => {
  const store = createDurableStore();
  const first = createAccountingModule({ currency: "BDT", store });
  const firstApp = createApp({ config: config(), modules: [first], logger: silent });
  await firstApp.handle(new Request("http://localhost/api/health"));

  first.service.post("ord_1", lines);
  await first.stop?.();

  const second = createAccountingModule({ currency: "BDT", store });
  const secondApp = createApp({ config: config(), modules: [second], logger: silent });
  const response = await secondApp.handle(
    new Request("http://localhost/api/accounting/trial-balance")
  );
  assert.equal(response.status, 200);
  const body = (await response.json()) as {
    rows: Array<{ account: string; balance: number }>;
    balanced: boolean;
    totalDebit: number;
    totalCredit: number;
  };
  assert.equal(body.balanced, true);
  assert.equal(body.totalDebit, 237_000);
  assert.equal(body.totalCredit, 237_000);
  assert.equal(body.rows.find((row) => row.account === "sales_revenue")?.balance, -200_000);
  assert.equal(second.service.list().length, 1);
  assert.equal(second.service.list()[0]?.reference, "ord_1");

  // Posted journals remain immutable after a restart.
  assert.throws(
    () => second.service.post("bad", [...lines.slice(0, 2)]),
    (error: unknown) => (error as { code?: string }).code === "UNBALANCED_JOURNAL"
  );
  await second.stop?.();
});

test("unknown accounting snapshot versions fail loudly", async () => {
  const store = createDurableStore();
  await store.save("accounting", { version: 99, journals: [] });
  const accounting = createAccountingModule({ store });
  const app = createApp({ config: config(), modules: [accounting], logger: silent });
  const response = await app.handle(new Request("http://localhost/api/health"));
  assert.equal(response.status, 500);
  assert.equal(
    ((await response.json()) as { error: { code: string } }).error.code,
    "STORE_VERSION_UNSUPPORTED"
  );
});

test("accounting without a store keeps working in memory", async () => {
  const accounting = createAccountingModule();
  accounting.service.post("ord_1", lines);
  assert.equal(accounting.service.list().length, 1);
  assert.equal(accounting.service.trialBalance().length, 4);
  await accounting.stop?.();
});
