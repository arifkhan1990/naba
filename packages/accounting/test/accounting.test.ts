import assert from "node:assert/strict";
import test from "node:test";
import { createAccountingModule } from "../src/index.js";

test("balanced journals post and trial balance sums correctly", () => {
  const accounting = createAccountingModule({ currency: "BDT" });
  accounting.service.post("ord_1", [
    { account: "accounts_receivable", debit: 111500, credit: 0 },
    { account: "sales_revenue", debit: 0, credit: 90000 },
    { account: "tax_payable", debit: 0, credit: 13500 },
    { account: "shipping_income", debit: 0, credit: 8000 }
  ]);
  const rows = accounting.service.trialBalance();
  assert.deepEqual(
    rows.map((row) => row.account),
    ["accounts_receivable", "sales_revenue", "shipping_income", "tax_payable"]
  );
  assert.equal(rows.reduce((sum, row) => sum + row.debit, 0), 111500);
  assert.equal(rows.reduce((sum, row) => sum + row.credit, 0), 111500);
  assert.equal(rows.find((row) => row.account === "accounts_receivable")?.balance, 111500);
  assert.equal(accounting.service.list().length, 1);
});

test("unbalanced journals and invalid lines are rejected", () => {
  const accounting = createAccountingModule();
  assert.throws(
    () =>
      accounting.service.post("bad", [
        { account: "a", debit: 100, credit: 0 },
        { account: "b", debit: 0, credit: 99 }
      ]),
    (error: unknown) => (error as { code?: string }).code === "UNBALANCED_JOURNAL"
  );
  assert.throws(
    () =>
      accounting.service.post("bad", [
        { account: "a", debit: 100, credit: 100 },
        { account: "b", debit: 0, credit: 0 }
      ]),
    (error: unknown) => (error as { code?: string }).code === "VALIDATION_ERROR"
  );
  assert.throws(() => accounting.service.post("bad", [{ account: "a", debit: 1, credit: 0 }]));
  assert.equal(accounting.service.list().length, 0);
});
