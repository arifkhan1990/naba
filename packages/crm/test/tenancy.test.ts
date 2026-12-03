import assert from "node:assert/strict";
import test from "node:test";
import { defineConfig, NabaError } from "@nabasolution/core";
import type { EventBus, Logger, NabaModule } from "@nabasolution/core";
import { createApp } from "@nabasolution/runtime";
import { createCrmModule } from "../src/index.js";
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
    app: { name: "crm-tenancy", environment: "test" },
    country: { primary: "BD", supported: ["BD"] },
    modules: ["crm"],
    integrations: { payments: [], shipping: [] }
  });
}

function code(error: unknown): string | undefined {
  return error instanceof NabaError ? error.code : undefined;
}

test("CRM records are isolated per tenant", () => {
  const crm = createCrmModule({ currency: "BDT" });
  const acmeAccount = crm.service.createAccount({ name: "Acme" }, "acme");
  const betaAccount = crm.service.createAccount({ name: "Beta" }, "beta");

  assert.equal(crm.service.listAccounts({}, "acme").length, 1);
  assert.equal(crm.service.listAccounts({}, "beta").length, 1);
  assert.equal(crm.service.listAccounts({}).length, 0);

  assert.equal(
    crm.service.getAccount(acmeAccount.id, "beta"),
    undefined,
    "getAccount returns undefined rather than throwing"
  );

  const lead = crm.service.createLead({ name: "Acme Lead", email: "lead@acme.test" }, "acme");
  assert.throws(
    () => crm.service.qualifyLead(lead.id, "beta"),
    (error: unknown) => code(error) === "LEAD_NOT_FOUND"
  );
  assert.throws(
    () => crm.service.createOpportunity(
      { name: "Cross tenant", accountId: betaAccount.id, amount: 100 },
      "acme"
    ),
    (error: unknown) => code(error) === "ACCOUNT_NOT_FOUND"
  );

  const acmeOpportunity = crm.service.createOpportunity(
    { name: "Acme deal", accountId: acmeAccount.id, amount: 1000 },
    "acme"
  );
  assert.throws(
    () => crm.service.winOpportunity(acmeOpportunity.id, "beta"),
    (error: unknown) => code(error) === "OPPORTUNITY_NOT_FOUND"
  );
  assert.equal(crm.service.pipeline("acme").openCount, 1);
  assert.equal(crm.service.pipeline("beta").openCount, 0);
});

test("CRM events carry the operation tenant", async () => {
  let bus: EventBus | undefined;
  const capture: NabaModule = {
    name: "event-capture",
    register(context) {
      bus = context.events;
    }
  };
  const crm = createCrmModule({ currency: "BDT" });
  const app = createApp({ config: config(), modules: [capture, crm], logger: silent });
  await app.handle(new Request("http://localhost/api/health"));

  crm.service.createAccount({ name: "Acme" }, "acme");
  crm.service.createAccount({ name: "Beta" }, "beta");
  const events = bus?.history().filter((event) => event.type === "crm.account.created") ?? [];
  assert.equal(events.length, 2);
  assert.equal(events[0]?.tenantId, "acme");
  assert.equal(events[1]?.tenantId, "beta");
});

test("CRM HTTP routes are scoped by the runtime tenant header", async () => {
  const crm = createCrmModule({ currency: "BDT" });
  const app = createApp({ config: config(), modules: [crm], logger: silent });

  const acme = await app.handle(
    new Request("http://localhost/api/crm/accounts", {
      method: "POST",
      headers: { "content-type": "application/json", "x-naba-tenant": "acme" },
      body: JSON.stringify({ name: "Acme" })
    })
  );
  assert.equal(acme.status, 201);
  const acmeBody = (await acme.json()) as { account: { id: string; tenantId: string } };
  assert.equal(acmeBody.account.tenantId, "acme");

  const beta = await app.handle(
    new Request("http://localhost/api/crm/accounts", {
      headers: { "x-naba-tenant": "beta" }
    })
  );
  assert.equal(beta.status, 200);
  assert.deepEqual(((await beta.json()) as { accounts: unknown[] }).accounts, []);

  const defaultList = await app.handle(new Request("http://localhost/api/crm/accounts"));
  assert.equal(defaultList.status, 200);
  assert.deepEqual(((await defaultList.json()) as { accounts: unknown[] }).accounts, []);

  const crossTenant = await app.handle(
    new Request(`http://localhost/api/crm/accounts/${acmeBody.account.id}`, {
      headers: { "x-naba-tenant": "beta" }
    })
  );
  assert.equal(crossTenant.status, 404);
});

test("two tenants survive restart independently", async () => {
  const store = createDurableStore();
  const first = createCrmModule({ currency: "BDT", store });
  const firstApp = createApp({ config: config(), modules: [first], logger: silent });
  await firstApp.handle(new Request("http://localhost/api/health"));

  const acme = first.service.createAccount({ name: "Acme" }, "acme");
  first.service.createAccount({ name: "Beta" }, "beta");
  first.service.logActivity(
    { type: "task", subject: "Follow up", relatedType: "account", relatedId: acme.id },
    "acme"
  );
  await first.stop?.();

  const second = createCrmModule({ currency: "BDT", store });
  const secondApp = createApp({ config: config(), modules: [second], logger: silent });
  await secondApp.handle(new Request("http://localhost/api/health"));

  assert.equal(second.service.listAccounts({}, "acme").length, 1);
  assert.equal(second.service.listAccounts({}, "beta").length, 1);
  assert.equal(second.service.listAccounts({}).length, 0);
  assert.equal(second.service.listActivities({}, "acme").length, 1);
  assert.equal(second.service.listActivities({}, "beta").length, 0);
  await second.stop?.();
});
