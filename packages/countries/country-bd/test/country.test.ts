import test from "node:test";
import assert from "node:assert/strict";
import { getRegistry, validatePostalCode } from "@nabasolution/core";
import countryDefinition, { countryDefinition as named } from "../src/index.js";

test("BD country pack exposes BDT and is registered", () => {
  assert.equal(countryDefinition.code, "BD");
  assert.equal(countryDefinition.currency, "BDT");
  assert.equal(countryDefinition.phonePrefix, "+880");
  assert.equal(countryDefinition.locale, "bn-BD");
  assert.equal(named, countryDefinition);
  assert.equal(validatePostalCode("BD", countryDefinition.postalCode.example), true);

  const registry = getRegistry();
  assert.deepEqual(registry.getCountry("BD"), countryDefinition);
  assert.equal(registry.hasPackage("@nabasolution/country-bd"), true);
  const manifest = registry.getPackage("@nabasolution/country-bd");
  assert.equal(manifest?.naba.implemented, true);
  assert.deepEqual(manifest?.naba.countries, ["BD"]);
});
