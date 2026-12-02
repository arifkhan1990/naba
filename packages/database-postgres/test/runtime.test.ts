import assert from "node:assert/strict";
import test from "node:test";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { NabaError } from "@nabasolution/core";
import {
  createPostgresRuntime,
  NABA_WRITER_LEASE_NAME,
  type AuditEntry
} from "../src/index.js";

const BASE = existsSync("/tmp/opencode") ? "/tmp/opencode" : tmpdir();

async function tempDir(): Promise<string> {
  return mkdtemp(join(BASE, "naba-pg-runtime-"));
}

async function withRaw<T>(
  directory: string,
  fn: (database: import("@electric-sql/pglite").PGlite) => Promise<T>
): Promise<T> {
  const { PGlite } = await import("@electric-sql/pglite");
  const database = new PGlite(directory);
  await database.waitReady;
  try {
    return await fn(database);
  } finally {
    await database.close();
  }
}

async function seedLease(
  directory: string,
  ownerId: string,
  expiresAt: Date
): Promise<void> {
  await withRaw(directory, async (database) => {
    await database.query(
      `create table if not exists naba_writer_leases (
         name text primary key,
         owner_id text not null,
         expires_at timestamptz not null
       )`
    );
    await database.query(
      `insert into naba_writer_leases (name, owner_id, expires_at)
       values ($1, $2, $3::timestamptz)
       on conflict (name) do update
         set owner_id = excluded.owner_id, expires_at = excluded.expires_at`,
      [NABA_WRITER_LEASE_NAME, ownerId, expiresAt.toISOString()]
    );
  });
}

function auditEntry(index: number): AuditEntry {
  return {
    timestamp: "2026-12-02T10:00:00.000Z",
    requestId: `req_${index}`,
    method: "post",
    path: `/api/orders/${index}`,
    status: 201,
    durationMs: 12.5 + index,
    clientKey: "203.0.113.7",
    tenantId: "acme"
  };
}

function code(error: unknown): string | undefined {
  return error instanceof NabaError ? error.code : undefined;
}

