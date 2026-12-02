import test from "node:test";
import assert from "node:assert/strict";
import provider, { stripeProvider } from "../src/index.js";

test("stripe payment adapter is deterministic sandbox and supports US/GB/CA/AE/SG/IN", async () => {
  assert.equal(provider, stripeProvider);
  assert.equal(provider.id, "stripe");
  assert.deepEqual(provider.countries, ["US","GB","CA","AE","SG","IN"]);

  const input = { orderId: "ord_test", amount: { amount: 150000, currency: "USD" } };
  const first = await provider.createPayment(input);
  const second = await provider.createPayment(input);
  assert.equal(first.status, "requires_confirmation");
  assert.match(first.providerReference, /^stripe_/);
  assert.equal(first.providerReference, second.providerReference);
  assert.equal(first.redirectUrl, "https://sandbox.naba.dev/pay/stripe/" + first.providerReference);

  const verified = await provider.verifyPayment({ providerReference: first.providerReference, paymentId: "pay_1" });
  assert.equal(verified.status, "succeeded");
  const refunded = await provider.refund({ providerReference: first.providerReference, amount: input.amount });
  assert.equal(refunded.status, "refunded");
});
