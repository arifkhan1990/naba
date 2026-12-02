import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { defineConfig } from "@nabasolution/core";
import type { NabaConfig, NabaModule } from "@nabasolution/core";
import { NabaError } from "@nabasolution/core";
import { createApp, createAuthGuard, json, routeContext } from "../src/index.js";
import type { NabaApp } from "../src/index.js";
import type { AuditEntry, AuditSink, RateLimiter } from "../src/index.js";

function testConfig(
  runtime: NabaConfig["runtime"] = {},
  environment: "development" | "production" | "test" = "test"
): NabaConfig {
  return defineConfig({
    app: { name: "runtime-hardening-test", environment },
    country: { primary: "BD", supported: ["BD"] },
    modules: ["demo"],
    integrations: { payments: [], shipping: [] },
    runtime: { port: 0, ...runtime }
  });
}

function demoModule(): NabaModule {
  return {
    name: "demo",
    register(context) {
      context.services.set("greeting", "hello");
      context.addRoute({
        method: "GET",
        path: "/api/ctx",
        handler: (ctx) => {
          const runtimeContext = routeContext(ctx);
          return new Response(
            JSON.stringify({
              requestId: runtimeContext.requestId,
              clientKey: runtimeContext.clientKey,
              tenantId: runtimeContext.tenantId,
              headerId: ctx.request.headers.get("x-request-id")
            }),
            { headers: { "content-type": "application/json" } }
          );
        }
      });
      context.addRoute({
        method: "GET",
        path: "/api/auth/echo",
        handler: () => new Response(JSON.stringify({ ok: true }), {
          headers: { "content-type": "application/json" }
        })
      });
      context.addRoute({
        method: "GET",
        path: "/api/webhooks/echo",
        handler: () => new Response(JSON.stringify({ ok: true }), {
          headers: { "content-type": "application/json" }
        })
      });
      context.addRoute({
        method: "GET",
        path: "/api/exempt",
        handler: () => new Response(JSON.stringify({ ok: true }), {
          headers: { "content-type": "application/json" }
        })
      });
      context.addRoute({
        method: "POST",
        path: "/api/echo",
        handler: async (ctx) => new Response(JSON.stringify({ body: await ctx.json() }), {
          status: 201,
          headers: { "content-type": "application/json" }
        })
      });
      context.addRoute({
        method: "GET",
        path: "/api/explode",
        handler: () => {
          throw new Error("boom");
        }
      });
    }
  };
}

function postEcho(app: NabaApp, headers: Record<string, string> = {}, body = "{}") {
  return app.handle(
    new Request("http://localhost/api/echo", {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body
    })
  );
}

function assertBaselineHeaders(response: Response): void {
  assert.equal(response.headers.get("access-control-allow-origin"), "*");
  assert.equal(response.headers.get("x-content-type-options"), "nosniff");
  assert.equal(response.headers.get("x-frame-options"), "DENY");
  assert.equal(response.headers.get("referrer-policy"), "no-referrer");
  assert.equal(
    response.headers.get("permissions-policy"),
    "camera=(), microphone=(), geolocation=()"
  );
  assert.ok(response.headers.get("x-request-id"));
}

test("fixed-window rate limit rejects with 429, retry-after and headers", async () => {
  const app = createApp({
    config: testConfig({ rateLimit: { windowMs: 60_000, max: 2 } }),
    modules: [demoModule()]
  });

  assert.equal((await postEcho(app)).status, 201);
  assert.equal((await postEcho(app)).status, 201);
  const limited = await postEcho(app);
  assert.equal(limited.status, 429);
  assertBaselineHeaders(limited);
  assert.equal(((await limited.json()) as { error: { code: string } }).error.code, "RATE_LIMITED");
  const retryAfter = Number(limited.headers.get("retry-after"));
  assert.ok(Number.isInteger(retryAfter) && retryAfter > 0, `retry-after=${retryAfter}`);

  // Exempt paths never consume quota, even after the bucket is exhausted.
  for (let i = 0; i < 5; i += 1) {
    assert.equal((await app.handle(new Request("http://localhost/api/health"))).status, 200);
  }
  for (let i = 0; i < 3; i += 1) {
    assert.equal((await app.handle(new Request("http://localhost/metrics"))).status, 200);
  }
  assert.equal((await app.handle(new Request("http://localhost/"))).status, 200);
  await app.close();
});

