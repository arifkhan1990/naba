import test from "node:test";
import assert from "node:assert/strict";
import provider, { twilioProvider } from "../src/index.js";

test("twilio SMS adapter queues deterministically", async () => {
  assert.equal(provider, twilioProvider);
  assert.equal(provider.id, "twilio");
  assert.deepEqual(provider.countries, ["US","GB","CA","AE","IN","SG","SA","AU"]);

  const first = await provider.send({ to: "+15555550100", message: "Order confirmed" });
  const second = await provider.send({ to: "+15555550100", message: "Order confirmed" });
  assert.equal(first.status, "queued");
  assert.match(first.messageId, /^twilio_/);
  assert.equal(first.messageId, second.messageId);
});
