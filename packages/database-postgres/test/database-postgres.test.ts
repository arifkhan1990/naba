import assert from "node:assert/strict";
import test from "node:test";
import { existsSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { NabaError } from "@nabasolution/core";
import { createPostgresStateStore } from "../src/index.js";

const BASE = existsSync("/tmp/opencode") ? "/tmp/opencode" : tmpdir();

async function tempDir(): Promise<string> {
  return mkdtemp(join(BASE, "naba-pglite-"));
}

test("embedded PGlite store initializes, saves, loads and deletes", async () => {
  const directory = await tempDir();
  try {
    const store = await createPostgresStateStore({ dataDir: directory });
    assert.equal(store.provider, "postgres");
    await store.init();
    assert.equal(await store.load("inventory"), undefined);

    await store.save("inventory", {
      version: 1,
      stock: [{ sku: "A", quantity: 4, reserved: 1, productId: "p1", name: "A" }]
    });
    await store.save("commerce", { version: 1, orders: [], idempotency: {} });
    await store.flush();

    assert.deepEqual(await store.load("inventory"), {
      version: 1,
      stock: [{ sku: "A", quantity: 4, reserved: 1, productId: "p1", name: "A" }]
    });
    assert.deepEqual(await store.load("commerce"), {
      version: 1,
      orders: [],
      idempotency: {}
    });

    // Upsert keeps a single row per key.
    await store.save("inventory", { version: 1, stock: [] });
    assert.deepEqual(await store.load("inventory"), { version: 1, stock: [] });

    await store.delete("inventory");
    assert.equal(await store.load("inventory"), undefined);

    await store.close();
    await assert.rejects(store.save("inventory", { version: 1 }), (error: unknown) => {
      assert.ok(error instanceof NabaError);
      return error.code === "STORE_CLOSED";
    });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("PGlite creates a missing nested data directory", async () => {
  const root = await tempDir();
  try {
    const dataDir = join(root, "fresh", "nested", "data");
    const store = await createPostgresStateStore({ dataDir });
    await store.init();
    await store.save("smoke", { version: 1, ok: true });
    assert.deepEqual(await store.load("smoke"), { version: 1, ok: true });
    await store.close();
    assert.equal(existsSync(dataDir), true);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("PGlite state survives a new store instance and records its migration", async () => {
  const directory = await tempDir();
  try {
    const first = await createPostgresStateStore({ dataDir: directory });
    await first.init();
    await first.save("accounting", { version: 1, journals: [{ id: "jrn_1" }] });
    await first.save("payments", { version: 1, payments: [] });
    await first.flush();
    await first.close();

    const second = await createPostgresStateStore({ dataDir: directory });
    await second.init();
    assert.deepEqual(await second.load("accounting"), {
      version: 1,
      journals: [{ id: "jrn_1" }]
    });
    assert.deepEqual(await second.load("payments"), { version: 1, payments: [] });
    await second.close();

    // Inspect the migration table with a plain PGlite instance on the same dir.
    const { PGlite } = await import("@electric-sql/pglite");
    const database = new PGlite(directory);
    await database.waitReady;
    const migrations = await database.query<{ version: number; name: string }>(
      "select version, name from naba_migrations order by version"
    );
    assert.deepEqual(migrations.rows, [{ version: 1, name: "initial_state" }]);
    const state = await database.query<{ key: string }>("select key from naba_state order by key");
    assert.deepEqual(
      state.rows.map((row) => row.key),
      ["accounting", "payments"]
    );
    await database.close();
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("concurrent PGlite writes are serialized and last write wins", async () => {
  const directory = await tempDir();
  try {
    const store = await createPostgresStateStore({ dataDir: directory });
    await store.init();
    await Promise.all(
      Array.from({ length: 25 }, (_unused, index) => store.save("counter", { index }))
    );
    await store.flush();
    assert.deepEqual(await store.load("counter"), { index: 24 });

    await Promise.all([
      store.save("a", { value: 1 }),
      store.save("b", { value: 2 }),
      store.save("c", { value: 3 })
    ]);
    await store.flush();
    assert.deepEqual(await store.load("a"), { value: 1 });
    assert.deepEqual(await store.load("b"), { value: 2 });
    assert.deepEqual(await store.load("c"), { value: 3 });
    await store.close();
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("keyPrefix namespaces keys without leaking into other prefixes", async () => {
  const directory = await tempDir();
  try {
    const tenantA = await createPostgresStateStore({ dataDir: directory, keyPrefix: "tenant-a" });
    await tenantA.init();
    await tenantA.save("inventory", { owner: "a" });
    await tenantA.flush();
    await tenantA.close();

    const tenantB = await createPostgresStateStore({ dataDir: directory, keyPrefix: "tenant-b" });
    await tenantB.init();
    assert.equal(await tenantB.load("inventory"), undefined);

    const tenantA2 = await createPostgresStateStore({ dataDir: directory, keyPrefix: "tenant-a:" });
    await tenantA2.init();
    assert.deepEqual(await tenantA2.load("inventory"), { owner: "a" });
    await tenantA2.close();
    await tenantB.close();
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("path traversal keys and non-JSON values are rejected", async () => {
  const directory = await tempDir();
  try {
    const store = await createPostgresStateStore({ dataDir: directory });
    await store.init();
    for (const key of ["../escape", "a/b", "", "..", "a b"]) {
      await assert.rejects(store.save(key, { a: 1 }), (error: unknown) => {
        assert.ok(error instanceof NabaError);
        return error.code === "INVALID_STORE_KEY";
      });
    }
    const circular: Record<string, unknown> = { name: "loop" };
    circular.self = circular;
    await assert.rejects(store.save("fn", circular), (error: unknown) => {
      assert.ok(error instanceof NabaError);
      return error.code === "INVALID_STORE_VALUE";
    });
    await assert.rejects(store.save("undef", undefined), (error: unknown) => {
      assert.ok(error instanceof NabaError);
      return error.code === "INVALID_STORE_VALUE";
    });
    await store.close();
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("an unusable data directory maps to STORE_UNAVAILABLE without leaking paths", async () => {
  const directory = await tempDir();
  try {
    const blocker = join(directory, "blocker");
    await writeFile(blocker, "not a directory", "utf8");
    await assert.rejects(
      createPostgresStateStore({ dataDir: join(blocker, "data") }),
      (error: unknown) => {
        assert.ok(error instanceof NabaError);
        assert.equal(error.code, "STORE_UNAVAILABLE");
        assert.equal(error.status, 503);
        assert.equal(JSON.stringify(error).includes("blocker"), false);
        return true;
      }
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

const DATABASE_URL = process.env.DATABASE_URL;
test(
  "server PostgreSQL mode uses DATABASE_URL when provided",
  { skip: !DATABASE_URL ? "DATABASE_URL is not set" : false },
  async () => {
    const store = await createPostgresStateStore({
      connectionString: DATABASE_URL as string,
      keyPrefix: `naba-test-${Date.now()}`
    });
    try {
      await store.init();
      await store.save("probe", { ok: true });
      await store.flush();
      assert.deepEqual(await store.load("probe"), { ok: true });
      await store.delete("probe");
      assert.equal(await store.load("probe"), undefined);
    } finally {
      await store.close();
    }
  }
);
