import assert from "node:assert/strict";
import test from "node:test";
import { createHmac, timingSafeEqual } from "node:crypto";
import { defineConfig, EventBus, NabaError } from "@nabasolution/core";
import type { Money, PaymentProvider } from "@nabasolution/core";
import { createApp, ServiceContainer } from "@nabasolution/runtime";
import { createPaymentModule } from "../src/index.js";

const WEBHOOK_SECRET = "whsec_test_secret";
const amount: Money = { amount: 25000, currency: "BDT" };

function sign(body: string, secret = WEBHOOK_SECRET): string {
  return createHmac("sha256", secret).update(body).digest("hex");
}

function webhookProvider(): PaymentProvider {
  return {
    id: "sandbox",
    label: "Sandbox Pay",
    countries: ["BD"],
    async createPayment(input) {
      return {
        providerReference: `sandbox_${input.orderId}`,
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
      const signature = headers["x-signature"];
      if (!signature) {
        throw new NabaError("PROVIDER_WEBHOOK_INVALID", "missing signature", { status: 401 });
      }
      const expected = Buffer.from(sign(body), "hex");
      const actual = Buffer.from(signature, "hex");
      if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
        throw new NabaError("PROVIDER_WEBHOOK_INVALID", "invalid signature", { status: 401 });
      }
      let parsed: { reference?: unknown; status?: unknown };
      try {
        parsed = JSON.parse(body) as typeof parsed;
      } catch {
        throw new NabaError("PROVIDER_RESPONSE_INVALID", "malformed webhook", { status: 502 });
      }
      if (typeof parsed.reference !== "string") {
        throw new NabaError("PROVIDER_RESPONSE_INVALID", "missing reference", { status: 502 });
      }
      return {
        providerReference: parsed.reference,
        status: parsed.status === "failed" ? "failed" : "succeeded"
      };
    }
  };
}

function registerWithEvents(
  module: ReturnType<typeof createPaymentModule>
): { events: EventBus; routes: string[] } {
  const events = new EventBus();
  const routes: string[] = [];
  module.register({
    config: {
      app: { name: "t" },
      country: { primary: "BD" },
      modules: [],
      integrations: { payments: [], shipping: [] }
    },
    events,
    logger: {
      debug() {},
      info() {},
      warn() {},
      error() {},
      child() {
        return this;
      }
    },
    services: new ServiceContainer(),
    addRoute(route) {
      routes.push(`${route.method} ${route.path}`);
    }
  });
  return { events, routes };
}

test("valid webhook marks the payment succeeded exactly once", async () => {
  const module = createPaymentModule({ providers: [webhookProvider()] });
  const { events } = registerWithEvents(module);
  const created = await module.service.create({ orderId: "ord_1", amount, provider: "sandbox" });
  let succeeded = 0;
  events.subscribe("payment.succeeded", () => {
    succeeded += 1;
  });

  const body = JSON.stringify({ reference: "sandbox_ord_1", status: "succeeded" });
  const first = await module.service.handleWebhook({
    provider: "sandbox",
    headers: { "x-signature": sign(body) },
    body
  });
  assert.equal(first.duplicate, false);
  assert.equal(first.payment.status, "succeeded");
  assert.equal(first.payment.id, created.id);
  assert.equal(typeof first.payment.updatedAt, "string");

  const second = await module.service.handleWebhook({
    provider: "sandbox",
    headers: { "x-signature": sign(body) },
    body
  });
  assert.equal(second.duplicate, true);
  assert.equal(second.payment.status, "succeeded");
  assert.equal(succeeded, 1);
});

test("failed webhook emits payment.failed and duplicate failures are idempotent", async () => {
  const module = createPaymentModule({ providers: [webhookProvider()] });
  const { events } = registerWithEvents(module);
  await module.service.create({ orderId: "ord_2", amount, provider: "sandbox" });
  let failed = 0;
  events.subscribe("payment.failed", () => {
    failed += 1;
  });

  const body = JSON.stringify({ reference: "sandbox_ord_2", status: "failed" });
  const first = await module.service.handleWebhook({
    provider: "sandbox",
    headers: { "x-signature": sign(body) },
    body
  });
  assert.equal(first.payment.status, "failed");
  assert.equal(first.duplicate, false);
  assert.equal(failed, 1);

  const second = await module.service.handleWebhook({
    provider: "sandbox",
    headers: { "x-signature": sign(body) },
    body
  });
  assert.equal(second.duplicate, true);
  assert.equal(failed, 1);
});

