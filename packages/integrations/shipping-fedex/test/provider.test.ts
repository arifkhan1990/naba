import test from "node:test";
import assert from "node:assert/strict";
import provider, { fedexProvider } from "../src/index.js";

test("fedex shipping adapter quotes 999 minor units and tracks shipments", async () => {
  assert.equal(provider, fedexProvider);
  assert.equal(provider.id, "fedex");
  assert.deepEqual(provider.countries, ["US","GB","CA","AE","IN","SG","SA"]);

  const quote = await provider.quote({
    country: "US",
    weightGrams: 1000,
    subtotal: { amount: 150000, currency: "USD" }
  });
  assert.deepEqual(quote.amount, { amount: 999, currency: "USD" });
  assert.equal(quote.etaDays, 2);
  assert.equal(typeof quote.service, "string");

  const shipment = await provider.createShipment({
    orderId: "ord_test",
    address: "1 Test Street",
    phone: "+15555550100"
  });
  assert.equal(shipment.status, "created");
  assert.match(shipment.trackingId, /^fedex_/);

  const tracked = await provider.track(shipment.trackingId);
  assert.equal(tracked.status, "in_transit");
  assert.equal(tracked.trackingId, shipment.trackingId);
});
