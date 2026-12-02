import assert from "node:assert/strict";
import test from "node:test";
import { defineConfig, NabaError } from "@nabasolution/core";
import type { EventBus, Logger, NabaModule, PaymentProvider } from "@nabasolution/core";
import { createApp } from "@nabasolution/runtime";
import { createPaymentModule } from "../src/index.js";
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
    app: { name: "payment-tenancy", environment: "test" },
    country: { primary: "BD", supported: ["BD"] },
    modules: ["payment"],
    integrations: { payments: ["sandbox"], shipping: [] }
  });
}

const amount = { amount: 10_000, currency: "BDT" };

function code(error: unknown): string | undefined {
  return error instanceof NabaError ? error.code : undefined;
}

test("payment records are isolated per tenant", async () => {
  const payments = createPaymentModule({ providers: [provider] });
  const app = createApp({ config: config(), modules: [payments], logger: silent });
  await app.handle(new Request("http://localhost/api/health"));

  const acme = await payments.service.create({
    orderId: "ord_shared",
    amount,
    provider: "sandbox",
    tenantId: "acme"
  });
  assert.equal(acme.tenantId, "acme");
  assert.equal(payments.service.list("acme").length, 1);
  assert.equal(payments.service.list().length, 0);
  assert.equal(payments.service.list("other").length, 0);

  assert.equal(payments.service.get(acme.id, "default"), undefined);
  assert.equal(payments.service.get(acme.id, "other"), undefined);
  assert.ok(payments.service.get(acme.id, "acme"));

  await assert.rejects(payments.service.verify(acme.id, "default"), (error: unknown) => {
    assert.equal(code(error), "PAYMENT_NOT_FOUND");
    return true;
  });
  await assert.rejects(payments.service.verify(acme.id, "other"), (error: unknown) => {
    assert.equal(code(error), "PAYMENT_NOT_FOUND");
    return true;
  });
  await assert.rejects(
    payments.service.refund(acme.id, undefined, "default"),
    (error: unknown) => code(error) === "PAYMENT_NOT_FOUND"
  );

  // Same orderId in the default tenant is a separate payment.
  const fallback = await payments.service.create({
    orderId: "ord_shared",
    amount,
    provider: "sandbox"
  });
  assert.equal(fallback.tenantId, "default");
  assert.notEqual(fallback.id, acme.id);
  assert.equal(payments.service.list().length, 1);
  assert.equal(payments.service.list("acme").length, 1);

  const verifiedAcme = await payments.service.verify(acme.id, "acme");
  assert.equal(verifiedAcme.status, "succeeded");
  assert.equal(payments.service.get(fallback.id)?.status, "requires_confirmation");

  const refunded = await payments.service.refund(acme.id, undefined, "acme");
  assert.equal(refunded.status, "refunded");
  assert.equal(payments.service.get(fallback.id)?.status, "requires_confirmation");
});

test("payment events carry the operation tenant", async () => {
  let bus: EventBus | undefined;
  const capture: NabaModule = {
    name: "event-capture",
    register(context) {
      bus = context.events;
    }
  };
  const payments = createPaymentModule({ providers: [provider] });
  const app = createApp({ config: config(), modules: [capture, payments], logger: silent });
  await app.handle(new Request("http://localhost/api/health"));

  await payments.service.create({ orderId: "ord_acme", amount, provider: "sandbox", tenantId: "acme" });
  await payments.service.create({ orderId: "ord_default", amount, provider: "sandbox" });
  const events = bus?.history().filter((event) => event.type === "payment.initiated") ?? [];
  assert.equal(events.length, 2);
  assert.equal(events[0]?.tenantId, "acme");
  assert.equal(events[1]?.tenantId, "default");
});

test("payment route listings are scoped by the tenant header", async () => {
  const payments = createPaymentModule({ providers: [provider] });
  const app = createApp({ config: config(), modules: [payments], logger: silent });
  await app.handle(new Request("http://localhost/api/health"));
  await payments.service.create({ orderId: "ord_acme", amount, provider: "sandbox", tenantId: "acme" });
  await payments.service.create({ orderId: "ord_default", amount, provider: "sandbox" });

  const acme = await app.handle(
    new Request("http://localhost/api/payments", { headers: { "x-naba-tenant": "acme" } })
  );
  const acmeBody = (await acme.json()) as { payments: Array<{ tenantId: string }> };
  assert.equal(acmeBody.payments.length, 1);
  assert.equal(acmeBody.payments[0]?.tenantId, "acme");

  const fallback = await app.handle(new Request("http://localhost/api/payments"));
  assert.equal(((await fallback.json()) as { payments: unknown[] }).payments.length, 1);

  const crossTenant = await app.handle(
    new Request(`http://localhost/api/payments/${(await payments.service.list("acme"))[0]?.id}`)
  );
  assert.equal(crossTenant.status, 404);
  assert.equal(
    ((await crossTenant.json()) as { error: { code: string } }).error.code,
    "PAYMENT_NOT_FOUND"
  );
});

test("payments for two tenants survive restart independently", async () => {
  const store = createDurableStore();
  const first = createPaymentModule({ providers: [provider], store });
  const firstApp = createApp({ config: config(), modules: [first], logger: silent });
  await firstApp.handle(new Request("http://localhost/api/health"));

  const acme = await first.service.create({
    orderId: "ord_acme",
    amount,
    provider: "sandbox",
    tenantId: "acme"
  });
  const fallback = await first.service.create({
    orderId: "ord_default",
    amount,
    provider: "sandbox"
  });
  await first.stop?.();

  const second = createPaymentModule({ providers: [provider], store });
  const secondApp = createApp({ config: config(), modules: [second], logger: silent });
  await secondApp.handle(new Request("http://localhost/api/health"));

  assert.equal(second.service.list().length, 1);
  assert.equal(second.service.list("acme").length, 1);
  assert.equal(second.service.get(fallback.id, "default")?.orderId, "ord_default");
  assert.equal(second.service.get(fallback.id, "acme"), undefined);
  assert.equal(second.service.get(acme.id, "acme")?.orderId, "ord_acme");

  const verified = await second.service.verify(acme.id, "acme");
  assert.equal(verified.status, "succeeded");
  await assert.rejects(second.service.verify(acme.id), (error: unknown) => {
    return code(error) === "PAYMENT_NOT_FOUND";
  });
  await second.stop?.();
});

test("version 1 payment snapshots migrate into the default tenant", async () => {
  const store = createDurableStore();
  await store.save("payments", {
    version: 1,
    payments: [
      {
        id: "pay_legacy",
        orderId: "ord_legacy",
        provider: "sandbox",
        amount: { amount: 5_000, currency: "BDT" },
        status: "requires_confirmation",
        reference: "sb_legacy",
        redirectUrl: "https://sandbox.example/pay/legacy",
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z"
      }
    ]
  });

  const payments = createPaymentModule({ providers: [provider], store });
  const app = createApp({ config: config(), modules: [payments], logger: silent });
  const response = await app.handle(new Request("http://localhost/api/health"));
  assert.equal(response.status, 200);

  assert.equal(payments.service.list().length, 1);
  assert.equal(payments.service.list("acme").length, 0);
  const legacy = payments.service.get("pay_legacy");
  assert.ok(legacy);
  assert.equal(legacy.tenantId, "default");
  assert.equal(payments.service.get("pay_legacy", "acme"), undefined);

  const verified = await payments.service.verify("pay_legacy");
  assert.equal(verified.status, "succeeded");
  await payments.stop?.();
});
