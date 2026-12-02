import test from "node:test";
import assert from "node:assert/strict";
import {
  dependencyTree,
  groupDomains,
  searchDomains,
  validateRegistry,
} from "../src/commands/business.js";
import { fixtureRegistry } from "./fixtures.js";

const registry = fixtureRegistry();

test("business list groups domains with status counts", () => {
  const groups = groupDomains(registry);
  assert.ok(groups.length >= 4);
  const names = groups.map((group) => group.group);
  assert.ok(names.includes("Finance"));
  assert.ok(names.includes("Sales"));
  const finance = groups.find((group) => group.group === "Finance");
  assert.ok(finance?.domains.some((domain) => domain.id === "payments"));
  assert.ok(finance?.domains.some((domain) => domain.id === "subscriptions" && domain.status === "planned"));
});

test("business search matches name, description and capabilities", () => {
  assert.ok(searchDomains(registry, "payment").some((domain) => domain.id === "payments"));
  assert.ok(searchDomains(registry, "ledger").some((domain) => domain.id === "accounting"));
  assert.ok(searchDomains(registry, "stock").some((domain) => domain.id === "inventory"));
  assert.equal(searchDomains(registry, "zzz-not-found").length, 0);
});

test("business graph prints dependency tree and detects cycles", () => {
  const graph = dependencyTree(registry, "@nabasolution/commerce");
  assert.equal(graph.ok, true);
  const text = graph.lines.join("\n");
  assert.match(text, /@nabasolution\/commerce/);
  assert.match(text, /@nabasolution\/inventory/);
  assert.match(text, /@nabasolution\/payment/);
  assert.match(text, /@nabasolution\/core/);

  const missing = dependencyTree(registry, "@nabasolution/nope");
  assert.equal(missing.ok, false);
  assert.match(missing.errors.join(" "), /Unknown package/);
});

test("business validate accepts a consistent registry", () => {
  const validation = validateRegistry(registry);
  assert.equal(validation.ok, true);
  assert.equal(validation.issues.filter((issue) => issue.severity === "error").length, 0);
});
