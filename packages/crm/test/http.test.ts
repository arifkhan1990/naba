import assert from "node:assert/strict";
import test from "node:test";
import { defineConfig } from "@nabasolution/core";
import type { Logger } from "@nabasolution/core";
import { createApp } from "@nabasolution/runtime";
import { createCrmModule } from "../src/index.js";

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
    app: { name: "crm-http", environment: "test" },
    country: { primary: "US", supported: ["US"] },
    modules: ["crm"],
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

test("CRM REST flow: account -> contact -> lead -> opportunity -> pipeline", async () => {
  const crm = createCrmModule({ currency: "USD" });
  const app = createApp({ config: config(), modules: [crm], logger: silent });

  const account = await call(app, "POST", "/api/crm/accounts", {
    name: "Contoso",
    industry: "software"
  });
  assert.equal(account.status, 201);
  const accountId = (account.body.account as { id: string }).id;

  const contact = await call(app, "POST", "/api/crm/contacts", {
    firstName: "Morgan",
    lastName: "Chen",
    email: "morgan@contoso.test",
    accountId
  });
  assert.equal(contact.status, 201);
  const contactId = (contact.body.contact as { id: string }).id;

  const lead = await call(app, "POST", "/api/crm/leads", {
    name: "Taylor Smith",
    company: "Taylor LLC",
    email: "taylor@example.test",
    source: "web"
  });
  assert.equal(lead.status, 201);
  const leadId = (lead.body.lead as { id: string }).id;

  const qualified = await call(app, "POST", `/api/crm/leads/${leadId}/qualify`);
  assert.equal(qualified.status, 200);
  assert.equal((qualified.body.lead as { status: string }).status, "qualified");

  const converted = await call(app, "POST", `/api/crm/leads/${leadId}/convert`, {
    amount: 150000,
    expectedCloseDate: "2026-12-31"
  });
  assert.equal(converted.status, 201);
  const opportunityId = (converted.body.opportunity as { id: string }).id;

  const opportunity = await call(
    app,
    "PATCH",
    `/api/crm/opportunities/${opportunityId}`,
    { probability: 60 }
  );
  assert.equal(opportunity.status, 200);
  assert.equal((opportunity.body.opportunity as { probability: number }).probability, 60);

  const staged = await call(app, "POST", `/api/crm/opportunities/${opportunityId}/stage`, {
    stage: "proposal"
  });
  assert.equal(staged.status, 200);
  assert.equal((staged.body.opportunity as { stage: string }).stage, "proposal");

  const won = await call(app, "POST", `/api/crm/opportunities/${opportunityId}/win`);
  assert.equal(won.status, 200);
  assert.equal((won.body.opportunity as { stage: string }).stage, "won");

  const activity = await call(app, "POST", "/api/crm/activities", {
    type: "note",
    subject: "Kickoff scheduled",
    relatedType: "opportunity",
    relatedId: opportunityId
  });
  assert.equal(activity.status, 201);
  const activityId = (activity.body.activity as { id: string }).id;

  const completed = await call(app, "POST", `/api/crm/activities/${activityId}/complete`);
  assert.equal(completed.status, 200);
  assert.equal((completed.body.activity as { status: string }).status, "completed");

  const pipeline = await call(app, "GET", "/api/crm/pipeline");
  assert.equal(pipeline.status, 200);
  assert.equal((pipeline.body as { wonValue: number }).wonValue, 150000);
  assert.equal((pipeline.body as { winRate: number }).winRate, 100);

  const accounts = await call(app, "GET", "/api/crm/accounts?q=contoso");
  assert.equal(accounts.status, 200);
  assert.equal((accounts.body.accounts as unknown[]).length, 1);

  const contacts = await call(app, "GET", `/api/crm/contacts?accountId=${accountId}`);
  assert.equal((contacts.body.contacts as unknown[]).length, 1);
  assert.ok(contactId);

  const leads = await call(app, "GET", "/api/crm/leads?status=converted");
  assert.equal((leads.body.leads as unknown[]).length, 1);
});

test("CRM routes return stable validation and not-found errors", async () => {
  const crm = createCrmModule({ currency: "USD" });
  const app = createApp({ config: config(), modules: [crm], logger: silent });

  const invalid = await call(app, "POST", "/api/crm/accounts", { name: "" });
  assert.equal(invalid.status, 400);
  assert.equal((invalid.body.error as { code: string }).code, "VALIDATION_ERROR");

  const missing = await call(app, "GET", "/api/crm/accounts/acc_missing");
  assert.equal(missing.status, 404);
  assert.equal((missing.body.error as { code: string }).code, "ACCOUNT_NOT_FOUND");

  const badLead = await call(app, "POST", "/api/crm/leads", {
    name: "Bad lead",
    email: "not-an-email"
  });
  assert.equal(badLead.status, 400);

  const noBody = await call(app, "POST", "/api/crm/leads", undefined);
  assert.equal(noBody.status, 400);

  const missingOpportunity = await call(app, "POST", "/api/crm/opportunities/opp_missing/win");
  assert.equal(missingOpportunity.status, 404);

  const badStage = await call(app, "POST", "/api/crm/opportunities/opp_missing/stage", {
    stage: "nope"
  });
  assert.equal(badStage.status, 404, "the missing opportunity wins before stage validation");
});
