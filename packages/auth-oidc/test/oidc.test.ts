import assert from "node:assert/strict";
import test from "node:test";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { NabaError } from "@nabasolution/core";
import {
  createOidcAuthorize,
  createOidcVerifier,
  bearerToken,
  mapOidcClaims
} from "../src/index.js";

const ISSUER = "https://idp.example.test/";
const AUDIENCE = "naba-api";
const JWKS_URI = "https://idp.example.test/.well-known/jwks.json";

type Alg = "RS256" | "ES256";

interface KeyKit {
  alg: Alg;
  kid: string;
  privateKey: CryptoKey;
  jwks: { keys: Array<Record<string, unknown>> };
}

async function makeKit(alg: Alg): Promise<KeyKit> {
  const { publicKey, privateKey } = await generateKeyPair(alg, { extractable: true });
  const jwk = await exportJWK(publicKey);
  const kid = `kid-${alg.toLowerCase()}`;
  return {
    alg,
    kid,
    privateKey,
    jwks: { keys: [{ ...jwk, kid, alg, use: "sig" }] }
  };
}

function mockJwks(jwks: unknown, options?: { status?: number; body?: string }) {
  let calls = 0;
  const fetchImpl = (async () => {
    calls += 1;
    if (options?.body !== undefined) {
      return new Response(options.body, {
        status: options.status ?? 200,
        headers: { "content-type": "application/json" }
      });
    }
    if (options?.status && options.status !== 200) {
      return new Response("unavailable", { status: options.status });
    }
    return new Response(JSON.stringify(jwks), {
      status: 200,
      headers: { "content-type": "application/json" }
    });
  }) as unknown as typeof fetch;
  return { fetchImpl, calls: () => calls };
}

interface SignOptions {
  kit: KeyKit;
  claims?: Record<string, unknown>;
  issuer?: string;
  audience?: string;
  expiresIn?: string | number;
  expiresAt?: number;
  withoutExpiration?: boolean;
}

async function signToken(options: SignOptions): Promise<string> {
  let token = new SignJWT(options.claims ?? {})
    .setProtectedHeader({ alg: options.kit.alg, kid: options.kit.kid })
    .setIssuer(options.issuer ?? ISSUER)
    .setAudience(options.audience ?? AUDIENCE);
  if (!options.withoutExpiration) {
    token = token.setIssuedAt();
    if (options.expiresAt !== undefined) token = token.setExpirationTime(options.expiresAt);
    else token = token.setExpirationTime(options.expiresIn ?? "5m");
  }
  return token.sign(options.kit.privateKey);
}

function verifierFor(kit: KeyKit, extra: Record<string, unknown> = {}) {
  const mock = mockJwks(kit.jwks);
  const verifier = createOidcVerifier({
    issuer: ISSUER,
    audience: AUDIENCE,
    jwksUri: JWKS_URI,
    fetchImpl: mock.fetchImpl,
    cacheMaxAgeSeconds: 300,
    ...extra
  });
  return { verifier, mock };
}

function isCode(code: string) {
  return (error: unknown): boolean => {
    assert.ok(error instanceof NabaError, `expected NabaError, got ${String(error)}`);
    assert.equal(error.code, code);
    return true;
  };
}

test("RS256 token maps subject, email, roles, permissions and tenant", async () => {
  const kit = await makeKit("RS256");
  const { verifier, mock } = verifierFor(kit);
  const token = await signToken({
    kit,
    claims: {
      sub: "user_123",
      email: "ayesha@example.test",
      roles: ["admin", "ops"],
      permissions: "orders:read, orders:write",
      tenant_id: "Acme"
    }
  });

  const identity = await verifier.verify(token);
  assert.equal(identity.sub, "user_123");
  assert.equal(identity.email, "ayesha@example.test");
  assert.deepEqual(identity.roles, ["admin", "ops"]);
  assert.deepEqual(identity.permissions, ["orders:read", "orders:write"]);
  assert.equal(identity.tenantId, "acme");
  assert.equal(identity.claims.sub, "user_123");
  assert.equal(mock.calls(), 1);

  // A second verification reuses the cached JWKS.
  await verifier.verify(token);
  assert.equal(mock.calls(), 1);
});

test("ES256 tokens are accepted", async () => {
  const kit = await makeKit("ES256");
  const { verifier } = verifierFor(kit);
  const token = await signToken({ kit, claims: { sub: "ec_user" } });
  const identity = await verifier.verify(token);
  assert.equal(identity.sub, "ec_user");
  assert.deepEqual(identity.roles, []);
  assert.deepEqual(identity.permissions, []);
  assert.equal(identity.tenantId, undefined);
});

