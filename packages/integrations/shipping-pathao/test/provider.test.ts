import test from "node:test";
import assert from "node:assert/strict";
import provider, { pathaoProvider } from "../src/index.js";

test("pathao shipping adapter quotes 7000 minor units and tracks shipments", async () => {
  assert.equal(provider, pathaoProvider);
  assert.equal(provider.id, "pathao");
  assert.deepEqual(provider.countries, ["BD"]);

  const quote = await provider.quote({
    country: "BD",
    weightGrams: 1000,
    subtotal: { amount: 150000, currency: "USD" }
  });
  assert.deepEqual(quote.amount, { amount: 7000, currency: "USD" });
  assert.equal(quote.etaDays, 3);
  assert.equal(typeof quote.service, "string");

  const shipment = await provider.createShipment({
    orderId: "ord_test",
    address: "1 Test Street",
    phone: "+15555550100"
  });
  assert.equal(shipment.status, "created");
  assert.match(shipment.trackingId, /^pathao_/);

  const tracked = await provider.track(shipment.trackingId);
  assert.equal(tracked.status, "in_transit");
  assert.equal(tracked.trackingId, shipment.trackingId);
});
