import test from "node:test";
import assert from "node:assert/strict";
import { NabaError } from "@nabasolution/core";
import provider, {
  createPathaoLiveProvider,
  pathaoProvider,
  providerMode,
  type PathaoEnv,
  type PathaoLiveOptions,
} from "../src/index.js";

const CLIENT_SECRET = "pathao-client-secret-value";
const PASSWORD = "pathao-password-value";
const ENV: PathaoEnv = {
  PATHAO_CLIENT_ID: "client_1",
  PATHAO_CLIENT_SECRET: CLIENT_SECRET,
  PATHAO_BASE_URL: "https://api-hermes.pathao.com",
};
const OPTIONS: PathaoLiveOptions = {
  clientId: ENV.PATHAO_CLIENT_ID,
  clientSecret: CLIENT_SECRET,
  baseUrl: ENV.PATHAO_BASE_URL,
  username: "merchant",
  password: PASSWORD,
  storeId: "store_1",
  cityId: "1",
  zoneId: "2",
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

test("pathao sandbox export stays the default", () => {
  assert.equal(provider, pathaoProvider);
  assert.equal(provider.id, "pathao");
});

test("pathao providerMode requires client id/secret/base url", () => {
  assert.equal(providerMode({}), "sandbox");
  assert.equal(providerMode({ ...ENV, PATHAO_CLIENT_ID: "" }), "sandbox");
  assert.equal(providerMode(ENV), "live");
});

test("pathao live quote/create/track parse responses", async () => {
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = String(input);
    if (url.endsWith("/aladdin/api/v1/issue-token")) {
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      assert.equal(body.grant_type, "password");
      assert.equal(body.client_secret, CLIENT_SECRET);
      return jsonResponse({ access_token: "tok_pathao", expires_in: 3600 });
    }
    if (url.endsWith("/merchant/price-plan")) {
      assert.equal((init?.headers as Record<string, string>).authorization, "Bearer tok_pathao");
      return jsonResponse({ data: { price: 75.5, final_price: 75.5 } });
    }
    if (url.endsWith("/aladdin/api/v1/orders")) {
      return jsonResponse({ data: { consignment_id: 1234, tracking_code: "PT1234" } });
    }
    if (url.endsWith("/aladdin/api/v1/orders/1234/info")) {
      return jsonResponse({ data: { order_status: "Delivered" } });
    }
    return jsonResponse({}, 404);
  };

  const live = createPathaoLiveProvider({ ...OPTIONS, fetchImpl });
  const quote = await live.quote({
    country: "BD",
    weightGrams: 500,
    subtotal: { amount: 10000, currency: "BDT" },
  });
  assert.deepEqual(quote.amount, { amount: 7550, currency: "BDT" });
  assert.equal(quote.etaDays, 3);

  const shipment = await live.createShipment({
    orderId: "ord_1",
    address: "House 12, Dhanmondi, Dhaka",
    phone: "01712345678",
  });
  assert.equal(shipment.trackingId, "PT1234");
  assert.equal(shipment.status, "created");

  const tracked = await live.track("PT1234");
  assert.equal(tracked.status, "delivered");
});

test("pathao live maps auth/HTTP/invalid errors without leaking secrets", async () => {
  const auth = createPathaoLiveProvider({
    ...OPTIONS,
    fetchImpl: async () => new Response("{}", { status: 401 }),
  });
  await assert.rejects(
    () =>
      auth.quote({ country: "BD", subtotal: { amount: 1000, currency: "BDT" } }),
    (error: unknown) => {
      assert.ok(error instanceof NabaError);
      assert.equal(error.code, "PROVIDER_AUTH_ERROR");
      assert.ok(!error.message.includes(CLIENT_SECRET));
      return true;
    }
  );

  const failing = createPathaoLiveProvider({
    ...OPTIONS,
    fetchImpl: async () =>
      new Response(JSON.stringify({ error: `bad ${CLIENT_SECRET}` }), { status: 500 }),
  });
  await assert.rejects(
    () =>
      failing.quote({ country: "BD", subtotal: { amount: 1000, currency: "BDT" } }),
    (error: unknown) => {
      assert.ok(error instanceof NabaError);
      assert.equal(error.code, "PROVIDER_HTTP_ERROR");
      assert.ok(!error.message.includes(CLIENT_SECRET));
      return true;
    }
  );

  const invalid = createPathaoLiveProvider({
    ...OPTIONS,
    fetchImpl: async (input) => {
      if (String(input).endsWith("/issue-token")) {
        return jsonResponse({ access_token: "tok_2", expires_in: 3600 });
      }
      return new Response("not-json", { status: 200 });
    },
  });
  await assert.rejects(
    () =>
      invalid.quote({ country: "BD", subtotal: { amount: 1000, currency: "BDT" } }),
    (error: unknown) => {
      assert.ok(error instanceof NabaError);
      assert.equal(error.code, "PROVIDER_RESPONSE_INVALID");
      return true;
    }
  );

  const missingData = createPathaoLiveProvider({
    ...OPTIONS,
    fetchImpl: async (input) => {
      if (String(input).endsWith("/issue-token")) {
        return jsonResponse({ access_token: "tok_3", expires_in: 3600 });
      }
      return jsonResponse({ data: {} });
    },
  });
  await assert.rejects(
    () =>
      missingData.quote({ country: "BD", subtotal: { amount: 1000, currency: "BDT" } }),
    (error: unknown) => {
      assert.ok(error instanceof NabaError);
      assert.equal(error.code, "PROVIDER_RESPONSE_INVALID");
      return true;
    }
  );
});
