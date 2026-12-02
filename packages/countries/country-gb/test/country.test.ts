import test from "node:test";
import assert from "node:assert/strict";
import { getRegistry, validatePostalCode } from "@naba/core";
import countryDefinition, { countryDefinition as named } from "../src/index.js";

test("GB country pack exposes GBP and is registered", () => {
  assert.equal(countryDefinition.code, "GB");
  assert.equal(countryDefinition.currency, "GBP");
  assert.equal(countryDefinition.phonePrefix, "+44");
  assert.equal(countryDefinition.locale, "en-GB");
  assert.equal(named, countryDefinition);
  assert.equal(validatePostalCode("GB", countryDefinition.postalCode.example), true);

  const registry = getRegistry();
  assert.deepEqual(registry.getCountry("GB"), countryDefinition);
  assert.equal(registry.hasPackage("@naba/country-gb"), true);
  const manifest = registry.getPackage("@naba/country-gb");
  assert.equal(manifest?.naba.implemented, true);
  assert.deepEqual(manifest?.naba.countries, ["GB"]);
});
