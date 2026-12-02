import { describe, expect, it } from "vitest";
import { cartQuantity, clampQuantity, lineTotal } from "./cart";

describe("clampQuantity", () => {
  it("clamps into the available range", () => {
    expect(clampQuantity(5, 10)).toBe(5);
    expect(clampQuantity(0, 10)).toBe(1);
    expect(clampQuantity(11, 10)).toBe(10);
    expect(clampQuantity(-3, 10)).toBe(1);
  });

  it("floors fractional input and never returns less than the minimum", () => {
    expect(clampQuantity(3.9, 10)).toBe(3);
    expect(clampQuantity(Number.NaN, 10)).toBe(1);
    expect(clampQuantity(4, 0)).toBe(1);
    expect(clampQuantity(4, -2, 2)).toBe(2);
  });
});

describe("lineTotal", () => {
  it("multiplies minor units by the quantity", () => {
    expect(lineTotal({ amount: 125000, currency: "BDT" }, 3)).toEqual({
      amount: 375000,
      currency: "BDT",
    });
  });

  it("guards zero and fractional quantities", () => {
    expect(lineTotal({ amount: 599, currency: "USD" }, 0).amount).toBe(0);
    expect(lineTotal({ amount: 599, currency: "USD" }, 2.7).amount).toBe(1198);
    expect(lineTotal({ amount: 599, currency: "USD" }, -1).amount).toBe(0);
  });
});

describe("cartQuantity", () => {
  it("sums units across lines", () => {
    expect(cartQuantity([{ quantity: 2 }, { quantity: 3 }])).toBe(5);
    expect(cartQuantity([])).toBe(0);
  });

  it("ignores invalid quantities instead of producing NaN", () => {
    expect(
      cartQuantity([{ quantity: 2 }, { quantity: Number.NaN }, { quantity: -1 }]),
    ).toBe(2);
  });
});
