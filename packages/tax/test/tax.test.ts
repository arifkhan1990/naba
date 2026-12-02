import assert from "node:assert/strict";
import test from "node:test";
import { getCountry, NabaError } from "@nabasolution/core";
import type { CountryDefinition, Money, TaxInput } from "@nabasolution/core";
import { createTaxEngine, US_STATE_RATES } from "../src/index.js";

const bd = getCountry("BD");
const us = getCountry("US");
assert.ok(bd);
assert.ok(us);

function rateOf(code: string): Money {
  return { amount: 100_000, currency: code };
}

test("BD VAT defaults to the country rate (15%)", () => {
  const engine = createTaxEngine({ country: bd });
  const result = engine.calculate({ country: bd, subtotal: rateOf("BDT") });
  assert.equal(result.tax.amount, 15_000);
  assert.equal(result.tax.currency, "BDT");
  assert.equal(result.rate, 0.15);
  assert.equal(result.label, "VAT");
  assert.equal(result.jurisdiction, "BD");
  assert.equal(result.inclusive, false);
  assert.equal(result.breakdown.length, 1);
  assert.deepEqual(result.breakdown[0], {
    name: "VAT",
    rate: 0.15,
    amount: { amount: 15_000, currency: "BDT" }
  });
});

test("US state sales tax uses the statutory map and unknown regions are 0", () => {
  const engine = createTaxEngine({ country: us });
  const subtotal: Money = { amount: 100_000, currency: "USD" };

  const ca = engine.calculate({ country: us, subtotal, region: "CA" });
  assert.equal(ca.tax.amount, 7_250);
  assert.equal(ca.rate, 0.0725);
  assert.equal(ca.jurisdiction, "US-CA");

  const ny = engine.calculate({ country: us, subtotal, region: "ny" });
  assert.equal(ny.tax.amount, 4_000);
  assert.equal(ny.jurisdiction, "US-NY");

  const or = engine.calculate({ country: us, subtotal, region: "OR" });
  assert.equal(or.tax.amount, 0);
  assert.equal(or.rate, 0);

  const unknown = engine.calculate({ country: us, subtotal, region: "ZZ" });
  assert.equal(unknown.tax.amount, 0);
  assert.equal(unknown.rate, 0);
  assert.equal(unknown.jurisdiction, "US-ZZ");

  assert.equal(Object.keys(US_STATE_RATES).length, 19);
});

test("custom rates override country defaults and the US map", () => {
  const engine = createTaxEngine({
    country: bd,
    rates: {
      BD: { DHAKA: 0.075 },
      US: { CA: 0.09 }
    }
  });

  const dhaka = engine.calculate({
    country: bd,
    subtotal: { amount: 200_000, currency: "BDT" },
    region: "dhaka"
  });
  assert.equal(dhaka.tax.amount, 15_000);
  assert.equal(dhaka.rate, 0.075);
  assert.equal(dhaka.jurisdiction, "BD-DHAKA");

  const ca = engine.calculate({
    country: us,
    subtotal: { amount: 100_000, currency: "USD" },
    region: "CA"
  });
  assert.equal(ca.tax.amount, 9_000);
  assert.equal(ca.rate, 0.09);
});

test("inclusive tax is extracted from the gross total once", () => {
  const inclusive: CountryDefinition = {
    ...bd,
    tax: { label: "VAT", rate: 0.15, inclusive: true }
  };
  const engine = createTaxEngine({ country: inclusive });
  const result = engine.calculate({
    country: inclusive,
    subtotal: { amount: 115_000, currency: "BDT" }
  });
  assert.equal(result.inclusive, true);
  assert.equal(result.tax.amount, 15_000);
  assert.equal(result.tax.currency, "BDT");
});

test("zero subtotal is valid and yields zero tax", () => {
  const engine = createTaxEngine({ country: bd });
  const result = engine.calculate({ country: bd, subtotal: { amount: 0, currency: "BDT" } });
  assert.equal(result.tax.amount, 0);
});

