import { describe, expect, it } from "vitest";
import { normalizeOrder, normalizePayment, normalizeQuote } from "./api";

const line = {
  productId: "prod_tshirt",
  sku: "SKU-TEE",
  name: "NABA Tee",
  quantity: 2,
  unitPrice: { amount: 125000, currency: "BDT" },
  lineTotal: { amount: 250000, currency: "BDT" },
};

describe("normalizeQuote", () => {
  it("accepts a flat quote and keeps tax engine extras", () => {
    const quote = normalizeQuote({
      items: [line],
      subtotal: { amount: 250000, currency: "BDT" },
      tax: { amount: 37500, currency: "BDT" },
      shipping: { amount: 7000, currency: "BDT" },
      total: { amount: 294500, currency: "BDT" },
      currency: "BDT",
      taxRate: 0.15,
      taxJurisdiction: "BD",
    });

    expect(quote).not.toBeNull();
    expect(quote?.items).toHaveLength(1);
    expect(quote?.items[0]?.name).toBe("NABA Tee");
    expect(quote?.tax.amount).toBe(37500);
    expect(quote?.total.amount).toBe(294500);
    expect(quote?.taxRate).toBe(0.15);
    expect(quote?.taxJurisdiction).toBe("BD");
  });

  it("unwraps a { quote } envelope", () => {
    const quote = normalizeQuote({
      quote: {
        items: [],
        subtotal: { amount: 1000, currency: "USD" },
        total: { amount: 1000, currency: "USD" },
      },
    });

    expect(quote).not.toBeNull();
    expect(quote?.currency).toBe("USD");
  });

  it("defaults a missing tax and shipping to zero in the total currency", () => {
    const quote = normalizeQuote({
      items: [],
      subtotal: { amount: 500, currency: "USD" },
      total: { amount: 500, currency: "USD" },
    });

    expect(quote?.tax).toEqual({ amount: 0, currency: "USD" });
    expect(quote?.shipping).toEqual({ amount: 0, currency: "USD" });
    expect(quote?.currency).toBe("USD");
  });

  it("drops incomplete lines and rejects quotes without money totals", () => {
    const quote = normalizeQuote({
      items: [line, { productId: "prod_x", quantity: 1 }],
      subtotal: { amount: 250000, currency: "BDT" },
      total: { amount: 250000, currency: "BDT" },
    });

    expect(quote?.items).toHaveLength(1);
    expect(normalizeQuote({ items: [] })).toBeNull();
    expect(normalizeQuote("nope")).toBeNull();
    expect(
      normalizeQuote({
        subtotal: { amount: "250000", currency: "BDT" },
        total: { amount: 250000 },
      }),
    ).toBeNull();
  });
});

describe("normalizeOrder", () => {
  it("normalizes a raw order and derives totals from items when missing", () => {
    const order = normalizeOrder({
      id: "ord_123",
      status: "confirmed",
      items: [line],
      customer: { name: "Ayesha", phone: "+8801712345678" },
      createdAt: "2026-01-01T10:00:00.000Z",
    });

    expect(order?.id).toBe("ord_123");
    expect(order?.status).toBe("confirmed");
    expect(order?.totals.subtotal.amount).toBe(250000);
    expect(order?.totals.total.amount).toBe(250000);
    expect(order?.totals.tax.amount).toBe(0);
    expect(order?.customer.name).toBe("Ayesha");
    expect(order?.customer.address).toBe("");
    expect(order?.customer.postalCode).toBe("");
    expect(order?.updatedAt).toBe("2026-01-01T10:00:00.000Z");
  });

  it("unwraps { order } and defaults missing status/customer", () => {
    const order = normalizeOrder({
      order: {
        id: "ord_456",
        items: [],
        totals: {
          items: [],
          subtotal: { amount: 0, currency: "USD" },
          tax: { amount: 0, currency: "USD" },
          shipping: { amount: 0, currency: "USD" },
          total: { amount: 0, currency: "USD" },
          currency: "USD",
        },
      },
    });

    expect(order?.status).toBe("pending_payment");
    expect(order?.customer.name).toBe("");
    expect(order?.createdAt).toBe("");
    expect(normalizeOrder({ order: { items: [] } })).toBeNull();
    expect(normalizeOrder(null)).toBeNull();
  });
});

describe("normalizePayment", () => {
  const order = normalizeOrder({
    id: "ord_789",
    status: "pending_payment",
    items: [line],
    totals: {
      items: [line],
      subtotal: { amount: 250000, currency: "BDT" },
      tax: { amount: 0, currency: "BDT" },
      shipping: { amount: 0, currency: "BDT" },
      total: { amount: 250000, currency: "BDT" },
      currency: "BDT",
    },
    createdAt: "2026-02-02T00:00:00.000Z",
  });

  it("normalizes a wrapped payment and falls back to the order", () => {
    const payment = normalizePayment(
      { payment: { id: "pay_1", provider: "bkash" } },
      order ?? undefined,
    );

    expect(payment?.id).toBe("pay_1");
    expect(payment?.orderId).toBe("ord_789");
    expect(payment?.amount).toEqual({ amount: 250000, currency: "BDT" });
    expect(payment?.status).toBe("requires_confirmation");
    expect(payment?.createdAt).toBe("2026-02-02T00:00:00.000Z");
  });

  it("keeps redirect/reference and rejects payments without an id", () => {
    const payment = normalizePayment({
      id: "pay_2",
      orderId: "ord_789",
      provider: "stripe",
      amount: { amount: 999, currency: "USD" },
      status: "succeeded",
      redirectUrl: "https://sandbox.naba.dev/pay/stripe/ref_1",
      reference: "ref_1",
    });

    expect(payment?.redirectUrl).toBe(
      "https://sandbox.naba.dev/pay/stripe/ref_1",
    );
    expect(payment?.reference).toBe("ref_1");
    expect(payment?.status).toBe("succeeded");
    expect(normalizePayment({ provider: "bkash" })).toBeNull();
    expect(normalizePayment("pay_2")).toBeNull();
  });
});
