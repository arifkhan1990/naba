import test from "node:test";
import assert from "node:assert/strict";
import {
  createRegistry,
  getCountry,
  resolveInstallPlan,
  topologicalOrder,
  type PackageManifest,
  type Registry
} from "../src/index.js";

const BD = getCountry("BD");
const US = getCountry("US");
assert.ok(BD);
assert.ok(US);

function names(plan: ReturnType<typeof resolveInstallPlan>): string[] {
  return plan.required.map((entry) => entry.name);
}

function customManifest(name: string, dependencies: string[] = []): PackageManifest {
  return {
    name,
    version: "0.1.0",
    description: name,
    naba: {
      apiVersion: "1",
      type: "business-domain",
      maturity: "beta",
      implemented: true,
      countries: ["*"],
      dependencies: Object.fromEntries(dependencies.map((dep) => [dep, "^0.1.0"])),
      provides: [`test.${name.replace("@nabasolution/", "")}`]
    }
  };
}

test("BD ecommerce plan selects country pack and local providers", () => {
  const plan = resolveInstallPlan({ country: "bd", preset: "ECOMMERCE" });
  assert.equal(plan.ok, true, plan.errors.join("; "));
  assert.equal(plan.country.code, "BD");
  assert.equal(plan.preset.id, "ecommerce");
  assert.equal(plan.database, "postgresql");
  assert.equal(plan.architecture, "modular-monolith");

  const required = names(plan);
  for (const expected of [
    "@nabasolution/core",
    "@nabasolution/runtime",
    "@nabasolution/auth",
    "@nabasolution/commerce",
    "@nabasolution/inventory",
    "@nabasolution/payment",
    "@nabasolution/accounting",
    "@nabasolution/country-bd",
    "@nabasolution/payment-bkash",
    "@nabasolution/payment-nagad",
    "@nabasolution/payment-sslcommerz",
    "@nabasolution/shipping-pathao",
    "@nabasolution/shipping-steadfast",
    "@nabasolution/sms-bulksms"
  ]) {
    assert.ok(required.includes(expected), `missing ${expected}`);
  }
  assert.equal(new Set(required).size, required.length, "duplicate required packages");
  assert.ok(plan.optional.some((entry) => entry.name === "@nabasolution/email-resend"));
  assert.ok(plan.capabilities.includes("commerce.checkout"));
  assert.ok(plan.capabilities.includes("payment.bkash"));
  assert.ok(plan.capabilities.includes("country.BD"));

  assert.ok(required.indexOf("@nabasolution/core") < required.indexOf("@nabasolution/commerce"));
  assert.ok(required.indexOf("@nabasolution/inventory") < required.indexOf("@nabasolution/commerce"));
  assert.ok(required.indexOf("@nabasolution/payment") < required.indexOf("@nabasolution/commerce"));
  assert.ok(required.includes("@nabasolution/database-postgres"), "postgres database adapter is installed");
  assert.equal(
    plan.warnings.some((warning) => warning.includes("@nabasolution/database-")),
    false,
    "no database adapter warning when the adapter exists"
  );
});

test("US ecommerce plan selects US providers and no BD providers", () => {
  const plan = resolveInstallPlan({ country: "US", preset: "ecommerce" });
  assert.equal(plan.ok, true, plan.errors.join("; "));
  assert.equal(plan.country.currency, "USD");
  const required = names(plan);
  for (const expected of [
    "@nabasolution/country-us",
    "@nabasolution/payment-stripe",
    "@nabasolution/payment-paypal",
    "@nabasolution/payment-googlepay",
    "@nabasolution/shipping-usps",
    "@nabasolution/shipping-ups",
    "@nabasolution/shipping-fedex",
    "@nabasolution/sms-twilio"
  ]) {
    assert.ok(required.includes(expected), `missing ${expected}`);
  }
  for (const forbidden of [
    "@nabasolution/country-bd",
    "@nabasolution/payment-bkash",
    "@nabasolution/payment-nagad",
    "@nabasolution/payment-sslcommerz",
    "@nabasolution/shipping-pathao",
    "@nabasolution/shipping-steadfast",
    "@nabasolution/sms-bulksms"
  ]) {
    assert.ok(!required.includes(forbidden), `unexpected ${forbidden}`);
  }
});

test("resolver output is byte-identical for identical input", () => {
  const first = resolveInstallPlan({ country: "BD", preset: "ecommerce" });
  const second = resolveInstallPlan({ country: "BD", preset: "ecommerce" });
  assert.equal(JSON.stringify(first), JSON.stringify(second));
});

