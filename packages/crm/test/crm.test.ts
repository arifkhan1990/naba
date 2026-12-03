import assert from "node:assert/strict";
import test from "node:test";
import { defineConfig, NabaError } from "@nabasolution/core";
import type { EventBus, Logger, NabaModule } from "@nabasolution/core";
import { createApp } from "@nabasolution/runtime";
import { createCrmModule } from "../src/index.js";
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
    app: { name: "crm-test", environment: "test" },
    country: { primary: "BD", supported: ["BD"] },
    modules: ["crm"],
    integrations: { payments: [], shipping: [] }
  });
}

function code(error: unknown): string | undefined {
  return error instanceof NabaError ? error.code : undefined;
}

test("accounts and contacts are validated and searchable", () => {
  const crm = createCrmModule({ currency: "BDT" });
  const account = crm.service.createAccount({
    name: "Acme Bangladesh",
    domain: "acme.example",
    industry: "retail"
  });
  assert.equal(account.status, "active");
  assert.equal(account.tenantId, "default");

  const contact = crm.service.createContact({
    firstName: "Ayesha",
    lastName: "Rahman",
    email: "Ayesha@Example.com",
    accountId: account.id
  });
  assert.equal(contact.email, "ayesha@example.com");
  assert.equal(crm.service.listContacts({ q: "ayesha" }).length, 1);
  assert.equal(crm.service.listContacts({ accountId: account.id }).length, 1);

  assert.throws(
    () =>
      crm.service.createContact({
        firstName: "Duplicate",
        email: "ayesha@example.com"
      }),
    (error: unknown) => code(error) === "DUPLICATE_CONTACT_EMAIL"
  );

  assert.throws(
    () => crm.service.createContact({ firstName: "No Account", accountId: "acc_missing" }),
    (error: unknown) => code(error) === "ACCOUNT_NOT_FOUND"
  );

  assert.throws(
    () => crm.service.createContact({ firstName: "Bad Email", email: "not-an-email" }),
    (error: unknown) => code(error) === "VALIDATION_ERROR"
  );

  const updated = crm.service.updateContact(contact.id, { title: "Head of Sales" });
  assert.equal(updated.title, "Head of Sales");
  assert.equal(crm.service.getAccount(account.id)?.name, "Acme Bangladesh");
  assert.equal(crm.service.getContact("con_missing"), undefined);
});

test("lead lifecycle qualifies, disqualifies and converts atomically", () => {
  const crm = createCrmModule({ currency: "BDT", minimumQualificationScore: 30 });
  const lead = crm.service.createLead({
    name: "Rahim Uddin",
    company: "Rahim Traders",
    email: "rahim@example.com",
    source: "referral",
    notes: "Wants a wholesale catalog"
  });
  assert.equal(lead.status, "new");
  assert.equal(lead.score, 70, "email + company + source + notes");

  const qualified = crm.service.qualifyLead(lead.id);
  assert.equal(qualified.status, "qualified");
  assert.equal(crm.service.qualifyLead(lead.id).status, "qualified", "qualify is idempotent");

  const converted = crm.service.convertLead(lead.id, {
    amount: 250000,
    expectedCloseDate: "2026-12-31"
  });
  assert.equal(converted.lead.status, "converted");
  assert.equal(converted.lead.convertedAccountId, converted.account.id);
  assert.equal(converted.lead.convertedContactId, converted.contact.id);
  assert.equal(converted.lead.convertedOpportunityId, converted.opportunity.id);
  assert.equal(converted.account.name, "Rahim Traders");
  assert.equal(converted.contact.email, "rahim@example.com");
  assert.equal(converted.opportunity.amount.amount, 250000);
  assert.equal(converted.opportunity.amount.currency, "BDT");
  assert.equal(converted.opportunity.stage, "prospecting");
  assert.equal(converted.opportunity.expectedCloseDate, "2026-12-31T00:00:00.000Z");

  assert.throws(
    () => crm.service.convertLead(lead.id),
    (error: unknown) => code(error) === "LEAD_ALREADY_CONVERTED"
  );
  assert.throws(
    () => crm.service.updateLead(lead.id, { notes: "changed" }),
    (error: unknown) => code(error) === "LEAD_ALREADY_CONVERTED"
  );

  const cold = crm.service.createLead({ name: "Cold Lead", score: 10 });
  assert.throws(
    () => crm.service.qualifyLead(cold.id),
    (error: unknown) => code(error) === "LEAD_NOT_CONTACTABLE"
  );

  const low = crm.service.createLead({
    name: "Low Score",
    email: "low@example.com",
    score: 10
  });
  assert.throws(
    () => crm.service.qualifyLead(low.id),
    (error: unknown) => code(error) === "LEAD_SCORE_TOO_LOW"
  );

  const disqualified = crm.service.disqualifyLead(cold.id, "no budget");
  assert.equal(disqualified.status, "disqualified");
  assert.equal(crm.service.disqualifyLead(cold.id).status, "disqualified");
  assert.throws(
    () => crm.service.updateLead(low.id, { score: 101 }),
    (error: unknown) => code(error) === "VALIDATION_ERROR"
  );
});

