import assert from "node:assert/strict";
import test from "node:test";
import { defineConfig, getCountry, NabaError } from "@nabasolution/core";
import type {
  CountryDefinition,
  Logger,
  NabaModule,
  PaymentProvider,
  StateStore
} from "@nabasolution/core";
import { createApp } from "@nabasolution/runtime";
import { createAccountingModule } from "@nabasolution/accounting";
import { createInventoryModule } from "@nabasolution/inventory";
import { createPaymentModule } from "@nabasolution/payment";
import { createCommerceModule } from "../src/index.js";
import { createDurableStore } from "./durable-store.js";

process.env.NABA_ALLOW_TENANT_HEADER = "1";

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

const customer = {
  name: "Ayesha Rahman",
  phone: "+8801712345678",
  address: "House 12, Road 5, Dhanmondi, Dhaka",
  postalCode: "1205"
};

function config() {
  return defineConfig({
    app: { name: "commerce-tenancy", environment: "test" },
    country: { primary: "BD", supported: ["BD"] },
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
    store
  });
  const app = createApp({
    config: config(),
    modules: [inventory, payments, accounting, commerce],
    logger: silent
  });
  return { app, inventory, payments, accounting, commerce };
}

async function stopAll(modules: NabaModule[]): Promise<void> {
  for (const module of [...modules].reverse()) await module.stop?.();
}

function code(error: unknown): string | undefined {
  return error instanceof NabaError ? error.code : undefined;
}

test("commerce quotes, orders and idempotency are isolated per tenant", async () => {
  const { app, inventory, accounting, commerce } = buildBdApp();
  await app.handle(new Request("http://localhost/api/health"));

  const quote = await commerce.service.quote(
    [{ productId: "prod_a", quantity: 1 }],
    undefined,
    undefined,
    "acme"
  );
  assert.equal(quote.subtotal.amount, 100_000);
  assert.equal(quote.total.amount, 115_000);

  const acmeCheckout = await commerce.service.checkout({
    items: [{ productId: "prod_a", quantity: 1 }],
    customer,
    paymentProvider: "sandbox",
    idempotencyKey: "acme-idem-0001",
    tenantId: "acme"
  });
  assert.equal(acmeCheckout.order.tenantId, "acme");
  assert.equal(inventory.service.available("SKU-A", "acme"), 4);
  assert.equal(inventory.service.available("SKU-A"), 5);

  // The same key in another tenant creates a distinct order.
  const defaultCheckout = await commerce.service.checkout({
    items: [{ productId: "prod_a", quantity: 1 }],
    customer,
    paymentProvider: "sandbox",
    idempotencyKey: "acme-idem-0001"
  });
  assert.equal(defaultCheckout.order.tenantId, "default");
  assert.notEqual(defaultCheckout.order.id, acmeCheckout.order.id);
  assert.equal(inventory.service.available("SKU-A"), 4);
  assert.equal(inventory.service.available("SKU-A", "acme"), 4);

  // Replay inside the acme tenant returns the acme order.
  const replayed = await commerce.service.checkout({
    items: [{ productId: "prod_a", quantity: 1 }],
    customer,
    paymentProvider: "sandbox",
    idempotencyKey: "acme-idem-0001",
    tenantId: "acme"
  });
  assert.equal(replayed.order.id, acmeCheckout.order.id);
  assert.equal(inventory.service.available("SKU-A", "acme"), 4);

  assert.equal(commerce.service.getOrder(acmeCheckout.order.id, "default"), undefined);
  assert.equal(commerce.service.getOrder(acmeCheckout.order.id, "other"), undefined);
  assert.ok(commerce.service.getOrder(acmeCheckout.order.id, "acme"));

  await assert.rejects(
    commerce.service.verifyPayment(acmeCheckout.payment.id, "default"),
    (error: unknown) => code(error) === "PAYMENT_NOT_FOUND"
  );
  await assert.rejects(
    commerce.service.verifyPayment(acmeCheckout.payment.id, "other"),
    (error: unknown) => code(error) === "PAYMENT_NOT_FOUND"
  );
  await assert.rejects(
    commerce.service.cancelOrder(acmeCheckout.order.id, "other"),
    (error: unknown) => code(error) === "ORDER_NOT_FOUND"
  );

  const verified = await commerce.service.verifyPayment(acmeCheckout.payment.id, "acme");
  assert.equal(verified.order.status, "confirmed");
  assert.equal(accounting.service.list("acme").length, 1);
  assert.equal(accounting.service.list("default").length, 0);
  assert.equal(inventory.service.available("SKU-A", "acme"), 4);
  assert.equal(inventory.service.available("SKU-A"), 4);

  assert.equal(commerce.service.listOrders("acme").length, 1);
  assert.equal(commerce.service.listOrders().length, 1);
  assert.equal(commerce.service.listOrders("other").length, 0);
  await app.close();
});

