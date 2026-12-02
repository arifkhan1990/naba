import { describe, expect, it } from "vitest";
import { initials, stockInfo } from "./catalog";
import type { Product } from "./types";

function product(extra: Partial<Product> = {}): Product {
  return {
    id: "prod_1",
    sku: "SKU-1",
    name: "NABA Tee",
    description: "",
    price: { amount: 1000, currency: "BDT" },
    ...extra,
  };
}

describe("stockInfo", () => {
  it("reads the available count first", () => {
    const info = stockInfo(product({ available: 12, stock: 4 }));

    expect(info.quantity).toBe(12);
    expect(info.max).toBe(12);
    expect(info.out).toBe(false);
    expect(info.tone).toBe("in");
    expect(info.label).toBe("12 in stock");
  });

  it("falls back to stock, quantity, and a nested inventory object", () => {
    expect(stockInfo(product({ stock: 9 })).max).toBe(9);
    expect(stockInfo(product({ quantity: 7 })).max).toBe(7);
    expect(
      stockInfo(
        product({ inventory: { available: 3 } } as unknown as Partial<Product>),
      ).label,
    ).toBe("Only 3 left");
  });

  it("clamps fractional and negative counts to whole units", () => {
    const fractional = stockInfo(product({ available: 7.9 }));
    const negative = stockInfo(product({ stock: -4 }));

    expect(fractional.quantity).toBe(7);
    expect(fractional.max).toBe(7);
    expect(negative.quantity).toBe(0);
    expect(negative.out).toBe(true);
    expect(negative.max).toBe(0);
  });

  it("marks zero stock as out and low stock as low", () => {
    const out = stockInfo(product({ available: 0 }));
    const low = stockInfo(product({ available: 3 }));

    expect(out.out).toBe(true);
    expect(out.label).toBe("Out of stock");
    expect(out.tone).toBe("out");
    expect(low.tone).toBe("low");
    expect(low.label).toBe("Only 3 left");
  });

  it("uses inStock flags and a safe default when no count is reported", () => {
    const flaggedOut = stockInfo(product({ inStock: false }));
    const flaggedIn = stockInfo(product({ inStock: true }));
    const unknown = stockInfo(product());

    expect(flaggedOut.out).toBe(true);
    expect(flaggedIn.label).toBe("In stock");
    expect(unknown.quantity).toBeNull();
    expect(unknown.max).toBe(99);
    expect(unknown.label).toBe("Available");
  });
});

describe("initials", () => {
  it("builds up to two initials and falls back to NX", () => {
    expect(initials("Ayesha Rahman")).toBe("AR");
    expect(initials("  naba   demo store ")).toBe("ND");
    expect(initials("")).toBe("NX");
  });
});
