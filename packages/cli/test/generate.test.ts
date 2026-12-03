import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { generateProject } from "../src/generate.js";
import { applyRemovals, metadataFromPlan } from "../src/project.js";
import { mutateProject } from "../src/commands/addremove.js";
import { providerMap, selectedProviders } from "../src/plan.js";
import { renderNabaConfig, type RenderContext } from "../src/render.js";
import { findTemplatesRoot } from "../src/fsutil.js";
import { VERSION } from "../src/index.js";
import { bdPlan, fixtureRegistry, usPlan, withPersistence } from "./fixtures.js";

const templatesRoot = findTemplatesRoot(process.cwd());
const tempRoot = "/tmp/opencode";

function makeTemp(prefix: string): string {
  mkdirSync(tempRoot, { recursive: true });
  return mkdtempSync(join(tempRoot, prefix));
}

function read(path: string): string {
  return readFileSync(path, "utf8");
}

test("generate BD project with local workspace deps", () => {
  const dir = makeTemp("naba-gen-bd-");
  try {
    const registry = fixtureRegistry();
    const plan = bdPlan(registry);
    const result = generateProject({
      targetDir: dir,
      app: "demo-store",
      plan,
      registry,
      local: true,
      templatesRoot,
    });

    assert.ok(result.files.includes("package.json"));
    assert.ok(result.files.includes("src/server.ts"));
    assert.ok(result.files.includes(".naba/project.json"));

    const pkg = JSON.parse(read(join(dir, "package.json"))) as {
      private: boolean;
      type: string;
      scripts: Record<string, string>;
      dependencies: Record<string, string>;
      devDependencies: Record<string, string>;
    };
    assert.equal(pkg.private, true);
    assert.equal(pkg.type, "module");
    assert.equal(pkg.scripts.dev, "node --env-file-if-exists=.env --import tsx --watch src/server.ts");
    assert.equal(pkg.scripts.build, "tsc -p tsconfig.json");
    assert.equal(pkg.scripts.start, "node --env-file-if-exists=.env dist/src/server.js");
    assert.equal(pkg.scripts.test, "node --test dist/test/*.test.js");
    assert.equal(pkg.dependencies["@nabasolution/core"], "workspace:*");
    assert.equal(pkg.dependencies["@nabasolution/payment-bkash"], "workspace:*");
    assert.equal(pkg.devDependencies["typescript"], "^5.9.2");
    assert.equal(pkg.devDependencies["@types/node"], "^22.15.0");
    assert.equal(pkg.devDependencies["tsx"], "^4.19.0");

    const server = read(join(dir, "src", "server.ts"));
    assert.match(server, /import \{ createInventoryModule \} from "@nabasolution\/inventory";/);
    assert.match(server, /import \{ createPaymentModule \} from "@nabasolution\/payment";/);
    assert.match(server, /import \{ createAccountingModule \} from "@nabasolution\/accounting";/);
    assert.match(server, /import \{ createCommerceModule \} from "@nabasolution\/commerce";/);
    assert.match(server, /import \{ countryDefinition \} from "@nabasolution\/country-bd";/);
    assert.match(server, /import \{ bkashProvider \} from "@nabasolution\/payment-bkash";/);
    assert.match(server, /import \{ pathaoProvider \} from "@nabasolution\/shipping-pathao";/);
    assert.match(server, /createInventoryModule\(\{ seed: seedStock \}\)/);
    assert.match(server, /createPaymentModule\(\{ providers: \[bkashProvider\] \}\)/);
    assert.match(server, /createCommerceModule\(\{ country: countryDefinition, seedProducts, shippingProviders: \[pathaoProvider\] \}\)/);
    assert.match(server, /modules: \[inventory, payments, accounting, commerce\]/);
    assert.match(server, /import \{ pathToFileURL \} from "node:url";/);
    assert.match(server, /pathToFileURL\(process\.argv\[1\]\)/);
    assert.match(server, /export const app = createApp/);
    assert.doesNotMatch(server, /stripeProvider/);
    assert.doesNotMatch(server, /nagadProvider/);

    const inventoryIndex = server.indexOf("const inventory = createInventoryModule");
    const paymentIndex = server.indexOf("const payments = createPaymentModule");
    const accountingIndex = server.indexOf("const accounting = createAccountingModule");
    const commerceIndex = server.indexOf("const commerce = createCommerceModule");
    assert.ok(inventoryIndex < paymentIndex);
    assert.ok(paymentIndex < accountingIndex);
    assert.ok(accountingIndex < commerceIndex);

    const seed = read(join(dir, "src", "seed.ts"));
    assert.match(seed, /prod_tshirt/);
    assert.match(seed, /prod_hoodie/);
    assert.match(seed, /prod_cap/);
    assert.match(seed, /NX-TSHIRT/);
    assert.match(seed, /NX-HOODIE/);
    assert.match(seed, /NX-CAP/);
    assert.match(seed, /amount: 129900/);
    assert.match(seed, /currency: "BDT"/);
    assert.match(seed, /quantity: 25/);
    assert.match(seed, /quantity: 15/);
    assert.match(seed, /quantity: 40/);

    const config = read(join(dir, "naba.config.ts"));
    assert.match(config, /import \{ defineConfig \} from "@nabasolution\/core";/);
    assert.match(config, /name: "demo-store"/);
    assert.match(config, /primary: "BD"/);
    assert.match(config, /payments: \["bkash"\]/);
    assert.match(config, /shipping: \["pathao"\]/);
    assert.match(config, /port: 3000/);

    const smoke = read(join(dir, "test", "app.test.ts"));
    assert.match(smoke, /app\.handle\(new Request/);
    assert.match(smoke, /\/api\/health/);
    assert.match(smoke, /\/api\/catalog/);
    assert.match(smoke, /after\(async \(\) => \{/);

    const metadata = JSON.parse(read(join(dir, ".naba", "project.json"))) as {
      app: string;
      country: string;
      preset: string;
      modules: string[];
      providers: { payments: string[]; shipping: string[] };
      providerPackages: Record<string, { package: string; exportName: string }>;
    };
    assert.equal(metadata.app, "demo-store");
    assert.equal(metadata.country, "BD");
    assert.equal(metadata.preset, "ecommerce");
    assert.ok(metadata.modules.includes("@nabasolution/commerce"));
    assert.deepEqual(metadata.providers.payments, ["bkash"]);
    assert.deepEqual(metadata.providers.shipping, ["pathao"]);
    assert.equal(metadata.providerPackages.bkash?.exportName, "bkashProvider");

    assert.match(read(join(dir, "README.md")), /# demo-store/);
    assert.match(read(join(dir, "README.md")), /Bangladesh/);
    assert.match(read(join(dir, "tsconfig.json")), /"outDir": "dist"/);
    assert.match(read(join(dir, ".env.example")), /NABA_AUTH_SECRET/);
    assert.doesNotMatch(read(join(dir, ".env.example")), /sk-|secret-key/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("generate US project includes only US providers", () => {  const dir = makeTemp("naba-gen-us-");
  try {
    const registry = fixtureRegistry();
    const plan = usPlan(registry);
    generateProject({
      targetDir: dir,
      app: "demo-us",
      plan,
      registry,
      local: false,
      templatesRoot,
    });

    const server = read(join(dir, "src", "server.ts"));
    assert.match(server, /import \{ stripeProvider \} from "@nabasolution\/payment-stripe";/);
    assert.match(server, /import \{ paypalProvider \} from "@nabasolution\/payment-paypal";/);
    assert.match(server, /import \{ uspsProvider \} from "@nabasolution\/shipping-usps";/);
    assert.match(server, /import \{ upsProvider \} from "@nabasolution\/shipping-ups";/);
    assert.doesNotMatch(server, /bkash/i);
    assert.doesNotMatch(server, /nagad/i);
    assert.doesNotMatch(server, /pathao/i);
    assert.doesNotMatch(server, /steadfast/i);

    const seed = read(join(dir, "src", "seed.ts"));
    assert.match(seed, /currency: "USD"/);
    assert.match(seed, /amount: 2999/);
    assert.match(seed, /amount: 4999/);
    assert.match(seed, /amount: 1999/);

    const pkg = JSON.parse(read(join(dir, "package.json"))) as { dependencies: Record<string, string> };
    assert.equal(pkg.dependencies["@nabasolution/core"], `^${VERSION}`);

    const config = read(join(dir, "naba.config.ts"));
    assert.match(config, /payments: \["stripe","paypal"\]/);
    assert.match(config, /shipping: \["usps","ups"\]/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("generation refuses a non-empty directory unless forced", () => {
  const dir = makeTemp("naba-gen-guard-");
  try {
    writeFileSync(join(dir, "keep.txt"), "hello", "utf8");
    const registry = fixtureRegistry();
    assert.throws(
      () =>
        generateProject({
          targetDir: dir,
          app: "guarded",
          plan: bdPlan(registry),
          registry,
          local: true,
          templatesRoot,
        }),
      /not empty/
    );
    const result = generateProject({
      targetDir: dir,
      app: "guarded",
      plan: bdPlan(registry),
      registry,
      local: true,
      force: true,
      templatesRoot,
    });
    assert.ok(result.files.includes("package.json"));
    assert.equal(read(join(dir, "keep.txt")), "hello");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("add/remove mutations update modules, providers and regenerated config", () => {
  const registry = fixtureRegistry();
  const basePlan = bdPlan(registry);
  const meta = metadataFromPlan(basePlan, registry, { app: "demo", removed: [] });
  const preset = registry.getPreset("ecommerce");
  assert.ok(preset);

  // Add auth.
  const added = mutateProject("add", ["@nabasolution/auth"], meta, registry, preset);
  assert.ok(added.request.modules?.includes("@nabasolution/auth"));
  assert.deepEqual(added.addedPackages, ["@nabasolution/auth"]);

  const authPackage = {
    name: "@nabasolution/auth",
    version: "0.1.0",
    reason: "requested",
    kind: "required" as const,
  };
  const planWithAuth = { ...basePlan, required: [...basePlan.required, authPackage] };
  const metaWithAuth = metadataFromPlan(planWithAuth, registry, { app: "demo", removed: [] });
  const ctxWithAuth: RenderContext = {
    app: metaWithAuth.app,
    plan: planWithAuth,
    registry,
    providers: selectedProviders(planWithAuth, registry),
  };
  const configWithAuth = renderNabaConfig(ctxWithAuth);
  assert.match(configWithAuth, /@nabasolution\/auth/);

  // Remove accounting: allowed, stored in removed[], filtered from config.
  const removed = mutateProject("remove", ["@nabasolution/accounting"], metaWithAuth, registry, preset);
  assert.deepEqual(removed.removedPackages, ["@nabasolution/accounting"]);
  assert.ok(removed.removed.includes("@nabasolution/accounting"));
  assert.ok(removed.warnings.some((warning) => warning.includes("preset")));

  const effective = applyRemovals(planWithAuth, removed.removed);
  assert.ok(!effective.required.some((pkg) => pkg.name === "@nabasolution/accounting"));
  const ctxRemoved: RenderContext = {
    app: metaWithAuth.app,
    plan: effective,
    registry,
    providers: selectedProviders(effective, registry),
  };
  const configRemoved = renderNabaConfig(ctxRemoved);
  assert.doesNotMatch(configRemoved, /@nabasolution\/accounting/);
  assert.match(configRemoved, /@nabasolution\/auth/);

  // Core/runtime cannot be removed.
  assert.throws(() => mutateProject("remove", ["@nabasolution/core"], meta, registry, preset), /required/);

  // Planned/unknown packages are refused on add.
  assert.throws(() => mutateProject("add", ["@nabasolution/payroll"], meta, registry, preset), /not implemented|not in the registry/);
  assert.throws(() => mutateProject("add", ["@nabasolution/does-not-exist"], meta, registry, preset), /not in the registry/);
});

test("US provider map never leaks into BD metadata", () => {
  const registry = fixtureRegistry();
  const providers = selectedProviders(bdPlan(registry), registry);
  const map = providerMap(providers);
  assert.deepEqual(map.payments, ["bkash"]);
  assert.ok(!map.payments.includes("stripe"));
});

test("adding and removing a provider package updates provider ids", () => {  const registry = fixtureRegistry();
  const meta = metadataFromPlan(bdPlan(registry), registry, { app: "demo", removed: [] });
  const preset = registry.getPreset("ecommerce");
  assert.ok(preset);

  const added = mutateProject("add", ["@nabasolution/email-resend"], meta, registry, preset);
  assert.deepEqual(added.addedProviders, ["resend"]);
  assert.ok(added.request.email?.includes("resend"));

  // Simulate the project after `add`: the provider package is now required.
  const withEmail = {
    ...bdPlan(registry),
    required: [
      ...bdPlan(registry).required,
      { name: "@nabasolution/email-resend", version: "0.1.0", reason: "requested", kind: "required" as const },
    ],
  };
  const metaWithEmail = metadataFromPlan(withEmail, registry, { app: "demo", removed: [] });
  assert.ok(metaWithEmail.modules.includes("@nabasolution/email-resend"));

  const removed = mutateProject("remove", ["@nabasolution/email-resend"], metaWithEmail, registry, preset);
  assert.deepEqual(removed.removedProviders, ["resend"]);
  assert.ok(!(removed.request.email ?? []).includes("resend"));
  assert.ok(!(removed.request.modules ?? []).includes("@nabasolution/email-resend"));
  assert.ok(removed.removed.includes("@nabasolution/email-resend"));
});

test("generate wires the postgres store and tax engine when the plan includes them", () => {
  const dir = makeTemp("naba-gen-pg-");
  try {
    const registry = fixtureRegistry();
    const plan = withPersistence(bdPlan(registry), registry);
    const result = generateProject({
      targetDir: dir,
      app: "demo-pg",
      plan,
      registry,
      local: true,
      templatesRoot,
    });
    assert.deepEqual(result.warnings, []);

    const server = read(join(dir, "src", "server.ts"));
    assert.match(server, /import \{ createPostgresRuntime \} from "@nabasolution\/database-postgres";/);
    assert.match(server, /import \{ createTaxEngine \} from "@nabasolution\/tax";/);
    assert.match(server, /const runtime = config\.database\?\.provider === "postgresql"/);
    assert.match(server, /dataDir: process\.env\.NABA_DATA_DIR \?\? "\.naba\/data"/);
    assert.match(server, /connectionString: process\.env\.DATABASE_URL \|\| undefined/);
    assert.match(server, /rateLimit: \{/);
    assert.match(server, /max: Number\(process\.env\.NABA_RATE_LIMIT_MAX \?\? 600\)/);
    assert.match(server, /singleWriter: process\.env\.NABA_ALLOW_MULTI_WRITER !== "1"/);
    assert.match(server, /const store = runtime\?\.store;/);
    assert.match(server, /const taxEngine = createTaxEngine\(\{ country: countryDefinition \}\);/);
    assert.match(server, /createInventoryModule\(\{ seed: seedStock, store \}\)/);
    assert.match(server, /createPaymentModule\(\{ providers: \[bkashProvider\], store \}\)/);
    assert.match(server, /createAccountingModule\(\{ currency: "BDT", store \}\)/);
    assert.match(
      server,
      /createCommerceModule\(\{ country: countryDefinition, seedProducts, shippingProviders: \[pathaoProvider\], store, taxEngine \}\)/
    );
    assert.match(server, /rateLimiter: runtime\?\.rateLimiter/);
    assert.match(server, /auditSink: runtime\?\.auditSink/);
    assert.match(server, /await app\.close\(\);\n  \} finally \{\n    await runtime\?\.close\(\);/);

    const pkg = JSON.parse(read(join(dir, "package.json"))) as { dependencies: Record<string, string> };
    assert.equal(pkg.dependencies["@nabasolution/database-postgres"], "workspace:*");
    assert.equal(pkg.dependencies["@nabasolution/tax"], "workspace:*");

    const env = read(join(dir, ".env.example"));
    assert.match(env, /NABA_DATA_DIR=\.naba\/data/);
    assert.match(env, /DATABASE_URL=/);
    assert.match(env, /NABA_ALLOW_MULTI_WRITER=0/);
    assert.match(env, /NABA_OIDC_ISSUER=/);
    assert.match(env, /NABA_OIDC_TENANT_CLAIM=tenant_id/);

    const config = read(join(dir, "naba.config.ts"));
    assert.match(config, /database: \{ provider: "postgresql" \}/);

    const readme = read(join(dir, "README.md"));
    assert.match(readme, /## Persistence/);
    assert.match(readme, /DATABASE_URL/);
    assert.match(readme, /NABA_ALLOW_MULTI_WRITER/);
    assert.match(readme, /## Providers: sandbox vs live/);
    assert.match(readme, /## Auth/);

    // The plan requests postgresql without the adapter: warn and stay in memory.
    const noStoreDir = makeTemp("naba-gen-pg-missing-");
    try {
      const noStorePlan = { ...bdPlan(registry), database: "postgresql" as const };
      const fallback = generateProject({
        targetDir: noStoreDir,
        app: "demo-pg-missing",
        plan: noStorePlan,
        registry,
        local: true,
        templatesRoot,
      });
      assert.ok(fallback.warnings.some((warning) => warning.includes("@nabasolution/database-postgres")));
      assert.doesNotMatch(read(join(noStoreDir, "src", "server.ts")), /createPostgresRuntime/);
    } finally {
      rmSync(noStoreDir, { recursive: true, force: true });
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("generate uses OIDC guards when auth-oidc is installed", () => {
  const dir = makeTemp("naba-gen-oidc-");
  try {
    const registry = fixtureRegistry();
    const base = withPersistence(bdPlan(registry), registry);
    const plan = {
      ...base,
      required: [
        ...base.required,
        { name: "@nabasolution/auth", version: "0.1.0", reason: "auth", kind: "required" as const },
        { name: "@nabasolution/auth-oidc", version: "0.1.0", reason: "oidc", kind: "required" as const },
      ],
    };
    generateProject({
      targetDir: dir,
      app: "demo-oidc",
      plan,
      registry,
      local: true,
      templatesRoot,
    });
    const server = read(join(dir, "src", "server.ts"));
    assert.match(server, /import \{ createOidcAuthorize, createOidcVerifier \} from "@nabasolution\/auth-oidc";/);
    assert.match(server, /process\.env\.NABA_OIDC_ISSUER/);
    assert.match(server, /process\.env\.NABA_OIDC_AUDIENCE/);
    assert.match(server, /process\.env\.NABA_OIDC_JWKS_URI/);
    assert.match(server, /createOidcAuthorize\(oidcVerifier, \{ permission: "accounting\.read" \}\)/);
    assert.match(server, /if \(oidcGuards\)/);
    // HMAC token endpoint/guards remain as the fallback path.
    assert.match(server, /createAuthGuard\(auth\.service/);
    assert.match(server, /createAuthModule\(\)/);

    const readme = read(join(dir, "README.md"));
    assert.match(readme, /## Auth and OIDC/);
    assert.match(readme, /createOidcAuthorize/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
