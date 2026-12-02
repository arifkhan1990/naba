import assert from "node:assert/strict";
import test from "node:test";
import { defineConfig } from "@nabasolution/core";
import type { CountryDefinition, Money, PaymentProvider, ShippingProvider, TaxEngine } from "@nabasolution/core";
import { createApp } from "@nabasolution/runtime";
import { createAccountingModule } from "@nabasolution/accounting";
import { createInventoryModule } from "@nabasolution/inventory";
import { createPaymentModule } from "@nabasolution/payment";
import { createCommerceModule } from "../src/index.js";

const bd: CountryDefinition = {
  code: "BD",
  name: "Bangladesh",
  flag: "🇧🇩",
  currency: "BDT",
  locale: "bn-BD",
  timezone: "Asia/Dhaka",
  phonePrefix: "+880",
  postalCode: { pattern: "^\\d{4}$", example: "1205" },
  tax: { label: "VAT", rate: 0.15, inclusive: false },
  addressFormat: ["house", "road", "area", "city", "postalCode"],
  payments: ["sandbox"],
  shipping: ["sandbox-ship"],
  sms: []
};

const paymentProvider: PaymentProvider = {
  id: "sandbox",
  label: "Sandbox",
  countries: ["BD"],
  async createPayment(input) {
    return {
      providerReference: `sb_${input.orderId}`,
      status: "requires_confirmation",
      redirectUrl: `https://sandbox.example/pay/${input.orderId}`
    };
  },
  async verifyPayment(input) {
    return { status: "succeeded", providerReference: input.providerReference };
  },
  async refund(input) {
    return { status: "refunded", providerReference: input.providerReference };
  }
};

const shippingProvider: ShippingProvider = {
  id: "sandbox-ship",
  label: "Sandbox Ship",
  countries: ["BD"],
  async quote() {
    return { amount: { amount: 7000, currency: "BDT" }, etaDays: 2, service: "standard" };
  },
  async createShipment(input) {
    return { trackingId: `trk_${input.orderId}`, status: "created" };
  },
  async track(trackingId) {
    return { trackingId, status: "delivered" };
  }
};

function config() {
  return defineConfig({
    app: { name: "commerce-test", environment: "test" },
    country: { primary: "BD", supported: ["BD"] },
    modules: ["inventory", "payment", "accounting", "commerce"],
    integrations: { payments: ["sandbox"], shipping: ["sandbox-ship"] },
    runtime: { port: 0 }
  });
}

function buildApp(taxEngine?: TaxEngine) {
  const inventory = createInventoryModule({
    seed: [
      { sku: "SKU-A", productId: "prod_a", name: "A", quantity: 5 },
      { sku: "SKU-B", productId: "prod_b", name: "B", quantity: 2 }
    ]
  });
  const payments = createPaymentModule({ providers: [paymentProvider] });
  const accounting = createAccountingModule({ currency: "BDT" });
  const commerce = createCommerceModule({
    country: bd,
    shippingProviders: [shippingProvider],
    ...(taxEngine ? { taxEngine } : {}),
    seedProducts: [
      {
        id: "prod_a",
        sku: "SKU-A",
        name: "Alpha",
        price: { amount: 100000, currency: "BDT" }
      },
      {
        id: "prod_b",
        sku: "SKU-B",
        name: "Beta",
        price: { amount: 50000, currency: "BDT" },
        taxCategory: "digital"
      }
    ]
  });
  const app = createApp({
    config: config(),
    modules: [inventory, payments, accounting, commerce],
    logger: {
      debug() {},
      info() {},
      warn() {},
      error() {},
      child() {
        return this;
      }
    }
  });
  return { app, inventory, commerce };
}

test("quote applies VAT and shipping from the selected provider", async () => {
  const { app } = buildApp();
  const res = await app.handle(
    new Request("http://localhost/api/cart/quote", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        items: [{ productId: "prod_a", quantity: 2 }],
        shippingProvider: "sandbox-ship"
      })
    })
  );
  assert.equal(res.status, 200);
  const quote = (await res.json()) as {
    subtotal: Money;
    tax: Money;
    shipping: Money;
    total: Money;
  };
  assert.equal(quote.subtotal.amount, 200000);
  assert.equal(quote.tax.amount, 30000);
  assert.equal(quote.shipping.amount, 7000);
  assert.equal(quote.total.amount, 237000);
  assert.equal(quote.total.currency, "BDT");
  await app.close();
});

