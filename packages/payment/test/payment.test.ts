import assert from "node:assert/strict";
import test from "node:test";
import { EventBus } from "@nabasolution/core";
import type { Money, PaymentProvider } from "@nabasolution/core";
import { ServiceContainer } from "@nabasolution/runtime";
import { createPaymentModule } from "../src/index.js";

function fakeProvider(): PaymentProvider {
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
    }
  };
}

const amount: Money = { amount: 50000, currency: "BDT" };

test("payment lifecycle: create, verify, refund", async () => {
  const payments = createPaymentModule({ providers: [fakeProvider()] });
  const created = await payments.service.create({
    orderId: "ord_1",
    amount,
    provider: "sandbox",
    customer: { name: "Test" }
  });
  assert.equal(created.status, "requires_confirmation");
  assert.match(created.redirectUrl ?? "", /sandbox/);

  const verified = await payments.service.verify(created.id);
  assert.equal(verified.status, "succeeded");
  assert.equal((await payments.service.verify(created.id)).status, "succeeded");

  const refunded = await payments.service.refund(created.id);
  assert.equal(refunded.status, "refunded");
  await assert.rejects(() => payments.service.refund("pay_missing"));
});

test("payment rejects unknown provider, bad amounts and invalid refunds", async () => {
  const payments = createPaymentModule({ providers: [fakeProvider()] });
  await assert.rejects(
    () => payments.service.create({ orderId: "ord_1", amount, provider: "stripe" }),
    (error: unknown) => (error as { code?: string }).code === "PROVIDER_NOT_FOUND"
  );
  await assert.rejects(
    () =>
      payments.service.create({
        orderId: "ord_1",
        amount: { amount: 0, currency: "BDT" },
        provider: "sandbox"
      }),
    (error: unknown) => (error as { code?: string }).code === "VALIDATION_ERROR"
  );

  const created = await payments.service.create({ orderId: "ord_1", amount, provider: "sandbox" });
  await assert.rejects(
    () => payments.service.refund(created.id),
    (error: unknown) => (error as { code?: string }).code === "INVALID_PAYMENT_STATE"
  );
});

test("module exposes service and routes", () => {
  const payments = createPaymentModule({ providers: [fakeProvider()] });
  const routes: string[] = [];
  payments.register({
    config: {
      app: { name: "t" },
      country: { primary: "BD" },
      modules: [],
      integrations: { payments: [], shipping: [] }
    },
    events: new EventBus(),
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
  assert.deepEqual(routes, [
    "GET /api/payments",
    "GET /api/payments/:id",
    "POST /api/webhooks/:provider"
  ]);
  assert.equal(payments.service.list().length, 0);
});