test("runtime exposes a store, limiter, audit sink and lease with v1-v5 migrations", async () => {
  const directory = await tempDir();
  try {
    const runtime = await createPostgresRuntime({
      dataDir: directory,
      rateLimit: { windowMs: 1000, max: 3 },
      ownerId: "owner-a"
    });
    assert.equal(runtime.store.provider, "postgres");
    assert.equal(runtime.ownerId, "owner-a");
    assert.ok(runtime.rateLimiter);
    assert.ok(runtime.auditSink);
    assert.ok(runtime.lease);
    assert.equal(runtime.lease?.name, NABA_WRITER_LEASE_NAME);
    assert.equal(runtime.lease?.ownerId, "owner-a");
    assert.ok((await runtime.lease!.expiresAt()) !== null);

    await runtime.store.save("runtime-probe", { ok: true });
    await runtime.close();

    const migrations = await withRaw(directory, (database) =>
      database.query<{ version: number; name: string }>(
        "select version, name from naba_migrations order by version"
      )
    );
    assert.deepEqual(
      migrations.rows.map((row) => row.version),
      [1, 2, 3, 4, 5]
    );
    assert.deepEqual(
      migrations.rows.map((row) => row.name),
      ["initial_state", "rate_limits", "audit_log", "writer_lease", "audit_chain"]
    );

    const leases = await withRaw(directory, (database) =>
      database.query("select * from naba_writer_leases")
    );
    assert.equal(leases.rows.length, 0, "close releases the writer lease");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("rate limiter windows are atomic, shared and reset per window", async () => {
  const directory = await tempDir();
  try {
    const runtime = await createPostgresRuntime({
      dataDir: directory,
      rateLimit: { windowMs: 1000, max: 3 },
      ownerId: "rate-owner"
    });
    const limiter = runtime.rateLimiter;
    assert.ok(limiter);

    const decisions = [];
    for (let index = 0; index < 4; index += 1) {
      decisions.push(await limiter.consume("203.0.113.7", 1000));
    }
    assert.deepEqual(
      decisions.map((decision) => decision.allowed),
      [true, true, true, false]
    );
    assert.equal(decisions[2]?.remaining, 0);
    assert.equal(decisions[3]?.retryAfter, 1);
    assert.equal(decisions[3]?.limit, 3);

    assert.equal((await limiter.consume("198.51.100.9", 1000)).allowed, true);
    assert.equal((await limiter.consume("203.0.113.7", 2000)).allowed, true);

    const burst = await Promise.all(
      Array.from({ length: 10 }, () => limiter.consume("burst-key", 5000))
    );
    assert.equal(burst.filter((decision) => decision.allowed).length, 3);
    assert.equal(burst.filter((decision) => !decision.allowed).length, 7);

    await runtime.close();

    // The window is database state: a new runtime keeps counting in the window.
    const second = await createPostgresRuntime({
      dataDir: directory,
      rateLimit: { windowMs: 1000, max: 3 },
      ownerId: "rate-owner-2"
    });
    assert.ok(second.rateLimiter);
    assert.equal((await second.rateLimiter!.consume("persist-key", 9000)).allowed, true);
    assert.equal((await second.rateLimiter!.consume("persist-key", 9000)).allowed, true);
    const third = await second.rateLimiter!.consume("persist-key", 9000);
    assert.equal(third.allowed, true);
    assert.equal(third.remaining, 0);
    assert.equal((await second.rateLimiter!.consume("persist-key", 9000)).allowed, false);
    await second.close();
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("audit sink queues rows, sanitizes entries and flushes on close", async () => {
  const directory = await tempDir();
  try {
    const runtime = await createPostgresRuntime({ dataDir: directory, ownerId: "audit-owner" });

    runtime.auditSink.record(auditEntry(1));
    runtime.auditSink.record({
      ...auditEntry(2),
      body: "super-secret-body",
      authorization: "Bearer super-secret-token"
    } as AuditEntry);
    await runtime.auditSink.flush();
    runtime.auditSink.record(auditEntry(3));
    await runtime.close();

    const rows = await withRaw(directory, (database) =>
      database.query<{
        request_id: string;
        method: string;
        path: string;
        status: number;
        duration_ms: number;
        client_key: string;
        tenant_id: string;
        entry: Record<string, unknown>;
      }>(
        `select request_id, method, path, status, duration_ms, client_key, tenant_id, entry
         from naba_audit order by id`
      )
    );
    assert.equal(rows.rows.length, 3);
    assert.deepEqual(
      rows.rows.map((row) => row.request_id),
      ["req_1", "req_2", "req_3"]
    );
    assert.equal(rows.rows[0]?.method, "POST");
    assert.equal(rows.rows[0]?.path, "/api/orders/1");
    assert.equal(rows.rows[0]?.status, 201);
    assert.equal(rows.rows[0]?.duration_ms, 13.5);
    assert.equal(rows.rows[0]?.client_key, "203.0.113.7");
    assert.equal(rows.rows[0]?.tenant_id, "acme");

    const entry = rows.rows[1]?.entry ?? {};
    assert.deepEqual(Object.keys(entry).sort(), [
      "clientKey",
      "durationMs",
      "method",
      "path",
      "requestId",
      "status",
      "tenantId",
      "timestamp"
    ]);
    const serialized = JSON.stringify(rows.rows);
    assert.equal(serialized.includes("super-secret-body"), false);
    assert.equal(serialized.includes("super-secret-token"), false);
    assert.equal(serialized.includes("Bearer"), false);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("writer lease can be read, heartbeated and released", async () => {
  const directory = await tempDir();
  try {
    const runtime = await createPostgresRuntime({
      dataDir: directory,
      leaseTtlMs: 5000,
      ownerId: "lease-owner"
    });
    const lease = runtime.lease;
    assert.ok(lease);
    const first = await lease.expiresAt();
    assert.ok(typeof first === "number" && first > Date.now());

    await new Promise((resolve) => setTimeout(resolve, 20));
    await lease.heartbeat();
    const second = await lease.expiresAt();
    assert.ok(typeof second === "number");
    assert.ok(second! > first!);

    await runtime.close();
    const rows = await withRaw(directory, (database) =>
      database.query("select * from naba_writer_leases")
    );
    assert.equal(rows.rows.length, 0);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("a live second writer is rejected; opt-out and expired takeover work", async () => {
  const conflictDir = await tempDir();
  try {
    await seedLease(conflictDir, "other-live-owner", new Date(Date.now() + 60 * 60 * 1000));
    await assert.rejects(
      createPostgresRuntime({ dataDir: conflictDir, ownerId: "mine" }),
      (error: unknown) => {
        assert.ok(error instanceof NabaError);
        assert.equal(error.code, "STORE_WRITER_LEASE_HELD");
        assert.equal(error.status, 409);
        assert.equal(error.message.includes("other-live-owner"), false);
        assert.equal(error.message.includes(conflictDir), false);
        return true;
      }
    );

    // The failed attempt must not leave the PGlite directory locked.
    const optOut = await createPostgresRuntime({
      dataDir: conflictDir,
      ownerId: "mine",
      singleWriter: false
    });
    assert.equal(optOut.lease, undefined);
    await optOut.close();
  } finally {
    await rm(conflictDir, { recursive: true, force: true });
  }

  const takeoverDir = await tempDir();
  try {
    await seedLease(takeoverDir, "dead-owner", new Date(Date.now() - 60_000));
    const runtime = await createPostgresRuntime({
      dataDir: takeoverDir,
      ownerId: "alive-owner"
    });
    assert.equal(runtime.lease?.ownerId, "alive-owner");
    assert.ok((await runtime.lease!.expiresAt()) !== null);
    await runtime.close();
  } finally {
    await rm(takeoverDir, { recursive: true, force: true });
  }
});

test("runtime state and lease survive restart", async () => {
  const directory = await tempDir();
  try {
    const first = await createPostgresRuntime({ dataDir: directory, ownerId: "first-owner" });
    await first.store.save("inventory", { version: 2, tenants: { default: { stock: [] } } });
    await first.close();

    const second = await createPostgresRuntime({ dataDir: directory, ownerId: "second-owner" });
    assert.deepEqual(await second.store.load("inventory"), {
      version: 2,
      tenants: { default: { stock: [] } }
    });
    assert.equal(second.lease?.ownerId, "second-owner");
    assert.ok((await second.lease!.expiresAt()) !== null);
    await second.close();
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("invalid runtime options fail fast", async () => {
  for (const options of [
    { rateLimit: { windowMs: 0, max: 1 } },
    { rateLimit: { windowMs: 1000, max: 0 } },
    { leaseTtlMs: 10 },
    { leaseTtlMs: 1.5 },
    { ownerId: "x".repeat(201) }
  ]) {
    await assert.rejects(createPostgresRuntime(options as never), (error: unknown) => {
      assert.ok(error instanceof NabaError);
      assert.match(String(error.code), /^INVALID_/);
      return true;
    });
  }
});

test("connection strings are never echoed in runtime errors", async () => {
  const secret = "topsecret-password-value";
  await assert.rejects(
    createPostgresRuntime({
      connectionString: `postgres://naba:${secret}@127.0.0.1:1/naba`,
      singleWriter: false
    }),
    (error: unknown) => {
      assert.ok(error instanceof NabaError);
      assert.equal(error.code, "STORE_UNAVAILABLE");
      const serialized = JSON.stringify(error);
      assert.equal(serialized.includes(secret), false);
      assert.equal(String(error.message).includes(secret), false);
      return true;
    }
  );
});

const DATABASE_URL = process.env.DATABASE_URL;
test(
  "server PostgreSQL runtime works when DATABASE_URL is set",
  { skip: !DATABASE_URL ? "DATABASE_URL is not set" : false },
  async () => {
    const runtime = await createPostgresRuntime({
      connectionString: DATABASE_URL as string,
      rateLimit: { windowMs: 1000, max: 2 },
      singleWriter: false
    });
    try {
      await runtime.store.save("runtime-probe", { ok: true });
      assert.deepEqual(await runtime.store.load("runtime-probe"), { ok: true });
      assert.ok(runtime.rateLimiter);
    } finally {
      await runtime.close();
    }
  }
);
