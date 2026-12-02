import test from "node:test";
import assert from "node:assert/strict";
import provider, { upsProvider } from "../src/index.js";

test("ups shipping adapter quotes 899 minor units and tracks shipments", async () => {
  assert.equal(provider, upsProvider);
  assert.equal(provider.id, "ups");
  assert.deepEqual(provider.countries, ["US","GB","CA","AE","IN","SG","SA"]);

  const quote = await provider.quote({
    country: "US",
    weightGrams: 1000,
    subtotal: { amount: 150000, currency: "USD" }
  });
  assert.deepEqual(quote.amount, { amount: 899, currency: "USD" });
  assert.equal(quote.etaDays, 3);
  assert.equal(typeof quote.service, "string");

  const shipment = await provider.createShipment({
    orderId: "ord_test",
    address: "1 Test Street",
    phone: "+15555550100"
  });
  assert.equal(shipment.status, "created");
  assert.match(shipment.trackingId, /^ups_/);

  const tracked = await provider.track(shipment.trackingId);
  assert.equal(tracked.status, "in_transit");
  assert.equal(tracked.trackingId, shipment.trackingId);
});
