import test from "node:test";
import assert from "node:assert/strict";
import provider, { bulksmsProvider } from "../src/index.js";

test("bulksms SMS adapter queues deterministically", async () => {
  assert.equal(provider, bulksmsProvider);
  assert.equal(provider.id, "bulksms");
  assert.deepEqual(provider.countries, ["BD"]);

  const first = await provider.send({ to: "+15555550100", message: "Order confirmed" });
  const second = await provider.send({ to: "+15555550100", message: "Order confirmed" });
  assert.equal(first.status, "queued");
  assert.match(first.messageId, /^bulksms_/);
  assert.equal(first.messageId, second.messageId);
});