test("opportunity pipeline enforces transitions, amounts and terminal states", () => {
  const crm = createCrmModule({ currency: "USD" });
  const account = crm.service.createAccount({ name: "Northwind" });
  const contact = crm.service.createContact({
    firstName: "Dana",
    lastName: "Lee",
    accountId: account.id
  });
  const opportunity = crm.service.createOpportunity({
    name: "Annual renewal",
    accountId: account.id,
    contactId: contact.id,
    amount: 120000,
    stage: "qualification",
    expectedCloseDate: "2026-10-15"
  });
  assert.equal(opportunity.stage, "qualification");
  assert.equal(opportunity.probability, 25);

  const proposal = crm.service.changeStage(opportunity.id, "proposal");
  assert.equal(proposal.probability, 50);
  const negotiation = crm.service.changeStage(opportunity.id, "negotiation");
  assert.equal(negotiation.probability, 75);
  const won = crm.service.winOpportunity(opportunity.id);
  assert.equal(won.stage, "won");
  assert.equal(won.probability, 100);
  assert.ok(won.closedAt);

  assert.throws(
    () => crm.service.updateOpportunity(opportunity.id, { name: "Changed" }),
    (error: unknown) => code(error) === "OPPORTUNITY_CLOSED"
  );
  assert.throws(
    () => crm.service.changeStage(opportunity.id, "proposal"),
    (error: unknown) => code(error) === "OPPORTUNITY_CLOSED"
  );

  const early = crm.service.createOpportunity({
    name: "Early win",
    accountId: account.id,
    amount: 5000
  });
  assert.throws(
    () => crm.service.winOpportunity(early.id),
    (error: unknown) => code(error) === "INVALID_STAGE_TRANSITION"
  );

  const noValue = crm.service.createOpportunity({
    name: "No value",
    accountId: account.id,
    amount: 0,
    stage: "proposal"
  });
  assert.throws(
    () => crm.service.winOpportunity(noValue.id),
    (error: unknown) => code(error) === "OPPORTUNITY_AMOUNT_REQUIRED"
  );

  const lost = crm.service.createOpportunity({
    name: "Lost deal",
    accountId: account.id,
    amount: 8000,
    stage: "proposal"
  });
  assert.throws(
    () => crm.service.loseOpportunity(lost.id, ""),
    (error: unknown) => code(error) === "VALIDATION_ERROR"
  );
  const closedLost = crm.service.loseOpportunity(lost.id, "Competitor selected");
  assert.equal(closedLost.stage, "lost");
  assert.equal(closedLost.probability, 0);
  assert.equal(closedLost.lostReason, "Competitor selected");

  assert.throws(
    () => crm.service.createOpportunity({
      name: "Wrong currency",
      accountId: account.id,
      amount: 100,
      currency: "BDT"
    }),
    (error: unknown) => code(error) === "CURRENCY_MISMATCH"
  );
  assert.throws(
    () =>
      crm.service.createOpportunity({
        name: "Terminal create",
        accountId: account.id,
        amount: 100,
        stage: "won"
      }),
    (error: unknown) => code(error) === "INVALID_OPPORTUNITY_STAGE"
  );
});

