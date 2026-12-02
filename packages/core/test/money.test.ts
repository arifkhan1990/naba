import test from "node:test";
import assert from "node:assert/strict";
import {
  NabaError,
  addMoney,
  formatMoney,
  money,
  multiplyMoney,
  roundHalfUp,
  subtractMoney,
  sumMoney
} from "../src/index.js";

test("money normalizes currency and rejects non-integer minor units", () => {
  assert.deepEqual(money(125000, "bdt"), { amount: 125000, currency: "BDT" });
  assert.throws(
    () => money(12.5, "USD"),
    (error: unknown) => error instanceof NabaError && error.code === "INVALID_MONEY"
  );
  assert.throws(
    () => money(100, "US"),
    (error: unknown) => error instanceof NabaError && error.code === "INVALID_CURRENCY"
  );
});

test("add/subtract enforce the same currency", () => {
  assert.deepEqual(addMoney(money(1000, "BDT"), money(250, "BDT")), { amount: 1250, currency: "BDT" });
  assert.deepEqual(subtractMoney(money(1000, "USD"), money(250, "USD")), { amount: 750, currency: "USD" });
  assert.throws(
    () => addMoney(money(1000, "USD"), money(250, "BDT")),
    (error: unknown) => error instanceof NabaError && error.code === "CURRENCY_MISMATCH"
  );
});

test("multiplyMoney rounds half-up to integer minor units", () => {
  assert.deepEqual(multiplyMoney(money(9999, "BDT"), 0.15), { amount: 1500, currency: "BDT" });
  assert.deepEqual(multiplyMoney(money(1005, "USD"), 0.1), { amount: 101, currency: "USD" });
  assert.deepEqual(multiplyMoney(money(1234, "EUR"), 1.5), { amount: 1851, currency: "EUR" });
  assert.deepEqual(multiplyMoney(money(1, "USD"), 0.5), { amount: 1, currency: "USD" });
});

test("roundHalfUp handles negatives symmetrically", () => {
  assert.equal(roundHalfUp(2.5), 3);
  assert.equal(roundHalfUp(-2.5), -3);
  assert.equal(roundHalfUp(2.4), 2);
  assert.equal(roundHalfUp(-2.4), -2);
  assert.throws(
    () => roundHalfUp(Number.NaN),
    (error: unknown) => error instanceof NabaError && error.code === "INVALID_NUMBER"
  );
});

test("sumMoney adds a list and rejects an empty list", () => {
  assert.deepEqual(sumMoney([money(100, "BDT"), money(200, "BDT"), money(300, "BDT")]), {
    amount: 600,
    currency: "BDT"
  });
  assert.throws(
    () => sumMoney([]),
    (error: unknown) => error instanceof NabaError && error.code === "EMPTY_MONEY_LIST"
  );
});

test("formatMoney uses Intl with locale and currency", () => {
  assert.equal(formatMoney(money(125000, "USD"), "en-US"), "$1,250.00");
  assert.equal(formatMoney(money(0, "USD"), "en-US"), "$0.00");
  assert.equal(formatMoney(money(150000, "BDT"), "bn-BD").length > 0, true);
});
