import test from "node:test";
import assert from "node:assert/strict";
import { defineConfig, validateConfig, type NabaConfig } from "../src/index.js";

const VALID: NabaConfig = {
  app: { name: "demo-store", version: "0.1.0", environment: "test" },
  country: { primary: "BD", supported: ["BD", "US"] },
  frontend: { framework: "react" },
  database: { provider: "sqlite" },
  architecture: "modular-monolith",
  modules: ["@nabasolution/commerce"],
  integrations: { payments: ["bkash"], shipping: ["pathao"], sms: ["bulksms"] },
  runtime: { port: 3000, host: "127.0.0.1" }
};

test("defineConfig is an identity helper", () => {
  assert.equal(defineConfig(VALID), VALID);
});

test("validateConfig accepts a full valid config", () => {
  assert.deepEqual(validateConfig(VALID), { valid: true, errors: [] });
});

test("validateConfig reports every structural problem", () => {
  const result = validateConfig({
    app: { name: "" },
    country: { primary: "Bangladesh" },
    frontend: { framework: "angular" },
    database: { provider: "mongodb" },
    architecture: "quantum",
    modules: "not-an-array",
    integrations: { payments: "bkash" },
    runtime: { port: 70000, host: 42 }
  });
  assert.equal(result.valid, false);
  for (const fragment of [
    "app.name",
    "country.primary",
    "frontend.framework",
    "database.provider",
    "architecture",
    "modules",
    "integrations.payments",
    "runtime.port",
    "runtime.host"
  ]) {
    assert.ok(
      result.errors.some((error) => error.includes(fragment)),
      `missing error for ${fragment}: ${result.errors.join(" | ")}`
    );
  }
});

test("validateConfig rejects non-objects and missing integrations", () => {
  assert.deepEqual(validateConfig(null), { valid: false, errors: ["config must be an object"] });
  assert.equal(validateConfig({ app: { name: "x" }, country: { primary: "BD" }, modules: [] }).valid, false);
});