test("accounts with open opportunities cannot be archived", () => {
  const crm = createCrmModule({ currency: "USD" });
  const account = crm.service.createAccount({ name: "Active Account" });
  const opportunity = crm.service.createOpportunity({
    name: "Open deal",
    accountId: account.id,
    amount: 1000
  });
  assert.throws(
    () => crm.service.archiveAccount(account.id),
    (error: unknown) => code(error) === "ACCOUNT_HAS_OPEN_OPPORTUNITIES"
  );
  crm.service.loseOpportunity(opportunity.id, "No budget");
  const archived = crm.service.archiveAccount(account.id);
  assert.equal(archived.status, "inactive");
  assert.throws(
    () =>
      crm.service.createOpportunity({
        name: "Inactive account deal",
        accountId: account.id,
        amount: 1000
      }),
    (error: unknown) => code(error) === "ACCOUNT_INACTIVE"
  );
});

test("activities attach to CRM records and complete once", () => {
  const crm = createCrmModule({ currency: "USD" });
  const account = crm.service.createAccount({ name: "Activity Co" });
  const activity = crm.service.logActivity({
    type: "call",
    subject: "Discovery call",
    relatedType: "account",
    relatedId: account.id,
    dueAt: "2026-12-10"
  });
  assert.equal(activity.status, "open");
  assert.equal(activity.relatedType, "account");
  assert.equal(crm.service.listActivities({ relatedId: account.id }).length, 1);
  assert.equal(crm.service.listActivities({ status: "open" }).length, 1);

  const completed = crm.service.completeActivity(activity.id);
  assert.equal(completed.status, "completed");
  assert.ok(completed.completedAt);
  assert.equal(crm.service.completeActivity(activity.id).status, "completed");

  assert.throws(
    () =>
      crm.service.logActivity({
        type: "note",
        subject: "Missing account",
        relatedType: "account",
        relatedId: "acc_missing"
      }),
    (error: unknown) => code(error) === "ACCOUNT_NOT_FOUND"
  );
  assert.throws(
    () =>
      crm.service.logActivity({
        type: "note",
        subject: "Bad type",
        relatedType: "lead",
        relatedId: "lead_missing"
      }),
    (error: unknown) => code(error) === "LEAD_NOT_FOUND"
  );
});

test("pipeline reports open value, weighted value, win rate and lead conversion", () => {
  const crm = createCrmModule({ currency: "USD" });
  const account = crm.service.createAccount({ name: "Pipeline Co" });

  const first = crm.service.createOpportunity({
    name: "First",
    accountId: account.id,
    amount: 100000,
    stage: "proposal"
  });
  const second = crm.service.createOpportunity({
    name: "Second",
    accountId: account.id,
    amount: 200000,
    stage: "negotiation"
  });
  crm.service.winOpportunity(first.id);
  crm.service.loseOpportunity(second.id, "Lost on price");

  const lead = crm.service.createLead({
    name: "Converted Customer",
    email: "customer@example.com"
  });
  crm.service.qualifyLead(lead.id);
  crm.service.convertLead(lead.id, { amount: 50000 });
  crm.service.createLead({ name: "Still new", phone: "+8801712345678" });

  const pipeline = crm.service.pipeline();
  assert.equal(pipeline.currency, "USD");
  assert.equal(pipeline.openCount, 1, "converted lead creates one open opportunity");
  assert.equal(pipeline.openValue, 50000);
  assert.equal(pipeline.wonValue, 100000);
  assert.equal(pipeline.lostValue, 200000);
  assert.equal(pipeline.winRate, 50);
  assert.equal(pipeline.conversionRate, 50);
  assert.equal(pipeline.leadCounts.converted, 1);
  assert.equal(pipeline.leadCounts.new, 1);
  assert.equal(pipeline.byStage.find((row) => row.stage === "won")?.count, 1);
  assert.equal(pipeline.byStage.find((row) => row.stage === "lost")?.count, 1);
});

