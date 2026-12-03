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

test("GET /api/hrm/summary returns an empty summary", async () => {
  const response = await app.handle(new Request(`${origin}/api/hrm/summary`));
  assert.equal(response.status, 200);
  const body = (await response.json()) as { headcount?: number; departments?: number };
  assert.equal(body.headcount, 0);
  assert.equal(body.departments, 0);
});

test("GET /api/payroll/summary returns an empty summary", async () => {
  const response = await app.handle(new Request(`${origin}/api/payroll/summary`));
  assert.equal(response.status, 200);
  const body = (await response.json()) as { runs?: number; netTotal?: number };
  assert.equal(body.runs, 0);
  assert.equal(body.netTotal, 0);
});

after(async () => {
  await shutdown();
});