test("unknown country and preset produce errors but a usable fallback", () => {
  const badCountry = resolveInstallPlan({ country: "ZZ", preset: "ecommerce" });
  assert.equal(badCountry.ok, false);
  assert.ok(badCountry.errors.some((error) => error.includes("Unknown country")));
  assert.ok(names(badCountry).includes("@nabasolution/core"));

  const badPreset = resolveInstallPlan({ country: "BD", preset: "does-not-exist" });
  assert.equal(badPreset.ok, false);
  assert.ok(badPreset.errors.some((error) => error.includes("Unknown preset")));
});

test("explicit provider that does not support the country is rejected", () => {
  const plan = resolveInstallPlan({
    country: "US",
    preset: "ecommerce",
    payments: ["bkash"]
  });
  assert.equal(plan.ok, false);
  assert.ok(
    plan.errors.some(
      (error) => error.includes("bkash") && error.includes("does not support country US")
    )
  );
  assert.ok(!names(plan).includes("@nabasolution/payment-bkash"));
});

test("unknown and planned modules are warnings, never required entries", () => {
  const plan = resolveInstallPlan({
    country: "BD",
    preset: "ecommerce",
    modules: ["@nabasolution/marketplace", "@nabasolution/does-not-exist"]
  });
  assert.equal(plan.ok, true);
  assert.ok(!names(plan).includes("@nabasolution/marketplace"));
  assert.ok(!names(plan).includes("@nabasolution/does-not-exist"));
  assert.ok(plan.warnings.some((warning) => warning.includes("@nabasolution/marketplace")));
  assert.ok(plan.warnings.some((warning) => warning.includes("@nabasolution/does-not-exist")));
});

test("deselected country SMS providers become optional recommendations", () => {
  const plan = resolveInstallPlan({
    country: "BD",
    preset: "ecommerce",
    sms: []
  });
  assert.equal(plan.ok, true);
  assert.ok(!names(plan).includes("@nabasolution/sms-bulksms"));
  assert.ok(plan.optional.some((entry) => entry.name === "@nabasolution/sms-bulksms"));
});

test("dependencies are topologically ordered with alphabetical tie-breaks", () => {
  const data: Registry = {
    schemaVersion: 1,
    generatedAt: "2026-12-02T00:00:00.000Z",
    packages: [
      customManifest("@nabasolution/a", ["@nabasolution/b"]),
      customManifest("@nabasolution/b"),
      customManifest("@nabasolution/c")
    ],
    domains: [],
    presets: [],
    providers: [],
    countries: []
  };
  const registry = createRegistry(data);
  const result = topologicalOrder(["@nabasolution/c", "@nabasolution/a", "@nabasolution/b"], registry);
  assert.deepEqual(result.order, ["@nabasolution/b", "@nabasolution/a", "@nabasolution/c"]);
  assert.deepEqual(result.cycles, []);

  const cycleData: Registry = {
    ...data,
    packages: [customManifest("@nabasolution/a", ["@nabasolution/b"]), customManifest("@nabasolution/b", ["@nabasolution/a"])]
  };
  const cycleRegistry = createRegistry(cycleData);
  const cycles = topologicalOrder(["@nabasolution/a", "@nabasolution/b"], cycleRegistry);
  assert.equal(cycles.cycles.length, 1);
  assert.deepEqual(cycles.cycles[0], ["@nabasolution/a", "@nabasolution/b", "@nabasolution/a"]);
});

test("dependency cycles fail the plan", () => {
  const cycleData: Registry = {
    schemaVersion: 1,
    generatedAt: "2026-12-02T00:00:00.000Z",
    packages: [
      customManifest("@nabasolution/core"),
      customManifest("@nabasolution/runtime"),
      customManifest("@nabasolution/a", ["@nabasolution/b"]),
      customManifest("@nabasolution/b", ["@nabasolution/a"])
    ],
    domains: [],
    presets: [
      {
        id: "cycle",
        name: "Cycle",
        description: "cycle",
        modules: ["@nabasolution/a"],
        optional: []
      }
    ],
    providers: [],
    countries: [BD]
  };
  const registry = createRegistry(cycleData);
  const plan = resolveInstallPlan({ country: "BD", preset: "cycle" }, registry);
  assert.equal(plan.ok, false);
  assert.ok(plan.errors.some((error) => error.includes("Dependency cycle detected")));
  assert.ok(names(plan).includes("@nabasolution/a"));
  assert.ok(names(plan).includes("@nabasolution/b"));
});

test("country presets do not leak planned capabilities into modules", () => {
  for (const presetId of ["ecommerce", "marketplace", "saas", "crm", "erp", "procurement", "manufacturing", "hrm", "lms", "booking", "logistics"]) {
    const plan = resolveInstallPlan({ country: "BD", preset: presetId });
    assert.equal(plan.ok, true, `${presetId}: ${plan.errors.join("; ")}`);
    for (const entry of plan.required) {
      assert.notEqual(entry.version, "0.0.0", `${presetId} resolved non-existent ${entry.name}`);
    }
  }
});
