import assert from "node:assert/strict";
import test from "node:test";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { NabaError } from "@nabasolution/core";
import { createFileStateStore, createMemoryStateStore } from "../src/index.js";

const BASE = existsSync("/tmp/opencode") ? "/tmp/opencode" : tmpdir();

async function tempDir(): Promise<string> {
  return mkdtemp(join(BASE, "naba-state-"));
}

test("memory store saves, loads, deletes and returns clones", async () => {
  const store = createMemoryStateStore();
  assert.equal(store.provider, "memory");
  await store.init();
  assert.equal(await store.load("missing"), undefined);

  const value = { items: [1, 2, 3], nested: { ok: true } };
  await store.save("state", value);
  const loaded = await store.load<typeof value>("state");
  assert.deepEqual(loaded, value);
  assert.notEqual(loaded, value, "load must not hand out the stored reference");

  loaded?.items.push(4);
  assert.deepEqual((await store.load<typeof value>("state"))?.items, [1, 2, 3]);

  await store.flush();
  await store.delete("state");
  assert.equal(await store.load("state"), undefined);

  await store.close();
  await assert.rejects(store.save("state", { a: 1 }), (error: unknown) => {
    assert.ok(error instanceof NabaError);
    return error.code === "STORE_CLOSED";
  });
});

test("file store persists across a new store instance (restart)", async () => {
  const directory = await tempDir();
  try {
    const first = createFileStateStore({ directory });
    assert.equal(first.provider, "file");
    await first.init();
    assert.equal(await first.load("inventory"), undefined);

    await first.save("inventory", { version: 1, stock: [{ sku: "A", quantity: 3 }] });
    await first.save("commerce", { version: 1, orders: [] });
    await first.flush();

    // Envelope is visible on disk.
    const raw = JSON.parse(await readFile(join(directory, "inventory.json"), "utf8")) as {
      version: number;
      value: unknown;
    };
    assert.equal(raw.version, 1);
    assert.deepEqual(raw.value, { version: 1, stock: [{ sku: "A", quantity: 3 }] });

    const second = createFileStateStore({ directory });
    await second.init();
    assert.deepEqual(await second.load("inventory"), {
      version: 1,
      stock: [{ sku: "A", quantity: 3 }]
    });
    assert.deepEqual(await second.load("commerce"), { version: 1, orders: [] });

    await second.delete("inventory");
    await second.flush();
    assert.equal(await second.load("inventory"), undefined);
    assert.equal(existsSync(join(directory, "inventory.json")), false);
    assert.deepEqual(await second.load("commerce"), { version: 1, orders: [] });
    await second.close();
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("file store reports corrupt JSON as STORE_CORRUPT instead of resetting", async () => {
  const directory = await tempDir();
  try {
    const store = createFileStateStore({ directory });
    await store.init();
    await writeFile(join(directory, "broken.json"), "{not json", "utf8");
    await writeFile(join(directory, "no-envelope.json"), JSON.stringify({ stock: [] }), "utf8");
    await writeFile(
      join(directory, "future.json"),
      JSON.stringify({ version: 99, value: { anything: true } }),
      "utf8"
    );

    await assert.rejects(store.load("broken"), (error: unknown) => {
      assert.ok(error instanceof NabaError);
      assert.equal(error.code, "STORE_CORRUPT");
      assert.equal(error.status, 500);
      return true;
    });
    await assert.rejects(store.load("no-envelope"), (error: unknown) => {
      assert.ok(error instanceof NabaError);
      return error.code === "STORE_CORRUPT";
    });
    await assert.rejects(store.load("future"), (error: unknown) => {
      assert.ok(error instanceof NabaError);
      assert.equal(error.code, "STORE_VERSION_UNSUPPORTED");
      return true;
    });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("concurrent writes are serialized and the last write wins", async () => {
  const directory = await tempDir();
  try {
    const store = createFileStateStore({ directory });
    await store.init();

    await Promise.all(
      Array.from({ length: 50 }, (_unused, index) => store.save("counter", { index }))
    );
    await store.flush();
    assert.deepEqual(await store.load("counter"), { index: 49 });

    await Promise.all([
      store.save("a", { value: "a" }),
      store.save("b", { value: "b" }),
      store.save("c", { value: "c" })
    ]);
    await store.flush();

    const restarted = createFileStateStore({ directory });
    await restarted.init();
    assert.deepEqual(await restarted.load("a"), { value: "a" });
    assert.deepEqual(await restarted.load("b"), { value: "b" });
    assert.deepEqual(await restarted.load("c"), { value: "c" });
    await restarted.close();
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("path traversal and malformed keys are rejected", async () => {
  const directory = await tempDir();
  try {
    const store = createFileStateStore({ directory });
    await store.init();
    for (const key of ["../escape", "a/b", "a\\b", ".hidden", "", "..", "a".repeat(129), "a b"]) {
      await assert.rejects(store.save(key, { a: 1 }), (error: unknown) => {
        assert.ok(error instanceof NabaError, `key ${JSON.stringify(key)} should throw NabaError`);
        assert.equal(error.code, "INVALID_STORE_KEY");
        return true;
      }, `key ${JSON.stringify(key)}`);
      await assert.rejects(store.load(key), (error: unknown) => {
        assert.ok(error instanceof NabaError);
        return error.code === "INVALID_STORE_KEY";
      });
    }
    assert.equal(existsSync(join(directory, "..", "escape.json")), false);
    await store.close();
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("flush waits for queued writes and close drains them", async () => {
  const directory = await tempDir();
  try {
    const store = createFileStateStore({ directory });
    await store.init();
    const writes = Array.from({ length: 10 }, (_unused, index) =>
      store.save(`key-${index}`, { index })
    );
    await store.flush();
    await Promise.all(writes);

    await store.save("pending", { durable: true });
    await store.close();

    const restarted = createFileStateStore({ directory });
    await restarted.init();
    assert.deepEqual(await restarted.load("pending"), { durable: true });
    assert.deepEqual(await restarted.load("key-9"), { index: 9 });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("non-serializable values are rejected before touching disk", async () => {
  const directory = await tempDir();
  try {
    const store = createFileStateStore({ directory });
    await store.init();
    await assert.rejects(store.save("fn", { handler: () => undefined }), (error: unknown) => {
      assert.ok(error instanceof NabaError);
      return error.code === "INVALID_STORE_VALUE";
    });
    await assert.rejects(store.save("undef", undefined), (error: unknown) => {
      assert.ok(error instanceof NabaError);
      return error.code === "INVALID_STORE_VALUE";
    });
    assert.equal(await store.load("fn"), undefined);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("file store requires a directory", () => {
  assert.throws(
    () => createFileStateStore({ directory: "" }),
    (error: unknown) => error instanceof NabaError && error.code === "INVALID_STORE_DIRECTORY"
  );
});
