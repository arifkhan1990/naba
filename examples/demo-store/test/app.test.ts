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

test("GET /api/catalog returns the seeded products", async () => {
  const response = await app.handle(new Request(`${origin}/api/catalog`));
  assert.equal(response.status, 200);
  const body = (await response.json()) as { products?: Array<{ id: string }> };
  assert.ok(Array.isArray(body.products));
  assert.ok((body.products?.length ?? 0) >= 3);
});

after(async () => {
  await shutdown();
});
