import test from "node:test";
import { createHmac } from "node:crypto";
import assert from "node:assert/strict";
import { NabaError } from "@nabasolution/core";
import provider, {
  createSslcommerzLiveProvider,
  providerMode,
  sslcommerzProvider,
  type SslcommerzEnv,
  type SslcommerzLiveOptions,
} from "../src/index.js";

const STORE_PASSWORD = "sslcz-store-password-value";
const ENV: SslcommerzEnv = {
  SSLCZ_STORE_ID: "store_1",
  SSLCZ_STORE_PASSWORD: STORE_PASSWORD,
  SSLCZ_BASE_URL: "https://sandbox.sslcommerz.com",
};
const OPTIONS: SslcommerzLiveOptions = {
  storeId: ENV.SSLCZ_STORE_ID,
  storePassword: STORE_PASSWORD,
  baseUrl: ENV.SSLCZ_BASE_URL,
  successUrl: "https://shop.example.com/success",
  failUrl: "https://shop.example.com/fail",
  cancelUrl: "https://shop.example.com/cancel",
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

test("sslcommerz sandbox export stays the default", () => {
  assert.equal(provider, sslcommerzProvider);
  assert.equal(provider.id, "sslcommerz");
});

test("sslcommerz providerMode requires store id/password/base url", () => {
  assert.equal(providerMode({}), "sandbox");
  assert.equal(providerMode({ ...ENV, SSLCZ_BASE_URL: "" }), "sandbox");
  assert.equal(providerMode(ENV), "live");
});

test("sslcommerz live create/verify/refund parse responses", async () => {
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = String(input);
    if (url.endsWith("/gwprocess/v4/api.php")) {
      const form = new URLSearchParams(String(init?.body));
      assert.equal(form.get("tran_id"), "ord_1");
      assert.equal(form.get("total_amount"), "99.50");
      assert.equal(form.get("store_passwd"), STORE_PASSWORD);
      return jsonResponse({
        status: "SUCCESS",
        sessionkey: "session_1",
        GatewayPageURL: "https://sandbox.sslcommerz.com/gw/checkout",
        tran_id: "ord_1",
      });
    }
    if (url.includes("/merchantTransIDvalidationAPI.php") && init?.method === "GET") {
      assert.match(url, /tran_id=ord_1/);
      return jsonResponse({
        APIConnect: "DONE",
        element: [{ status: "VALID", val_id: "val_1", bank_tran_id: "bank_1" }],
      });
    }
    if (url.includes("/merchantTransIDvalidationAPI.php") && init?.method === "POST") {
      const form = new URLSearchParams(String(init?.body));
      assert.equal(form.get("bank_tran_id"), "bank_1");
      return jsonResponse({ status: "SUCCESS", refund_ref_id: "refund_1" });
    }
    return jsonResponse({}, 404);
  };

  const live = createSslcommerzLiveProvider({ ...OPTIONS, fetchImpl });
  const created = await live.createPayment({
    orderId: "ord_1",
    amount: { amount: 9950, currency: "BDT" },
    customer: { name: "Ayesha", phone: "01712345678", email: "ayesha@example.com" },
  });
  assert.equal(created.providerReference, "ord_1");
  assert.equal(created.redirectUrl, "https://sandbox.sslcommerz.com/gw/checkout");

  const verified = await live.verifyPayment({ providerReference: "ord_1", paymentId: "pay_1" });
  assert.equal(verified.status, "succeeded");

  const refunded = await live.refund({
    providerReference: "ord_1",
    amount: { amount: 9950, currency: "BDT" },
  });
  assert.equal(refunded.status, "refunded");
});

