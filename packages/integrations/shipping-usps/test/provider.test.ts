import test from "node:test";
import assert from "node:assert/strict";
import provider, { uspsProvider } from "../src/index.js";

test("usps shipping adapter quotes 599 minor units and tracks shipments", async () => {
  assert.equal(provider, uspsProvider);
  assert.equal(provider.id, "usps");
  assert.deepEqual(provider.countries, ["US"]);

  const quote = await provider.quote({
    country: "US",
    weightGrams: 1000,
    subtotal: { amount: 150000, currency: "USD" }
  });
  assert.deepEqual(quote.amount, { amount: 599, currency: "USD" });
  assert.equal(quote.etaDays, 4);
  assert.equal(typeof quote.service, "string");

  const shipment = await provider.createShipment({
    orderId: "ord_test",
    address: "1 Test Street",
    phone: "+15555550100"
  });
  assert.equal(shipment.status, "created");
  assert.match(shipment.trackingId, /^usps_/);

  const tracked = await provider.track(shipment.trackingId);
  assert.equal(tracked.status, "in_transit");
  assert.equal(tracked.trackingId, shipment.trackingId);
});
