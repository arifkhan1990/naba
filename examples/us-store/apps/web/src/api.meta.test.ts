import { describe, expect, it } from "vitest";
import { normalizeMeta } from "./api";
import type { Health, Meta } from "./types";

const health: Health = {
  status: "ok",
  app: "Demo Store",
  version: "0.2.0",
  country: "BD",
  uptimeMs: 1000,
  modules: ["inventory", "payments"],
};

describe("normalizeMeta", () => {
  it("flattens an object country with tax, postal, and providers", () => {
    const meta: Meta = {
      app: { name: "NABA Demo", version: "1.2.3" },
      country: {
        code: "bd",
        name: "Bangladesh",
        flag: "🇧🇩",
        currency: "BDT",
        locale: "bn-BD",
        phonePrefix: "+880",
        postalCode: { pattern: "^\\d{4}$", example: "1205" },
        tax: { label: "VAT", rate: 0.15, inclusive: false },
        payments: ["bkash"],
        shipping: ["pathao"],
      },
      modules: ["inventory", { name: "@nabasolution/payment-nagad" }],
    };

    const result = normalizeMeta(meta, null);

    expect(result.appName).toBe("NABA Demo");
    expect(result.appVersion).toBe("1.2.3");
    expect(result.countryCode).toBe("BD");
    expect(result.countryName).toBe("Bangladesh");
    expect(result.currency).toBe("BDT");
    expect(result.locale).toBe("bn-BD");
    expect(result.phonePrefix).toBe("+880");
    expect(result.postalPattern).toBe("^\\d{4}$");
    expect(result.postalExample).toBe("1205");
    expect(result.taxLabel).toBe("VAT");
    expect(result.taxRate).toBe(0.15);
    expect(result.moduleCount).toBe(2);
    expect(result.shipping.map((s) => s.id)).toEqual(["pathao"]);
    expect(result.payments.map((p) => p.id)).toContain("bkash");
    expect(result.payments.map((p) => p.id)).toContain("nagad");
  });

  it("accepts a string country and falls back to /api/health", () => {
    const result = normalizeMeta({ country: "bd" }, health);

    expect(result.countryCode).toBe("BD");
    expect(result.countryName).toBeUndefined();
    expect(result.appName).toBe("Demo Store");
    expect(result.appVersion).toBe("0.2.0");
    expect(result.moduleCount).toBe(2);
    // No flag in meta: derive the regional-indicator flag from the code.
    expect(result.flag).toBe("🇧🇩");
  });

  it("uses defaults when meta is empty", () => {
    const result = normalizeMeta(null, null);

    expect(result.appName).toBe("NABA Store");
    expect(result.countryCode).toBeUndefined();
    expect(result.taxLabel).toBe("Tax");
    expect(result.taxRate).toBeUndefined();
    expect(result.moduleCount).toBe(0);
    expect(result.payments).toEqual([]);
    expect(result.shipping).toEqual([]);
  });

  it("falls back to meta currency/locale fields", () => {
    const result = normalizeMeta(
      { country: { code: "US" }, currency: "USD", locale: "en-US" },
      null,
    );

    expect(result.currency).toBe("USD");
    expect(result.locale).toBe("en-US");
  });

  it("classifies provider objects by kind and keeps explicit labels", () => {
    const meta: Meta = {
      country: { code: "US", shipping: ["usps"] },
      providers: [
        { id: "stripe", label: "Stripe (sandbox)", kind: "payment" },
        { id: "ups", kind: "shipping" },
        "usps",
      ],
    };

    const result = normalizeMeta(meta, null);

    expect(result.payments).toEqual([
      { id: "stripe", label: "Stripe (sandbox)" },
    ]);
    expect(result.shipping).toEqual([
      { id: "ups", label: "Ups" },
      { id: "usps", label: "Usps" },
    ]);
  });

  it("reads the grouped providers map and integrations lists", () => {
    const meta: Meta = {
      country: { code: "BD" },
      providers: { payments: [{ id: "bkash" }], shipping: ["pathao"] },
      integrations: { payments: ["nagad"], shipping: ["steadfast"] },
    };

    const result = normalizeMeta(meta, null);

    expect(result.payments.map((p) => p.id)).toEqual(["bkash", "nagad"]);
    expect(result.shipping.map((s) => s.id)).toEqual(["pathao", "steadfast"]);
    expect(result.payments[0]?.label).toBe("Bkash");
  });

  it("deduplicates providers reported twice", () => {
    const meta: Meta = {
      country: { code: "BD", payments: ["bkash"], shipping: ["pathao"] },
      payments: ["bkash"],
      integrations: { payments: ["bkash"] },
      modules: ["@nabasolution/payment-bkash", "@nabasolution/shipping-pathao"],
    };

    const result = normalizeMeta(meta, null);

    expect(result.payments).toHaveLength(1);
    expect(result.shipping).toHaveLength(1);
    expect(result.payments[0]?.id).toBe("bkash");
    expect(result.shipping[0]?.id).toBe("pathao");
  });

  it("ignores malformed providers and derives flags only for 2-letter codes", () => {
    const meta: Meta = {
      country: { code: "USA" },
      providers: [{ label: "No id" }, 42, null] as unknown as Meta["providers"],
    };

    const result = normalizeMeta(meta, null);

    expect(result.countryCode).toBe("USA");
    expect(result.flag).toBeUndefined();
    expect(result.payments).toEqual([]);
  });

  it("reads the optional tax jurisdiction and frontend/database summary", () => {
    const result = normalizeMeta(
      {
        country: { code: "US", tax: { label: "Sales Tax", rate: 0, jurisdiction: "CA" } },
        frontend: "react",
        database: "postgresql",
      },
      null,
    );

    expect(result.taxLabel).toBe("Sales Tax");
    expect(result.taxRate).toBe(0);
    expect(result.taxJurisdiction).toBe("CA");
    expect(result.frontend).toBe("react");
    expect(result.database).toBe("postgresql");
  });
});
