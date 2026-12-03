/**
 * End-to-end CLI tests.
 *
 * These need the real @nabasolution/core registry + resolver. While core is still a
 * stub they are skipped with a clear reason instead of failing the whole suite;
 * rerun once core lands (`pnpm --filter @nabasolution/core build`).
 */

import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { VERSION } from "../src/index.js";

const cliPath = join(dirname(fileURLToPath(import.meta.url)), "..", "src", "index.js");
const tempRoot = "/tmp/opencode";

interface Probe {
  ready: boolean;
  reason: string;
}

async function probeCore(): Promise<Probe> {
  try {
    const core = await import("@nabasolution/core");
    const registry = core.getRegistry();
    if (!registry || !registry.data) return { ready: false, reason: "getRegistry returned no data" };
    const plan = core.resolveInstallPlan({ country: "BD", preset: "ecommerce" }, registry);
    if (!Array.isArray(plan.required) || plan.required.length === 0) {
      return { ready: false, reason: "resolver returned an empty plan" };
    }
    if (!plan.country || plan.country.code !== "BD") {
      return { ready: false, reason: "resolver did not resolve the BD country pack" };
    }
    return { ready: true, reason: "ok" };
  } catch (error) {
    return { ready: false, reason: error instanceof Error ? error.message : String(error) };
  }
}

const probe = await probeCore();
const skipReason = probe.ready ? undefined : `core registry/resolver not ready: ${probe.reason}`;

interface RunResult {
  status: number;
  stdout: string;
  stderr: string;
}

function runCli(args: string[], cwd: string): RunResult {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    NO_COLOR: "1",
    NABA_AI_API_KEY: "",
    NABA_AI_BASE_URL: "",
    NABA_AUTH_SECRET: "",
  };
  const result = spawnSync(process.execPath, [cliPath, ...args], {
    cwd,
    encoding: "utf8",
    env,
    timeout: 60_000,
  });
  return {
    status: result.status ?? 1,
    stdout: result.stdout ?? "",
    stderr: result.stderr ?? "",
  };
}

function makeTemp(prefix: string): string {
  mkdirSync(tempRoot, { recursive: true });
  return mkdtempSync(join(tempRoot, prefix));
}

function parseJson<T>(text: string): T {
  return JSON.parse(text) as T;
}

