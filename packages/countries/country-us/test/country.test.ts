import test from "node:test";
import assert from "node:assert/strict";
import { getRegistry, validatePostalCode } from "@nabasolution/core";
import countryDefinition, { countryDefinition as named } from "../src/index.js";

test("US country pack exposes USD and is registered", () => {
  assert.equal(countryDefinition.code, "US");
  assert.equal(countryDefinition.currency, "USD");
  assert.equal(countryDefinition.phonePrefix, "+1");
  assert.equal(countryDefinition.locale, "en-US");
  assert.equal(named, countryDefinition);
  assert.equal(validatePostalCode("US", countryDefinition.postalCode.example), true);

  const registry = getRegistry();
  assert.deepEqual(registry.getCountry("US"), countryDefinition);
  assert.equal(registry.hasPackage("@nabasolution/country-us"), true);
  const manifest = registry.getPackage("@nabasolution/country-us");
  assert.equal(manifest?.naba.implemented, true);
  assert.deepEqual(manifest?.naba.countries, ["US"]);
});
