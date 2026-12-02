import test from "node:test";
import assert from "node:assert/strict";
import { getRegistry, validatePostalCode } from "@nabasolution/core";
import countryDefinition, { countryDefinition as named } from "../src/index.js";

test("SG country pack exposes SGD and is registered", () => {
  assert.equal(countryDefinition.code, "SG");
  assert.equal(countryDefinition.currency, "SGD");
  assert.equal(countryDefinition.phonePrefix, "+65");
  assert.equal(countryDefinition.locale, "en-SG");
  assert.equal(named, countryDefinition);
  assert.equal(validatePostalCode("SG", countryDefinition.postalCode.example), true);

  const registry = getRegistry();
  assert.deepEqual(registry.getCountry("SG"), countryDefinition);
  assert.equal(registry.hasPackage("@nabasolution/country-sg"), true);
  const manifest = registry.getPackage("@nabasolution/country-sg");
  assert.equal(manifest?.naba.implemented, true);
  assert.deepEqual(manifest?.naba.countries, ["SG"]);
});