test("runtime tenant headers scope checkout, catalog stock and order routes", async () => {
  const { app, inventory } = buildBdApp();
  await app.handle(new Request("http://localhost/api/health"));

  const acme = (headers: Record<string, string> = { "x-naba-tenant": "acme" }) => headers;

  const checkout = await app.handle(
    new Request("http://localhost/api/checkout", {
      method: "POST",
      headers: { "content-type": "application/json", ...acme() },
      body: JSON.stringify({
        items: [{ productId: "prod_a", quantity: 1 }],
        customer,
        paymentProvider: "sandbox",
        // Body-supplied tenants must never override the runtime tenant.
        tenantId: "default"
      })
    })
  );
  assert.equal(checkout.status, 201);
  const created = (await checkout.json()) as {
    order: { id: string; tenantId: string };
    payment: { id: string };
  };
  assert.equal(created.order.tenantId, "acme");
  assert.equal(inventory.service.available("SKU-A", "acme"), 4);
  assert.equal(inventory.service.available("SKU-A"), 5);

  const acmeOrders = await app.handle(
    new Request("http://localhost/api/orders", { headers: acme() })
  );
  assert.equal(((await acmeOrders.json()) as { orders: unknown[] }).orders.length, 1);
  const defaultOrders = await app.handle(new Request("http://localhost/api/orders"));
  assert.equal(((await defaultOrders.json()) as { orders: unknown[] }).orders.length, 0);

  const crossTenantOrder = await app.handle(
    new Request(`http://localhost/api/orders/${created.order.id}`)
  );
  assert.equal(crossTenantOrder.status, 404);
  assert.equal(
    ((await crossTenantOrder.json()) as { error: { code: string } }).error.code,
    "ORDER_NOT_FOUND"
  );

  const crossTenantVerify = await app.handle(
    new Request(`http://localhost/api/payments/${created.payment.id}/verify`, { method: "POST" })
  );
  assert.equal(crossTenantVerify.status, 404);
  assert.equal(
    ((await crossTenantVerify.json()) as { error: { code: string } }).error.code,
    "PAYMENT_NOT_FOUND"
  );

  const acmeCatalog = await app.handle(
    new Request("http://localhost/api/catalog", { headers: acme() })
  );
  const acmeProduct = ((await acmeCatalog.json()) as {
    products: Array<{ id: string; stock: number }>;
  }).products.find((product) => product.id === "prod_a");
  assert.equal(acmeProduct?.stock, 4);

  const defaultCatalog = await app.handle(new Request("http://localhost/api/catalog"));
  const defaultProduct = ((await defaultCatalog.json()) as {
    products: Array<{ id: string; stock: number }>;
  }).products.find((product) => product.id === "prod_a");
  assert.equal(defaultProduct?.stock, 5);

  const cancel = await app.handle(
    new Request(`http://localhost/api/orders/${created.order.id}/cancel`, {
      method: "POST",
      headers: acme()
    })
  );
  assert.equal(cancel.status, 200);
  assert.equal(inventory.service.available("SKU-A", "acme"), 5);
  await app.close();
});

