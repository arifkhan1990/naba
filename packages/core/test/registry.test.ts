import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { getRegistry, builtinRegistryData, resolveInstallPlan } from "../src/index.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const PACKAGE_ROOT = resolve(HERE, "../..");
const WORKSPACE_ROOT = resolve(PACKAGE_ROOT, "../..");
const PACKAGES_DIR = join(WORKSPACE_ROOT, "packages");

function workspacePackageNames(): Set<string> {
  const names = new Set<string>();
  const walk = (dir: string, depth: number): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      if (["node_modules", "dist", "src", "test"].includes(entry.name)) continue;
      const child = join(dir, entry.name);
      const manifestPath = join(child, "package.json");
      if (existsSync(manifestPath)) {
        const parsed = JSON.parse(readFileSync(manifestPath, "utf8")) as { name?: unknown };
        if (typeof parsed.name === "string") names.add(parsed.name);
      }
      if (depth < 2) walk(child, depth + 1);
    }
  };
  walk(PACKAGES_DIR, 0);
  return names;
}

test("registry has exactly 61 domains, 8 countries, 14 providers, 11 presets", () => {
  const registry = getRegistry();
  assert.equal(registry.data.schemaVersion, 1);
  assert.equal(registry.data.domains.length, 61);
  assert.equal(registry.data.countries.length, 8);
  assert.equal(registry.data.providers.length, 14);
  assert.equal(registry.data.presets.length, 11);
  assert.equal(new Set(registry.data.domains.map((domain) => domain.id)).size, 61);
});

test("registry groups cover 8 distinct groups", () => {
  const registry = getRegistry();
  const groups = new Set(registry.data.domains.map((domain) => domain.group));
  assert.equal(groups.size, 8);
});

