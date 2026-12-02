import assert from "node:assert/strict";
import test from "node:test";
import { createHmac } from "node:crypto";
import { defineConfig } from "@nabasolution/core";
import type { CountryDefinition, PaymentProvider } from "@nabasolution/core";
import { createApp } from "@nabasolution/runtime";
import { createAccountingModule } from "@nabasolution/accounting";
import { createInventoryModule } from "@nabasolution/inventory";
import { createPaymentModule } from "@nabasolution/payment";
import { createCommerceModule } from "../src/index.js";

const WEBHOOK_SECRET = "whsec_commerce";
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

function paymentProvider(): PaymentProvider {
  return {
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
    },
    async verifyWebhook({ headers, body }) {
      const signature = headers["x-webhook-signature"] ?? "";
      const expected = createHmac("sha256", WEBHOOK_SECRET).update(body).digest("hex");
      if (signature !== expected) {
        throw new Error("invalid signature");
      }
      const parsed = JSON.parse(body) as { reference: string; status: "succeeded" | "failed" };
      return { providerReference: parsed.reference, status: parsed.status };
    }
  };
}

function buildApp() {
  const inventory = createInventoryModule({
    seed: [{ sku: "SKU-A", productId: "prod_a", name: "A", quantity: 5 }]
  });
  const payments = createPaymentModule({ providers: [paymentProvider()] });
  const accounting = createAccountingModule({ currency: "BDT" });
  const commerce = createCommerceModule({
    country: bd,
    shippingProviders: [],
    seedProducts: [
      { id: "prod_a", sku: "SKU-A", name: "Alpha", price: { amount: 100000, currency: "BDT" } }
    ]
  });
  const app = createApp({
    config: defineConfig({
      app: { name: "commerce-webhook", environment: "test" },
      country: { primary: "BD", supported: ["BD"] },
      modules: ["inventory", "payment", "accounting", "commerce"],
      integrations: { payments: ["sandbox"], shipping: [] },
      runtime: { port: 0 }
    }),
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
  return { app, inventory, payments, commerce };
}

async function checkout(app: ReturnType<typeof buildApp>["app"]) {
  const response = await app.handle(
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
  assert.equal(response.status, 201);
  return (await response.json()) as {
    order: { id: string; status: string };
    payment: { id: string; reference: string; status: string };
  };
}

function webhookRequest(reference: string, status: "succeeded" | "failed") {
  const body = JSON.stringify({ reference, status });
  const signature = createHmac("sha256", WEBHOOK_SECRET).update(body).digest("hex");
  return new Request("http://localhost/api/webhooks/sandbox", {
    method: "POST",
    headers: { "content-type": "application/json", "x-webhook-signature": signature },
    body
  });
}

test("webhook confirms order, commits stock, posts one journal, and is idempotent", async () => {
  const { app, inventory } = buildApp();
  try {
    const created = await checkout(app);
    assert.equal(created.order.status, "pending_payment");
    assert.equal(inventory.service.get("SKU-A")?.reserved, 2);
    assert.equal(inventory.service.available("SKU-A"), 3);

    const webhook = await app.handle(webhookRequest(created.payment.reference, "succeeded"));
    assert.equal(webhook.status, 200);
    const payload = (await webhook.json()) as {
      duplicate: boolean;
      payment: { id: string; status: string };
    };
    assert.equal(payload.duplicate, false);
    assert.equal(payload.payment.id, created.payment.id);
    assert.equal(payload.payment.status, "succeeded");

    const order = await app.handle(new Request(`http://localhost/api/orders/${created.order.id}`));
    assert.equal(order.status, 200);
    const orderBody = (await order.json()) as { order: { status: string } };
    assert.equal(orderBody.order.status, "confirmed");

    const stock = inventory.service.get("SKU-A");
    assert.equal(stock?.quantity, 3);
    assert.equal(stock?.reserved, 0);
    assert.equal(inventory.service.available("SKU-A"), 3);

    const journals = await app.handle(new Request("http://localhost/api/accounting/journals"));
    const journalBody = (await journals.json()) as { journals: Array<{ reference: string }> };
    assert.equal(journalBody.journals.filter((entry) => entry.reference === created.order.id).length, 1);
    const trial = await app.handle(new Request("http://localhost/api/accounting/trial-balance"));
    const trialBody = (await trial.json()) as { balanced: boolean };
    assert.equal(trialBody.balanced, true);

    // Duplicate webhook: no double commit or journal.
    const duplicate = await app.handle(webhookRequest(created.payment.reference, "succeeded"));
    assert.equal(duplicate.status, 200);
    assert.equal(((await duplicate.json()) as { duplicate: boolean }).duplicate, true);
    assert.equal(inventory.service.get("SKU-A")?.quantity, 3);
    assert.equal(inventory.service.get("SKU-A")?.reserved, 0);
    const journalsAgain = await app.handle(new Request("http://localhost/api/accounting/journals"));
    const journalBodyAgain = (await journalsAgain.json()) as {
      journals: Array<{ reference: string }>;
    };
    assert.equal(
      journalBodyAgain.journals.filter((entry) => entry.reference === created.order.id).length,
      1
    );
  } finally {
    await app.close();
  }
});

test("manual verify after a webhook does not double-confirm", async () => {
  const { app, inventory } = buildApp();
  try {
    const created = await checkout(app);
    const webhook = await app.handle(webhookRequest(created.payment.reference, "succeeded"));
    assert.equal(webhook.status, 200);

    const verify = await app.handle(
      new Request(`http://localhost/api/payments/${created.payment.id}/verify`, {
        method: "POST"
      })
    );
    assert.equal(verify.status, 200);
    assert.equal(inventory.service.get("SKU-A")?.quantity, 3);
    assert.equal(inventory.service.get("SKU-A")?.reserved, 0);
    const journals = await app.handle(new Request("http://localhost/api/accounting/journals"));
    const journalBody = (await journals.json()) as { journals: Array<{ reference: string }> };
    assert.equal(journalBody.journals.filter((entry) => entry.reference === created.order.id).length, 1);
  } finally {
    await app.close();
  }
});

test("a failed webhook marks payment failed without confirming the order", async () => {
  const { app, inventory } = buildApp();
  try {
    const created = await checkout(app);
    const webhook = await app.handle(webhookRequest(created.payment.reference, "failed"));
    assert.equal(webhook.status, 200);
    const payload = (await webhook.json()) as {
      duplicate: boolean;
      payment: { status: string };
    };
    assert.equal(payload.payment.status, "failed");
    assert.equal(payload.duplicate, false);

    const order = await app.handle(new Request(`http://localhost/api/orders/${created.order.id}`));
    const orderBody = (await order.json()) as { order: { status: string } };
    assert.equal(orderBody.order.status, "cancelled");
    assert.equal(inventory.service.get("SKU-A")?.reserved, 0);

    // A stale/forged success after a terminal failure must not revive the order.
    const replay = await app.handle(webhookRequest(created.payment.reference, "succeeded"));
    assert.equal(replay.status, 200);
    assert.equal(((await replay.json()) as { duplicate: boolean }).duplicate, true);
    const stillCancelled = await app.handle(
      new Request(`http://localhost/api/orders/${created.order.id}`)
    );
    assert.equal(
      ((await stillCancelled.json()) as { order: { status: string } }).order.status,
      "cancelled"
    );
  } finally {
    await app.close();
  }
});