test("checkout, verify, accounting and inventory commit form a complete order", async () => {
  const { app, inventory } = buildApp();
  const checkout = await app.handle(
    new Request("http://localhost/api/checkout", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        items: [{ productId: "prod_a", quantity: 2 }],
        customer: {
          name: "Ayesha Rahman",
          phone: "+8801712345678",
          address: "House 12, Road 5, Dhanmondi, Dhaka",
          postalCode: "1205"
        },
        paymentProvider: "sandbox",
        shippingProvider: "sandbox-ship"
      })
    })
  );
  assert.equal(checkout.status, 201);
  const created = (await checkout.json()) as {
    order: { id: string; status: string; totals: { total: Money } };
    payment: { id: string; provider: string; amount: Money; redirectUrl: string };
  };
  assert.equal(created.order.status, "pending_payment");
  assert.equal(created.order.totals.total.amount, 237000);
  assert.equal(created.payment.provider, "sandbox");
  assert.equal(created.payment.amount.amount, 237000);
  assert.match(created.payment.redirectUrl, /sandbox/);
  assert.equal(inventory.service.available("SKU-A"), 3);

  const verify = await app.handle(
    new Request(`http://localhost/api/payments/${created.payment.id}/verify`, { method: "POST" })
  );
  assert.equal(verify.status, 200);
  const verified = (await verify.json()) as {
    order: { status: string };
    accounting: { journalId: string | null };
  };
  assert.equal(verified.order.status, "confirmed");
  assert.ok(verified.accounting.journalId);
  assert.equal(inventory.service.available("SKU-A"), 3);
  assert.equal(inventory.service.get("SKU-A")?.reserved, 0);

  const trial = await app.handle(new Request("http://localhost/api/accounting/trial-balance"));
  const trialBody = (await trial.json()) as {
    balanced: boolean;
    totalDebit: number;
    totalCredit: number;
  };
  assert.equal(trialBody.balanced, true);
  assert.equal(trialBody.totalDebit, 237000);
  assert.equal(trialBody.totalCredit, 237000);
  await app.close();
});

test("stock shortage and validation errors are stable API responses", async () => {
  const { app } = buildApp();
  const shortage = await app.handle(
    new Request("http://localhost/api/checkout", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        items: [{ productId: "prod_b", quantity: 3 }],
        customer: {
          name: "Ayesha Rahman",
          phone: "+8801712345678",
          address: "House 12, Road 5, Dhanmondi, Dhaka",
          postalCode: "1205"
        },
        paymentProvider: "sandbox"
      })
    })
  );
  assert.equal(shortage.status, 409);
  assert.equal(
    ((await shortage.json()) as { error: { code: string } }).error.code,
    "INSUFFICIENT_STOCK"
  );

  const badPhone = await app.handle(
    new Request("http://localhost/api/checkout", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        items: [{ productId: "prod_a", quantity: 1 }],
        customer: {
          name: "Ayesha Rahman",
          phone: "123",
          address: "House 12, Road 5, Dhanmondi, Dhaka",
          postalCode: "1205"
        },
        paymentProvider: "sandbox"
      })
    })
  );
  assert.equal(badPhone.status, 400);
  await app.close();
});

