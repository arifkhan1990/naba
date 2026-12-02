import assert from "node:assert/strict";
import test from "node:test";
import { NabaError, defineConfig } from "@nabasolution/core";
import type { NabaModule } from "@nabasolution/core";
import { createApp, json } from "../src/index.js";

function testConfig() {
  return defineConfig({
    app: { name: "runtime-test", environment: "test" },
    country: { primary: "BD", supported: ["BD"] },
    modules: ["demo"],
    integrations: { payments: [], shipping: [] },
    runtime: { port: 0 }
  });
}

function demoModule(): NabaModule {
  return {
    name: "demo",
    register(context) {
      context.services.set("greeting", "hello");
      context.addRoute({
        method: "GET",
        path: "/api/demo/:id",
        handler: (ctx) =>
          json({ id: ctx.params.id, q: ctx.query.get("q"), greeting: ctx.services.get("greeting") })
      });
      context.addRoute({
        method: "POST",
        path: "/api/echo",
        handler: async (ctx) => json({ body: await ctx.json() }, { status: 201 })
      });
      context.addRoute({
        method: "GET",
        path: "/api/explode",
        handler: () => {
          throw new NabaError("BOOM", "exploded", { status: 422, details: { why: "test" } });
        }
      });
    }
  };
}

test("health and meta are built in", async () => {
  const app = createApp({ config: testConfig(), modules: [demoModule()] });
  const health = await app.handle(new Request("http://localhost/api/health"));
  assert.equal(health.status, 200);
  const body = (await health.json()) as { status: string; country: string; modules: string[] };
  assert.equal(body.status, "ok");
  assert.equal(body.country, "BD");
  assert.deepEqual(body.modules, ["demo"]);

  const meta = await app.handle(new Request("http://localhost/api/meta"));
  assert.equal(meta.status, 200);
  const metaBody = (await meta.json()) as {
    architecture: string;
    country: { currency: string; phonePrefix: string; postalCode: { example: string } };
  };
  assert.equal(metaBody.architecture, "modular-monolith");
  assert.equal(metaBody.country.currency, "BDT");
  assert.equal(metaBody.country.phonePrefix, "+880");
  assert.equal(metaBody.country.postalCode.example, "1205");
  await app.close();
});

test("routes, params, query, services and JSON bodies work", async () => {
  const app = createApp({ config: testConfig(), modules: [demoModule()] });
  const res = await app.handle(new Request("http://localhost/api/demo/abc?q=yes"));
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { id: "abc", q: "yes", greeting: "hello" });

  const echo = await app.handle(
    new Request("http://localhost/api/echo", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ok: true })
    })
  );
  assert.equal(echo.status, 201);
  assert.deepEqual(await echo.json(), { body: { ok: true } });
  await app.close();
});

test("errors map to stable error responses and CORS", async () => {
  const app = createApp({ config: testConfig(), modules: [demoModule()] });
  const res = await app.handle(new Request("http://localhost/api/explode"));
  assert.equal(res.status, 422);
  assert.equal(res.headers.get("access-control-allow-origin"), "*");
  const body = (await res.json()) as { error: { code: string; details: unknown } };
  assert.equal(body.error.code, "BOOM");
  assert.deepEqual(body.error.details, { why: "test" });

  const missing = await app.handle(new Request("http://localhost/nope"));
  assert.equal(missing.status, 404);
  assert.equal(((await missing.json()) as { error: { code: string } }).error.code, "ROUTE_NOT_FOUND");

  const options = await app.handle(new Request("http://localhost/api/health", { method: "OPTIONS" }));
  assert.equal(options.status, 204);
  await app.close();
});

test("listen serves over HTTP and close is idempotent", async () => {
  const app = createApp({ config: testConfig(), modules: [demoModule()] });
  const server = await app.listen(0, "127.0.0.1");
  const res = await fetch(`${server.url}/api/health`);
  assert.equal(res.status, 200);
  assert.equal(((await res.json()) as { app: string }).app, "runtime-test");
  await server.close();
  await app.close();
});

test("close stops modules even when the app never listened", async () => {
  let stopped = false;
  const module: NabaModule = {
    name: "lifecycle",
    register() {},
    stop() {
      stopped = true;
    }
  };
  const app = createApp({ config: testConfig(), modules: [module] });
  await app.handle(new Request("http://localhost/api/health"));
  await app.close();
  assert.equal(stopped, true);
});

test("invalid JSON is rejected with 400", async () => {
  const app = createApp({ config: testConfig(), modules: [demoModule()] });
  const res = await app.handle(
    new Request("http://localhost/api/echo", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{broken"
    })
  );
  assert.equal(res.status, 400);
  assert.equal(((await res.json()) as { error: { code: string } }).error.code, "INVALID_JSON");
  await app.close();
});

test("malformed percent-encoding is not an unhandled 500", async () => {
  const app = createApp({ config: testConfig(), modules: [demoModule()] });
  const res = await app.handle(new Request("http://localhost/api/demo/%E0%A4%A"));
  assert.notEqual(res.status, 500);
  assert.equal(res.status, 200);
  const body = (await res.json()) as { id: string };
  assert.equal(body.id, "%E0%A4%A");
  await app.close();
});

test("oversized request bodies are rejected with 413", async () => {
  const app = createApp({ config: testConfig(), modules: [demoModule()] });
  const res = await app.handle(
    new Request("http://localhost/api/echo", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "content-length": String(6 * 1024 * 1024)
      },
      body: "{}"
    })
  );
  assert.equal(res.status, 413);
  assert.equal(res.headers.get("access-control-allow-origin"), "*");
  assert.equal(
    ((await res.json()) as { error: { code: string } }).error.code,
    "PAYLOAD_TOO_LARGE"
  );
  await app.close();
});
