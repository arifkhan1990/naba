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
      provides: [`test.${name.replace("@naba/", "")}`]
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
    "@naba/core",
    "@naba/runtime",
    "@naba/auth",
    "@naba/commerce",
    "@naba/inventory",
    "@naba/payment",
    "@naba/accounting",
    "@naba/country-bd",
    "@naba/payment-bkash",
    "@naba/payment-nagad",
    "@naba/payment-sslcommerz",
    "@naba/shipping-pathao",
    "@naba/shipping-steadfast",
    "@naba/sms-bulksms"
  ]) {
    assert.ok(required.includes(expected), `missing ${expected}`);
  }
  assert.equal(new Set(required).size, required.length, "duplicate required packages");
  assert.ok(plan.optional.some((entry) => entry.name === "@naba/email-resend"));
  assert.ok(plan.capabilities.includes("commerce.checkout"));
  assert.ok(plan.capabilities.includes("payment.bkash"));
  assert.ok(plan.capabilities.includes("country.BD"));

  assert.ok(required.indexOf("@naba/core") < required.indexOf("@naba/commerce"));
  assert.ok(required.indexOf("@naba/inventory") < required.indexOf("@naba/commerce"));
  assert.ok(required.indexOf("@naba/payment") < required.indexOf("@naba/commerce"));
  assert.ok(required.includes("@naba/database-postgres"), "postgres database adapter is installed");
  assert.equal(
    plan.warnings.some((warning) => warning.includes("@naba/database-")),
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
    "@naba/country-us",
    "@naba/payment-stripe",
    "@naba/payment-paypal",
    "@naba/payment-googlepay",
    "@naba/shipping-usps",
    "@naba/shipping-ups",
    "@naba/shipping-fedex",
    "@naba/sms-twilio"
  ]) {
    assert.ok(required.includes(expected), `missing ${expected}`);
  }
  for (const forbidden of [
    "@naba/country-bd",
    "@naba/payment-bkash",
    "@naba/payment-nagad",
    "@naba/payment-sslcommerz",
    "@naba/shipping-pathao",
    "@naba/shipping-steadfast",
    "@naba/sms-bulksms"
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
  assert.ok(names(badCountry).includes("@naba/core"));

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
  assert.ok(!names(plan).includes("@naba/payment-bkash"));
});

test("unknown and planned modules are warnings, never required entries", () => {
  const plan = resolveInstallPlan({
    country: "BD",
    preset: "ecommerce",
    modules: ["@naba/marketplace", "@naba/does-not-exist"]
  });
  assert.equal(plan.ok, true);
  assert.ok(!names(plan).includes("@naba/marketplace"));
  assert.ok(!names(plan).includes("@naba/does-not-exist"));
  assert.ok(plan.warnings.some((warning) => warning.includes("@naba/marketplace")));
  assert.ok(plan.warnings.some((warning) => warning.includes("@naba/does-not-exist")));
});

test("deselected country SMS providers become optional recommendations", () => {
  const plan = resolveInstallPlan({
    country: "BD",
    preset: "ecommerce",
    sms: []
  });
  assert.equal(plan.ok, true);
  assert.ok(!names(plan).includes("@naba/sms-bulksms"));
  assert.ok(plan.optional.some((entry) => entry.name === "@naba/sms-bulksms"));
});

test("dependencies are topologically ordered with alphabetical tie-breaks", () => {
  const data: Registry = {
    schemaVersion: 1,
    generatedAt: "2026-12-02T00:00:00.000Z",
    packages: [
      customManifest("@naba/a", ["@naba/b"]),
      customManifest("@naba/b"),
      customManifest("@naba/c")
    ],
    domains: [],
    presets: [],
    providers: [],
    countries: []
  };
  const registry = createRegistry(data);
  const result = topologicalOrder(["@naba/c", "@naba/a", "@naba/b"], registry);
  assert.deepEqual(result.order, ["@naba/b", "@naba/a", "@naba/c"]);
  assert.deepEqual(result.cycles, []);

  const cycleData: Registry = {
    ...data,
    packages: [customManifest("@naba/a", ["@naba/b"]), customManifest("@naba/b", ["@naba/a"])]
  };
  const cycleRegistry = createRegistry(cycleData);
  const cycles = topologicalOrder(["@naba/a", "@naba/b"], cycleRegistry);
  assert.equal(cycles.cycles.length, 1);
  assert.deepEqual(cycles.cycles[0], ["@naba/a", "@naba/b", "@naba/a"]);
});

test("dependency cycles fail the plan", () => {
  const cycleData: Registry = {
    schemaVersion: 1,
    generatedAt: "2026-12-02T00:00:00.000Z",
    packages: [
      customManifest("@naba/core"),
      customManifest("@naba/runtime"),
      customManifest("@naba/a", ["@naba/b"]),
      customManifest("@naba/b", ["@naba/a"])
    ],
    domains: [],
    presets: [
      {
        id: "cycle",
        name: "Cycle",
        description: "cycle",
        modules: ["@naba/a"],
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
  assert.ok(names(plan).includes("@naba/a"));
  assert.ok(names(plan).includes("@naba/b"));
});

test("country presets do not leak planned capabilities into modules", () => {
  for (const presetId of ["ecommerce", "marketplace", "saas", "crm", "erp", "lms", "booking", "logistics"]) {
    const plan = resolveInstallPlan({ country: "BD", preset: presetId });
    assert.equal(plan.ok, true, `${presetId}: ${plan.errors.join("; ")}`);
    for (const entry of plan.required) {
      assert.notEqual(entry.version, "0.0.0", `${presetId} resolved non-existent ${entry.name}`);
    }
  }
});