test("currency mismatch and invalid amounts are rejected", () => {
  const engine = createTaxEngine({ country: bd });
  assert.throws(
    () => engine.calculate({ country: bd, subtotal: { amount: 100, currency: "USD" } }),
    (error: unknown) => error instanceof NabaError && error.code === "CURRENCY_MISMATCH"
  );
  assert.throws(
    () => engine.calculate({ country: bd, subtotal: { amount: -1, currency: "BDT" } }),
    (error: unknown) => error instanceof NabaError && error.code === "INVALID_AMOUNT"
  );
  assert.throws(
    () => engine.calculate({ country: bd, subtotal: { amount: 10.5, currency: "BDT" } }),
    (error: unknown) => error instanceof NabaError && error.code === "INVALID_MONEY"
  );
  assert.throws(
    () => createTaxEngine({ rates: { BD: { DHAKA: 2 } } }),
    (error: unknown) => error instanceof NabaError && error.code === "INVALID_TAX_RATE"
  );
  assert.throws(
    () =>
      createTaxEngine().calculate({
        subtotal: { amount: 100, currency: "BDT" }
      } as TaxInput),
    (error: unknown) => error instanceof NabaError && error.code === "TAX_COUNTRY_REQUIRED"
  );
});

test("rounding is half-up and applied once", () => {
  const engine = createTaxEngine({ country: bd });
  // 15% of 1,499 = 224.85 -> 225
  const first = engine.calculate({
    country: bd,
    subtotal: { amount: 1_499, currency: "BDT" }
  });
  assert.equal(first.tax.amount, 225);

  // 15% of 10 = 1.5 -> 2 (half-up, not banker's rounding)
  const half = engine.calculate({ country: bd, subtotal: { amount: 10, currency: "BDT" } });
  assert.equal(half.tax.amount, 2);

  const custom = createTaxEngine({ country: bd, rates: { BD: { "*": 0.0725 } } });
  // 7.25% of 199 = 14.4275 -> 14
  const region = custom.calculate({ country: bd, subtotal: { amount: 199, currency: "BDT" } });
  assert.equal(region.tax.amount, 14);
});

test("region is validated and empty regions fall back to the country", () => {
  const engine = createTaxEngine({ country: bd });
  const blank = engine.calculate({
    country: bd,
    subtotal: { amount: 100, currency: "BDT" },
    region: "  "
  });
  assert.equal(blank.jurisdiction, "BD");
  assert.throws(
    () =>
      engine.calculate({
        country: bd,
        subtotal: { amount: 100, currency: "BDT" },
        region: "not a region"
      }),
    (error: unknown) => error instanceof NabaError && error.code === "VALIDATION_ERROR"
  );
});

test("versioned rules select by effective date and override labels/rates", () => {
  const engine = createTaxEngine({
    country: bd,
    ruleVersions: [
      {
        id: "bd-2024",
        country: "BD",
        effectiveFrom: "2024-01-01T00:00:00.000Z",
        rates: { "*": 0.15 },
        label: "VAT"
      },
      {
        id: "bd-2026",
        country: "BD",
        effectiveFrom: "2026-01-01T00:00:00.000Z",
        rates: { "*": 0.18 },
        label: "VAT (2026)"
      }
    ]
  });
  const before = engine.calculate({
    country: bd,
    subtotal: { amount: 100_000, currency: "BDT" },
    effectiveAt: "2025-06-01T00:00:00.000Z"
  });
  assert.equal(before.rate, 0.15);
  assert.equal(before.tax.amount, 15_000);
  const after = engine.calculate({
    country: bd,
    subtotal: { amount: 100_000, currency: "BDT" },
    effectiveAt: "2026-05-01T00:00:00.000Z"
  });
  assert.equal(after.rate, 0.18);
  assert.equal(after.tax.amount, 18_000);
  assert.equal(after.label, "VAT (2026)");
});

test("category overrides apply and fall back to the version rate", () => {
  const engine = createTaxEngine({
    country: us,
    ruleVersions: [
      {
        country: "US",
        effectiveFrom: "2025-01-01T00:00:00.000Z",
        rates: { CA: 0.0725, OR: 0 },
        categories: {
          digital: { CA: 0, OR: 0 },
          reduced: { CA: 0.03 }
        }
      }
    ]
  });
  const digital = engine.calculate({
    country: us,
    subtotal: { amount: 100_000, currency: "USD" },
    region: "CA",
    category: "digital",
    effectiveAt: "2025-06-01T00:00:00.000Z"
  });
  assert.equal(digital.rate, 0);
  assert.equal(digital.tax.amount, 0);
  assert.match(digital.breakdown[0]?.name ?? "", /digital/);

  const reduced = engine.calculate({
    country: us,
    subtotal: { amount: 100_000, currency: "USD" },
    region: "CA",
    category: "reduced",
    effectiveAt: "2025-06-01T00:00:00.000Z"
  });
  assert.equal(reduced.rate, 0.03);
  assert.equal(reduced.tax.amount, 3_000);

  const standard = engine.calculate({
    country: us,
    subtotal: { amount: 100_000, currency: "USD" },
    region: "CA",
    category: "standard",
    effectiveAt: "2025-06-01T00:00:00.000Z"
  });
  assert.equal(standard.rate, 0.0725);
});

