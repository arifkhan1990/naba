import assert from "node:assert/strict";
import test from "node:test";
import { defineConfig, getCountry } from "@nabasolution/core";
import type {
  CountryDefinition,
  Logger,
  Money,
  NabaModule,
  PaymentProvider,
  StateStore,
  TaxEngine
} from "@nabasolution/core";
import { createApp } from "@nabasolution/runtime";
import { createAccountingModule } from "@nabasolution/accounting";
import { createInventoryModule } from "@nabasolution/inventory";
import { createPaymentModule } from "@nabasolution/payment";
import { createCommerceModule } from "../src/index.js";
import { createDurableStore } from "./durable-store.js";

const silent: Logger = {
  debug() {},
  info() {},
  warn() {},
  error() {},
  child() {
    return silent;
  }
};

const bd = getCountry("BD") as CountryDefinition;
const us = getCountry("US") as CountryDefinition;

const paymentProvider: PaymentProvider = {
  id: "sandbox",
  label: "Sandbox",
  countries: ["BD", "US"],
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

/**
 * Deterministic stand-in for @nabasolution/tax (commerce only needs the core
 * `TaxEngine` interface, so tests do not import the tax package directly).
 */
function testTaxEngine(): TaxEngine {
  return {
    calculate({ country, subtotal, region }) {
      const normalized = region?.toUpperCase();
      let rate: number;
      if (country.code === "US") {
        rate = normalized === "CA" ? 0.0725 : 0;
      } else {
        rate = country.tax.rate;
      }
      const amount = Math.round(subtotal.amount * rate);
      return {
        tax: { amount, currency: subtotal.currency },
        rate,
        label: country.tax.label,
        jurisdiction: normalized ? `${country.code}-${normalized}` : country.code,
        inclusive: false,
        breakdown: [
          { name: country.tax.label, rate, amount: { amount, currency: subtotal.currency } }
        ]
      };
    }
  };
}

function config(countryCode: "BD" | "US") {
  return defineConfig({
    app: { name: "commerce-persistence", environment: "test" },
    country: { primary: countryCode, supported: [countryCode] },
    modules: ["inventory", "payment", "accounting", "commerce"],
    integrations: { payments: ["sandbox"], shipping: [] }
  });
}

function buildBdApp(store?: StateStore) {
  const inventory = createInventoryModule({
    seed: [{ sku: "SKU-A", productId: "prod_a", name: "Alpha", quantity: 5 }],
    store
  });
  const payments = createPaymentModule({ providers: [paymentProvider], store });
  const accounting = createAccountingModule({ currency: "BDT", store });
  const commerce = createCommerceModule({
    country: bd,
    seedProducts: [
      { id: "prod_a", sku: "SKU-A", name: "Alpha", price: { amount: 100_000, currency: "BDT" } }
    ],
    store,
    taxEngine: testTaxEngine()
  });
  const app = createApp({
    config: config("BD"),
    modules: [inventory, payments, accounting, commerce],
    logger: silent
  });
  return { app, inventory, payments, accounting, commerce };
}

function buildUsApp(store?: StateStore) {
  const inventory = createInventoryModule({
    seed: [{ sku: "US-A", productId: "prod_us", name: "US Alpha", quantity: 5 }],
    store
  });
  const payments = createPaymentModule({ providers: [paymentProvider], store });
  const accounting = createAccountingModule({ currency: "USD", store });
  const commerce = createCommerceModule({
    country: us,
    seedProducts: [
      { id: "prod_us", sku: "US-A", name: "US Alpha", price: { amount: 100_000, currency: "USD" } }
    ],
    store,
    taxEngine: testTaxEngine()
  });
  const app = createApp({
    config: config("US"),
    modules: [inventory, payments, accounting, commerce],
    logger: silent
  });
  return { app, inventory, payments, accounting, commerce };
}

async function stopAll(modules: NabaModule[]): Promise<void> {
  for (const module of [...modules].reverse()) {
    await module.stop?.();
  }
}

test("order, stock, payment and journals survive a full commerce restart", async () => {
  const store = createDurableStore();
  const first = buildBdApp(store);
  const checkout = await first.app.handle(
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
        idempotencyKey: "restart-demo-0001"
      })
    })
  );
  assert.equal(checkout.status, 201);
  const created = (await checkout.json()) as {
    order: { id: string; totals: { taxRate?: number; taxJurisdiction?: string } };
    payment: { id: string };
  };
  assert.equal(created.order.totals.taxRate, 0.15);
  assert.equal(created.order.totals.taxJurisdiction, "BD");

  const verify = await first.app.handle(
    new Request(`http://localhost/api/payments/${created.payment.id}/verify`, { method: "POST" })
  );
  assert.equal(verify.status, 200);
  assert.equal(first.inventory.service.available("SKU-A"), 3);
  await stopAll([first.inventory, first.payments, first.accounting, first.commerce]);

  const second = buildBdApp(store);
  const orderResponse = await second.app.handle(
    new Request(`http://localhost/api/orders/${created.order.id}`)
  );
  assert.equal(orderResponse.status, 200);
  const restored = (await orderResponse.json()) as {
    order: {
      status: string;
      paymentId?: string;
      totals: { total: Money; taxRate?: number; taxJurisdiction?: string };
    };
  };
  assert.equal(restored.order.status, "confirmed");
  assert.equal(restored.order.paymentId, created.payment.id);
  assert.equal(restored.order.totals.total.amount, 230_000);
  assert.equal(restored.order.totals.taxRate, 0.15);

  // Stock was committed once; the seed was not applied again.
  assert.equal(second.inventory.service.available("SKU-A"), 3);
  assert.equal(second.inventory.service.get("SKU-A")?.quantity, 3);
  assert.equal(second.inventory.service.get("SKU-A")?.reserved, 0);
  assert.equal(second.inventory.service.list().length, 1);

  // Idempotency map survived: replaying the key returns the same order and
  // does not reserve stock again.
  const replay = await second.app.handle(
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
        idempotencyKey: "restart-demo-0001"
      })
    })
  );
  assert.equal(replay.status, 201);
  const replayed = (await replay.json()) as { order: { id: string } };
  assert.equal(replayed.order.id, created.order.id);
  assert.equal(second.inventory.service.available("SKU-A"), 3);

  const journals = await second.app.handle(new Request("http://localhost/api/accounting/journals"));
  assert.equal(
    ((await journals.json()) as { journals: unknown[] }).journals.length,
    1,
    "the confirmed order journal survives restart"
  );
  await stopAll([second.inventory, second.payments, second.accounting, second.commerce]);
});