test("wrong audience, issuer, expiry and tampered signatures are rejected as 401", async () => {
  const kit = await makeKit("RS256");
  const { verifier } = verifierFor(kit);

  const wrongAudience = await signToken({
    kit,
    claims: { sub: "user" },
    audience: "other-api"
  });
  await assert.rejects(verifier.verify(wrongAudience), isCode("UNAUTHORIZED"));

  const wrongIssuer = await signToken({
    kit,
    claims: { sub: "user" },
    issuer: "https://evil.example.test/"
  });
  await assert.rejects(verifier.verify(wrongIssuer), isCode("UNAUTHORIZED"));

  const now = Math.floor(Date.now() / 1000);
  const expired = await signToken({
    kit,
    claims: { sub: "user" },
    expiresAt: now - 60
  });
  await assert.rejects(verifier.verify(expired), (error: unknown) => {
    assert.ok(error instanceof NabaError);
    assert.equal(error.code, "UNAUTHORIZED");
    assert.match(error.message, /expired/i);
    assert.equal(error.message.includes(expired), false, "token must not leak in errors");
    return true;
  });

  const valid = await signToken({ kit, claims: { sub: "user" } });
  const parts = valid.split(".");
  const signature = [...(parts[2] ?? "")];
  const index = Math.floor(signature.length / 2);
  signature[index] = signature[index] === "A" ? "B" : "A";
  const tampered = `${parts[0]}.${parts[1]}.${signature.join("")}`;
  await assert.rejects(verifier.verify(tampered), isCode("UNAUTHORIZED"));

  await assert.rejects(
    verifier.verify(await signToken({ kit, claims: { sub: "user" }, withoutExpiration: true })),
    isCode("UNAUTHORIZED")
  );
});

test("malformed tokens and bearer headers are rejected without a JWKS fetch", async () => {
  const kit = await makeKit("RS256");
  const { verifier, mock } = verifierFor(kit);

  for (const token of ["", "abc", "a.b", "a.b.c.d", ".."]) {
    await assert.rejects(verifier.verify(token), isCode("UNAUTHORIZED"));
  }
  assert.equal(mock.calls(), 0);

  const authorize = createOidcAuthorize(verifier);
  await assert.rejects(
    authorize(new Request("https://app.example.test/api/orders")),
    isCode("UNAUTHORIZED")
  );
  await assert.rejects(
    authorize(
      new Request("https://app.example.test/api/orders", {
        headers: { authorization: "Basic dXNlcjpwYXNz" }
      })
    ),
    isCode("UNAUTHORIZED")
  );
  await assert.rejects(
    authorize(
      new Request("https://app.example.test/api/orders", {
        headers: { authorization: "Bearer" }
      })
    ),
    isCode("UNAUTHORIZED")
  );
  await assert.rejects(
    authorize(
      new Request("https://app.example.test/api/orders", {
        headers: { authorization: "Bearer one two" }
      })
    ),
    isCode("UNAUTHORIZED")
  );
  assert.throws(() => bearerToken("Bearer "), isCode("UNAUTHORIZED"));
});

test("authorize enforces roles and permissions and returns the payload", async () => {
  const kit = await makeKit("RS256");
  const { verifier } = verifierFor(kit);
  const token = await signToken({
    kit,
    claims: {
      sub: "admin_user",
      roles: "admin ops",
      permissions: ["accounting:read"],
      org_id: "acme"
    }
  });
  const request = new Request("https://app.example.test/api/accounting", {
    headers: { authorization: `Bearer ${token}` }
  });

  const roleGuard = createOidcAuthorize(verifier, { role: "admin" });
  const payload = await roleGuard(request);
  assert.equal(payload.sub, "admin_user");
  assert.deepEqual(payload.roles, ["admin", "ops"]);
  assert.deepEqual(payload.permissions, ["accounting:read"]);
  assert.equal(payload.tenantId, "acme");

  await assert.rejects(
    createOidcAuthorize(verifier, { role: "billing" })(request),
    isCode("FORBIDDEN")
  );
  const permissionPayload = await createOidcAuthorize(verifier, {
    permission: "accounting:read"
  })(request);
  assert.equal(permissionPayload.sub, "admin_user");
  await assert.rejects(
    createOidcAuthorize(verifier, { permission: "accounting:write" })(request),
    isCode("FORBIDDEN")
  );
  await assert.rejects(
    createOidcAuthorize(verifier, { role: "admin", permission: "accounting:write" })(request),
    isCode("FORBIDDEN")
  );
});

