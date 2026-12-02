import test from "node:test";
import { createHmac } from "node:crypto";
import assert from "node:assert/strict";
import { NabaError } from "@nabasolution/core";
import provider, {
  createStripeLiveProvider,
  providerMode,
  stripeProvider,
  type StripeLiveOptions,
} from "../src/index.js";

const SECRET = "sk_test_super_secret_value";
const ENV = {
  STRIPE_SECRET_KEY: SECRET,
  STRIPE_SUCCESS_URL: "https://shop.example.com/success",
  STRIPE_CANCEL_URL: "https://shop.example.com/cancel",
};

const OPTIONS: StripeLiveOptions = {
  secretKey: SECRET,
  successUrl: ENV.STRIPE_SUCCESS_URL,
  cancelUrl: ENV.STRIPE_CANCEL_URL,
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

test("stripe sandbox export stays the default", () => {
  assert.equal(provider, stripeProvider);
  assert.equal(provider.id, "stripe");
});

test("providerMode reports live only with complete credentials", () => {
  assert.equal(providerMode({}), "sandbox");
  assert.equal(providerMode({ STRIPE_SECRET_KEY: SECRET }), "sandbox");
  assert.equal(providerMode({ ...ENV, STRIPE_SECRET_KEY: "  " }), "sandbox");
  assert.equal(providerMode(ENV), "live");
});

test("stripe live create/verify/refund use fetch and parse responses", async () => {
  const calls: string[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = String(input);
    calls.push(`${init?.method ?? "GET"} ${url}`);
    if (url.endsWith("/v1/checkout/sessions") && init?.method === "POST") {
      assert.equal(
        (init.headers as Record<string, string>).authorization,
        `Bearer ${SECRET}`
      );
      return jsonResponse({
        id: "cs_test_123",
        url: "https://checkout.stripe.com/c/pay/cs_test_123",
        livemode: false,
      });
    }
    if (url.endsWith("/v1/checkout/sessions/cs_test_123")) {
      return jsonResponse({ id: "cs_test_123", payment_intent: "pi_test_1", payment_status: "paid" });
    }
    if (url.endsWith("/v1/refunds") && init?.method === "POST") {
      assert.match(String(init.body), /payment_intent=pi_test_1/);
      return jsonResponse({ id: "re_test_1", status: "succeeded" });
    }
    return jsonResponse({ error: { message: "unexpected" } }, 404);
  };

  const live = createStripeLiveProvider({ ...OPTIONS, fetchImpl });
  const created = await live.createPayment({
    orderId: "ord_1",
    amount: { amount: 2500, currency: "USD" },
    customer: { email: "buyer@example.com" },
  });
  assert.equal(created.providerReference, "cs_test_123");
  assert.equal(created.redirectUrl, "https://checkout.stripe.com/c/pay/cs_test_123");
  assert.equal(created.status, "requires_confirmation");

  const verified = await live.verifyPayment({ providerReference: "cs_test_123", paymentId: "pay_1" });
  assert.equal(verified.status, "succeeded");

  const refunded = await live.refund({
    providerReference: "cs_test_123",
    amount: { amount: 2500, currency: "USD" },
  });
  assert.equal(refunded.status, "refunded");
  assert.equal(calls.length, 4);
});

test("stripe live maps auth, HTTP and invalid responses without leaking secrets", async () => {
  const auth = createStripeLiveProvider({
    ...OPTIONS,
    fetchImpl: async () => new Response("{}", { status: 401 }),
  });
  await assert.rejects(
    () => auth.createPayment({ orderId: "ord_1", amount: { amount: 100, currency: "USD" } }),
    (error: unknown) => {
      assert.ok(error instanceof NabaError);
      assert.equal(error.code, "PROVIDER_AUTH_ERROR");
      assert.ok(!error.message.includes(SECRET));
      return true;
    }
  );

  const failing = createStripeLiveProvider({
    ...OPTIONS,
    fetchImpl: async () =>
      jsonResponse({ error: { message: `bad key ${SECRET} rejected` } }, 500),
  });
  await assert.rejects(
    () => failing.createPayment({ orderId: "ord_2", amount: { amount: 100, currency: "USD" } }),
    (error: unknown) => {
      assert.ok(error instanceof NabaError);
      assert.equal(error.code, "PROVIDER_HTTP_ERROR");
      assert.ok(error.message.includes("HTTP 500"));
      assert.ok(!error.message.includes(SECRET));
      return true;
    }
  );

  const invalid = createStripeLiveProvider({
    ...OPTIONS,
    fetchImpl: async () => new Response("not json", { status: 200 }),
  });
  await assert.rejects(
    () => invalid.createPayment({ orderId: "ord_3", amount: { amount: 100, currency: "USD" } }),
    (error: unknown) => {
      assert.ok(error instanceof NabaError);
      assert.equal(error.code, "PROVIDER_RESPONSE_INVALID");
      return true;
    }
  );

  const missingUrl = createStripeLiveProvider({
    ...OPTIONS,
    fetchImpl: async () => jsonResponse({ id: "cs_x", url: "" }),
  });
  await assert.rejects(
    () => missingUrl.createPayment({ orderId: "ord_4", amount: { amount: 100, currency: "USD" } }),
    (error: unknown) => {
      assert.ok(error instanceof NabaError);
      assert.equal(error.code, "PROVIDER_RESPONSE_INVALID");
      return true;
    }
  );
});

test("stripe webhook verifies stripe-signature and rejects duplicates/unknown events", async () => {
  const live = createStripeLiveProvider({
    ...OPTIONS,
    webhookSecret: "whsec_stripe",
    fetchImpl: async () => jsonResponse({}),
  });
  const body = JSON.stringify({
    type: "checkout.session.completed",
    data: { object: { id: "cs_test_123", payment_status: "paid" } },
  });
  const timestamp = Math.floor(Date.now() / 1000);
  const signature = createHmac("sha256", "whsec_stripe")
    .update(`${timestamp}.${body}`)
    .digest("hex");
  const headers = { "stripe-signature": `t=${timestamp},v1=${signature}` };

  const first = await live.verifyWebhook!({ headers, body });
  const second = await live.verifyWebhook!({ headers, body });
  assert.deepEqual(first, { providerReference: "cs_test_123", status: "succeeded" });
  assert.deepEqual(second, first);

  const staleTimestamp = timestamp - 3_600;
  const staleSignature = createHmac("sha256", "whsec_stripe")
    .update(`${staleTimestamp}.${body}`)
    .digest("hex");
  await assert.rejects(
    () =>
      live.verifyWebhook!({
        headers: { "stripe-signature": `t=${staleTimestamp},v1=${staleSignature}` },
        body,
      }),
    (error: unknown) => (error as { code?: string }).code === "PROVIDER_WEBHOOK_INVALID"
  );

  await assert.rejects(
    () => live.verifyWebhook!({ headers: { "stripe-signature": `t=${timestamp},v1=deadbeef` }, body }),
    (error: unknown) => {
      assert.ok(error instanceof NabaError);
      assert.equal(error.code, "PROVIDER_WEBHOOK_INVALID");
      assert.equal(error.status, 401);
      assert.ok(!error.message.includes("whsec_stripe"));
      return true;
    }
  );

  const unknown = JSON.stringify({ type: "invoice.paid", data: { object: { id: "cs_test_123" } } });
  const unknownSig = createHmac("sha256", "whsec_stripe")
    .update(`${timestamp}.${unknown}`)
    .digest("hex");
  await assert.rejects(
    () => live.verifyWebhook!({ headers: { "stripe-signature": `t=${timestamp},v1=${unknownSig}` }, body: unknown }),
    (error: unknown) => {
      assert.ok(error instanceof NabaError);
      assert.equal(error.code, "PROVIDER_RESPONSE_INVALID");
      return true;
    }
  );

  const noSecret = createStripeLiveProvider({ ...OPTIONS, fetchImpl: async () => jsonResponse({}) });
  await assert.rejects(
    () => noSecret.verifyWebhook!({ headers, body }),
    (error: unknown) => {
      assert.ok(error instanceof NabaError);
      assert.equal(error.code, "PROVIDER_CONFIG_ERROR");
      return true;
    }
  );
});