test("US state tax region flows through quote and checkout", async () => {
  const { app } = buildUsApp();

  const quoteCa = await app.handle(
    new Request("http://localhost/api/cart/quote", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ items: [{ productId: "prod_us", quantity: 1 }], region: "CA" })
    })
  );
  assert.equal(quoteCa.status, 200);
  const ca = (await quoteCa.json()) as {
    subtotal: Money;
    tax: Money;
    total: Money;
    taxRate?: number;
    taxJurisdiction?: string;
  };
  assert.equal(ca.subtotal.amount, 100_000);
  assert.equal(ca.tax.amount, 7_250);
  assert.equal(ca.total.amount, 107_250);
  assert.equal(ca.taxRate, 0.0725);
  assert.equal(ca.taxJurisdiction, "US-CA");

  const quoteOr = await app.handle(
    new Request("http://localhost/api/cart/quote", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ items: [{ productId: "prod_us", quantity: 1 }], region: "OR" })
    })
  );
  const or = (await quoteOr.json()) as { tax: Money; total: Money; taxJurisdiction?: string };
  assert.equal(or.tax.amount, 0);
  assert.equal(or.total.amount, 100_000);
  assert.equal(or.taxJurisdiction, "US-OR");

  const checkout = await app.handle(
    new Request("http://localhost/api/checkout", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        items: [{ productId: "prod_us", quantity: 1 }],
        customer: {
          name: "Jordan Lee",
          phone: "+14155550123",
          address: "500 Market Street, San Francisco",
          postalCode: "94105",
          region: "CA"
        },
        paymentProvider: "sandbox"
      })
    })
  );
  assert.equal(checkout.status, 201);
  const created = (await checkout.json()) as {
    order: {
      customer: { region?: string };
      totals: { tax: Money; total: Money; taxRate?: number; taxJurisdiction?: string };
    };
  };
  assert.equal(created.order.customer.region, "CA");
  assert.equal(created.order.totals.tax.amount, 7_250);
  assert.equal(created.order.totals.total.amount, 107_250);
  assert.equal(created.order.totals.taxRate, 0.0725);
  assert.equal(created.order.totals.taxJurisdiction, "US-CA");
  await app.close();
});

test("unknown commerce snapshot versions fail loudly", async () => {
  const store = createDurableStore();
  await store.save("commerce", { version: 5, orders: [], idempotency: {} });
  const { app } = buildBdApp(store);
  const response = await app.handle(new Request("http://localhost/api/health"));
  assert.equal(response.status, 500);
  assert.equal(
    ((await response.json()) as { error: { code: string } }).error.code,
    "STORE_VERSION_UNSUPPORTED"
  );
});

test("invalid region values are rejected with 400", async () => {
  const { app } = buildUsApp();
  const response = await app.handle(
    new Request("http://localhost/api/cart/quote", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ items: [{ productId: "prod_us", quantity: 1 }], region: "not a state" })
    })
  );
  assert.equal(response.status, 400);
  assert.equal(
    ((await response.json()) as { error: { code: string } }).error.code,
    "VALIDATION_ERROR"
  );
  await app.close();
});

test("in-memory commerce (no store) still quotes country tax", async () => {
  const { app } = buildBdApp(undefined);
  const response = await app.handle(
    new Request("http://localhost/api/cart/quote", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ items: [{ productId: "prod_a", quantity: 1 }] })
    })
  );
  const quote = (await response.json()) as { tax: Money; taxRate?: number };
  assert.equal(quote.tax.amount, 15_000);
  assert.equal(quote.taxRate, 0.15);
  await app.close();
});
