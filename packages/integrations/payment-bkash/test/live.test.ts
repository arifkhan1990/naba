import test from "node:test";
import { createHmac } from "node:crypto";
import assert from "node:assert/strict";
import { NabaError } from "@nabasolution/core";
import provider, {
  bkashProvider,
  createBkashLiveProvider,
  providerMode,
  type BkashEnv,
  type BkashLiveOptions,
} from "../src/index.js";

const APP_SECRET = "bkash-app-secret-value";
const PASSWORD = "bkash-password-value";
const ENV: BkashEnv = {
  BKASH_APP_KEY: "app-key",
  BKASH_APP_SECRET: APP_SECRET,
  BKASH_USERNAME: "merchant",
  BKASH_PASSWORD: PASSWORD,
  BKASH_BASE_URL: "https://tokenized.sandbox.bka.sh/v1.2.0-beta",
};
const OPTIONS: BkashLiveOptions = {
  appKey: ENV.BKASH_APP_KEY,
  appSecret: APP_SECRET,
  username: ENV.BKASH_USERNAME,
  password: PASSWORD,
  baseUrl: ENV.BKASH_BASE_URL,
  callbackUrl: "https://shop.example.com/naba/bkash/callback",
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

test("bkash sandbox export stays the default", () => {
  assert.equal(provider, bkashProvider);
  assert.equal(provider.id, "bkash");
});

test("bkash providerMode requires all five env values", () => {
  assert.equal(providerMode({}), "sandbox");
  assert.equal(providerMode({ ...ENV, BKASH_PASSWORD: "" }), "sandbox");
  assert.equal(providerMode(ENV), "live");
});

test("bkash live grant/create/verify/refund parse provider responses", async () => {
  const calls: string[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = String(input);
    calls.push(url);
    const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
    if (url.endsWith("/token/grant")) {
      assert.equal(body.app_key, "app-key");
      assert.equal((init?.headers as Record<string, string>).username, "merchant");
      return jsonResponse({ id_token: "tok_1", expires_in: 3600 });
    }
    if (url.endsWith("/checkout/create")) {
      assert.equal((init?.headers as Record<string, string>).authorization, "tok_1");
      assert.equal((init?.headers as Record<string, string>)["x-app-key"], "app-key");
      assert.equal(body.amount, "125.50");
      return jsonResponse({
        statusCode: "0000",
        paymentID: "pay_bkash_1",
        bkashURL: "https://sandbox.bka.sh/checkout/pay_bkash_1",
      });
    }
    if (url.endsWith("/checkout/execute")) {
      return jsonResponse({ statusCode: "0000", transactionStatus: "Completed", trxID: "TRX_1" });
    }
    if (url.endsWith("/payment/refund")) {
      assert.equal(body.trxID, "TRX_1");
      return jsonResponse({ statusCode: "0000", refundTrxID: "RTRX_1" });
    }
    return jsonResponse({}, 404);
  };

  const live = createBkashLiveProvider({ ...OPTIONS, fetchImpl });
  const created = await live.createPayment({
    orderId: "ord_1",
    amount: { amount: 12550, currency: "BDT" },
    customer: { phone: "01712345678" },
  });
  assert.equal(created.providerReference, "pay_bkash_1");
  assert.equal(created.redirectUrl, "https://sandbox.bka.sh/checkout/pay_bkash_1");

  const verified = await live.verifyPayment({ providerReference: "pay_bkash_1", paymentId: "pay_1" });
  assert.equal(verified.status, "succeeded");
  assert.equal((verified.raw as { trxID: string }).trxID, "TRX_1");

  const refunded = await live.refund({
    providerReference: "pay_bkash_1",
    amount: { amount: 12550, currency: "BDT" },
  });
  assert.equal(refunded.status, "refunded");
  // Token is cached: grant once + create + execute + refund.
  assert.equal(calls.filter((url) => url.endsWith("/token/grant")).length, 1);
});

test("bkash live maps auth/HTTP/invalid errors without leaking secrets", async () => {
  const auth = createBkashLiveProvider({
    ...OPTIONS,
    fetchImpl: async () => new Response("{}", { status: 401 }),
  });
  await assert.rejects(
    () => auth.createPayment({ orderId: "ord_1", amount: { amount: 100, currency: "BDT" } }),
    (error: unknown) => {
      assert.ok(error instanceof NabaError);
      assert.equal(error.code, "PROVIDER_AUTH_ERROR");
      assert.ok(!error.message.includes(APP_SECRET));
      assert.ok(!error.message.includes(PASSWORD));
      return true;
    }
  );

  const failing = createBkashLiveProvider({
    ...OPTIONS,
    fetchImpl: async () =>
      new Response(JSON.stringify({ message: `secret ${APP_SECRET} broke` }), { status: 500 }),
  });
  await assert.rejects(
    () => failing.createPayment({ orderId: "ord_2", amount: { amount: 100, currency: "BDT" } }),
    (error: unknown) => {
      assert.ok(error instanceof NabaError);
      assert.equal(error.code, "PROVIDER_HTTP_ERROR");
      assert.ok(!error.message.includes(APP_SECRET));
      return true;
    }
  );

  const invalid = createBkashLiveProvider({
    ...OPTIONS,
    fetchImpl: async (input) => {
      if (String(input).endsWith("/token/grant")) {
        return jsonResponse({ id_token: "tok_2", expires_in: 3600 });
      }
      return new Response("<html>gateway</html>", { status: 200 });
    },
  });
  await assert.rejects(
    () => invalid.createPayment({ orderId: "ord_3", amount: { amount: 100, currency: "BDT" } }),
    (error: unknown) => {
      assert.ok(error instanceof NabaError);
      assert.equal(error.code, "PROVIDER_RESPONSE_INVALID");
      return true;
    }
  );

  const declined = createBkashLiveProvider({
    ...OPTIONS,
    fetchImpl: async (input) => {
      if (String(input).endsWith("/token/grant")) {
        return jsonResponse({ id_token: "tok_3", expires_in: 3600 });
      }
      return jsonResponse({ statusCode: "2001", statusMessage: `bad ${APP_SECRET}` });
    },
  });
  await assert.rejects(
    () => declined.createPayment({ orderId: "ord_4", amount: { amount: 100, currency: "BDT" } }),
    (error: unknown) => {
      assert.ok(error instanceof NabaError);
      assert.equal(error.code, "PROVIDER_HTTP_ERROR");
      assert.ok(!error.message.includes(APP_SECRET));
      return true;
    }
  );
});

test("bkash webhook verifies hmac headers and maps status idempotently", async () => {
  const secret = "whsec_bkash";
  const live = createBkashLiveProvider({
    ...OPTIONS,
    webhookSecret: secret,
    fetchImpl: async () => jsonResponse({}),
  });
  const body = JSON.stringify({
    paymentID: "pay_bkash_1",
    transactionStatus: "Completed",
    statusCode: "0000",
  });
  const signature = createHmac("sha256", secret).update(body).digest("hex");
  const headers = { "x-bkash-signature": signature };

  const first = await live.verifyWebhook!({ headers, body });
  const second = await live.verifyWebhook!({ headers, body });
  assert.deepEqual(first, { providerReference: "pay_bkash_1", status: "succeeded" });
  assert.deepEqual(second, first);

  const failedBody = JSON.stringify({
    paymentID: "pay_bkash_1",
    transactionStatus: "Cancelled",
    statusCode: "2029",
  });
  const failedSig = createHmac("sha256", secret).update(failedBody).digest("hex");
  assert.deepEqual(
    await live.verifyWebhook!({ headers: { "x-signature": failedSig }, body: failedBody }),
    { providerReference: "pay_bkash_1", status: "failed" }
  );

  await assert.rejects(
    () => live.verifyWebhook!({ headers: { "x-bkash-signature": "deadbeef" }, body }),
    (error: unknown) => {
      assert.ok(error instanceof NabaError);
      assert.equal(error.code, "PROVIDER_WEBHOOK_INVALID");
      assert.ok(!error.message.includes(secret));
      return true;
    }
  );

  const malformed = "not-json";
  const malformedSig = createHmac("sha256", secret).update(malformed).digest("hex");
  await assert.rejects(
    () => live.verifyWebhook!({ headers: { "x-bkash-signature": malformedSig }, body: malformed }),
    (error: unknown) => (error as NabaError).code === "PROVIDER_RESPONSE_INVALID"
  );

  const noSecret = createBkashLiveProvider({ ...OPTIONS, fetchImpl: async () => jsonResponse({}) });
  await assert.rejects(
    () => noSecret.verifyWebhook!({ headers, body }),
    (error: unknown) => (error as NabaError).code === "PROVIDER_CONFIG_ERROR"
  );
});
