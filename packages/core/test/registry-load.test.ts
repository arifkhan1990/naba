import test from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  NabaError,
  builtinRegistryData,
  createRegistry,
  getRegistry,
  loadRegistry,
  validateRegistryData
} from "../src/index.js";

const BASE = existsSync("/tmp/opencode") ? "/tmp/opencode" : tmpdir();

test("createRegistry wraps supplied data", () => {
  const registry = createRegistry(builtinRegistryData);
  assert.equal(registry.data, builtinRegistryData);
  assert.equal(registry.getPackage("@nabasolution/core")?.name, "@nabasolution/core");
  assert.equal(registry.hasPackage("@nabasolution/nope"), false);
  assert.equal(registry.getPreset("ECOMMERCE")?.id, "ecommerce");
  assert.equal(registry.getDomain("COMMERCE")?.id, "commerce");
  assert.equal(registry.getProvider("BKASH", "payment")?.package, "@nabasolution/payment-bkash");
  assert.equal(registry.getProvider("bkash", "shipping"), undefined);
});

test("loadRegistry reads and validates a registry file", async () => {
  const dir = await mkdtemp(join(BASE, "naba-registry-"));
  try {
    const good = join(dir, "catalog.json");
    await writeFile(good, JSON.stringify(builtinRegistryData), "utf8");
    const registry = await loadRegistry(good);
    assert.equal(registry.data.packages.length, builtinRegistryData.packages.length);
    assert.equal(registry.getCountry("bd")?.name, "Bangladesh");
    assert.equal(registry.listDomains().length, 61);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("loadRegistry reports missing and malformed files with stable codes", async () => {
  const dir = await mkdtemp(join(BASE, "naba-registry-"));
  try {
    const missing = join(dir, "missing.json");
    await assert.rejects(loadRegistry(missing), (error: unknown) => {
      assert.ok(error instanceof NabaError);
      assert.equal(error.code, "REGISTRY_NOT_FOUND");
      return true;
    });

    const malformed = join(dir, "malformed.json");
    await writeFile(malformed, "{not json", "utf8");
    await assert.rejects(loadRegistry(malformed), (error: unknown) => {
      assert.ok(error instanceof NabaError);
      assert.equal(error.code, "REGISTRY_INVALID");
      return true;
    });

    const invalid = join(dir, "invalid.json");
    await writeFile(invalid, JSON.stringify({ schemaVersion: 2, packages: [] }), "utf8");
    await assert.rejects(loadRegistry(invalid), (error: unknown) => {
      assert.ok(error instanceof NabaError);
      assert.equal(error.code, "REGISTRY_INVALID");
      return true;
    });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("validateRegistryData accepts the builtin data and flags duplicates", () => {
  assert.deepEqual(validateRegistryData(builtinRegistryData), []);

  const duplicated = {
    ...builtinRegistryData,
    packages: [builtinRegistryData.packages[0], builtinRegistryData.packages[0]]
  };
  const errors = validateRegistryData(duplicated);
  assert.ok(errors.some((error) => error.includes("duplicate package name")));
});

test("getRegistry exposes the builtin catalog", () => {
  const registry = getRegistry();
  assert.equal(registry.data.schemaVersion, 1);
  assert.equal(registry.listPackages({ type: "country" }).length, 8);
  assert.equal(registry.listPackages({ type: "integration" }).length, 14);
  assert.equal(registry.listProviders("payment", "BD").length, 3);
  assert.equal(registry.listProviders("email", "SA").length, 1);
});
