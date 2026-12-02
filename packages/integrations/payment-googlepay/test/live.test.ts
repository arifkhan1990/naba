import test from "node:test";
import assert from "node:assert/strict";
import { NabaError, type PaymentProvider } from "@nabasolution/core";
import provider, {
  createGooglePayLiveProvider,
  googlePayProvider,
  providerMode,
  type GooglePayEnv,
} from "../src/index.js";

const ENV: GooglePayEnv = {
  GOOGLE_PAY_MERCHANT_ID: "merchant_1",
  GOOGLE_PAY_GATEWAY: "stripe",
};
const STRIPE_SECRET = "sk_test_secret_for_gateway";

function fakeGateway(): PaymentProvider & { calls: string[] } {
  const calls: string[] = [];
  return {
    id: "gateway",
    label: "Gateway",
    countries: ["US"],
    calls,
    async createPayment({ orderId }) {
      calls.push("create");
      return {
        providerReference: `gw_${orderId}`,
        status: "requires_confirmation",
        redirectUrl: "https://gateway.example/pay",
      };
    },
    async verifyPayment({ providerReference }) {
      calls.push("verify");
      return { status: "succeeded", providerReference };
    },
    async refund({ providerReference }) {
      calls.push("refund");
      return { status: "refunded", providerReference };
    },
  };
}

test("googlepay sandbox export stays the default", () => {
  assert.equal(provider, googlePayProvider);
  assert.equal(provider.id, "googlepay");
});

test("googlepay providerMode requires merchant id and gateway name", () => {
  assert.equal(providerMode({}), "sandbox");
  assert.equal(providerMode({ GOOGLE_PAY_MERCHANT_ID: "m" }), "sandbox");
  assert.equal(providerMode(ENV), "live");
});

test("googlepay live delegates to the configured gateway and keeps its id", async () => {
  const gateway = fakeGateway();
  const live = createGooglePayLiveProvider({ gateway, merchantId: "merchant_1" }, ENV);
  assert.equal(live.id, "googlepay");
  assert.deepEqual(live.countries, ["US", "GB", "CA", "IN", "SG"]);

  const created = await live.createPayment({
    orderId: "ord_1",
    amount: { amount: 1000, currency: "USD" },
  });
  assert.equal(created.providerReference, "gw_ord_1");
  assert.deepEqual(created.raw, { gateway: "stripe" });

  const verified = await live.verifyPayment({ providerReference: "gw_ord_1", paymentId: "pay_1" });
  assert.equal(verified.status, "succeeded");
  const refunded = await live.refund({
    providerReference: "gw_ord_1",
    amount: { amount: 1000, currency: "USD" },
  });
  assert.equal(refunded.status, "refunded");
  assert.deepEqual(gateway.calls, ["create", "verify", "refund"]);
});

test("googlepay live reports config errors, maps gateway failures and redacts secrets", async () => {
  assert.throws(
    () => createGooglePayLiveProvider({}, { GOOGLE_PAY_GATEWAY: "stripe" }),
    (error: unknown) => {
      assert.ok(error instanceof NabaError);
      assert.equal(error.code, "PROVIDER_CONFIG_ERROR");
      return true;
    }
  );

  const noGateway = createGooglePayLiveProvider({ merchantId: "merchant_1", gatewayName: "stripe" }, {});
  await assert.rejects(
    () => noGateway.createPayment({ orderId: "ord_1", amount: { amount: 100, currency: "USD" } }),
    (error: unknown) => {
      assert.ok(error instanceof NabaError);
      assert.equal(error.code, "PROVIDER_CONFIG_ERROR");
      return true;
    }
  );

  const failingGateway: PaymentProvider = {
    id: "gateway",
    label: "Gateway",
    countries: ["US"],
    async createPayment() {
      throw new NabaError("PROVIDER_HTTP_ERROR", `gateway leaked ${STRIPE_SECRET}`, { status: 502 });
    },
    async verifyPayment({ providerReference }) {
      return { status: "failed", providerReference };
    },
    async refund({ providerReference }) {
      return { status: "refunded", providerReference };
    },
  };
  const failing = createGooglePayLiveProvider(
    { gateway: failingGateway, merchantId: "merchant_1" },
    { ...ENV, STRIPE_SECRET_KEY: STRIPE_SECRET }
  );
  await assert.rejects(
    () => failing.createPayment({ orderId: "ord_2", amount: { amount: 100, currency: "USD" } }),
    (error: unknown) => {
      assert.ok(error instanceof NabaError);
      assert.equal(error.code, "PROVIDER_HTTP_ERROR");
      assert.ok(!error.message.includes(STRIPE_SECRET));
      return true;
    }
  );
});

test("googlepay webhook delegates to the gateway and rejects gateways without support", async () => {
  const gateway = fakeGateway();
  const withWebhook: PaymentProvider = {
    ...gateway,
    async verifyWebhook({ headers, body }) {
      assert.equal(headers["x-signature"], "gateway-signature");
      assert.equal(body, "raw-body");
      return { providerReference: "gw_ref_1", status: "succeeded" };
    },
  };
  const live = createGooglePayLiveProvider({ gateway: withWebhook, merchantId: "merchant_1" }, ENV);
  const input = { headers: { "x-signature": "gateway-signature" }, body: "raw-body" };
  assert.deepEqual(await live.verifyWebhook!(input), {
    providerReference: "gw_ref_1",
    status: "succeeded",
  });
  assert.deepEqual(await live.verifyWebhook!(input), {
    providerReference: "gw_ref_1",
    status: "succeeded",
  });

  const withoutWebhook = createGooglePayLiveProvider({ gateway, merchantId: "merchant_1" }, ENV);
  await assert.rejects(
    () => withoutWebhook.verifyWebhook!(input),
    (error: unknown) => {
      assert.ok(error instanceof NabaError);
      assert.equal(error.code, "PROVIDER_CONFIG_ERROR");
      return true;
    }
  );

  const failing: PaymentProvider = {
    ...gateway,
    async verifyWebhook() {
      throw new NabaError("PROVIDER_WEBHOOK_INVALID", `bad ${STRIPE_SECRET}`, { status: 401 });
    },
  };
  const failingLive = createGooglePayLiveProvider(
    { gateway: failing, merchantId: "merchant_1" },
    { ...ENV, STRIPE_SECRET_KEY: STRIPE_SECRET }
  );
  await assert.rejects(
    () => failingLive.verifyWebhook!(input),
    (error: unknown) => {
      assert.ok(error instanceof NabaError);
      assert.equal(error.code, "PROVIDER_WEBHOOK_INVALID");
      assert.ok(!error.message.includes(STRIPE_SECRET));
      return true;
    }
  );
});
