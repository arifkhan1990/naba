import test from "node:test";
import assert from "node:assert/strict";
import { getRegistry, validatePostalCode } from "@nabasolution/core";
import countryDefinition, { countryDefinition as named } from "../src/index.js";

test("SA country pack exposes SAR and is registered", () => {
  assert.equal(countryDefinition.code, "SA");
  assert.equal(countryDefinition.currency, "SAR");
  assert.equal(countryDefinition.phonePrefix, "+966");
  assert.equal(countryDefinition.locale, "ar-SA");
  assert.equal(named, countryDefinition);
  assert.equal(validatePostalCode("SA", countryDefinition.postalCode.example), true);

  const registry = getRegistry();
  assert.deepEqual(registry.getCountry("SA"), countryDefinition);
  assert.equal(registry.hasPackage("@nabasolution/country-sa"), true);
  const manifest = registry.getPackage("@nabasolution/country-sa");
  assert.equal(manifest?.naba.implemented, true);
  assert.deepEqual(manifest?.naba.countries, ["SA"]);
});