test("requireEffectiveRule fails closed when no version matches", () => {
  const engine = createTaxEngine({
    country: bd,
    requireEffectiveRule: true,
    ruleVersions: [
      { country: "BD", effectiveFrom: "2026-01-01T00:00:00.000Z", rates: { "*": 0.18 } }
    ]
  });
  assert.throws(
    () =>
      engine.calculate({
        country: bd,
        subtotal: { amount: 100, currency: "BDT" },
        effectiveAt: "2025-01-01T00:00:00.000Z"
      }),
    (error: unknown) => (error as { code?: string }).code === "TAX_VERSION_NOT_FOUND"
  );
});

test("economic nexus evaluates calendar and rolling windows", async () => {
  const { evaluateEconomicNexus } = await import("../src/index.js");
  const sales = [
    { country: "US", region: "CA", amount: 60_000, currency: "USD", occurredAt: "2026-02-01T00:00:00.000Z" },
    { country: "US", region: "CA", amount: 50_000, currency: "USD", occurredAt: "2026-03-01T00:00:00.000Z" },
    { country: "US", region: "CA", amount: 90_000, currency: "USD", occurredAt: "2025-12-01T00:00:00.000Z" },
    { country: "BD", amount: 1_000_000, currency: "BDT", occurredAt: "2026-01-15T00:00:00.000Z" }
  ];
  const results = evaluateEconomicNexus(sales, {
    asOf: "2026-06-01T00:00:00.000Z",
    thresholds: [
      { country: "US", region: "CA", amount: 100_000, currency: "USD" },
      { country: "BD", amount: 2_000_000, currency: "BDT" }
    ]
  });
  assert.equal(results.length, 2);
  const ca = results.find((r) => r.country === "US");
  assert.equal(ca?.exceeded, true);
  assert.equal(ca?.grossSales.amount, 110_000);
  assert.equal(ca?.periodStart, "2026-01-01T00:00:00.000Z");
  const bd = results.find((r) => r.country === "BD");
  assert.equal(bd?.exceeded, false);
  assert.equal(bd?.grossSales.amount, 1_000_000);
});

test("tax filing CSV escapes labels and validates amounts", async () => {
  const { renderTaxFilingCsv } = await import("../src/index.js");
  const csv = renderTaxFilingCsv({
    jurisdiction: "US-CA",
    periodStart: "2026-01-01T00:00:00.000Z",
    periodEnd: "2026-03-31T23:59:59.999Z",
    currency: "USD",
    rows: [
      { jurisdiction: "US-CA", category: 'digital, "downloads"', taxableAmount: 100_000, taxAmount: 7_250, rate: 0.0725 }
    ]
  });
  assert.match(csv, /^jurisdiction,period_start/m);
  assert.match(csv, /"digital, ""downloads"""/);
  assert.match(csv, /100000,7250,0.0725/);
  assert.throws(
    () =>
      renderTaxFilingCsv({
        jurisdiction: "US-CA",
        periodStart: "2026-01-01T00:00:00.000Z",
        periodEnd: "2026-03-31T23:59:59.999Z",
        currency: "USD",
        rows: [{ jurisdiction: "US-CA", taxableAmount: 1.5, taxAmount: 0, rate: 0.1 }]
      }),
    (error: unknown) => (error as { code?: string }).code === "INVALID_TAX_FILING"
  );
});

test("tax filing CSV neutralizes spreadsheet formulas", async () => {
  const { renderTaxFilingCsv } = await import("../src/index.js");
  const csv = renderTaxFilingCsv({
    jurisdiction: "US-CA",
    periodStart: "2026-01-01T00:00:00.000Z",
    periodEnd: "2026-03-31T23:59:59.999Z",
    currency: "USD",
    rows: [
      { jurisdiction: "=HYPERLINK(\"http://evil\")", category: "+cmd", taxableAmount: 1, taxAmount: 0, rate: 0 }
    ]
  });
  assert.match(csv, /'=HYPERLINK/);
  assert.match(csv, /'\+cmd/);
});
