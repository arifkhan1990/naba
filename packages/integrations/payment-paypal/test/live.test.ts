import test from "node:test";
import { createHmac } from "node:crypto";
import assert from "node:assert/strict";
import { NabaError } from "@nabasolution/core";
import provider, {
  createPaypalLiveProvider,
  paypalProvider,
  providerMode,
  type PaypalEnv,
  type PaypalLiveOptions,
} from "../src/index.js";

const SECRET = "paypal-client-secret-value";
const ENV: PaypalEnv = {
  PAYPAL_CLIENT_ID: "client_1",
  PAYPAL_CLIENT_SECRET: SECRET,
  PAYPAL_BASE_URL: "https://api-m.paypal.example",
};
const OPTIONS: PaypalLiveOptions = {
  clientId: ENV.PAYPAL_CLIENT_ID,
  clientSecret: SECRET,
  baseUrl: ENV.PAYPAL_BASE_URL,
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

test("paypal sandbox export stays the default", () => {
  assert.equal(provider, paypalProvider);
  assert.equal(provider.id, "paypal");
});

test("paypal providerMode requires client id/secret/base url", () => {
  assert.equal(providerMode({}), "sandbox");
  assert.equal(providerMode({ ...ENV, PAYPAL_CLIENT_SECRET: " " }), "sandbox");
  assert.equal(providerMode(ENV), "live");
});

test("paypal live order/capture/refund use OAuth and parse responses", async () => {
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = String(input);
    const headers = init?.headers as Record<string, string>;
    if (url.endsWith("/v1/oauth2/token")) {
      assert.ok(headers.authorization?.startsWith("Basic "));
      return jsonResponse({ access_token: "tok_paypal", expires_in: 3600 });
    }
    assert.equal(headers.authorization, "Bearer tok_paypal");
    if (url.endsWith("/v2/checkout/orders")) {
      return jsonResponse({
        id: "ORDER_1",
        status: "CREATED",
        links: [
          { rel: "self", href: "https://api.paypal.example/v2/checkout/orders/ORDER_1" },
          { rel: "approve", href: "https://www.paypal.com/checkoutnow?token=ORDER_1" },
        ],
      });
    }
    if (url.endsWith("/v2/checkout/orders/ORDER_1/capture")) {
      return jsonResponse({
        id: "ORDER_1",
        status: "COMPLETED",
        purchase_units: [{ payments: { captures: [{ id: "CAP_1", status: "COMPLETED" }] } }],
      });
    }
    if (url.endsWith("/v2/payments/captures/CAP_1/refund")) {
      return jsonResponse({ id: "REF_1", status: "COMPLETED" });
    }
    return jsonResponse({}, 404);
  };

  const live = createPaypalLiveProvider({ ...OPTIONS, fetchImpl });
  const created = await live.createPayment({
    orderId: "ord_1",
    amount: { amount: 2599, currency: "USD" },
  });
  assert.equal(created.providerReference, "ORDER_1");
  assert.match(created.redirectUrl, /checkoutnow\?token=ORDER_1$/);

  const verified = await live.verifyPayment({ providerReference: "ORDER_1", paymentId: "pay_1" });
  assert.equal(verified.status, "succeeded");

  const refunded = await live.refund({
    providerReference: "ORDER_1",
    amount: { amount: 2599, currency: "USD" },
  });
  assert.equal(refunded.status, "refunded");
});

test("paypal live maps auth/HTTP/invalid responses without leaking secrets", async () => {
  const auth = createPaypalLiveProvider({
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

  const failing = createPaypalLiveProvider({
    ...OPTIONS,
    fetchImpl: async () => new Response(JSON.stringify({ error: SECRET }), { status: 500 }),
  });
  await assert.rejects(
    () => failing.createPayment({ orderId: "ord_2", amount: { amount: 100, currency: "USD" } }),
    (error: unknown) => {
      assert.ok(error instanceof NabaError);
      assert.equal(error.code, "PROVIDER_HTTP_ERROR");
      assert.ok(!error.message.includes(SECRET));
      return true;
    }
  );

  const invalid = createPaypalLiveProvider({
    ...OPTIONS,
    fetchImpl: async (input) => {
      if (String(input).endsWith("/v1/oauth2/token")) {
        return jsonResponse({ access_token: "tok_2", expires_in: 3600 });
      }
      return new Response("<html>gateway</html>", { status: 200 });
    },
  });
  await assert.rejects(
    () => invalid.createPayment({ orderId: "ord_3", amount: { amount: 100, currency: "USD" } }),
    (error: unknown) => {
      assert.ok(error instanceof NabaError);
      assert.equal(error.code, "PROVIDER_RESPONSE_INVALID");
      return true;
    }
  );
});

test("paypal webhook verifies the configured HMAC fallback and maps events", async () => {
  const secret = "whsec_paypal";
  const live = createPaypalLiveProvider({
    ...OPTIONS,
    webhookSecret: secret,
    fetchImpl: async () => jsonResponse({}),
  });
  const body = JSON.stringify({
    event_type: "PAYMENT.CAPTURE.COMPLETED",
    resource: {
      id: "CAP_1",
      supplementary_data: { related_ids: { order_id: "ORDER_1" } },
    },
  });
  const signature = createHmac("sha256", secret).update(body).digest("hex");
  const headers = { "x-paypal-signature": signature };

  const first = await live.verifyWebhook!({ headers, body });
  const second = await live.verifyWebhook!({ headers, body });
  assert.deepEqual(first, { providerReference: "ORDER_1", status: "succeeded" });
  assert.deepEqual(second, first);

  await assert.rejects(
    () => live.verifyWebhook!({ headers: { "x-paypal-signature": "deadbeef" }, body }),
    (error: unknown) => {
      assert.ok(error instanceof NabaError);
      assert.equal(error.code, "PROVIDER_WEBHOOK_INVALID");
      assert.ok(!error.message.includes(secret));
      return true;
    }
  );

  const unknown = JSON.stringify({ event_type: "BILLING.SUBSCRIPTION.CREATED", resource: { id: "I-1" } });
  const unknownSig = createHmac("sha256", secret).update(unknown).digest("hex");
  await assert.rejects(
    () => live.verifyWebhook!({ headers: { "x-paypal-signature": unknownSig }, body: unknown }),
    (error: unknown) => {
      assert.ok(error instanceof NabaError);
      assert.equal(error.code, "PROVIDER_RESPONSE_INVALID");
      return true;
    }
  );

  const malformed = "not-json";
  const malformedSig = createHmac("sha256", secret).update(malformed).digest("hex");
  await assert.rejects(
    () => live.verifyWebhook!({ headers: { "x-paypal-signature": malformedSig }, body: malformed }),
    (error: unknown) => (error as NabaError).code === "PROVIDER_RESPONSE_INVALID"
  );

  const noSecret = createPaypalLiveProvider({ ...OPTIONS, fetchImpl: async () => jsonResponse({}) });
  await assert.rejects(
    () => noSecret.verifyWebhook!({ headers, body }),
    (error: unknown) => (error as NabaError).code === "PROVIDER_CONFIG_ERROR"
  );
});
