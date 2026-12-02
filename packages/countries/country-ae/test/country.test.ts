import test from "node:test";
import assert from "node:assert/strict";
import { getRegistry, validatePostalCode } from "@nabasolution/core";
import countryDefinition, { countryDefinition as named } from "../src/index.js";

test("AE country pack exposes AED and is registered", () => {
  assert.equal(countryDefinition.code, "AE");
  assert.equal(countryDefinition.currency, "AED");
  assert.equal(countryDefinition.phonePrefix, "+971");
  assert.equal(countryDefinition.locale, "ar-AE");
  assert.equal(named, countryDefinition);
  assert.equal(validatePostalCode("AE", countryDefinition.postalCode.example), true);

  const registry = getRegistry();
  assert.deepEqual(registry.getCountry("AE"), countryDefinition);
  assert.equal(registry.hasPackage("@nabasolution/country-ae"), true);
  const manifest = registry.getPackage("@nabasolution/country-ae");
  assert.equal(manifest?.naba.implemented, true);
  assert.deepEqual(manifest?.naba.countries, ["AE"]);
});