test("null or non-object JSON bodies return 400, not 500", async () => {
  const { app } = buildApp();
  for (const path of ["/api/cart/quote", "/api/checkout"]) {
    const res = await app.handle(
      new Request(`http://localhost${path}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "null"
      })
    );
    assert.equal(res.status, 400, path);
    assert.equal(
      ((await res.json()) as { error: { code: string } }).error.code,
      "VALIDATION_ERROR",
      path
    );
  }
  await app.close();
});

test("checkout idempotency key prevents duplicate orders and reservations", async () => {
  const { app, inventory } = buildApp();
  const payload = JSON.stringify({
    items: [{ productId: "prod_a", quantity: 1 }],
    customer: {
      name: "Ayesha Rahman",
      phone: "+8801712345678",
      address: "House 12, Road 5, Dhanmondi, Dhaka",
      postalCode: "1205"
    },
    paymentProvider: "sandbox",
    idempotencyKey: "checkout-demo-0001"
  });
  const first = await app.handle(
    new Request("http://localhost/api/checkout", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: payload
    })
  );
  const second = await app.handle(
    new Request("http://localhost/api/checkout", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: payload
    })
  );
  const firstBody = (await first.json()) as { order: { id: string } };
  const secondBody = (await second.json()) as { order: { id: string } };
  assert.equal(firstBody.order.id, secondBody.order.id);
  assert.equal(inventory.service.get("SKU-A")?.reserved, 1);
  const orders = await app.handle(new Request("http://localhost/api/orders"));
  assert.equal(((await orders.json()) as { orders: unknown[] }).orders.length, 1);
  await app.close();
});

test("cancelling a confirmed order refunds and restocks", async () => {
  const { app, inventory } = buildApp();
  const checkout = await app.handle(
    new Request("http://localhost/api/checkout", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        items: [{ productId: "prod_a", quantity: 1 }],
        customer: {
          name: "Ayesha Rahman",
          phone: "+8801712345678",
          address: "House 12, Road 5, Dhanmondi, Dhaka",
          postalCode: "1205"
        },
        paymentProvider: "sandbox"
      })
    })
  );
  const created = (await checkout.json()) as { order: { id: string }; payment: { id: string } };
  await app.handle(
    new Request(`http://localhost/api/payments/${created.payment.id}/verify`, { method: "POST" })
  );
  assert.equal(inventory.service.available("SKU-A"), 4);

  const cancel = await app.handle(
    new Request(`http://localhost/api/orders/${created.order.id}/cancel`, { method: "POST" })
  );
  assert.equal(cancel.status, 200);
  assert.equal(((await cancel.json()) as { order: { status: string } }).order.status, "cancelled");
  assert.equal(inventory.service.available("SKU-A"), 5);

  const trial = await app.handle(new Request("http://localhost/api/accounting/trial-balance"));
  const trialBody = (await trial.json()) as {
    balanced: boolean;
    rows: Array<{ balance: number }>;
  };
  assert.equal(trialBody.balanced, true);
  assert.ok(trialBody.rows.every((row) => row.balance === 0));
  await app.close();
});

test("double verification does not double-commit stock or journals", async () => {
  const { app, inventory } = buildApp();
  const checkout = await app.handle(
    new Request("http://localhost/api/checkout", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        items: [{ productId: "prod_a", quantity: 1 }],
        customer: {
          name: "Ayesha Rahman",
          phone: "+8801712345678",
          address: "House 12, Road 5, Dhanmondi, Dhaka",
          postalCode: "1205"
        },
        paymentProvider: "sandbox"
      })
    })
  );
  const created = (await checkout.json()) as { payment: { id: string } };
  await app.handle(
    new Request(`http://localhost/api/payments/${created.payment.id}/verify`, { method: "POST" })
  );
  const second = await app.handle(
    new Request(`http://localhost/api/payments/${created.payment.id}/verify`, { method: "POST" })
  );
  assert.equal(second.status, 200);
  assert.equal(inventory.service.available("SKU-A"), 4);
  const journals = await app.handle(new Request("http://localhost/api/accounting/journals"));
  assert.equal(((await journals.json()) as { journals: unknown[] }).journals.length, 1);
  await app.close();
});

test("cancelled orders cannot be paid afterwards and release their reservation", async () => {
  const { app, inventory } = buildApp();
  const checkout = await app.handle(
    new Request("http://localhost/api/checkout", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        items: [{ productId: "prod_a", quantity: 2 }],
        customer: {
          name: "Ayesha Rahman",
          phone: "+8801712345678",
          address: "House 12, Road 5, Dhanmondi, Dhaka",
          postalCode: "1205"
        },
        paymentProvider: "sandbox"
      })
    })
  );
  const created = (await checkout.json()) as { order: { id: string }; payment: { id: string } };
  assert.equal(inventory.service.available("SKU-A"), 3);

  const cancel = await app.handle(
    new Request(`http://localhost/api/orders/${created.order.id}/cancel`, { method: "POST" })
  );
  assert.equal(cancel.status, 200);
  assert.equal(inventory.service.available("SKU-A"), 5);

  const verify = await app.handle(
    new Request(`http://localhost/api/payments/${created.payment.id}/verify`, { method: "POST" })
  );
  assert.equal(verify.status, 409);
  assert.equal(((await verify.json()) as { error: { code: string } }).error.code, "ORDER_CANCELLED");
  await app.close();
});

test("tax categories are grouped and summed per category", async () => {
  const engine: TaxEngine = {
    calculate(input) {
      const rate = input.category === "digital" ? 0.05 : 0.15;
      const tax = Math.round(input.subtotal.amount * rate);
      return {
        tax: { amount: tax, currency: input.subtotal.currency },
        rate,
        label: "Tax",
        jurisdiction: "BD",
        inclusive: false,
        breakdown: [{ name: "Tax", rate, amount: { amount: tax, currency: input.subtotal.currency } }]
      };
    }
  };
  const { app } = buildApp(engine);
  const res = await app.handle(
    new Request("http://localhost/api/cart/quote", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        items: [
          { productId: "prod_a", quantity: 1 },
          { productId: "prod_b", quantity: 2 }
        ]
      })
    })
  );
  assert.equal(res.status, 200);
  const quote = (await res.json()) as { tax: Money; subtotal: Money; total: Money };
  assert.equal(quote.subtotal.amount, 200000);
  assert.equal(quote.tax.amount, 20000); // 15% of 100000 + 5% of 100000
  assert.equal(quote.total.amount, 227000); // 200000 + 20000 tax + 7000 shipping
  await app.close();
});
