import { describe, expect, it } from "vitest";
import { formatDateTime, formatMoney, formatTaxLabel } from "./format";

describe("formatMoney", () => {
  it("formats BDT minor units with two decimals", () => {
    const text = formatMoney({ amount: 125000, currency: "BDT" }, { locale: "en-US" });

    expect(text).toContain("1,250.00");
    expect(text).toContain("BDT");
  });

  it("formats USD minor units as dollars and cents", () => {
    expect(
      formatMoney({ amount: 1234, currency: "USD" }, { locale: "en-US" }),
    ).toBe("$12.34");
  });

  it("lets a caller override the currency carried by the money value", () => {
    const text = formatMoney(
      { amount: 125000, currency: "BDT" },
      { currency: "USD", locale: "en-US" },
    );

    expect(text).toBe("$1,250.00");
  });

  it("respects currencies without minor units", () => {
    expect(
      formatMoney({ amount: 1250, currency: "JPY" }, { locale: "en-US" }),
    ).toBe("¥1,250");
  });

  it("returns placeholders for missing or non-finite amounts", () => {
    expect(formatMoney(null)).toBe("—");
    expect(formatMoney(undefined)).toBe("—");
    expect(formatMoney({ amount: Number.NaN, currency: "USD" })).toBe("—");
    expect(formatMoney({ amount: 125000, currency: "" })).toBe("1250.00");
  });
});

describe("formatTaxLabel", () => {
  it("appends a percentage to the country label", () => {
    const label = formatTaxLabel("VAT", 0.15);

    expect(label).toContain("VAT");
    expect(label).toContain("15");
  });

  it("keeps the plain label when the rate is zero or absent", () => {
    expect(formatTaxLabel("Sales Tax", 0)).toBe("Sales Tax");
    expect(formatTaxLabel("Sales Tax")).toBe("Sales Tax");
    expect(formatTaxLabel(undefined)).toBe("Tax");
    expect(formatTaxLabel("   ")).toBe("Tax");
  });

  it("adds a jurisdiction suffix for state-level sales tax", () => {
    const label = formatTaxLabel("Sales Tax", 0.0725, "CA");

    expect(label).toContain("Sales Tax");
    expect(label).toContain("7.25");
    expect(label).toContain("CA");
    expect(formatTaxLabel("Sales Tax", 0, "OR")).toBe("Sales Tax · OR");
  });
});

describe("formatDateTime", () => {
  it("formats a valid ISO timestamp and passes invalid values through", () => {
    expect(
      formatDateTime("2026-03-04T05:06:00.000Z", "en-US"),
    ).toContain("2026");
    expect(formatDateTime("not-a-date")).toBe("not-a-date");
    expect(formatDateTime(undefined)).toBe("—");
  });
});
