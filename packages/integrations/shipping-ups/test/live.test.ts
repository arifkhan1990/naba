import test from "node:test";
import assert from "node:assert/strict";
import { NabaError } from "@nabasolution/core";
import provider, {
  createUpsLiveProvider,
  providerMode,
  upsProvider,
  type UpsEnv,
  type UpsLiveOptions,
} from "../src/index.js";

const SECRET = "ups-client-secret-value";
const ENV: UpsEnv = {
  UPS_CLIENT_ID: "client_1",
  UPS_CLIENT_SECRET: SECRET,
  UPS_BASE_URL: "https://onlinetools.ups.example",
};
const OPTIONS: UpsLiveOptions = {
  clientId: ENV.UPS_CLIENT_ID,
  clientSecret: SECRET,
  baseUrl: ENV.UPS_BASE_URL,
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

test("ups sandbox export stays the default", () => {
  assert.equal(provider, upsProvider);
  assert.equal(provider.id, "ups");
});

test("ups providerMode requires client id/secret/base url", () => {
  assert.equal(providerMode({}), "sandbox");
  assert.equal(providerMode({ ...ENV, UPS_BASE_URL: "" }), "sandbox");
  assert.equal(providerMode(ENV), "live");
});

test("ups live rate/ship/track parse responses", async () => {
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = String(input);
    const headers = init?.headers as Record<string, string>;
    if (url.endsWith("/security/v1/oauth/token")) {
      assert.ok(headers.authorization?.startsWith("Basic "));
      assert.equal(headers["x-merchant-id"], "A1B2C3");
      return jsonResponse({ access_token: "tok_ups", expires_in: 3600 });
    }
    assert.equal(headers.authorization, "Bearer tok_ups");
    if (url.endsWith("/api/rating/v2403/Shop")) {
      return jsonResponse({
        RateResponse: {
          RatedShipment: {
            TotalCharges: { CurrencyCode: "USD", MonetaryValue: "15.99" },
          },
        },
      });
    }
    if (url.endsWith("/api/shipments/v2403/ship")) {
      return jsonResponse({
        ShipmentResults: {
          ShipmentIdentificationNumber: "1Z999",
          PackageResults: [{ TrackingNumber: "1Z999" }],
        },
      });
    }
    if (url.includes("/api/track/v1/details/")) {
      return jsonResponse({
        trackResponse: {
          shipment: [
            {
              package: [
                {
                  activity: [{ status: { type: "D", description: "Delivered" } }],
                },
              ],
            },
          ],
        },
      });
    }
    return jsonResponse({}, 404);
  };

  const live = createUpsLiveProvider({ ...OPTIONS, fetchImpl });
  const quote = await live.quote({
    country: "US",
    weightGrams: 700,
    subtotal: { amount: 4000, currency: "USD" },
  });
  assert.deepEqual(quote.amount, { amount: 1599, currency: "USD" });

  const shipment = await live.createShipment({
    orderId: "ord_1",
    address: "1 Main St, Beverly Hills, CA",
    phone: "+13105550100",
  });
  assert.equal(shipment.trackingId, "1Z999");
  assert.equal((await live.track("1Z999")).status, "delivered");
});

test("ups live maps auth/HTTP/invalid responses and missing rating config", async () => {
  const auth = createUpsLiveProvider({
    ...OPTIONS,
    fetchImpl: async () => new Response("{}", { status: 403 }),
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

  const failing = createUpsLiveProvider({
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

  const invalid = createUpsLiveProvider({
    ...OPTIONS,
    fetchImpl: async (input) => {
      if (String(input).endsWith("/security/v1/oauth/token")) {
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

  const missingAccount = createUpsLiveProvider({ ...OPTIONS, accountNumber: undefined });
  await assert.rejects(
    () => missingAccount.quote({ country: "US", subtotal: { amount: 100, currency: "USD" } }),
    (error: unknown) => {
      assert.ok(error instanceof NabaError);
      assert.equal(error.code, "PROVIDER_CONFIG_ERROR");
      return true;
    }
  );
});