test("tenant claim paths are customizable and malformed tenants are rejected", async () => {
  const kit = await makeKit("RS256");
  const { verifier } = verifierFor(kit);
  const authorize = createOidcAuthorize(verifier);

  const orgToken = await signToken({ kit, claims: { sub: "u1", org_id: "org-42" } });
  const orgPayload = await authorize(
    new Request("https://app.example.test/", {
      headers: { authorization: `Bearer ${orgToken}` }
    })
  );
  assert.equal(orgPayload.tenantId, "org-42");

  const invalidToken = await signToken({ kit, claims: { sub: "u2", tenant_id: "../evil" } });
  await assert.rejects(authorize(
    new Request("https://app.example.test/", {
      headers: { authorization: `Bearer ${invalidToken}` }
    })
  ), isCode("UNAUTHORIZED"));

  const custom = createOidcVerifier({
    issuer: ISSUER,
    audience: AUDIENCE,
    jwksUri: JWKS_URI,
    fetchImpl: mockJwks(kit.jwks).fetchImpl,
    claimPaths: { tenant: ["org"], roles: ["app_roles"] }
  });
  const customToken = await signToken({
    kit,
    claims: { sub: "u3", org: "beta", app_roles: "reader" }
  });
  const identity = await custom.verify(customToken);
  assert.equal(identity.tenantId, "beta");
  assert.deepEqual(identity.roles, ["reader"]);
});

test("claim mapping handles arrays and delimited strings without duplicates", () => {
  const identity = mapOidcClaims({
    sub: "u1",
    roles: ["admin", "admin", "ops"],
    permissions: "a b,c",
    tenantId: "acme"
  });
  assert.deepEqual(identity.roles, ["admin", "ops"]);
  assert.deepEqual(identity.permissions, ["a", "b", "c"]);
  assert.equal(identity.tenantId, "acme");

  assert.throws(
    () => mapOidcClaims({ roles: ["admin"] }),
    (error: unknown) => error instanceof NabaError && error.code === "UNAUTHORIZED"
  );
});

test("JWKS failures map to 503 without leaking the token or URL", async () => {
  const kit = await makeKit("RS256");
  const token = await signToken({ kit, claims: { sub: "user" } });
  for (const mock of [
    mockJwks(kit.jwks, { status: 500 }),
    mockJwks(kit.jwks, { body: "not-json" }),
    { fetchImpl: (async () => { throw new TypeError("network down"); }) as unknown as typeof fetch }
  ]) {
    const verifier = createOidcVerifier({
      issuer: ISSUER,
      audience: AUDIENCE,
      jwksUri: JWKS_URI,
      fetchImpl: mock.fetchImpl
    });
    await assert.rejects(verifier.verify(token), (error: unknown) => {
      assert.ok(error instanceof NabaError);
      assert.equal(error.code, "JWKS_UNAVAILABLE");
      assert.equal(error.status, 503);
      assert.equal(error.message.includes(token), false);
      assert.equal(error.message.includes(JWKS_URI), false);
      return true;
    });
  }
});

test("algorithms outside the RS256/ES256 allowlist are rejected", async () => {
  const kit = await makeKit("RS256");
  const { verifier } = verifierFor(kit);
  const secret = new TextEncoder().encode("a-development-only-secret-value");
  const hsToken = await new SignJWT({ sub: "user", exp: Math.floor(Date.now() / 1000) + 300 })
    .setProtectedHeader({ alg: "HS256" })
    .sign(secret);
  await assert.rejects(verifier.verify(hsToken), isCode("UNAUTHORIZED"));
});

test("invalid verifier options fail fast", () => {
  for (const options of [
    {},
    { issuer: ISSUER, audience: AUDIENCE, jwksUri: "not-a-url" },
    { issuer: "", audience: AUDIENCE, jwksUri: JWKS_URI },
    { issuer: ISSUER, audience: "", jwksUri: JWKS_URI },
    { issuer: ISSUER, audience: AUDIENCE, jwksUri: "ftp://idp.example.test/jwks" },
    {
      issuer: ISSUER,
      audience: AUDIENCE,
      jwksUri: JWKS_URI,
      clockToleranceSeconds: -1
    }
  ]) {
    assert.throws(
      () => createOidcVerifier(options as never),
      isCode("INVALID_OIDC_OPTIONS")
    );
  }
});

test("rejects plain-http JWKS hosts and zero timeouts", () => {
  assert.throws(
    () =>
      createOidcVerifier({
        issuer: ISSUER,
        audience: AUDIENCE,
        jwksUri: "http://idp.example.test/jwks"
      }),
    (error: unknown) => (error as { code?: string }).code === "OIDC_INSECURE_JWKS"
  );
  assert.throws(
    () =>
      createOidcVerifier({
        issuer: ISSUER,
        audience: AUDIENCE,
        jwksUri: JWKS_URI,
        timeoutMs: 0
      }),
    (error: unknown) => (error as { code?: string }).code === "INVALID_OIDC_OPTIONS"
  );
});
