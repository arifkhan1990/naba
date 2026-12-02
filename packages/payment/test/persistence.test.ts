import assert from "node:assert/strict";
import test from "node:test";
import { defineConfig } from "@nabasolution/core";
import type { Logger, PaymentProvider } from "@nabasolution/core";
import { createApp } from "@nabasolution/runtime";
import { createPaymentModule } from "../src/index.js";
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

const provider: PaymentProvider = {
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

function config() {
  return defineConfig({
    app: { name: "payment-persistence", environment: "test" },
    country: { primary: "BD", supported: ["BD"] },
    modules: ["payment"],
    integrations: { payments: ["sandbox"], shipping: [] }
  });
}

test("payment records survive restart and can be verified afterwards", async () => {
  const store = createDurableStore();
  const first = createPaymentModule({ providers: [provider], store });
  const firstApp = createApp({ config: config(), modules: [first], logger: silent });
  await firstApp.handle(new Request("http://localhost/api/health"));

  const payment = await first.service.create({
    orderId: "ord_1",
    amount: { amount: 100_000, currency: "BDT" },
    provider: "sandbox"
  });
  assert.equal(payment.status, "requires_confirmation");
  await first.stop?.();

  const second = createPaymentModule({ providers: [provider], store });
  const secondApp = createApp({ config: config(), modules: [second], logger: silent });
  await secondApp.handle(new Request("http://localhost/api/health"));
  assert.equal(second.service.list().length, 1);
  const restored = second.service.get(payment.id);
  assert.ok(restored);
  assert.equal(restored.orderId, "ord_1");
  assert.equal(restored.redirectUrl, payment.redirectUrl);

  const verified = await second.service.verify(payment.id);
  assert.equal(verified.status, "succeeded");
  await second.stop?.();

  const third = createPaymentModule({ providers: [provider], store });
  const thirdApp = createApp({ config: config(), modules: [third], logger: silent });
  await thirdApp.handle(new Request("http://localhost/api/health"));
  assert.equal(third.service.get(payment.id)?.status, "succeeded");
  const refunded = await third.service.refund(payment.id);
  assert.equal(refunded.status, "refunded");
  await third.stop?.();
});

test("unknown payment snapshot versions fail loudly", async () => {
  const store = createDurableStore();
  await store.save("payments", { version: 7, payments: [] });
  const payments = createPaymentModule({ providers: [provider], store });
  const app = createApp({ config: config(), modules: [payments], logger: silent });
  const response = await app.handle(new Request("http://localhost/api/health"));
  assert.equal(response.status, 500);
  assert.equal(
    ((await response.json()) as { error: { code: string } }).error.code,
    "STORE_VERSION_UNSUPPORTED"
  );
});

test("payments without a store keep working in memory", async () => {
  const payments = createPaymentModule({ providers: [provider] });
  const app = createApp({ config: config(), modules: [payments], logger: silent });
  await app.handle(new Request("http://localhost/api/health"));
  const payment = await payments.service.create({
    orderId: "ord_2",
    amount: { amount: 5000, currency: "BDT" },
    provider: "sandbox"
  });
  assert.equal(payments.service.get(payment.id)?.status, "requires_confirmation");
  await payments.stop?.();
});
