import test from "node:test";
import assert from "node:assert/strict";
import { getRegistry, validatePostalCode } from "@nabasolution/core";
import countryDefinition, { countryDefinition as named } from "../src/index.js";

test("CA country pack exposes CAD and is registered", () => {
  assert.equal(countryDefinition.code, "CA");
  assert.equal(countryDefinition.currency, "CAD");
  assert.equal(countryDefinition.phonePrefix, "+1");
  assert.equal(countryDefinition.locale, "en-CA");
  assert.equal(named, countryDefinition);
  assert.equal(validatePostalCode("CA", countryDefinition.postalCode.example), true);

  const registry = getRegistry();
  assert.deepEqual(registry.getCountry("CA"), countryDefinition);
  assert.equal(registry.hasPackage("@nabasolution/country-ca"), true);
  const manifest = registry.getPackage("@nabasolution/country-ca");
  assert.equal(manifest?.naba.implemented, true);
  assert.deepEqual(manifest?.naba.countries, ["CA"]);
});