test("configured exempt paths and OPTIONS preflights bypass the limiter", async () => {
  const app = createApp({
    config: testConfig({
      rateLimit: { windowMs: 60_000, max: 1, exemptPaths: ["/api/exempt"] }
    }),
    modules: [demoModule()]
  });
  assert.equal((await app.handle(new Request("http://localhost/api/exempt"))).status, 200);
  assert.equal((await app.handle(new Request("http://localhost/api/exempt"))).status, 200);
  assert.equal((await app.handle(new Request("http://localhost/api/meta"))).status, 200);
  const limited = await app.handle(new Request("http://localhost/api/meta"));
  assert.equal(limited.status, 429);
  const preflight = await app.handle(
    new Request("http://localhost/api/meta", { method: "OPTIONS" })
  );
  assert.equal(preflight.status, 204);
  await app.close();
});

test("client key honours trustProxy x-forwarded-for and falls back to x-real-ip", async () => {
  const proxied = createApp({
    config: testConfig({ rateLimit: { windowMs: 60_000, max: 1, trustProxy: true } }),
    modules: [demoModule()]
  });
  const ipA = { "x-forwarded-for": "203.0.113.7, 10.0.0.1" };
  const ipB = { "x-forwarded-for": "203.0.113.8, 10.0.0.1" };
  assert.equal((await postEcho(proxied, ipA)).status, 201);
  assert.equal((await postEcho(proxied, ipA)).status, 429);
  assert.equal((await postEcho(proxied, ipB)).status, 201);
  await proxied.close();

  const direct = createApp({
    config: testConfig({ rateLimit: { windowMs: 60_000, max: 1 } }),
    modules: [demoModule()]
  });
  // trustProxy is false: x-forwarded-for and x-real-ip are ignored; the key is
  // the socket address injected by the Node adapter (simulated here).
  assert.equal((await postEcho(direct, { "x-forwarded-for": "198.51.100.1" })).status, 201);
  assert.equal((await postEcho(direct, { "x-forwarded-for": "198.51.100.2" })).status, 429);
  assert.equal((await postEcho(direct, { "x-real-ip": "198.51.100.9" })).status, 429);
  assert.equal((await postEcho(direct, { "x-naba-remote-address": "198.51.100.9" })).status, 201);
  await direct.close();
});

test("request ids are honoured, generated, exposed and returned everywhere", async () => {
  const app = createApp({ config: testConfig(), modules: [demoModule()] });

  const supplied = await app.handle(
    new Request("http://localhost/api/ctx", {
      headers: { "x-request-id": "client-request-0001", "x-naba-remote-address": "198.51.100.5" }
    })
  );
  assert.equal(supplied.status, 200);
  assert.equal(supplied.headers.get("x-request-id"), "client-request-0001");
  const suppliedBody = (await supplied.json()) as {
    requestId: string;
    clientKey: string;
    headerId: string;
  };
  assert.equal(suppliedBody.requestId, "client-request-0001");
  assert.equal(suppliedBody.clientKey, "198.51.100.5");
  assert.equal(suppliedBody.headerId, "client-request-0001");

  const tooShort = await app.handle(
    new Request("http://localhost/api/ctx", { headers: { "x-request-id": "tiny" } })
  );
  const generated = tooShort.headers.get("x-request-id") ?? "";
  assert.match(generated, /^req_[A-Za-z0-9_-]+$/);
  assert.equal(((await tooShort.json()) as { requestId: string }).requestId, generated);

  const missing = await app.handle(new Request("http://localhost/api/nope"));
  assert.equal(missing.status, 404);
  assertBaselineHeaders(missing);

  const oversized = await app.handle(
    new Request("http://localhost/api/echo", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "content-length": String(6 * 1024 * 1024),
        "x-request-id": "oversized-request-1"
      },
      body: "{}"
    })
  );
  assert.equal(oversized.status, 413);
  assert.equal(oversized.headers.get("x-request-id"), "oversized-request-1");
  assertBaselineHeaders(oversized);

  const failed = await app.handle(new Request("http://localhost/api/explode"));
  assert.equal(failed.status, 500);
  assertBaselineHeaders(failed);

  const options = await app.handle(
    new Request("http://localhost/api/health", { method: "OPTIONS" })
  );
  assert.equal(options.status, 204);
  assertBaselineHeaders(options);
  await app.close();
});

