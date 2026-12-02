import test from "node:test";
import assert from "node:assert/strict";
import { NabaError } from "@nabasolution/core";
import provider, {
  createFedexLiveProvider,
  fedexProvider,
  providerMode,
  type FedexEnv,
  type FedexLiveOptions,
} from "../src/index.js";

const SECRET = "fedex-client-secret-value";
const ENV: FedexEnv = {
  FEDEX_CLIENT_ID: "client_1",
  FEDEX_CLIENT_SECRET: SECRET,
  FEDEX_BASE_URL: "https://apis.fedex.example",
};
const OPTIONS: FedexLiveOptions = {
  clientId: ENV.FEDEX_CLIENT_ID,
  clientSecret: SECRET,
  baseUrl: ENV.FEDEX_BASE_URL,
  accountNumber: "A1B2C3",
  originZip: "10001",
  destinationZip: "90210",
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

test("fedex sandbox export stays the default", () => {
  assert.equal(provider, fedexProvider);
  assert.equal(provider.id, "fedex");
});

test("fedex providerMode requires client id/secret/base url", () => {
  assert.equal(providerMode({}), "sandbox");
  assert.equal(providerMode({ ...ENV, FEDEX_CLIENT_SECRET: "" }), "sandbox");
  assert.equal(providerMode(ENV), "live");
});

test("fedex live rate/ship/track parse responses", async () => {
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = String(input);
    const headers = init?.headers as Record<string, string>;
    if (url.endsWith("/oauth2/token")) {
      assert.ok(headers.authorization?.startsWith("Basic "));
      return jsonResponse({ access_token: "tok_fedex", expires_in: 3600 });
    }
    assert.equal(headers.authorization, "Bearer tok_fedex");
    if (url.endsWith("/rate/v1/rates/quotes")) {
      return jsonResponse({
        output: {
          rateReplyDetails: [
            { ratedShipmentDetails: [{ totalNetCharge: { amount: "22.40", currency: "USD" } }] },
          ],
        },
      });
    }
    if (url.endsWith("/ship/v1/shipments")) {
      return jsonResponse({
        output: {
          transactionShipments: [{ pieceResponses: [{ trackingNumber: "794600000000000" }] }],
        },
      });
    }
    if (url.endsWith("/track/v1/trackingnumbers")) {
      return jsonResponse({
        output: {
          completeTrackResults: [
            { trackResults: [{ latestStatusDetail: { code: "DL", description: "Delivered" } }] },
          ],
        },
      });
    }
    return jsonResponse({}, 404);
  };

  const live = createFedexLiveProvider({ ...OPTIONS, fetchImpl });
  const quote = await live.quote({
    country: "US",
    weightGrams: 700,
    subtotal: { amount: 4000, currency: "USD" },
  });
  assert.deepEqual(quote.amount, { amount: 2240, currency: "USD" });

  const shipment = await live.createShipment({
    orderId: "ord_1",
    address: "1 Main St, Beverly Hills, CA",
    phone: "+13105550100",
  });
  assert.equal(shipment.trackingId, "794600000000000");
  assert.equal((await live.track("794600000000000")).status, "delivered");
});

test("fedex live maps auth/HTTP/invalid responses and missing label config", async () => {
  const auth = createFedexLiveProvider({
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

  const failing = createFedexLiveProvider({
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

  const invalid = createFedexLiveProvider({
    ...OPTIONS,
    fetchImpl: async (input) => {
      if (String(input).endsWith("/oauth2/token")) {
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

  const missingAccount = createFedexLiveProvider({ ...OPTIONS, accountNumber: undefined });
  await assert.rejects(
    () => missingAccount.quote({ country: "US", subtotal: { amount: 100, currency: "USD" } }),
    (error: unknown) => {
      assert.ok(error instanceof NabaError);
      assert.equal(error.code, "PROVIDER_CONFIG_ERROR");
      return true;
    }
  );
});