test("naba --version and --help work without a registry", () => {
  const dir = makeTemp("naba-cli-help-");
  try {
    const version = runCli(["--version"], dir);
    assert.equal(version.status, 0);
    assert.match(version.stdout.trim(), new RegExp(`^${VERSION.replace(/\./g, "\\.")}$`));
    const help = runCli(["--help"], dir);
    assert.equal(help.status, 0);
    assert.match(help.stdout, /naba create/);
    assert.match(help.stdout, /naba business/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("create --dry-run --json shows the BD plan and writes nothing", { skip: skipReason }, () => {
  const dir = makeTemp("naba-cli-bd-dry-");
  try {
    const target = join(dir, "app");
    const result = runCli(
      ["create", target, "--country", "BD", "--preset", "ecommerce", "--dry-run", "--yes", "--json"],
      dir
    );
    assert.equal(result.status, 0, result.stderr);
    const payload = parseJson<{
      ok: boolean;
      plan: { country: string; currency: string; required: string[] };
      providers: { payments: string[]; shipping: string[] };
    }>(result.stdout);
    assert.equal(payload.ok, true);
    assert.equal(payload.plan.country, "BD");
    assert.equal(payload.plan.currency, "BDT");
    assert.ok(payload.providers.payments.includes("bkash"));
    assert.ok(payload.plan.required.includes("@nabasolution/commerce"));
    assert.equal(existsSync(target), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("create --dry-run --json shows the US plan with no BD providers", { skip: skipReason }, () => {
  const dir = makeTemp("naba-cli-us-dry-");
  try {
    const result = runCli(
      ["create", "app-us", "--country", "US", "--preset", "ecommerce", "--dry-run", "--yes", "--json"],
      dir
    );
    assert.equal(result.status, 0, result.stderr);
    const payload = parseJson<{
      ok: boolean;
      plan: { country: string; currency: string; required: string[] };
      providers: { payments: string[]; shipping: string[] };
    }>(result.stdout);
    assert.equal(payload.plan.country, "US");
    assert.equal(payload.plan.currency, "USD");
    assert.ok(payload.providers.payments.includes("stripe"));
    assert.ok(payload.providers.shipping.length > 0);
    assert.ok(!payload.providers.payments.includes("bkash"));
    assert.ok(!JSON.stringify(payload).includes("bkash"));
    assert.ok(!JSON.stringify(payload).includes("pathao"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("create generates a project, add/remove update config and metadata", { skip: skipReason }, () => {
  const dir = makeTemp("naba-cli-gen-");
  const target = join(dir, "demo-store");
  try {
    const create = runCli(
      ["create", target, "--country", "BD", "--preset", "ecommerce", "--yes", "--local", "--skip-install", "--json"],
      dir
    );
    assert.equal(create.status, 0, create.stderr);
    const created = parseJson<{
      ok: boolean;
      files: string[];
      webIncluded: boolean;
      warnings: string[];
      plan: { database: string; required: string[] };
    }>(create.stdout);
    assert.equal(created.ok, true);
    assert.ok(created.files.includes("src/server.ts"));
    assert.ok(created.files.includes(".naba/project.json"));
    assert.equal(created.plan.database, "postgresql");

    const server = readFileSync(join(target, "src", "server.ts"), "utf8");
    assert.match(server, /@nabasolution\/country-bd/);
    assert.match(server, /bkashProvider/);
    assert.doesNotMatch(server, /stripeProvider/);
    assert.match(readFileSync(join(target, ".env.example"), "utf8"), /NABA_DATA_DIR=\.naba\/data/);
    assert.match(readFileSync(join(target, ".env.example"), "utf8"), /DATABASE_URL=/);

    const pkg = parseJson<{ dependencies: Record<string, string> }>(
      readFileSync(join(target, "package.json"), "utf8")
    );
    assert.equal(pkg.dependencies["@nabasolution/core"], "workspace:*");

    const hasPostgresPackage = created.plan.required.includes("@nabasolution/database-postgres");
    if (hasPostgresPackage) {
      assert.match(server, /import \{ createPostgresRuntime \} from "@nabasolution\/database-postgres";/);
      assert.match(server, /import \{ createTaxEngine \} from "@nabasolution\/tax";/);
      assert.match(server, /const runtime = config\.database\?\.provider === "postgresql"/);
      assert.match(server, /rateLimiter: runtime\?\.rateLimiter/);
      assert.match(server, /auditSink: runtime\?\.auditSink/);
      assert.match(server, /await app\.close\(\);/);
      assert.match(server, /await runtime\?\.close\(\);/);
      assert.equal(pkg.dependencies["@nabasolution/database-postgres"], "workspace:*");
    } else {
      // Workstream A may still be registering the package; the generator must stay honest.
      assert.doesNotMatch(server, /createPostgresRuntime/);
      assert.ok(
        created.warnings.some((warning) => warning.includes("@nabasolution/database-postgres")),
        `expected a persistence warning, got: ${created.warnings.join(" | ")}`
      );
    }
    if (created.plan.required.includes("@nabasolution/auth-oidc")) {
      assert.match(server, /import \{ createOidcAuthorize, createOidcVerifier \} from "@nabasolution\/auth-oidc";/);
      assert.match(server, /createOidcAuthorize\(oidcVerifier/);
      assert.equal(pkg.dependencies["@nabasolution/auth-oidc"], "workspace:*");
    }
    const envExample = readFileSync(join(target, ".env.example"), "utf8");
    assert.match(envExample, /NABA_OIDC_ISSUER=/);
    assert.match(envExample, /NABA_OIDC_TENANT_CLAIM=tenant_id/);
    assert.match(envExample, /NABA_ALLOW_MULTI_WRITER=0/);

    const inspect = runCli(["inspect", "--json"], target);
    assert.equal(inspect.status, 0, inspect.stderr);
    const report = parseJson<{ app: string; metadata: { country: string } }>(inspect.stdout);
    assert.equal(report.app, "demo-store");
    assert.equal(report.metadata.country, "BD");

    const add = runCli(["add", "@nabasolution/auth", "--yes", "--json"], target);
    assert.equal(add.status, 0, add.stderr);
    const configAfterAdd = readFileSync(join(target, "naba.config.ts"), "utf8");
    assert.match(configAfterAdd, /@nabasolution\/auth"/);

    const remove = runCli(["remove", "@nabasolution/auth", "--yes", "--json"], target);
    assert.equal(remove.status, 0, remove.stderr);
    const configAfterRemove = readFileSync(join(target, "naba.config.ts"), "utf8");
    assert.doesNotMatch(configAfterRemove, /@nabasolution\/auth"/);
    const metaAfterRemove = parseJson<{ modules: string[]; removed: string[] }>(
      readFileSync(join(target, ".naba", "project.json"), "utf8")
    );
    assert.ok(!metaAfterRemove.modules.includes("@nabasolution/auth"));
    assert.ok(metaAfterRemove.removed.includes("@nabasolution/auth"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("generate module, optimize, audit and integrations work inside a generated project", { skip: skipReason }, () => {
  const dir = makeTemp("naba-cli-v02-");
  const target = join(dir, "demo-v02");
  try {
    const create = runCli(
      ["create", target, "--country", "BD", "--preset", "ecommerce", "--yes", "--local", "--skip-install", "--json"],
      dir
    );
    assert.equal(create.status, 0, create.stderr);

    const optimizeBefore = runCli(["optimize", "--json"], target);
    assert.equal(optimizeBefore.status, 0, optimizeBefore.stderr);
    const routesBefore = (parseJson<{ routeCount: number }>(optimizeBefore.stdout)).routeCount;

    const scaffold = runCli(["generate", "module", "wishlist", "--yes", "--json"], target);
    assert.equal(scaffold.status, 0, scaffold.stderr);
    const scaffolded = parseJson<{ ok: boolean; files: string[]; factory: string }>(scaffold.stdout);
    assert.equal(scaffolded.ok, true);
    assert.deepEqual(scaffolded.files, ["src/modules/wishlist.ts", "test/wishlist.test.ts"]);
    assert.equal(scaffolded.factory, "createWishlistModule");
    assert.match(readFileSync(join(target, "src", "modules", "wishlist.ts"), "utf8"), /createWishlistModule/);

    const optimize = runCli(["optimize", "--json"], target);
    assert.equal(optimize.status, 0, optimize.stderr);
    const optimized = parseJson<{ routeCount: number; packageCount: number }>(optimize.stdout);
    assert.ok(optimized.packageCount > 0);
    assert.equal(optimized.routeCount, routesBefore + 3);

    const audit = runCli(["audit", "--json"], target);
    assert.equal(audit.status, 0, audit.stderr);
    const audited = parseJson<{ summary: Record<string, number>; findings: Array<{ id: string }> }>(audit.stdout);
    assert.ok(Array.isArray(audited.findings));
    assert.ok((audited.summary.high ?? 0) >= 1, "missing auth secret should be high severity");

    const integrations = runCli(["integrations", "status", "--json"], target);
    assert.equal(integrations.status, 0, integrations.stderr);
    const report = parseJson<{ providers: Array<{ id: string; mode: string }> }>(integrations.stdout);
    const bkash = report.providers.find((provider) => provider.id === "bkash");
    assert.equal(bkash?.mode, "sandbox");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