test("metrics endpoint exposes Prometheus counters without high-cardinality labels", async () => {
  const app = createApp({ config: testConfig(), modules: [demoModule()] });
  assert.equal((await app.handle(new Request("http://localhost/api/health"))).status, 200);
  assert.equal((await postEcho(app)).status, 201);

  const metrics = await app.handle(new Request("http://localhost/metrics"));
  assert.equal(metrics.status, 200);
  assertBaselineHeaders(metrics);
  assert.match(metrics.headers.get("content-type") ?? "", /^text\/plain/);
  const text = await metrics.text();
  assert.match(text, /naba_http_requests_total 2\n/);
  assert.match(text, /naba_http_responses_total\{status="200"\} 1/);
  assert.match(text, /naba_http_responses_total\{status="201"\} 1/);
  assert.match(text, /naba_http_request_duration_ms_sum [0-9.]+/);
  assert.match(text, /naba_http_request_duration_ms_count 2/);
  assert.match(text, /naba_app_uptime_seconds [0-9.]+/);
  assert.match(text, /naba_rate_limited_total 0/);
  assert.doesNotMatch(text, /path=/, "request paths must not be labels");
  await app.close();
});

test("metrics count rate-limited responses", async () => {
  const app = createApp({
    config: testConfig({ rateLimit: { windowMs: 60_000, max: 1 } }),
    modules: [demoModule()]
  });
  assert.equal((await postEcho(app)).status, 201);
  assert.equal((await postEcho(app)).status, 429);
  const text = await (await app.handle(new Request("http://localhost/metrics"))).text();
  assert.match(text, /naba_rate_limited_total 1/);
  assert.match(text, /naba_http_responses_total\{status="429"\} 1/);
  await app.close();
});

test("metrics can be disabled", async () => {
  const app = createApp({
    config: testConfig({ metrics: false }),
    modules: [demoModule()]
  });
  const metrics = await app.handle(new Request("http://localhost/metrics"));
  assert.equal(metrics.status, 404);
  assert.equal(
    ((await metrics.json()) as { error: { code: string } }).error.code,
    "ROUTE_NOT_FOUND"
  );
  await app.close();
});