test("two tenants survive a full commerce restart", async () => {
  const store = createDurableStore();
  const first = buildBdApp(store);
  await first.app.handle(new Request("http://localhost/api/health"));

  const acme = await first.commerce.service.checkout({
    items: [{ productId: "prod_a", quantity: 1 }],
    customer,
    paymentProvider: "sandbox",
    idempotencyKey: "acme-restart-01",
    tenantId: "acme"
  });
  const fallback = await first.commerce.service.checkout({
    items: [{ productId: "prod_a", quantity: 1 }],
    customer,
    paymentProvider: "sandbox",
    idempotencyKey: "default-restart-01"
  });
  await first.commerce.service.verifyPayment(acme.payment.id, "acme");
  await stopAll([first.inventory, first.payments, first.accounting, first.commerce]);

  const second = buildBdApp(store);
  await second.app.handle(new Request("http://localhost/api/health"));

  const acmeOrder = second.commerce.service.getOrder(acme.order.id, "acme");
  assert.equal(acmeOrder?.status, "confirmed");
  assert.equal(second.commerce.service.getOrder(acme.order.id, "default"), undefined);
  const fallbackOrder = second.commerce.service.getOrder(fallback.order.id);
  assert.equal(fallbackOrder?.status, "pending_payment");
  assert.equal(second.commerce.service.getOrder(fallback.order.id, "acme"), undefined);

  assert.equal(second.inventory.service.get("SKU-A", "acme")?.quantity, 4);
  assert.equal(second.inventory.service.get("SKU-A", "acme")?.reserved, 0);
  assert.equal(second.inventory.service.get("SKU-A")?.quantity, 5);
  assert.equal(second.inventory.service.get("SKU-A")?.reserved, 1);

  const replayAcme = await second.commerce.service.checkout({
    items: [{ productId: "prod_a", quantity: 1 }],
    customer,
    paymentProvider: "sandbox",
    idempotencyKey: "acme-restart-01",
    tenantId: "acme"
  });
  assert.equal(replayAcme.order.id, acme.order.id);
  const replayDefault = await second.commerce.service.checkout({
    items: [{ productId: "prod_a", quantity: 1 }],
    customer,
    paymentProvider: "sandbox",
    idempotencyKey: "default-restart-01"
  });
  assert.equal(replayDefault.order.id, fallback.order.id);
  assert.equal(second.commerce.service.listOrders().length, 1);
  assert.equal(second.commerce.service.listOrders("acme").length, 1);
  assert.equal(second.accounting.service.list("acme").length, 1);
  assert.equal(second.accounting.service.list().length, 0);
  await stopAll([second.inventory, second.payments, second.accounting, second.commerce]);
});

test("version 1 commerce snapshots migrate orders and idempotency into default", async () => {
  const store = createDurableStore();
  const legacyOrder = {
    id: "ord_legacy",
    status: "pending_payment",
    customer,
    items: [
      {
        productId: "prod_a",
        sku: "SKU-A",
        name: "Alpha",
        quantity: 1,
        unitPrice: { amount: 100_000, currency: "BDT" },
        lineTotal: { amount: 100_000, currency: "BDT" }
      }
    ],
    totals: {
      items: [],
      subtotal: { amount: 100_000, currency: "BDT" },
      tax: { amount: 15_000, currency: "BDT" },
      shipping: { amount: 0, currency: "BDT" },
      total: { amount: 115_000, currency: "BDT" },
      currency: "BDT"
    },
    paymentId: "pay_legacy",
    reservationId: "rsv_legacy",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z"
  };
  await store.save("commerce", {
    version: 1,
    orders: [legacyOrder],
    idempotency: { "legacy-idem-1": { orderId: "ord_legacy", paymentId: "pay_legacy" } }
  });
  await store.save("payments", {
    version: 1,
    payments: [
      {
        id: "pay_legacy",
        orderId: "ord_legacy",
        provider: "sandbox",
        amount: { amount: 115_000, currency: "BDT" },
        status: "requires_confirmation",
        reference: "sb_legacy",
        redirectUrl: "https://sandbox.example/pay/legacy",
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z"
      }
    ]
  });

  const { app, commerce, inventory } = buildBdApp(store);
  const response = await app.handle(new Request("http://localhost/api/health"));
  assert.equal(response.status, 200);

  const migrated = commerce.service.getOrder("ord_legacy");
  assert.ok(migrated);
  assert.equal(migrated.tenantId, "default");
  assert.equal(commerce.service.getOrder("ord_legacy", "acme"), undefined);
  assert.equal(commerce.service.listOrders().length, 1);
  assert.equal(commerce.service.listOrders("acme").length, 0);

  const replay = await commerce.service.checkout({
    items: [{ productId: "prod_a", quantity: 1 }],
    customer,
    paymentProvider: "sandbox",
    idempotencyKey: "legacy-idem-1"
  });
  assert.equal(replay.order.id, "ord_legacy");
  assert.equal(inventory.service.available("SKU-A"), 5);
  await app.close();
});