test("webhook rejects unknown provider, unsupported provider, bad signature and unknown reference", async () => {
  const module = createPaymentModule({ providers: [webhookProvider()] });
  registerWithEvents(module);
  await module.service.create({ orderId: "ord_3", amount, provider: "sandbox" });

  await assert.rejects(
    () =>
      module.service.handleWebhook({
        provider: "missing",
        headers: {},
        body: "{}"
      }),
    (error: unknown) => (error as { code?: string }).code === "PROVIDER_NOT_FOUND"
  );

  const body = JSON.stringify({ reference: "sandbox_ord_3", status: "succeeded" });
  await assert.rejects(
    () =>
      module.service.handleWebhook({
        provider: "sandbox",
        headers: { "x-signature": sign(body, "wrong-secret") },
        body
      }),
    (error: unknown) => {
      assert.equal((error as { code?: string }).code, "PROVIDER_WEBHOOK_INVALID");
      assert.ok(!String((error as Error).message).includes(WEBHOOK_SECRET));
      return true;
    }
  );

  await assert.rejects(
    () =>
      module.service.handleWebhook({
        provider: "sandbox",
        headers: { "x-signature": sign("not-json") },
        body: "not-json"
      }),
    (error: unknown) => (error as { code?: string }).code === "PROVIDER_RESPONSE_INVALID"
  );

  const unknownBody = JSON.stringify({ reference: "sandbox_missing", status: "succeeded" });
  await assert.rejects(
    () =>
      module.service.handleWebhook({
        provider: "sandbox",
        headers: { "x-signature": sign(unknownBody) },
        body: unknownBody
      }),
    (error: unknown) => (error as { code?: string }).code === "PAYMENT_NOT_FOUND"
  );

  const withoutWebhook = createPaymentModule({
    providers: [
      {
        ...webhookProvider(),
        verifyWebhook: undefined
      } as PaymentProvider
    ]
  });
  registerWithEvents(withoutWebhook);
  await withoutWebhook.service.create({ orderId: "ord_4", amount, provider: "sandbox" });
  await assert.rejects(
    () =>
      withoutWebhook.service.handleWebhook({
        provider: "sandbox",
        headers: {},
        body: "{}"
      }),
    (error: unknown) => (error as { code?: string }).code === "PROVIDER_WEBHOOK_UNSUPPORTED"
  );
});

test("POST /api/webhooks/:provider reads the raw body and is idempotent", async () => {
  const module = createPaymentModule({ providers: [webhookProvider()] });
  const created = await module.service.create({ orderId: "ord_5", amount, provider: "sandbox" });
  const app = createApp({
    config: defineConfig({
      app: { name: "webhook-test", environment: "test" },
      country: { primary: "BD" },
      modules: [],
      integrations: { payments: [], shipping: [] }
    }),
    modules: [module]
  });

  try {
    const body = JSON.stringify({ reference: "sandbox_ord_5", status: "succeeded" });
    const first = await app.handle(
      new Request("http://localhost/api/webhooks/sandbox", {
        method: "POST",
        headers: { "content-type": "application/json", "x-signature": sign(body) },
        body
      })
    );
    assert.equal(first.status, 200);
    const firstPayload = (await first.json()) as {
      duplicate: boolean;
      payment: { status: string; id: string };
    };
    assert.equal(firstPayload.duplicate, false);
    assert.equal(firstPayload.payment.id, created.id);
    assert.equal(firstPayload.payment.status, "succeeded");

    const duplicate = await app.handle(
      new Request("http://localhost/api/webhooks/sandbox", {
        method: "POST",
        headers: { "content-type": "application/json", "x-signature": sign(body) },
        body
      })
    );
    assert.equal(duplicate.status, 200);
    assert.equal(((await duplicate.json()) as { duplicate: boolean }).duplicate, true);

    const unknown = await app.handle(
      new Request("http://localhost/api/webhooks/nope", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}"
      })
    );
    assert.equal(unknown.status, 404);

    const unknownBody = JSON.stringify({ reference: "unknown_ref", status: "succeeded" });
    const missing = await app.handle(
      new Request("http://localhost/api/webhooks/sandbox", {
        method: "POST",
        headers: { "x-signature": sign(unknownBody) },
        body: unknownBody
      })
    );
    assert.equal(missing.status, 404);
  } finally {
    await app.close();
  }
});
