import assert from "node:assert/strict";
import test from "node:test";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { NabaError } from "@nabasolution/core";
import {
  createPostgresRuntime,
  hashAuditEntry,
  verifyAuditChain,
  type AuditEntry
} from "../src/index.js";

const BASE = existsSync("/tmp/opencode") ? "/tmp/opencode" : tmpdir();

async function tempDir(): Promise<string> {
  return mkdtemp(join(BASE, "naba-audit-chain-"));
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

function entry(index: number, timestamp: string = new Date().toISOString()): AuditEntry {
  return {
    timestamp,
    requestId: `req_${index}`,
    method: "post",
    path: `/api/orders/${index}`,
    status: 201,
    durationMs: 1.5 + index,
    clientKey: "203.0.113.7",
    tenantId: "acme"
  };
}

async function seedChain(directory: string, count: number): Promise<void> {
  const runtime = await createPostgresRuntime({ dataDir: directory, ownerId: `seed-${count}` });
  for (let index = 1; index <= count; index += 1) {
    runtime.auditSink.record(entry(index));
  }
  await runtime.auditSink.flush();
  await runtime.close();
}

test("audit rows form a valid SHA-256 chain", async () => {
  const directory = await tempDir();
  try {
    const runtime = await createPostgresRuntime({ dataDir: directory, ownerId: "chain-owner" });
    for (let index = 1; index <= 5; index += 1) runtime.auditSink.record(entry(index));
    await runtime.auditSink.flush();

    const verification = await runtime.verifyAuditChain();
    assert.deepEqual(verification, { valid: true, checked: 5 });
    await runtime.close();

    const rows = await withRaw(directory, (database) =>
      database.query<{
        id: unknown;
        entry: Record<string, unknown>;
        prev_hash: string;
        hash: string;
      }>("select id, entry, prev_hash, hash from naba_audit order by id asc")
    );
    assert.equal(rows.rows.length, 5);
    let previous = "";
    for (const row of rows.rows) {
      assert.equal(row.prev_hash, previous);
      assert.match(row.hash, /^[a-f0-9]{64}$/);
      assert.equal(hashAuditEntry(row.entry as unknown as AuditEntry, row.prev_hash), row.hash);
      previous = row.hash;
    }
    assert.equal(rows.rows[0]?.prev_hash, "");

    // Offline verification opens its own connection.
    assert.deepEqual(await verifyAuditChain({ dataDir: directory }), {
      valid: true,
      checked: 5
    });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("tampered entries, links and hashes are detected", async () => {
  const cases: Array<{
    name: string;
    tamper: (database: import("@electric-sql/pglite").PGlite) => Promise<void>;
    brokenAt: number;
    checked: number;
  }> = [
    {
      name: "entry modified",
      brokenAt: 3,
      checked: 3,
      tamper: async (database) => {
        await database.query(
          "update naba_audit set entry = jsonb_set(entry, '{status}', '500'::jsonb) where id = 3"
        );
      }
    },
    {
      name: "prev_hash modified",
      brokenAt: 2,
      checked: 2,
      tamper: async (database) => {
        await database.query("update naba_audit set prev_hash = 'deadbeef' where id = 2");
      }
    },
    {
      name: "hash modified",
      brokenAt: 4,
      checked: 4,
      tamper: async (database) => {
        await database.query("update naba_audit set hash = repeat('a', 64) where id = 4");
      }
    },
    {
      name: "middle row deleted",
      brokenAt: 3,
      checked: 2,
      tamper: async (database) => {
        await database.query("delete from naba_audit where id = 2");
      }
    }
  ];

  for (const scenario of cases) {
    const directory = await tempDir();
    try {
      await seedChain(directory, 5);
      await withRaw(directory, scenario.tamper);
      const runtime = await createPostgresRuntime({
        dataDir: directory,
        ownerId: `tamper-${scenario.brokenAt}`
      });
      const verification = await runtime.verifyAuditChain();
      assert.equal(verification.valid, false, scenario.name);
      assert.equal(verification.brokenAt, scenario.brokenAt, scenario.name);
      assert.equal(verification.checked, scenario.checked, scenario.name);
      await runtime.close();
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  }
});

test("a new sink resumes the chain from the last stored row", async () => {
  const directory = await tempDir();
  try {
    const first = await createPostgresRuntime({ dataDir: directory, ownerId: "resume-1" });
    first.auditSink.record(entry(1));
    first.auditSink.record(entry(2));
    await first.auditSink.flush();
    await first.close();

    const second = await createPostgresRuntime({ dataDir: directory, ownerId: "resume-2" });
    second.auditSink.record(entry(3));
    await second.auditSink.flush();
    assert.deepEqual(await second.verifyAuditChain(), { valid: true, checked: 3 });
    await second.close();

    const rows = await withRaw(directory, (database) =>
      database.query<{ id: unknown; prev_hash: string; hash: string }>(
        "select id, prev_hash, hash from naba_audit order by id asc"
      )
    );
    assert.equal(rows.rows.length, 3);
    assert.equal(rows.rows[2]?.prev_hash, rows.rows[1]?.hash);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("concurrent appends serialize into a single chain", async () => {
  const directory = await tempDir();
  try {
    const runtime = await createPostgresRuntime({ dataDir: directory, ownerId: "burst-owner" });
    const entries = Array.from({ length: 20 }, (_unused, index) => entry(index + 1));
    await Promise.all(
      entries.map((auditEntry) => {
        runtime.auditSink.record(auditEntry);
      })
    );
    await runtime.auditSink.flush();

    assert.deepEqual(await runtime.verifyAuditChain(), { valid: true, checked: 20 });
    await runtime.close();

    const rows = await withRaw(directory, (database) =>
      database.query<{ id: unknown; prev_hash: string; hash: string }>(
        "select id, prev_hash, hash from naba_audit order by id asc"
      )
    );
    assert.equal(rows.rows.length, 20);
    const ids = rows.rows.map((row) => Number(row.id));
    assert.deepEqual(ids, Array.from({ length: 20 }, (_unused, index) => index + 1));
    const hashes = new Set(rows.rows.map((row) => row.hash));
    assert.equal(hashes.size, 20);
    let previous = "";
    for (const row of rows.rows) {
      assert.equal(row.prev_hash, previous);
      previous = row.hash;
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("retention archives old rows, advances the anchor and keeps the chain valid", async () => {
  const directory = await tempDir();
  const old = new Date(Date.now() - 200 * 86_400_000).toISOString();
  const recent = new Date().toISOString();
  try {
    const runtime = await createPostgresRuntime({
      dataDir: directory,
      ownerId: "retention-owner"
    });
    assert.equal(runtime.auditRetentionDays, 90);

    runtime.auditSink.record(entry(1, old));
    runtime.auditSink.record(entry(2, old));
    runtime.auditSink.record(entry(3, old));
    runtime.auditSink.record(entry(4, recent));
    runtime.auditSink.record(entry(5, recent));
    await runtime.auditSink.flush();

    const before = await runtime.verifyAuditChain();
    assert.deepEqual(before, { valid: true, checked: 5 });

    const archivedHashes = await withRaw(directory, async (database) => {
      const result = await database.query<{ hash: string }>(
        "select hash from naba_audit where id in (1, 2, 3) order by id asc"
      );
      return result.rows.map((row) => row.hash);
    });

    const purge = await runtime.purgeAudit();
    assert.equal(purge.archived, 3);
    assert.equal(purge.deleted, 3);
    assert.ok(purge.cutoff);
    assert.equal(purge.lastHash, archivedHashes[2]);

    assert.deepEqual(await runtime.verifyAuditChain(), { valid: true, checked: 2 });

    // New appends chain from the anchor, not from the deleted rows.
    runtime.auditSink.record(entry(6, recent));
    await runtime.auditSink.flush();
    assert.deepEqual(await runtime.verifyAuditChain(), { valid: true, checked: 3 });
    await runtime.close();

    const live = await withRaw(directory, (database) =>
      database.query<{ id: unknown; prev_hash: string }>(
        "select id, prev_hash from naba_audit order by id asc"
      )
    );
    assert.deepEqual(
      live.rows.map((row) => Number(row.id)),
      [4, 5, 6]
    );
    assert.equal(live.rows[0]?.prev_hash, purge.lastHash);

    const archive = await withRaw(directory, (database) =>
      database.query<{ id: unknown; hash: string; prev_hash: string }>(
        "select id, hash, prev_hash from naba_audit_archive order by id asc"
      )
    );
    assert.deepEqual(
      archive.rows.map((row) => Number(row.id)),
      [1, 2, 3]
    );
    assert.deepEqual(
      archive.rows.map((row) => row.hash),
      archivedHashes
    );

    const anchors = await withRaw(directory, (database) =>
      database.query<{ last_hash: string; cutoff: unknown }>(
        "select last_hash, cutoff from naba_audit_anchors where id = 1"
      )
    );
    assert.equal(anchors.rows.length, 1);
    assert.equal(anchors.rows[0]?.last_hash, purge.lastHash);
    assert.ok(anchors.rows[0]?.cutoff !== null);

    assert.deepEqual(await verifyAuditChain({ dataDir: directory }), {
      valid: true,
      checked: 3
    });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("retention 0 keeps rows and does not touch the anchor", async () => {
  const directory = await tempDir();
  const old = new Date(Date.now() - 400 * 86_400_000).toISOString();
  try {
    const runtime = await createPostgresRuntime({
      dataDir: directory,
      ownerId: "forever-owner",
      auditRetentionDays: 0
    });
    assert.equal(runtime.auditRetentionDays, 0);
    runtime.auditSink.record(entry(1, old));
    await runtime.auditSink.flush();

    const purge = await runtime.purgeAudit();
    assert.deepEqual(purge, { archived: 0, deleted: 0, cutoff: null, lastHash: null });
    assert.deepEqual(await runtime.verifyAuditChain(), { valid: true, checked: 1 });
    await runtime.close();

    const counts = await withRaw(directory, async (database) => {
      const live = await database.query<{ count: unknown }>(
        "select count(*) as count from naba_audit"
      );
      const archive = await database.query<{ count: unknown }>(
        "select count(*) as count from naba_audit_archive"
      );
      const anchor = await database.query<{ last_hash: string }>(
        "select last_hash from naba_audit_anchors where id = 1"
      );
      return {
        live: Number(live.rows[0]?.count),
        archive: Number(archive.rows[0]?.count),
        anchor: anchor.rows[0]?.last_hash
      };
    });
    assert.deepEqual(counts, { live: 1, archive: 0, anchor: "" });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("audit entries stay a closed whitelist and never store bodies or secrets", async () => {
  const directory = await tempDir();
  try {
    const runtime = await createPostgresRuntime({ dataDir: directory, ownerId: "secret-owner" });
    runtime.auditSink.record({
      ...entry(1),
      body: "super-secret-body",
      headers: { authorization: "Bearer super-secret-token" }
    } as AuditEntry);
    await runtime.auditSink.flush();
    await runtime.close();

    const rows = await withRaw(directory, (database) =>
      database.query<{
        entry: Record<string, unknown>;
        prev_hash: string;
        hash: string;
      }>("select entry, prev_hash, hash from naba_audit")
    );
    assert.equal(rows.rows.length, 1);
    const row = rows.rows[0];
    assert.ok(row);
    assert.deepEqual(Object.keys(row.entry).sort(), [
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
    assert.equal(
      hashAuditEntry(row.entry as unknown as AuditEntry, row.prev_hash),
      row.hash
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("v5 migration backfills legacy v3 audit rows", async () => {
  const directory = await tempDir();
  try {
    await withRaw(directory, async (database) => {
      await database.query(
        `create table naba_migrations (
           version integer primary key,
           name text not null,
           applied_at timestamptz not null default now()
         )`
      );
      await database.query(
        `create table naba_state (
           key text primary key,
           value jsonb not null,
           updated_at timestamptz not null default now()
         )`
      );
      await database.query(
        `create table naba_audit (
           id bigserial primary key,
           timestamp timestamptz not null,
           request_id text not null,
           method text not null,
           path text not null,
           status integer not null,
           duration_ms double precision not null,
           client_key text not null,
           tenant_id text not null,
           entry jsonb not null
         )`
      );
      await database.query(
        `insert into naba_migrations (version, name) values
           (1, 'initial_state'), (2, 'rate_limits'), (3, 'audit_log')`
      );
      for (const index of [1, 2]) {
        const payload = {
          timestamp: new Date(Date.now() - 1000 * index).toISOString(),
          requestId: `legacy_${index}`,
          method: "POST",
          path: `/api/legacy/${index}`,
          status: 200,
          durationMs: index,
          clientKey: "198.51.100.4",
          tenantId: "legacy"
        };
        await database.query(
          `insert into naba_audit
             (timestamp, request_id, method, path, status, duration_ms, client_key, tenant_id, entry)
           values ($1::timestamptz, $2, $3, $4, $5, $6, $7, $8, $9::jsonb)`,
          [
            payload.timestamp,
            payload.requestId,
            payload.method,
            payload.path,
            payload.status,
            payload.durationMs,
            payload.clientKey,
            payload.tenantId,
            JSON.stringify(payload)
          ]
        );
      }
    });

    const runtime = await createPostgresRuntime({ dataDir: directory, ownerId: "migrate-owner" });
    assert.deepEqual(await runtime.verifyAuditChain(), { valid: true, checked: 2 });
    await runtime.close();

    const state = await withRaw(directory, async (database) => {
      const migrations = await database.query<{ version: number }>(
        "select version from naba_migrations order by version"
      );
      const rows = await database.query<{ prev_hash: string; hash: string }>(
        "select prev_hash, hash from naba_audit order by id asc"
      );
      return {
        versions: migrations.rows.map((row) => row.version),
        rows: rows.rows
      };
    });
    assert.deepEqual(state.versions, [1, 2, 3, 4, 5]);
    assert.equal(state.rows[0]?.prev_hash, "");
    assert.match(state.rows[0]?.hash ?? "", /^[a-f0-9]{64}$/);
    assert.equal(state.rows[1]?.prev_hash, state.rows[0]?.hash);
    assert.deepEqual(await verifyAuditChain({ dataDir: directory }), {
      valid: true,
      checked: 2
    });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("invalid retention values fail fast", async () => {
  for (const auditRetentionDays of [-1, 1.5, Number.NaN]) {
    await assert.rejects(
      createPostgresRuntime({ auditRetentionDays } as never),
      (error: unknown) => {
        assert.ok(error instanceof NabaError);
        assert.equal(error.code, "INVALID_AUDIT_RETENTION");
        return true;
      }
    );
  }
});

test("head anchor detects deletion of the newest audit row", async () => {
  const directory = await tempDir();
  try {
    await seedChain(directory, 3);
    await withRaw(directory, async (database) => {
      await database.query("delete from naba_audit where id = 3");
    });
    const verification = await verifyAuditChain({ dataDir: directory });
    assert.equal(verification.valid, false);
    assert.equal(verification.brokenAt, 3);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
