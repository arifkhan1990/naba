import test from "node:test";
import assert from "node:assert/strict";
import provider, { sslcommerzProvider } from "../src/index.js";

test("sslcommerz payment adapter is deterministic sandbox and supports BD", async () => {
  assert.equal(provider, sslcommerzProvider);
  assert.equal(provider.id, "sslcommerz");
  assert.deepEqual(provider.countries, ["BD"]);

  const input = { orderId: "ord_test", amount: { amount: 150000, currency: "USD" } };
  const first = await provider.createPayment(input);
  const second = await provider.createPayment(input);
  assert.equal(first.status, "requires_confirmation");
  assert.match(first.providerReference, /^sslcommerz_/);
  assert.equal(first.providerReference, second.providerReference);
  assert.equal(first.redirectUrl, "https://sandbox.naba.dev/pay/sslcommerz/" + first.providerReference);

  const verified = await provider.verifyPayment({ providerReference: first.providerReference, paymentId: "pay_1" });
  assert.equal(verified.status, "succeeded");
  const refunded = await provider.refund({ providerReference: first.providerReference, amount: input.amount });
  assert.equal(refunded.status, "refunded");
});
