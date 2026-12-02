import test from "node:test";
import assert from "node:assert/strict";
import { formatPlan, providerMap, selectedProviders } from "../src/plan.js";
import { createStyle } from "../src/ui.js";
import { bdPlan, fixtureRegistry, usPlan } from "./fixtures.js";

const style = createStyle({ enabled: false });

test("BD dry-run plan shows BDT and BD providers only", () => {
  const registry = fixtureRegistry();
  const plan = bdPlan(registry);
  const providers = selectedProviders(plan, registry);
  const text = formatPlan(style, plan, { app: "demo-bd", providers });

  assert.match(text, /Bangladesh \(BD\)/);
  assert.match(text, /BDT/);
  assert.match(text, /bkash/);
  assert.match(text, /pathao/);
  assert.match(text, /bulksms/);
  assert.doesNotMatch(text, /stripe/);
  assert.doesNotMatch(text, /pathao.*stripe/s);
  assert.equal(providerMap(providers).payments.join(","), "bkash");
  assert.equal(providerMap(providers).shipping.join(","), "pathao");
  assert.equal(providerMap(providers).sms.join(","), "bulksms");
});

test("US dry-run plan shows USD and US providers only", () => {
  const registry = fixtureRegistry();
  const plan = usPlan(registry);
  const providers = selectedProviders(plan, registry);
  const text = formatPlan(style, plan, { app: "demo-us", providers });

  assert.match(text, /United States \(US\)/);
  assert.match(text, /USD/);
  assert.match(text, /stripe/);
  assert.match(text, /paypal/);
  assert.match(text, /usps/);
  assert.match(text, /ups/);
  assert.doesNotMatch(text, /bkash/);
  assert.doesNotMatch(text, /pathao/);
  assert.doesNotMatch(text, /BDT/);
  assert.equal(providerMap(providers).payments.join(","), "stripe,paypal");
  assert.equal(providerMap(providers).shipping.join(","), "usps,ups");
});

test("plan summary lists required packages with reasons", () => {
  const registry = fixtureRegistry();
  const plan = bdPlan(registry);
  const text = formatPlan(style, plan, { providers: selectedProviders(plan, registry) });
  assert.match(text, /Required packages \([\d]+\)/);
  assert.match(text, /@nabasolution\/core/);
  assert.match(text, /@nabasolution\/country-bd/);
});
