import test from "node:test";
import assert from "node:assert/strict";
import provider, { resendProvider } from "../src/index.js";

test("resend email adapter queues deterministically for all countries", async () => {
  assert.equal(provider, resendProvider);
  assert.equal(provider.id, "resend");
  assert.deepEqual(provider.countries, ["*"]);

  const first = await provider.send({ to: "buyer@example.com", subject: "Order confirmed", html: "<p>Hi</p>" });
  const second = await provider.send({ to: "buyer@example.com", subject: "Order confirmed", html: "<p>Hi</p>" });
  assert.equal(first.status, "queued");
  assert.match(first.messageId, /^resend_/);
  assert.equal(first.messageId, second.messageId);
});
