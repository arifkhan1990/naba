import test from "node:test";
import assert from "node:assert/strict";
import { getRegistry, validatePostalCode } from "@nabasolution/core";
import countryDefinition, { countryDefinition as named } from "../src/index.js";

test("IN country pack exposes INR and is registered", () => {
  assert.equal(countryDefinition.code, "IN");
  assert.equal(countryDefinition.currency, "INR");
  assert.equal(countryDefinition.phonePrefix, "+91");
  assert.equal(countryDefinition.locale, "en-IN");
  assert.equal(named, countryDefinition);
  assert.equal(validatePostalCode("IN", countryDefinition.postalCode.example), true);

  const registry = getRegistry();
  assert.deepEqual(registry.getCountry("IN"), countryDefinition);
  assert.equal(registry.hasPackage("@nabasolution/country-in"), true);
  const manifest = registry.getPackage("@nabasolution/country-in");
  assert.equal(manifest?.naba.implemented, true);
  assert.deepEqual(manifest?.naba.countries, ["IN"]);
});