test("audit log appends one JSONL line per state-changing request and flushes on close", async () => {
  const directory = await mkdtemp(join(tmpdir(), "naba-audit-"));
  const auditPath = join(directory, "nested", "audit.jsonl");
  const previousTenantFlag = process.env.NABA_ALLOW_TENANT_HEADER;
  process.env.NABA_ALLOW_TENANT_HEADER = "1";
  try {
    const app = createApp({
      config: testConfig({ auditLog: auditPath }),
      modules: [demoModule()]
    });
    assert.equal((await app.handle(new Request("http://localhost/api/health"))).status, 200);
    const created = await postEcho(
      app,
      { "x-request-id": "audit-request-0001", "x-naba-tenant": "Acme" },
      JSON.stringify({ password: "super-secret-value" })
    );
    assert.equal(created.status, 201);
    await app.close();

    const raw = await readFile(auditPath, "utf8");
    const lines = raw.trim().split("\n");
    assert.equal(lines.length, 1, raw);
    const entry = JSON.parse(lines[0] ?? "{}") as Record<string, unknown>;
    assert.equal(entry.method, "POST");
    assert.equal(entry.path, "/api/echo");
    assert.equal(entry.status, 201);
    assert.equal(entry.requestId, "audit-request-0001");
    assert.equal(entry.clientKey, "local");
    assert.equal(entry.tenantId, "acme");
    assert.equal(typeof entry.durationMs, "number");
    assert.match(String(entry.timestamp), /^\d{4}-\d{2}-\d{2}T/);
    assert.doesNotMatch(raw, /super-secret-value/);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("audit log uses NABA_AUDIT_LOG when config is unset, and false disables it", async () => {
  const directory = await mkdtemp(join(tmpdir(), "naba-audit-env-"));
  const envPath = join(directory, "env-audit.jsonl");
  const previous = process.env.NABA_AUDIT_LOG;
  try {
    process.env.NABA_AUDIT_LOG = envPath;
    const fromEnv = createApp({ config: testConfig(), modules: [demoModule()] });
    assert.equal((await postEcho(fromEnv)).status, 201);
    await fromEnv.close();
    assert.equal((await readFile(envPath, "utf8")).trim().split("\n").length, 1);

    const disabledPath = join(directory, "disabled.jsonl");
    process.env.NABA_AUDIT_LOG = disabledPath;
    const disabled = createApp({
      config: testConfig({ auditLog: false }),
      modules: [demoModule()]
    });
    assert.equal((await postEcho(disabled)).status, 201);
    await disabled.close();
    await assert.rejects(readFile(disabledPath, "utf8"));
  } finally {
    if (previous === undefined) delete process.env.NABA_AUDIT_LOG;
    else process.env.NABA_AUDIT_LOG = previous;
    await rm(directory, { recursive: true, force: true });
  }
});

test("audit path excludes query strings", async () => {
  const directory = await mkdtemp(join(tmpdir(), "naba-audit-query-"));
  const auditPath = join(directory, "audit.jsonl");
  try {
    const app = createApp({
      config: testConfig({ auditLog: auditPath }),
      modules: [demoModule()]
    });
    const response = await app.handle(
      new Request("http://localhost/api/echo?token=should-not-be-logged", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}"
      })
    );
    assert.equal(response.status, 201);
    await app.close();
    const raw = await readFile(auditPath, "utf8");
    assert.doesNotMatch(raw, /should-not-be-logged/);
    assert.match(raw, /"path":"\/api\/echo"/);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("rate limit, metrics and audit work over a real HTTP socket", async () => {
  const directory = await mkdtemp(join(tmpdir(), "naba-audit-http-"));
  const auditPath = join(directory, "audit.jsonl");
  try {
    const app = createApp({
      config: testConfig({
        rateLimit: { windowMs: 60_000, max: 1 },
        auditLog: auditPath
      }),
      modules: [demoModule()]
    });
    const server = await app.listen(0, "127.0.0.1");
    const post = () =>
      fetch(`${server.url}/api/echo`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-request-id": "socket-request-0001"
        },
        body: "{}"
      });

    const first = await post();
    assert.equal(first.status, 201);
    assert.equal(first.headers.get("x-request-id"), "socket-request-0001");
    await first.arrayBuffer();

    const second = await post();
    assert.equal(second.status, 429);
    assert.equal(second.headers.get("access-control-allow-origin"), "*");
    assert.equal(second.headers.get("x-frame-options"), "DENY");
    assert.ok(Number(second.headers.get("retry-after")) > 0);
    assert.equal(
      ((await second.json()) as { error: { code: string } }).error.code,
      "RATE_LIMITED"
    );

    const metrics = await fetch(`${server.url}/metrics`);
    assert.equal(metrics.status, 200);
    const text = await metrics.text();
    assert.match(text, /naba_rate_limited_total 1/);

    await server.close();
    const lines = (await readFile(auditPath, "utf8")).trim().split("\n");
    assert.equal(lines.length, 2, "both POST attempts are audited");
    const statuses = lines.map((line) => (JSON.parse(line) as { status: number }).status);
    assert.deepEqual(statuses, [201, 429]);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("oversized bodies over HTTP return a headered 413 and are audited", async () => {
  const directory = await mkdtemp(join(tmpdir(), "naba-audit-413-"));
  const auditPath = join(directory, "audit.jsonl");
  try {
    const app = createApp({
      config: testConfig({ auditLog: auditPath }),
      modules: [demoModule()]
    });
    const server = await app.listen(0, "127.0.0.1");
    const response = await fetch(`${server.url}/api/echo`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-request-id": "oversized-socket-1"
      },
      body: "x".repeat(6 * 1024 * 1024)
    });
    assert.equal(response.status, 413);
    assert.equal(response.headers.get("x-request-id"), "oversized-socket-1");
    assert.equal(response.headers.get("access-control-allow-origin"), "*");
    assert.equal(response.headers.get("x-content-type-options"), "nosniff");
    assert.equal(response.headers.get("x-frame-options"), "DENY");
    const body = (await response.json()) as { error: { code: string } };
    assert.equal(body.error.code, "PAYLOAD_TOO_LARGE");

    await server.close();
    const lines = (await readFile(auditPath, "utf8")).trim().split("\n");
    assert.equal(lines.length, 1);
    const entry = JSON.parse(lines[0] ?? "{}") as { method: string; status: number; path: string; tenantId: string };
    assert.equal(entry.method, "POST");
    assert.equal(entry.status, 413);
    assert.equal(entry.path, "/api/echo");
    assert.equal(entry.tenantId, "default");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("runtime createAuthGuard enforces Bearer auth against any authorize() service", () => {
  const service = {
    authorize(token: string | undefined, requirement: { role?: string; permission?: string }) {
      if (!token) {
        throw new NabaError("UNAUTHORIZED", "missing", { status: 401 });
      }
      if (requirement.role && token !== requirement.role) {
        throw new NabaError("FORBIDDEN", "role", { status: 403 });
      }
      return { sub: `user_${token}` };
    }
  };
  const guard = createAuthGuard(service, { role: "admin" });

  assert.deepEqual(guard("Bearer admin"), { sub: "user_admin" });
  assert.throws(
    () => guard(""),
    (error: unknown) => (error as { code?: string }).code === "UNAUTHORIZED"
  );
  assert.throws(
    () => guard("Bearer user"),
    (error: unknown) => (error as { code?: string }).code === "FORBIDDEN"
  );
  assert.deepEqual(createAuthGuard(service)(`Bearer ${"x"}`), { sub: "user_x" });
});

test("close() stops modules even when listen() was never called", async () => {
  let stopped = 0;
  let registered = 0;
  const module: NabaModule = {
    name: "stoppable",
    register(context) {
      registered += 1;
      context.addRoute({
        method: "GET",
        path: "/api/ping",
        handler: () => json({ ok: true })
      });
    },
    stop() {
      stopped += 1;
    }
  };

  const app = createApp({ config: testConfig(), modules: [module] });
  assert.equal((await app.handle(new Request("http://localhost/api/health"))).status, 200);
  assert.equal(registered, 1);
  await app.close();
  assert.equal(stopped, 1, "module.stop must run without listen()");
  await app.close();
  assert.equal(stopped, 1, "close is idempotent");
});

test("authorization failures consume the rate-limit budget", async () => {
  const app = createApp({
    config: testConfig({ rateLimit: { windowMs: 60_000, max: 2 } }),
    modules: [demoModule()],
    authorize: () => {
      throw new NabaError("UNAUTHORIZED", "no token", { status: 401 });
    }
  });
  assert.equal((await app.handle(new Request("http://localhost/api/ctx"))).status, 401);
  assert.equal((await app.handle(new Request("http://localhost/api/ctx"))).status, 401);
  const limited = await app.handle(new Request("http://localhost/api/ctx"));
  assert.equal(limited.status, 429);
  await app.close();
});

test("tenant header is accepted only when explicitly enabled and normalized", async () => {
  const previous = process.env.NABA_ALLOW_TENANT_HEADER;
  process.env.NABA_ALLOW_TENANT_HEADER = "1";
  const app = createApp({
    config: testConfig(
      { rateLimit: { windowMs: 60_000, max: 100, trustProxy: true } },
      "development"
    ),
    modules: [demoModule()]
  });
  const withHeader = await app.handle(
    new Request("http://localhost/api/ctx", {
      headers: {
        "x-naba-tenant": "  Acme-Store  ",
        "x-forwarded-for": "203.0.113.9"
      }
    })
  );
  assert.equal(withHeader.status, 200);
  const body = (await withHeader.json()) as { tenantId: string; clientKey: string };
  assert.equal(body.tenantId, "acme-store", "trimmed and lowercased");
  assert.equal(body.clientKey, "203.0.113.9", "client key still uses x-forwarded-for when trusted");

  const missing = await app.handle(new Request("http://localhost/api/ctx"));
  assert.equal(((await missing.json()) as { tenantId: string }).tenantId, "default");

  const invalid = await app.handle(
    new Request("http://localhost/api/ctx", { headers: { "x-naba-tenant": "ACME STORE!" } })
  );
  assert.equal(((await invalid.json()) as { tenantId: string }).tenantId, "default");

  const preflight = await app.handle(
    new Request("http://localhost/api/ctx", {
      method: "OPTIONS",
      headers: { "access-control-request-headers": "x-naba-tenant" }
    })
  );
  assert.equal(preflight.status, 204);
  assert.match(
    preflight.headers.get("access-control-allow-headers") ?? "",
    /x-naba-tenant/,
    "browser preflights must allow the tenant header"
  );

  // x-forwarded-* must never be treated as a tenant.
  const forwardedOnly = await app.handle(
    new Request("http://localhost/api/ctx", { headers: { "x-forwarded-host": "acme" } })
  );
  assert.equal(((await forwardedOnly.json()) as { tenantId: string }).tenantId, "default");
  await app.close();
  if (previous === undefined) delete process.env.NABA_ALLOW_TENANT_HEADER;
  else process.env.NABA_ALLOW_TENANT_HEADER = previous;
});

test("production ignores the tenant header unless NABA_ALLOW_TENANT_HEADER=1", async () => {
  const previous = process.env.NABA_ALLOW_TENANT_HEADER;
  delete process.env.NABA_ALLOW_TENANT_HEADER;
  try {
    const app = createApp({ config: testConfig({}, "production"), modules: [demoModule()] });
    const ignored = await app.handle(
      new Request("http://localhost/api/ctx", { headers: { "x-naba-tenant": "acme" } })
    );
    assert.equal(((await ignored.json()) as { tenantId: string }).tenantId, "default");
    await app.close();

    process.env.NABA_ALLOW_TENANT_HEADER = "1";
    const trustedApp = createApp({ config: testConfig({}, "production"), modules: [demoModule()] });
    const accepted = await trustedApp.handle(
      new Request("http://localhost/api/ctx", { headers: { "x-naba-tenant": "Acme" } })
    );
    assert.equal(((await accepted.json()) as { tenantId: string }).tenantId, "acme");
    const invalid = await trustedApp.handle(
      new Request("http://localhost/api/ctx", { headers: { "x-naba-tenant": "not a tenant" } })
    );
    assert.equal(((await invalid.json()) as { tenantId: string }).tenantId, "default");
    await trustedApp.close();
  } finally {
    if (previous === undefined) delete process.env.NABA_ALLOW_TENANT_HEADER;
    else process.env.NABA_ALLOW_TENANT_HEADER = previous;
  }
});

test("authorize hook runs for protected routes only", async () => {
  const seen: string[] = [];
  const app = createApp({
    config: testConfig(),
    modules: [demoModule()],
    authorize: (request) => {
      seen.push(new URL(request.url).pathname);
    }
  });

  assert.equal((await app.handle(new Request("http://localhost/api/ctx"))).status, 200);
  assert.deepEqual(seen, ["/api/ctx"]);

  const exempt: Array<[string, string]> = [
    ["GET", "http://localhost/"],
    ["GET", "http://localhost/api/health"],
    ["GET", "http://localhost/api/meta"],
    ["GET", "http://localhost/metrics"],
    ["GET", "http://localhost/api/auth/echo"],
    ["GET", "http://localhost/api/webhooks/echo"],
    ["OPTIONS", "http://localhost/api/echo"]
  ];
  for (const [method, url] of exempt) {
    const response = await app.handle(new Request(url, { method }));
    assert.notEqual(response.status, 401, `${method} ${url} must bypass authorization`);
    assert.notEqual(response.status, 403, `${method} ${url} must bypass authorization`);
  }
  assert.deepEqual(seen, ["/api/ctx"], "exempt paths never call the hook");

  // Unknown protected paths are still checked before the router 404s.
  assert.equal((await app.handle(new Request("http://localhost/api/unknown"))).status, 404);
  assert.deepEqual(seen, ["/api/ctx", "/api/unknown"]);
  await app.close();
});

test("authorize hook rejections map to 401/403 with CORS headers intact", async () => {
  let hookCalls = 0;
  const unauthorized = createApp({
    config: testConfig(),
    modules: [demoModule()],
    authorize: () => {
      hookCalls += 1;
      throw new NabaError("UNAUTHORIZED", "missing bearer token", { status: 401 });
    }
  });
  const denied = await unauthorized.handle(new Request("http://localhost/api/ctx"));
  assert.equal(denied.status, 401);
  assert.equal(denied.headers.get("access-control-allow-origin"), "*");
  assert.equal(denied.headers.get("x-frame-options"), "DENY");
  assertBaselineHeaders(denied);
  assert.equal(((await denied.json()) as { error: { code: string } }).error.code, "UNAUTHORIZED");
  assert.equal(hookCalls, 1);

  const health = await unauthorized.handle(new Request("http://localhost/api/health"));
  assert.equal(health.status, 200);
  assert.equal(hookCalls, 1, "exempt routes do not invoke a rejecting hook");

  // Metrics remain scrapeable even when the hook denies everything else.
  const metrics = await unauthorized.handle(new Request("http://localhost/metrics"));
  assert.equal(metrics.status, 200);
  assert.equal(hookCalls, 1);
  await unauthorized.close();

  let asyncCalls = 0;
  const forbidden = createApp({
    config: testConfig(),
    modules: [demoModule()],
    authorize: async () => {
      await Promise.resolve();
      asyncCalls += 1;
      throw new NabaError("FORBIDDEN", "insufficient role", { status: 403 });
    }
  });
  const forbiddenResponse = await forbidden.handle(new Request("http://localhost/api/ctx"));
  assert.equal(forbiddenResponse.status, 403);
  assert.equal(
    ((await forbiddenResponse.json()) as { error: { code: string } }).error.code,
    "FORBIDDEN"
  );
  assert.equal(asyncCalls, 1);
  await forbidden.close();

  // "Mapped error (401/403)" also holds when the hook omits the status.
  const statusless = createApp({
    config: testConfig(),
    modules: [demoModule()],
    authorize: () => {
      throw new NabaError("UNAUTHORIZED", "no bearer token");
    }
  });
  const statuslessResponse = await statusless.handle(new Request("http://localhost/api/ctx"));
  assert.equal(statuslessResponse.status, 401);
  await statusless.close();
});

test("no authorize hook means routes remain public by default", async () => {
  const app = createApp({ config: testConfig(), modules: [demoModule()] });
  assert.equal((await app.handle(new Request("http://localhost/api/ctx"))).status, 200);
  await app.close();
});

test("injected async rate limiter is awaited and keeps 429/metrics behaviour", async () => {
  let calls = 0;
  const limiter: RateLimiter = {
    async consume() {
      await Promise.resolve();
      calls += 1;
      const allowed = calls <= 2;
      return {
        allowed,
        retryAfter: allowed ? 30 : 7,
        remaining: allowed ? 2 - calls : 0,
        limit: 2
      };
    }
  };
  const app = createApp({
    config: testConfig(),
    modules: [demoModule()],
    rateLimiter: limiter
  });

  assert.equal((await postEcho(app)).status, 201);
  assert.equal((await postEcho(app)).status, 201);
  const limited = await postEcho(app);
  assert.equal(limited.status, 429);
  assert.equal(limited.headers.get("retry-after"), "7");
  assertBaselineHeaders(limited);
  assert.equal(calls, 3, "every request awaited consume()");

  const metrics = await (await app.handle(new Request("http://localhost/metrics"))).text();
  assert.match(metrics, /naba_rate_limited_total 1/);
  assert.match(metrics, /naba_http_responses_total\{status="429"\} 1/);
  await app.close();
});

test("injected sync rate limiter is supported", async () => {
  let calls = 0;
  const limiter: RateLimiter = {
    consume() {
      calls += 1;
      return {
        allowed: calls <= 1,
        retryAfter: 12,
        remaining: calls <= 1 ? 0 : 0,
        limit: 1
      };
    }
  };
  const app = createApp({
    config: testConfig(),
    modules: [demoModule()],
    rateLimiter: limiter
  });
  assert.equal((await postEcho(app)).status, 201);
  const limited = await postEcho(app);
  assert.equal(limited.status, 429);
  assert.equal(limited.headers.get("retry-after"), "12");
  assert.equal(calls, 2);
  await app.close();
});

test("injected audit sink receives metadata and is flushed/closed on close", async () => {
  const entries: AuditEntry[] = [];
  let flushes = 0;
  let closes = 0;
  const sink: AuditSink = {
    record(entry) {
      entries.push(entry);
    },
    async flush() {
      flushes += 1;
    },
    async close() {
      closes += 1;
    }
  };

  const app = createApp({
    config: testConfig(),
    modules: [demoModule()],
    auditSink: sink
  });
  assert.equal((await app.handle(new Request("http://localhost/api/health"))).status, 200);
  const posted = await postEcho(
    app,
    { "x-naba-tenant": "Acme", "x-request-id": "sink-request-0001" },
    JSON.stringify({ card: "4111111111111111" })
  );
  assert.equal(posted.status, 201);

  assert.equal(entries.length, 1, "only state-changing requests are audited");
  const entry = entries[0]!;
  assert.equal(entry.method, "POST");
  assert.equal(entry.path, "/api/echo");
  assert.equal(entry.status, 201);
  assert.equal(entry.requestId, "sink-request-0001");
  assert.equal(entry.tenantId, "acme");
  assert.equal(JSON.stringify(entries).includes("4111111111111111"), false, "no bodies");

  await app.close();
  assert.equal(flushes, 1);
  assert.equal(closes, 1);
});

test("injected audit sink closes even when no request was handled", async () => {
  let flushes = 0;
  let closes = 0;
  const sink: AuditSink = {
    record() {},
    async flush() {
      flushes += 1;
    },
    async close() {
      closes += 1;
    }
  };
  const app = createApp({ config: testConfig(), modules: [demoModule()], auditSink: sink });
  await app.close();
  assert.equal(flushes, 1);
  assert.equal(closes, 1);
  await app.close();
  assert.equal(closes, 1, "close is idempotent");
});

test("injected audit sink wins over runtime.auditLog", async () => {
  const directory = await mkdtemp(join(tmpdir(), "naba-audit-sink-"));
  const auditPath = join(directory, "should-not-exist.jsonl");
  const entries: AuditEntry[] = [];
  const sink: AuditSink = {
    record(entry) {
      entries.push(entry);
    },
    async flush() {},
    async close() {}
  };
  try {
    const app = createApp({
      config: testConfig({ auditLog: auditPath }),
      modules: [demoModule()],
      auditSink: sink
    });
    assert.equal((await postEcho(app)).status, 201);
    await app.close();
    assert.equal(entries.length, 1);
    await assert.rejects(readFile(auditPath, "utf8"));
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("rate limiting runs before authorization and rejected auth consumes quota", async () => {
  const order: string[] = [];
  const allowedLimiter: RateLimiter = {
    consume() {
      order.push("limit");
      return { allowed: true, retryAfter: 30, remaining: 9, limit: 10 };
    }
  };

  const denied = createApp({
    config: testConfig(),
    modules: [demoModule()],
    rateLimiter: allowedLimiter,
    authorize: () => {
      order.push("auth");
      throw new NabaError("UNAUTHORIZED", "missing token", { status: 401 });
    }
  });
  assert.equal((await denied.handle(new Request("http://localhost/api/ctx"))).status, 401);
  assert.deepEqual(order, ["limit", "auth"]);
  await denied.close();

  order.length = 0;
  const allowed = createApp({
    config: testConfig(),
    modules: [demoModule()],
    rateLimiter: allowedLimiter,
    authorize: () => {
      order.push("auth");
    }
  });
  assert.equal((await allowed.handle(new Request("http://localhost/api/ctx"))).status, 200);
  assert.deepEqual(order, ["limit", "auth"]);
  await allowed.close();
});

test("oversized requests still get 413 headers with an injected audit sink", async () => {
  const entries: AuditEntry[] = [];
  const sink: AuditSink = {
    record(entry) {
      entries.push(entry);
    },
    async flush() {},
    async close() {}
  };
  const app = createApp({ config: testConfig(), modules: [demoModule()], auditSink: sink });
  const response = await app.handle(
    new Request("http://localhost/api/echo", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "content-length": String(6 * 1024 * 1024),
        "x-request-id": "injected-413"
      },
      body: "{}"
    })
  );
  assert.equal(response.status, 413);
  assert.equal(response.headers.get("x-request-id"), "injected-413");
  assertBaselineHeaders(response);
  assert.equal(entries.length, 1);
  assert.equal(entries[0]!.status, 413);
  await app.close();
});