test("domain graph is internally consistent (deps exist, 1-4 packages, 4-8 capabilities)", () => {
  const ids = new Set(builtinRegistryData.domains.map((domain) => domain.id));
  for (const domain of builtinRegistryData.domains) {
    assert.ok(domain.packages.length >= 1 && domain.packages.length <= 4, `${domain.id} packages`);
    assert.ok(
      domain.capabilities.length >= 4 && domain.capabilities.length <= 8,
      `${domain.id} capabilities`
    );
    for (const dependency of domain.dependencies) {
      assert.ok(ids.has(dependency), `${domain.id} depends on missing domain ${dependency}`);
    }
    for (const pkg of domain.packages) {
      assert.match(pkg, /^@nabasolution\//, `${domain.id} package name ${pkg}`);
    }
  }
});

test("exactly nine domains are implemented", () => {
  const implemented = getRegistry()
    .listDomains({ status: "implemented" })
    .map((domain) => domain.id)
    .sort();
  assert.deepEqual(implemented, [
    "accounting",
    "commerce",
    "crm",
    "hrm",
    "inventory-warehouse",
    "manufacturing",
    "payment-management",
    "payroll",
    "procurement"
  ]);
});

test("package names are unique and every manifest exists in the workspace", () => {
  const names = builtinRegistryData.packages.map((entry) => entry.name);
  assert.equal(new Set(names).size, names.length, "duplicate package name");

  const onDisk = workspacePackageNames();
  for (const manifest of builtinRegistryData.packages) {
    assert.ok(onDisk.has(manifest.name), `manifest ${manifest.name} has no packages/**/package.json`);
  }
});

test("every package provided capability is unique", () => {
  const seen = new Map<string, string>();
  for (const pkg of builtinRegistryData.packages) {
    for (const capability of pkg.naba.provides ?? []) {
      const existing = seen.get(capability);
      assert.equal(existing, undefined, `capability ${capability} provided by ${existing} and ${pkg.name}`);
      seen.set(capability, pkg.name);
    }
  }
});

test("all shipped packages are implemented and versioned", () => {
  for (const pkg of builtinRegistryData.packages) {
    assert.equal(pkg.version, "0.1.0");
    assert.equal(pkg.naba.implemented, true, `${pkg.name} should be implemented`);
    assert.notEqual(pkg.naba.maturity, "planned", `${pkg.name} should not be planned`);
  }
});

test("package type counts match the workspace layout", () => {
  const counts: Record<string, number> = {};
  for (const pkg of builtinRegistryData.packages) {
    counts[pkg.naba.type] = (counts[pkg.naba.type] ?? 0) + 1;
  }
  assert.deepEqual(counts, {
    core: 1,
    runtime: 1,
    devtool: 1,
    backend: 2,
    security: 1,
    "business-domain": 10,
    "business-capability": 1,
    country: 8,
    integration: 14
  });
});

test("v0.2 backend and tax packages are registered and wired into commerce", () => {
  const registry = getRegistry();
  const persistence = registry.getPackage("@nabasolution/persistence");
  assert.ok(persistence);
  assert.equal(persistence.naba.implemented, true);
  assert.equal(persistence.naba.type, "backend");
  assert.equal(persistence.naba.maturity, "stable");

  const postgres = registry.getPackage("@nabasolution/database-postgres");
  assert.ok(postgres);
  assert.equal(postgres.naba.implemented, true);
  assert.equal(postgres.naba.type, "backend");
  assert.equal(postgres.naba.dependencies?.["@nabasolution/persistence"], "^0.1.0");

  const tax = registry.getPackage("@nabasolution/tax");
  assert.ok(tax);
  assert.equal(tax.naba.implemented, true);
  assert.equal(tax.naba.type, "business-capability");
  assert.notEqual(tax.naba.maturity, "planned");

  const commerce = registry.getPackage("@nabasolution/commerce");
  assert.equal(commerce?.naba.dependencies?.["@nabasolution/tax"], "^0.1.0");

  const plan = resolveInstallPlan({ country: "BD", preset: "ecommerce" });
  assert.ok(plan.required.some((entry) => entry.name === "@nabasolution/tax"), "commerce plan includes tax");
  assert.ok(plan.capabilities.includes("tax.calculate"));
});

test("v0.3 OIDC package is registered and installed with auth", () => {
  const registry = getRegistry();
  const oidc = registry.getPackage("@nabasolution/auth-oidc");
  assert.ok(oidc);
  assert.equal(oidc.naba.implemented, true);
  assert.equal(oidc.naba.type, "security");
  assert.notEqual(oidc.naba.maturity, "planned");
  assert.ok(oidc.naba.provides?.includes("auth.oidc"));

  const auth = registry.getPackage("@nabasolution/auth");
  assert.equal(auth?.naba.dependencies?.["@nabasolution/auth-oidc"], "^0.1.0");

  const plan = resolveInstallPlan({ country: "BD", preset: "ecommerce" });
  assert.ok(
    plan.required.some((entry) => entry.name === "@nabasolution/auth-oidc"),
    "auth-based plans install the OIDC verifier"
  );
  assert.ok(plan.capabilities.includes("auth.oidc"));
});

test("presets only reference implemented packages", () => {
  const registry = getRegistry();
  for (const preset of registry.data.presets) {
    for (const name of [...preset.modules, ...preset.optional]) {
      const pkg = registry.getPackage(name);
      assert.ok(pkg, `preset ${preset.id} references missing package ${name}`);
      assert.equal(pkg.naba.implemented, true, `preset ${preset.id} references planned ${name}`);
    }
  }
});

test("provider catalog points at real adapter packages and is sandbox-only", () => {
  const registry = getRegistry();
  assert.equal(new Set(registry.data.providers.map((provider) => provider.id)).size, 14);
  for (const provider of registry.data.providers) {
    assert.ok(registry.hasPackage(provider.package), `${provider.id} package missing`);
    assert.ok(provider.exportName.endsWith("Provider"), `${provider.id} export name`);
    assert.equal(provider.sandbox, true);
    assert.ok(provider.countries.length > 0);
  }
});

test("country definitions are consistent and use real provider ids", () => {
  const registry = getRegistry();
  for (const country of registry.data.countries) {
    assert.match(country.code, /^[A-Z]{2}$/);
    assert.match(country.currency, /^[A-Z]{3}$/);
    assert.ok(country.locale.length >= 2);
    assert.ok(country.phonePrefix.startsWith("+"));
    assert.ok(country.timezone.length > 0);
    for (const id of country.payments) assert.ok(registry.getProvider(id, "payment"), `${country.code} payment ${id}`);
    for (const id of country.shipping) assert.ok(registry.getProvider(id, "shipping"), `${country.code} shipping ${id}`);
    for (const id of country.sms) assert.ok(registry.getProvider(id, "sms"), `${country.code} sms ${id}`);
  }
});

test("getRegistry returns a stable singleton", () => {
  assert.equal(getRegistry(), getRegistry());
  assert.equal(getRegistry().data, builtinRegistryData);
});

test("searchPackages matches names, capabilities and descriptions", () => {
  const registry = getRegistry();
  assert.ok(registry.searchPackages("bkash").some((pkg) => pkg.name === "@nabasolution/payment-bkash"));
  assert.ok(registry.searchPackages("trial-balance").some((pkg) => pkg.name === "@nabasolution/accounting"));
  assert.ok(registry.searchPackages("bangladesh").some((pkg) => pkg.name === "@nabasolution/country-bd"));
});
