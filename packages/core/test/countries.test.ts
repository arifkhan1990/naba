import test from "node:test";
import assert from "node:assert/strict";
import {
  NabaError,
  getCountry,
  listCountries,
  validatePhone,
  validatePostalCode
} from "../src/index.js";

test("country lookups are case-insensitive and list all 8 packs", () => {
  assert.equal(listCountries().length, 8);
  assert.equal(getCountry("bd")?.currency, "BDT");
  assert.equal(getCountry(" US ")?.currency, "USD");
  assert.equal(getCountry("zz"), undefined);

  const bd = getCountry("BD");
  assert.ok(bd);
  assert.equal(bd.locale, "bn-BD");
  assert.equal(bd.timezone, "Asia/Dhaka");
  assert.equal(bd.phonePrefix, "+880");
  assert.equal(bd.tax.label, "VAT");
  assert.equal(bd.tax.rate, 0.15);
  assert.ok(bd.shipping.includes("pathao"));
  assert.ok(bd.payments.includes("bkash"));

  const us = getCountry("US");
  assert.ok(us);
  assert.equal(us.tax.label, "Sales Tax");
  assert.equal(us.tax.rate, 0);
});

test("every country has a valid example postal code", () => {
  for (const country of listCountries()) {
    assert.equal(
      validatePostalCode(country.code, country.postalCode.example),
      true,
      `${country.code} example ${country.postalCode.example} should validate`
    );
  }
});

test("phone validation accepts international numbers and rejects bad input", () => {
  assert.equal(validatePhone("BD", "+8801712345678"), true);
  assert.equal(validatePhone("BD", "+880 1712-345678"), true);
  assert.equal(validatePhone("BD", "01712345678"), false);
  assert.equal(validatePhone("BD", "+880171234567"), false, "short BD number");
  assert.equal(validatePhone("US", "+14155552671"), true);
  assert.equal(validatePhone("US", "+447700900123"), false, "GB number as US");
  assert.equal(validatePhone("GB", "+447700900123"), true);
  assert.equal(validatePhone("SG", "+6591234567"), true);
  assert.equal(validatePhone("ZZ", "+12345678"), false);
  assert.equal(validatePhone("BD", ""), false);
});

test("postal validation follows each country pattern", () => {
  assert.equal(validatePostalCode("BD", "1205"), true);
  assert.equal(validatePostalCode("BD", "12345"), false);
  assert.equal(validatePostalCode("US", "94105"), true);
  assert.equal(validatePostalCode("US", "94105-1234"), true);
  assert.equal(validatePostalCode("US", "9410"), false);
  assert.equal(validatePostalCode("GB", "SW1A 1AA"), true);
  assert.equal(validatePostalCode("gb", "sw1a1aa"), true);
  assert.equal(validatePostalCode("CA", "M5V 2T6"), true);
  assert.equal(validatePostalCode("IN", "560001"), true);
  assert.equal(validatePostalCode("IN", "56001"), false);
  assert.equal(validatePostalCode("ZZ", "1205"), false);
});

test("NabaError exposes stable code, status and details", () => {
  const error = new NabaError("SOMETHING_BAD", "bad thing", { status: 409, details: { id: 1 } });
  assert.equal(error.name, "NabaError");
  assert.equal(error.code, "SOMETHING_BAD");
  assert.equal(error.status, 409);
  assert.deepEqual(error.details, { id: 1 });
  assert.equal(error instanceof Error, true);
});