test("CRM events are published with tenant and correlation ids", async () => {
  let bus: EventBus | undefined;
  const capture: NabaModule = {
    name: "event-capture",
    register(context) {
      bus = context.events;
    }
  };
  const crm = createCrmModule({ currency: "USD" });
  const app = createApp({
    config: config(),
    modules: [capture, crm],
    logger: silent
  });
  await app.handle(new Request("http://localhost/api/health"));

  const lead = crm.service.createLead(
    { name: "Event Lead", email: "event@example.com", company: "Event Co" },
    "acme"
  );
  crm.service.qualifyLead(lead.id, "acme");
  const converted = crm.service.convertLead(lead.id, { amount: 1000 }, "acme");
  crm.service.changeStage(converted.opportunity.id, "proposal", {}, "acme");
  crm.service.winOpportunity(converted.opportunity.id, "acme");

  const types = bus?.history().map((event) => event.type) ?? [];
  assert.ok(types.includes("crm.lead.created"));
  assert.ok(types.includes("crm.lead.qualified"));
  assert.ok(types.includes("crm.lead.converted"));
  assert.ok(types.includes("crm.opportunity.created"));
  assert.ok(types.includes("crm.opportunity.stage_changed"));
  assert.ok(types.includes("crm.opportunity.won"));
  const convertedEvent = bus?.history().find((event) => event.type === "crm.lead.converted");
  assert.equal(convertedEvent?.tenantId, "acme");
  assert.equal(convertedEvent?.source, "crm");
  assert.equal(convertedEvent?.correlationId, lead.id);
});

test("CRM state survives a restart through a StateStore", async () => {
  const store = createDurableStore();
  const first = createCrmModule({ currency: "BDT", store });
  const firstApp = createApp({
    config: config(),
    modules: [first],
    logger: silent
  });
  await firstApp.handle(new Request("http://localhost/api/health"));

  const account = first.service.createAccount({ name: "Persisted Account" }, "acme");
  const lead = first.service.createLead(
    { name: "Persisted Lead", email: "persisted@example.com" },
    "acme"
  );
  first.service.qualifyLead(lead.id, "acme");
  const converted = first.service.convertLead(lead.id, { amount: 75000 }, "acme");
  await first.stop?.();

  const second = createCrmModule({ currency: "BDT", store });
  const secondApp = createApp({
    config: config(),
    modules: [second],
    logger: silent
  });
  await secondApp.handle(new Request("http://localhost/api/health"));

  assert.equal(second.service.getAccount(account.id, "acme")?.name, "Persisted Account");
  assert.equal(second.service.getLead(lead.id, "acme")?.status, "converted");
  assert.equal(
    second.service.getOpportunity(converted.opportunity.id, "acme")?.amount.amount,
    75000
  );
  assert.equal(second.service.pipeline("acme").openCount, 1);
  assert.equal(second.service.listAccounts({}, "default").length, 0);
  await second.stop?.();
});

test("corrupt CRM snapshots fail closed", async () => {
  const store = createDurableStore();
  await store.save("crm", { version: 99, tenants: {} });
  const crm = createCrmModule({ store });
  const app = createApp({ config: config(), modules: [crm], logger: silent });
  const response = await app.handle(new Request("http://localhost/api/health"));
  assert.equal(response.status, 500);
  const body = (await response.json()) as { error?: { code?: string } };
  assert.equal(body.error?.code, "STORE_VERSION_UNSUPPORTED");
});
