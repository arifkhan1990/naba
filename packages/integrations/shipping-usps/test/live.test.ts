import test from "node:test";
import assert from "node:assert/strict";
import { NabaError } from "@nabasolution/core";
import provider, {
  createUspsLiveProvider,
  providerMode,
  uspsProvider,
  type UspsEnv,
  type UspsLiveOptions,
} from "../src/index.js";

const SECRET = "usps-client-secret-value";
const ENV: UspsEnv = {
  USPS_CLIENT_ID: "client_1",
  USPS_CLIENT_SECRET: SECRET,
  USPS_BASE_URL: "https://apis.usps.example",
};
const OPTIONS: UspsLiveOptions = {
  clientId: ENV.USPS_CLIENT_ID,
  clientSecret: SECRET,
  baseUrl: ENV.USPS_BASE_URL,
  originZip: "10001",
  destinationZip: "90210",
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

test("usps sandbox export stays the default", () => {
  assert.equal(provider, uspsProvider);
  assert.equal(provider.id, "usps");
});

test("usps providerMode requires client id/secret/base url", () => {
  assert.equal(providerMode({}), "sandbox");
  assert.equal(providerMode({ ...ENV, USPS_CLIENT_ID: "" }), "sandbox");
  assert.equal(providerMode(ENV), "live");
});

test("usps live rate/label/track parse responses", async () => {
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = String(input);
    const headers = init?.headers as Record<string, string>;
    if (url.endsWith("/oauth2/v3/token")) {
      assert.ok(headers.authorization?.startsWith("Basic "));
      return jsonResponse({ access_token: "tok_usps", expires_in: 3600 });
    }
    assert.equal(headers.authorization, "Bearer tok_usps");
    if (url.endsWith("/prices/v3/base-rates/search")) {
      return jsonResponse({ rates: [{ price: "12.50", mailClass: "USPS_GROUND_ADVANTAGE" }] });
    }
    if (url.endsWith("/labels/v3/label")) {
      return jsonResponse({ trackingNumber: "9400100000000000000000" });
    }
    if (url.includes("/tracking/v3/tracking/")) {
      return jsonResponse({ statusCategory: "Delivered" });
    }
    return jsonResponse({}, 404);
  };

  const live = createUspsLiveProvider({ ...OPTIONS, fetchImpl });
  const quote = await live.quote({
    country: "US",
    weightGrams: 500,
    subtotal: { amount: 2500, currency: "USD" },
  });
  assert.deepEqual(quote.amount, { amount: 1250, currency: "USD" });

  const shipment = await live.createShipment({
    orderId: "ord_1",
    address: "1 Main St, Beverly Hills, CA",
    phone: "+13105550100",
  });
  assert.equal(shipment.trackingId, "9400100000000000000000");

  const tracked = await live.track("9400100000000000000000");
  assert.equal(tracked.status, "delivered");
});

test("usps live maps auth/HTTP/invalid responses and missing rating config", async () => {
  const auth = createUspsLiveProvider({
    ...OPTIONS,
    fetchImpl: async () => new Response("{}", { status: 401 }),
  });
  await assert.rejects(
    () => auth.quote({ country: "US", subtotal: { amount: 100, currency: "USD" } }),
    (error: unknown) => {
      assert.ok(error instanceof NabaError);
      assert.equal(error.code, "PROVIDER_AUTH_ERROR");
      assert.ok(!error.message.includes(SECRET));
      return true;
    }
  );

  const failing = createUspsLiveProvider({
    ...OPTIONS,
    fetchImpl: async () => new Response(JSON.stringify({ error: SECRET }), { status: 500 }),
  });
  await assert.rejects(
    () => failing.quote({ country: "US", subtotal: { amount: 100, currency: "USD" } }),
    (error: unknown) => {
      assert.ok(error instanceof NabaError);
      assert.equal(error.code, "PROVIDER_HTTP_ERROR");
      assert.ok(!error.message.includes(SECRET));
      return true;
    }
  );

  const invalid = createUspsLiveProvider({
    ...OPTIONS,
    fetchImpl: async (input) => {
      if (String(input).endsWith("/oauth2/v3/token")) {
        return jsonResponse({ access_token: "tok_2", expires_in: 3600 });
      }
      return new Response("not json", { status: 200 });
    },
  });
  await assert.rejects(
    () => invalid.quote({ country: "US", subtotal: { amount: 100, currency: "USD" } }),
    (error: unknown) => {
      assert.ok(error instanceof NabaError);
      assert.equal(error.code, "PROVIDER_RESPONSE_INVALID");
      return true;
    }
  );

  const missingZips = createUspsLiveProvider({ ...OPTIONS, originZip: undefined, destinationZip: undefined });
  await assert.rejects(
    () => missingZips.quote({ country: "US", subtotal: { amount: 100, currency: "USD" } }),
    (error: unknown) => {
      assert.ok(error instanceof NabaError);
      assert.equal(error.code, "PROVIDER_CONFIG_ERROR");
      return true;
    }
  );
});
