import assert from "node:assert/strict";
import test from "node:test";
import { defineConfig } from "@nabasolution/core";
import { createApp } from "@nabasolution/runtime";
import { createAuthGuard, createAuthModule } from "../src/index.js";

test("auth signs and verifies HMAC tokens", () => {
  const auth = createAuthModule({ secret: "test-secret-value" });
  const token = auth.service.sign({ sub: "user_1", role: "admin" }, 60);
  const payload = auth.service.verify(token);
  assert.equal(payload.sub, "user_1");
  assert.equal(payload.role, "admin");
  assert.equal(typeof payload.exp, "number");
});

test("tampered and malformed tokens are rejected", () => {
  const auth = createAuthModule({ secret: "test-secret-value" });
  const token = auth.service.sign({ sub: "user_1" }, 60);
  const [encoded, signature] = token.split(".");
  assert.throws(
    () => auth.service.verify(`${encoded}x.${signature}`),
    (error: unknown) => (error as { code?: string }).code === "UNAUTHORIZED"
  );
  assert.throws(
    () => auth.service.verify("garbage"),
    (error: unknown) => (error as { code?: string }).code === "UNAUTHORIZED"
  );
});

test("expired tokens are rejected", () => {
  const auth = createAuthModule({ secret: "test-secret-value" });
  const token = auth.service.sign({ sub: "user_1" }, 1);
  const originalNow = Date.now;
  Date.now = () => originalNow() + 5000;
  try {
    assert.throws(
      () => auth.service.verify(token),
      (error: unknown) => (error as { code?: string }).code === "UNAUTHORIZED"
    );
  } finally {
    Date.now = originalNow;
  }
});

test("authorize passes matching roles and permissions", () => {
  const auth = createAuthModule({ secret: "test-secret-value" });
  const payload = { sub: "user_1", roles: ["admin", "staff"], permissions: ["orders:read"] };

  assert.equal(auth.service.authorize(auth.service.sign(payload, 60), { role: "admin" }).sub, "user_1");
  assert.equal(
    auth.service.authorize(auth.service.sign(payload, 60), { permission: "orders:read" }).sub,
    "user_1"
  );
  // Both requirements must pass.
  assert.equal(
    auth.service
      .authorize(auth.service.sign(payload, 60), { role: "staff", permission: "orders:read" })
      .sub,
    "user_1"
  );
  // Older singular claims keep working.
  assert.equal(
    auth.service.authorize(auth.service.sign({ sub: "old", role: "admin" }, 60), { role: "admin" }).sub,
    "old"
  );
});

test("authorize distinguishes missing auth (401) from insufficient claims (403)", () => {
  const auth = createAuthModule({ secret: "test-secret-value" });
  const userToken = auth.service.sign({ sub: "user_1", roles: ["user"], permissions: [] }, 60);

  for (const token of [undefined, "", "garbage", "a.b"]) {
    assert.throws(
      () => auth.service.authorize(token, { role: "admin" }),
      (error: unknown) => {
        const candidate = error as { code?: string; status?: number };
        return candidate.code === "UNAUTHORIZED" && candidate.status === 401;
      }
    );
  }

  assert.throws(
    () => auth.service.authorize(userToken, { role: "admin" }),
    (error: unknown) => {
      const candidate = error as { code?: string; status?: number };
      return candidate.code === "FORBIDDEN" && candidate.status === 403;
    }
  );
  assert.throws(
    () => auth.service.authorize(userToken, { permission: "orders:write" }),
    (error: unknown) => (error as { code?: string }).code === "FORBIDDEN"
  );

  const [encoded, signature] = userToken.split(".");
  assert.throws(
    () => auth.service.authorize(`${encoded}x.${signature}`, {}),
    (error: unknown) => (error as { code?: string }).code === "UNAUTHORIZED"
  );
});

test("authorize rejects expired tokens", () => {
  const auth = createAuthModule({ secret: "test-secret-value" });
  const token = auth.service.sign({ sub: "user_1", roles: ["admin"] }, 1);
  const originalNow = Date.now;
  Date.now = () => originalNow() + 5000;
  try {
    assert.throws(
      () => auth.service.authorize(token, { role: "admin" }),
      (error: unknown) => (error as { code?: string }).code === "UNAUTHORIZED"
    );
  } finally {
    Date.now = originalNow;
  }
});

test("createAuthGuard parses Bearer headers and enforces requirements", () => {
  const auth = createAuthModule({ secret: "test-secret-value" });
  const guard = createAuthGuard(auth.service, { permission: "orders:read" });
  const token = auth.service.sign({ sub: "user_1", permissions: ["orders:read"] }, 60);

  assert.equal(guard(`Bearer ${token}`).sub, "user_1");
  assert.equal(guard(`bearer ${token}`).sub, "user_1");

  assert.throws(
    () => guard(undefined),
    (error: unknown) => (error as { code?: string }).code === "UNAUTHORIZED"
  );
  assert.throws(
    () => guard("Basic abc"),
    (error: unknown) => (error as { code?: string }).code === "UNAUTHORIZED"
  );

  const other = createAuthGuard(auth.service, { role: "admin" });
  assert.throws(
    () => other(`Bearer ${token}`),
    (error: unknown) => (error as { code?: string }).code === "FORBIDDEN"
  );
});

