import test from "node:test";
import { createHmac } from "node:crypto";
import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { NabaError } from "@nabasolution/core";
import provider, {
  createNagadLiveProvider,
  nagadProvider,
  providerMode,
  type NagadEnv,
  type NagadLiveOptions,
} from "../src/index.js";

const PRIVATE_KEY = generateKeyPairSync("rsa", { modulusLength: 2048 })
  .privateKey.export({ type: "pkcs8", format: "pem" })
  .toString();

const ENV: NagadEnv = {
  NAGAD_MERCHANT_ID: "merchant_1",
  NAGAD_MERCHANT_PRIVATE_KEY: PRIVATE_KEY,
  NAGAD_BASE_URL: "https://api.nagad.example",
};

const OPTIONS: NagadLiveOptions = {
  merchantId: ENV.NAGAD_MERCHANT_ID,
  privateKey: PRIVATE_KEY,
  baseUrl: ENV.NAGAD_BASE_URL,
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

test("nagad sandbox export stays the default", () => {
  assert.equal(provider, nagadProvider);
  assert.equal(provider.id, "nagad");
});

test("nagad providerMode requires merchant id, key and base url", () => {
  assert.equal(providerMode({}), "sandbox");
  assert.equal(providerMode({ ...ENV, NAGAD_MERCHANT_PRIVATE_KEY: "" }), "sandbox");
  assert.equal(providerMode(ENV), "live");
});

test("nagad live initialize/verify/refund sign requests and parse responses", async () => {
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = String(input);
    const headers = init?.headers as Record<string, string>;
    assert.equal(headers["x-km-merchant-id"], "merchant_1");
    if (url.includes("/check-out/initialize/")) {
      assert.ok((headers["x-km-signature"] ?? "").length > 20);
      assert.match(url, /merchant_1\/ord_1$/);
      return jsonResponse({
        paymentReferenceId: "nagad_ref_1",
        callBackUrl: "https://api.nagad.example/checkout/nagad_ref_1",
        status: "Success",
      });
    }
    if (url.includes("/verify/payment/")) {
      return jsonResponse({ status: "Success", issuerPaymentRefNo: "issuer_1" });
    }
    if (url.includes("/refund/")) {
      return jsonResponse({ status: "Success" });
    }
    return jsonResponse({}, 404);
  };

  const live = createNagadLiveProvider({ ...OPTIONS, fetchImpl });
  const created = await live.createPayment({
    orderId: "ord_1",
    amount: { amount: 150000, currency: "BDT" },
    customer: { phone: "01712345678" },
  });
  assert.equal(created.providerReference, "nagad_ref_1");
  assert.match(created.redirectUrl, /checkout\/nagad_ref_1$/);

  const verified = await live.verifyPayment({ providerReference: "nagad_ref_1", paymentId: "pay_1" });
  assert.equal(verified.status, "succeeded");

  const refunded = await live.refund({
    providerReference: "nagad_ref_1",
    amount: { amount: 150000, currency: "BDT" },
  });
  assert.equal(refunded.status, "refunded");
});

test("nagad live maps auth/HTTP/invalid responses without leaking the key", async () => {
  const auth = createNagadLiveProvider({
    ...OPTIONS,
    fetchImpl: async () => new Response("{}", { status: 401 }),
  });
  await assert.rejects(
    () => auth.createPayment({ orderId: "ord_1", amount: { amount: 100, currency: "BDT" } }),
    (error: unknown) => {
      assert.ok(error instanceof NabaError);
      assert.equal(error.code, "PROVIDER_AUTH_ERROR");
      assert.ok(!error.message.includes(PRIVATE_KEY.slice(0, 40)));
      return true;
    }
  );

  const failing = createNagadLiveProvider({
    ...OPTIONS,
    fetchImpl: async () =>
      new Response(JSON.stringify({ error: `bad ${PRIVATE_KEY}` }), { status: 500 }),
  });
  await assert.rejects(
    () => failing.createPayment({ orderId: "ord_2", amount: { amount: 100, currency: "BDT" } }),
    (error: unknown) => {
      assert.ok(error instanceof NabaError);
      assert.equal(error.code, "PROVIDER_HTTP_ERROR");
      assert.ok(!error.message.includes(PRIVATE_KEY.slice(0, 40)));
      return true;
    }
  );

  const invalid = createNagadLiveProvider({
    ...OPTIONS,
    fetchImpl: async () => new Response("not json", { status: 200 }),
  });
  await assert.rejects(
    () => invalid.createPayment({ orderId: "ord_3", amount: { amount: 100, currency: "BDT" } }),
    (error: unknown) => {
      assert.ok(error instanceof NabaError);
      assert.equal(error.code, "PROVIDER_RESPONSE_INVALID");
      return true;
    }
  );
});

test("nagad webhook verifies hmac and maps payment status", async () => {
  const secret = "whsec_nagad";
  const live = createNagadLiveProvider({
    ...OPTIONS,
    webhookSecret: secret,
    fetchImpl: async () => jsonResponse({}),
  });
  const body = JSON.stringify({ paymentReferenceId: "nagad_ref_1", status: "Success" });
  const signature = createHmac("sha256", secret).update(body).digest("hex");
  const headers = { "x-nagad-signature": signature };

  const first = await live.verifyWebhook!({ headers, body });
  const second = await live.verifyWebhook!({ headers, body });
  assert.deepEqual(first, { providerReference: "nagad_ref_1", status: "succeeded" });
  assert.deepEqual(second, first);

  const failedBody = JSON.stringify({ paymentReferenceId: "nagad_ref_1", status: "Failed" });
  const failedSig = createHmac("sha256", secret).update(failedBody).digest("hex");
  assert.deepEqual(
    await live.verifyWebhook!({ headers: { "x-signature": failedSig }, body: failedBody }),
    { providerReference: "nagad_ref_1", status: "failed" }
  );

  await assert.rejects(
    () => live.verifyWebhook!({ headers: { "x-nagad-signature": "deadbeef" }, body }),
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
    () => live.verifyWebhook!({ headers: { "x-nagad-signature": malformedSig }, body: malformed }),
    (error: unknown) => (error as NabaError).code === "PROVIDER_RESPONSE_INVALID"
  );

  const noSecret = createNagadLiveProvider({ ...OPTIONS, fetchImpl: async () => jsonResponse({}) });
  await assert.rejects(
    () => noSecret.verifyWebhook!({ headers, body }),
    (error: unknown) => (error as NabaError).code === "PROVIDER_CONFIG_ERROR"
  );
});
