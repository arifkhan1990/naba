import test from "node:test";
import assert from "node:assert/strict";
import provider, { googlePayProvider } from "../src/index.js";

test("googlepay payment adapter is deterministic sandbox and supports US/GB/CA/IN/SG", async () => {
  assert.equal(provider, googlePayProvider);
  assert.equal(provider.id, "googlepay");
  assert.deepEqual(provider.countries, ["US","GB","CA","IN","SG"]);

  const input = { orderId: "ord_test", amount: { amount: 150000, currency: "USD" } };
  const first = await provider.createPayment(input);
  const second = await provider.createPayment(input);
  assert.equal(first.status, "requires_confirmation");
  assert.match(first.providerReference, /^googlepay_/);
  assert.equal(first.providerReference, second.providerReference);
  assert.equal(first.redirectUrl, "https://sandbox.naba.dev/pay/googlepay/" + first.providerReference);

  const verified = await provider.verifyPayment({ providerReference: first.providerReference, paymentId: "pay_1" });
  assert.equal(verified.status, "succeeded");
  const refunded = await provider.refund({ providerReference: first.providerReference, amount: input.amount });
  assert.equal(refunded.status, "refunded");
});
