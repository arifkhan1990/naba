import test, { after } from "node:test";
import assert from "node:assert/strict";
import { app, shutdown } from "../src/server.js";

const origin = "http://localhost";

test("GET /api/health returns 200 and the configured country", async () => {
  const response = await app.handle(new Request(`${origin}/api/health`));
  assert.equal(response.status, 200);
  const body = (await response.json()) as { status?: string; country?: string };
  assert.equal(body.status, "ok");
  assert.equal(body.country, "BD");
});

test("GET /api/meta reports the generated configuration", async () => {
  const response = await app.handle(new Request(`${origin}/api/meta`));
  assert.equal(response.status, 200);
  const body = (await response.json()) as { country?: { primary?: string } | string };
  assert.ok(body.country !== undefined);
});

test("GET /api/procurement/summary returns an empty summary", async () => {
  const response = await app.handle(new Request(`${origin}/api/procurement/summary`));
  assert.equal(response.status, 200);
  const body = (await response.json()) as { suppliers?: number; pendingApprovals?: number };
  assert.equal(body.suppliers, 0);
  assert.equal(body.pendingApprovals, 0);
});

after(async () => {
  await shutdown();
});