test("issuer key gates privileged token claims", async () => {
  const previous = process.env.NABA_AUTH_ISSUER_KEY;
  process.env.NABA_AUTH_ISSUER_KEY = "issuer-key-123";
  try {
    const auth = createAuthModule({ secret: "test-secret-value" });
    const app = createApp({
      config: defineConfig({
        app: { name: "issuer-test", environment: "test" },
        country: { primary: "BD" },
        modules: ["auth"],
        integrations: { payments: [], shipping: [] },
        runtime: { port: 0 }
      }),
      modules: [auth]
    });
    const body = JSON.stringify({
      subject: "admin",
      roles: ["admin"],
      permissions: ["accounting.read"],
      tenantId: "Acme"
    });
    const denied = await app.handle(
      new Request("http://localhost/api/auth/token", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body
      })
    );
    assert.equal(denied.status, 401);

    const issued = await app.handle(
      new Request("http://localhost/api/auth/token", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-naba-issuer-key": "issuer-key-123"
        },
        body
      })
    );
    assert.equal(issued.status, 200);
    const { token } = (await issued.json()) as { token: string };
    const payload = auth.service.verify(token);
    assert.deepEqual(payload.roles, ["admin"]);
    assert.deepEqual(payload.permissions, ["accounting.read"]);
    assert.equal(payload.tenantId, "acme");
    await app.close();
  } finally {
    if (previous === undefined) delete process.env.NABA_AUTH_ISSUER_KEY;
    else process.env.NABA_AUTH_ISSUER_KEY = previous;
  }
});

test("production rejects placeholder or short auth secrets", async () => {
  const previous = process.env.NABA_AUTH_SECRET;
  process.env.NABA_AUTH_SECRET = "replace-me-with-a-long-random-string";
  try {
    const app = createApp({
      config: defineConfig({
        app: { name: "weak-secret", environment: "production" },
        country: { primary: "BD" },
        modules: ["auth"],
        integrations: { payments: [], shipping: [] },
        runtime: { port: 0 }
      }),
      modules: [createAuthModule()]
    });
    const response = await app.handle(new Request("http://localhost/api/health"));
    assert.equal(response.status, 500);
    assert.equal(
      ((await response.json()) as { error: { code: string } }).error.code,
      "AUTH_SECRET_WEAK"
    );
    await app.close();
  } finally {
    if (previous === undefined) delete process.env.NABA_AUTH_SECRET;
    else process.env.NABA_AUTH_SECRET = previous;
  }
});

test("privileged token claims require an issuer key", async () => {
  const previous = process.env.NABA_AUTH_ISSUER_KEY;
  delete process.env.NABA_AUTH_ISSUER_KEY;
  try {
    const auth = createAuthModule({ secret: "test-secret-value" });
    const app = createApp({
      config: defineConfig({
        app: { name: "issuer-required", environment: "test" },
        country: { primary: "BD" },
        modules: ["auth"],
        integrations: { payments: [], shipping: [] },
        runtime: { port: 0 }
      }),
      modules: [auth]
    });
    const response = await app.handle(
      new Request("http://localhost/api/auth/token", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ subject: "mallory", roles: ["admin"] })
      })
    );
    assert.equal(response.status, 403);
    await app.close();
  } finally {
    if (previous !== undefined) process.env.NABA_AUTH_ISSUER_KEY = previous;
  }
});

test("production still refuses to boot without NABA_AUTH_SECRET", async () => {
  const previous = process.env.NABA_AUTH_SECRET;
  delete process.env.NABA_AUTH_SECRET;
  try {
    const app = createApp({
      config: defineConfig({
        app: { name: "prod-guard", environment: "production" },
        country: { primary: "BD" },
        modules: ["auth"],
        integrations: { payments: [], shipping: [] },
        runtime: { port: 0 }
      }),
      modules: [createAuthModule()]
    });
    const response = await app.handle(new Request("http://localhost/api/health"));
    assert.equal(response.status, 500);
    assert.equal(
      ((await response.json()) as { error: { code: string } }).error.code,
      "AUTH_SECRET_REQUIRED"
    );
    await app.close();
  } finally {
    if (previous !== undefined) process.env.NABA_AUTH_SECRET = previous;
  }
});

test("OIDC mode disables the HMAC token endpoint", async () => {
  const keys = ["NABA_OIDC_ISSUER", "NABA_OIDC_AUDIENCE", "NABA_OIDC_JWKS_URI"];
  const previous = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  process.env.NABA_OIDC_ISSUER = "https://idp.example.test/";
  process.env.NABA_OIDC_AUDIENCE = "naba";
  process.env.NABA_OIDC_JWKS_URI = "https://idp.example.test/jwks";
  try {
    const app = createApp({
      config: defineConfig({
        app: { name: "oidc-mode", environment: "test" },
        country: { primary: "BD" },
        modules: ["auth"],
        integrations: { payments: [], shipping: [] },
        runtime: { port: 0 }
      }),
      modules: [createAuthModule({ secret: "test-secret-value" })]
    });
    const response = await app.handle(
      new Request("http://localhost/api/auth/token", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ subject: "user" })
      })
    );
    assert.equal(response.status, 404);
    await app.close();
  } finally {
    for (const key of keys) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
  }
});
