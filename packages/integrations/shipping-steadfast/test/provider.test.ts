import test from "node:test";
import assert from "node:assert/strict";
import provider, { steadfastProvider } from "../src/index.js";

test("steadfast shipping adapter quotes 6000 minor units and tracks shipments", async () => {
  assert.equal(provider, steadfastProvider);
  assert.equal(provider.id, "steadfast");
  assert.deepEqual(provider.countries, ["BD"]);

  const quote = await provider.quote({
    country: "BD",
    weightGrams: 1000,
    subtotal: { amount: 150000, currency: "USD" }
  });
  assert.deepEqual(quote.amount, { amount: 6000, currency: "USD" });
  assert.equal(quote.etaDays, 2);
  assert.equal(typeof quote.service, "string");

  const shipment = await provider.createShipment({
    orderId: "ord_test",
    address: "1 Test Street",
    phone: "+15555550100"
  });
  assert.equal(shipment.status, "created");
  assert.match(shipment.trackingId, /^steadfast_/);

  const tracked = await provider.track(shipment.trackingId);
  assert.equal(tracked.status, "in_transit");
  assert.equal(tracked.trackingId, shipment.trackingId);
});
