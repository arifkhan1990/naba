import test from "node:test";
import assert from "node:assert/strict";
import { NabaError } from "@nabasolution/core";
import provider, {
  createSteadfastLiveProvider,
  providerMode,
  steadfastProvider,
  type SteadfastEnv,
  type SteadfastLiveOptions,
} from "../src/index.js";

const SECRET_KEY = "steadfast-secret-key-value";
const ENV: SteadfastEnv = {
  STEADFAST_API_KEY: "api-key",
  STEADFAST_SECRET_KEY: SECRET_KEY,
  STEADFAST_BASE_URL: "https://portal.packzy.com/api/v1",
};
const OPTIONS: SteadfastLiveOptions = {
  apiKey: ENV.STEADFAST_API_KEY,
  secretKey: SECRET_KEY,
  baseUrl: ENV.STEADFAST_BASE_URL,
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

test("steadfast sandbox export stays the default", () => {
  assert.equal(provider, steadfastProvider);
  assert.equal(provider.id, "steadfast");
});

test("steadfast providerMode requires api key/secret/base url", () => {
  assert.equal(providerMode({}), "sandbox");
  assert.equal(providerMode({ ...ENV, STEADFAST_SECRET_KEY: " " }), "sandbox");
  assert.equal(providerMode(ENV), "live");
});

test("steadfast live quote/create/track parse responses", async () => {
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = String(input);
    const headers = init?.headers as Record<string, string>;
    assert.equal(headers["api-key"], "api-key");
    assert.equal(headers["secret-key"], SECRET_KEY);
    if (url.endsWith("/get_price")) {
      return jsonResponse({ status: 200, delivery_charge: 60 });
    }
    if (url.endsWith("/create_order")) {
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      assert.equal(body.invoice, "ord_1");
      return jsonResponse({
        status: 200,
        consignment: { consignment_id: 55, tracking_code: "SF55" },
      });
    }
    if (url.endsWith("/status_by_trackingcode/SF55")) {
      return jsonResponse({ status: 200, delivery_status: "delivered" });
    }
    return jsonResponse({}, 404);
  };

  const live = createSteadfastLiveProvider({ ...OPTIONS, fetchImpl });
  const quote = await live.quote({
    country: "BD",
    weightGrams: 800,
    subtotal: { amount: 5000, currency: "BDT" },
  });
  assert.deepEqual(quote.amount, { amount: 6000, currency: "BDT" });

  const shipment = await live.createShipment({
    orderId: "ord_1",
    address: "Mirpur, Dhaka",
    phone: "01712345678",
  });
  assert.equal(shipment.trackingId, "SF55");

  const tracked = await live.track("SF55");
  assert.equal(tracked.status, "delivered");
});

test("steadfast live maps auth/HTTP/invalid errors without leaking secrets", async () => {
  const auth = createSteadfastLiveProvider({
    ...OPTIONS,
    fetchImpl: async () => new Response("{}", { status: 403 }),
  });
  await assert.rejects(
    () => auth.quote({ country: "BD", subtotal: { amount: 1000, currency: "BDT" } }),
    (error: unknown) => {
      assert.ok(error instanceof NabaError);
      assert.equal(error.code, "PROVIDER_AUTH_ERROR");
      assert.ok(!error.message.includes(SECRET_KEY));
      return true;
    }
  );

  const failing = createSteadfastLiveProvider({
    ...OPTIONS,
    fetchImpl: async () =>
      new Response(JSON.stringify({ message: `leaked ${SECRET_KEY}` }), { status: 500 }),
  });
  await assert.rejects(
    () => failing.quote({ country: "BD", subtotal: { amount: 1000, currency: "BDT" } }),
    (error: unknown) => {
      assert.ok(error instanceof NabaError);
      assert.equal(error.code, "PROVIDER_HTTP_ERROR");
      assert.ok(!error.message.includes(SECRET_KEY));
      return true;
    }
  );

  const invalid = createSteadfastLiveProvider({
    ...OPTIONS,
    fetchImpl: async () => new Response("nope", { status: 200 }),
  });
  await assert.rejects(
    () => invalid.quote({ country: "BD", subtotal: { amount: 1000, currency: "BDT" } }),
    (error: unknown) => {
      assert.ok(error instanceof NabaError);
      assert.equal(error.code, "PROVIDER_RESPONSE_INVALID");
      return true;
    }
  );

  const missingCharge = createSteadfastLiveProvider({
    ...OPTIONS,
    fetchImpl: async () => jsonResponse({ status: 200 }),
  });
  await assert.rejects(
    () => missingCharge.quote({ country: "BD", subtotal: { amount: 1000, currency: "BDT" } }),
    (error: unknown) => {
      assert.ok(error instanceof NabaError);
      assert.equal(error.code, "PROVIDER_RESPONSE_INVALID");
      return true;
    }
  );
});
