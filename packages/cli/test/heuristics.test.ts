import test from "node:test";
import assert from "node:assert/strict";
import { planIntent } from "../src/heuristics.js";
import { fixtureRegistry } from "./fixtures.js";

const registry = fixtureRegistry();

test("provider keywords map to provider ids and their packages", () => {
  const intent = planIntent("add bkash payments, pathao courier delivery and an online shop", registry);
  const providers = intent.addProviders.map((provider) => provider.id);
  assert.ok(providers.includes("bkash"));
  assert.ok(providers.includes("pathao"));
  assert.ok(intent.addPackages.includes("@naba/payment"));
  assert.ok(intent.addPackages.includes("@naba/commerce"));
});

test("planned capabilities warn instead of inventing packages", () => {
  const intent = planIntent("we need payroll and salary runs", registry);
  assert.ok(intent.notes.some((note) => /Payroll is on the roadmap/.test(note)));
  assert.ok(!intent.addPackages.includes("@naba/payroll"));
});

test("subscription billing reports the planned domain", () => {
  const intent = planIntent("add subscription billing with recurring invoices", registry);
  assert.ok(intent.notes.some((note) => /Subscriptions is on the roadmap/.test(note)));
  assert.ok(!intent.addPackages.includes("@naba/subscriptions"));
});

test("implemented capability adds its package", () => {
  const intent = planIntent("we need login tokens and authentication", registry);
  assert.ok(intent.addPackages.includes("@naba/auth"));
});

test("country and multi-country intent", () => {
  const intent = planIntent("expand this store to the US with multi-country support", registry);
  assert.equal(intent.country, "US");
  assert.ok(intent.notes.some((note) => /Multi-country support/.test(note)));
});

test("explicit package names are validated against the registry", () => {
  const intent = planIntent("install @naba/inventory and @naba/payroll", registry);
  assert.ok(intent.addPackages.includes("@naba/inventory"));
  assert.ok(intent.notes.some((note) => /@naba\/payroll is planned/.test(note)));
});

test("intent is deterministic", () => {
  const first = planIntent("add sms notifications and accounting", registry);
  const second = planIntent("add sms notifications and accounting", registry);
  assert.deepEqual(first, second);
});