test("sslcommerz live maps auth/HTTP/invalid errors without leaking secrets", async () => {
  const auth = createSslcommerzLiveProvider({
    ...OPTIONS,
    fetchImpl: async () => new Response("{}", { status: 401 }),
  });
  await assert.rejects(
    () => auth.createPayment({ orderId: "ord_1", amount: { amount: 100, currency: "BDT" } }),
    (error: unknown) => {
      assert.ok(error instanceof NabaError);
      assert.equal(error.code, "PROVIDER_AUTH_ERROR");
      assert.ok(!error.message.includes(STORE_PASSWORD));
      return true;
    }
  );

  const failing = createSslcommerzLiveProvider({
    ...OPTIONS,
    fetchImpl: async () => new Response(JSON.stringify({ error: STORE_PASSWORD }), { status: 500 }),
  });
  await assert.rejects(
    () => failing.createPayment({ orderId: "ord_2", amount: { amount: 100, currency: "BDT" } }),
    (error: unknown) => {
      assert.ok(error instanceof NabaError);
      assert.equal(error.code, "PROVIDER_HTTP_ERROR");
      assert.ok(!error.message.includes(STORE_PASSWORD));
      return true;
    }
  );

  const invalid = createSslcommerzLiveProvider({
    ...OPTIONS,
    fetchImpl: async () => new Response("<html>maintenance</html>", { status: 200 }),
  });
  await assert.rejects(
    () => invalid.createPayment({ orderId: "ord_3", amount: { amount: 100, currency: "BDT" } }),
    (error: unknown) => {
      assert.ok(error instanceof NabaError);
      assert.equal(error.code, "PROVIDER_RESPONSE_INVALID");
      return true;
    }
  );

  const declined = createSslcommerzLiveProvider({
    ...OPTIONS,
    fetchImpl: async () => jsonResponse({ status: "FAILED", failedreason: `bad ${STORE_PASSWORD}` }),
  });
  await assert.rejects(
    () => declined.createPayment({ orderId: "ord_4", amount: { amount: 100, currency: "BDT" } }),
    (error: unknown) => {
      assert.ok(error instanceof NabaError);
      assert.equal(error.code, "PROVIDER_HTTP_ERROR");
      assert.ok(!error.message.includes(STORE_PASSWORD));
      return true;
    }
  );
});

test("sslcommerz webhook verifies hmac/store-password hash and maps status", async () => {
  const live = createSslcommerzLiveProvider({
    ...OPTIONS,
    fetchImpl: async () => jsonResponse({}),
  });
  const body = JSON.stringify({ tran_id: "ord_1", status: "VALID", val_id: "val_1" });
  // No SSLCZ_WEBHOOK_SECRET: the store password is the documented IPN secret.
  const signature = createHmac("sha256", STORE_PASSWORD).update(body).digest("hex");
  const headers = { "x-sslcommerz-signature": signature };

  const first = await live.verifyWebhook!({ headers, body });
  const second = await live.verifyWebhook!({ headers, body });
  assert.deepEqual(first, { providerReference: "ord_1", status: "succeeded" });
  assert.deepEqual(second, first);

  const failedBody = JSON.stringify({ tran_id: "ord_1", status: "FAILED" });
  const failedSig = createHmac("sha256", STORE_PASSWORD).update(failedBody).digest("hex");
  assert.deepEqual(
    await live.verifyWebhook!({ headers: { "x-signature": failedSig }, body: failedBody }),
    { providerReference: "ord_1", status: "failed" }
  );

  await assert.rejects(
    () => live.verifyWebhook!({ headers: { "x-sslcommerz-signature": "deadbeef" }, body }),
    (error: unknown) => {
      assert.ok(error instanceof NabaError);
      assert.equal(error.code, "PROVIDER_WEBHOOK_INVALID");
      assert.ok(!error.message.includes(STORE_PASSWORD));
      return true;
    }
  );

  const malformed = "not-json";
  const malformedSig = createHmac("sha256", STORE_PASSWORD).update(malformed).digest("hex");
  await assert.rejects(
    () => live.verifyWebhook!({ headers: { "x-sslcommerz-signature": malformedSig }, body: malformed }),
    (error: unknown) => (error as NabaError).code === "PROVIDER_RESPONSE_INVALID"
  );

  const explicit = createSslcommerzLiveProvider({
    ...OPTIONS,
    webhookSecret: "whsec_ssl",
    fetchImpl: async () => jsonResponse({}),
  });
  const explicitSig = createHmac("sha256", "whsec_ssl").update(body).digest("hex");
  assert.equal(
    (await explicit.verifyWebhook!({ headers: { "x-sslcommerz-signature": explicitSig }, body })).status,
    "succeeded"
  );
});
