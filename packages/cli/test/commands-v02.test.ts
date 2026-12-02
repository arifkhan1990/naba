import test from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { runCli } from "../src/index.js";
import { generateProject } from "../src/generate.js";
import { findTemplatesRoot } from "../src/fsutil.js";
import { scaffoldModule, validateModuleName } from "../src/commands/generate-module.js";
import { buildOptimizeReport } from "../src/commands/optimize.js";
import { buildAuditReport } from "../src/commands/audit.js";
import { buildIntegrationsReport } from "../src/commands/integrations.js";
import { bdPlan, fixtureRegistry, withPersistence } from "./fixtures.js";
import { createContext } from "../src/context.js";
import type { NabaRegistry } from "@nabasolution/core";

const templatesRoot = findTemplatesRoot(process.cwd());
const tempRoot = "/tmp/opencode";

function makeTemp(prefix: string): string {
  mkdirSync(tempRoot, { recursive: true });
  return mkdtempSync(join(tempRoot, prefix));
}

function makeProject(registry: NabaRegistry, prefix: string, persist = false): string {
  const dir = makeTemp(prefix);
  const base = bdPlan(registry);
  const plan = persist ? withPersistence(base, registry) : base;
  generateProject({
    targetDir: dir,
    app: "demo-store",
    plan,
    registry,
    local: true,
    templatesRoot,
  });
  return dir;
}

function capture(): {
  output: { out(text?: string): void; err(text?: string): void };
  text(): string;
  errors(): string;
} {
  const out: string[] = [];
  const err: string[] = [];
  return {
    output: {
      out(text = ""): void {
        out.push(text);
      },
      err(text = ""): void {
        err.push(text);
      },
    },
    text: () => out.join("\n"),
    errors: () => err.join("\n"),
  };
}

test("scaffold creates module, test and metadata; refuses duplicates and traversal", () => {
  const registry = fixtureRegistry();
  const dir = makeProject(registry, "naba-v02-scaffold-");
  try {
    const result = scaffoldModule({
      projectDir: dir,
      name: "wishlist",
      registry,
      capabilities: ["inventory.stock"],
      templatesRoot,
    });
    assert.equal(result.factoryName, "createWishlistModule");
    assert.deepEqual(result.capabilities, ["inventory.stock"]);
    assert.equal(result.wired, false);

    const moduleSource = readFileSync(join(dir, "src", "modules", "wishlist.ts"), "utf8");
    assert.match(moduleSource, /export function createWishlistModule/);
    assert.match(moduleSource, /method: "GET"/);
    assert.match(moduleSource, /path: "\/api\/wishlist"/);
    assert.match(moduleSource, /method: "POST"/);
    assert.match(moduleSource, /createId\("wish"\)/);

    const testSource = readFileSync(join(dir, "test", "wishlist.test.ts"), "utf8");
    assert.match(testSource, /from "\.\.\/src\/modules\/wishlist\.js"/);
    assert.match(testSource, /POST \/api\/wishlist/);

    const metadata = JSON.parse(
      readFileSync(join(dir, ".naba", "project.json"), "utf8")
    ) as { scaffolded?: Array<{ name: string; file: string; capabilities: string[] }> };
    assert.equal(metadata.scaffolded?.[0]?.name, "wishlist");
    assert.equal(metadata.scaffolded?.[0]?.file, "src/modules/wishlist.ts");
    assert.deepEqual(metadata.scaffolded?.[0]?.capabilities, ["inventory.stock"]);

    // Existing source is never rewritten by the scaffold.
    const server = readFileSync(join(dir, "src", "server.ts"), "utf8");
    assert.doesNotMatch(server, /wishlist/);

    assert.throws(
      () => scaffoldModule({ projectDir: dir, name: "wishlist", registry, templatesRoot }),
      /already exists/
    );
    assert.throws(() => validateModuleName("../escape"), /path separator/);
    assert.throws(() => validateModuleName("Bad_Name"), /kebab-case/);
    assert.throws(() => validateModuleName("auth"), /reserved/);
    assert.throws(
      () =>
        scaffoldModule({
          projectDir: dir,
          name: "reviews",
          registry,
          capabilities: ["not.a.real.capability"],
          templatesRoot,
        }),
      /not a registry capability/
    );
    assert.throws(
      () =>
        scaffoldModule({
          projectDir: dir,
          name: "payroll-preview",
          registry,
          capabilities: ["hr.payroll"],
          templatesRoot,
        }),
      /planned package/
    );

    const dry = scaffoldModule({
      projectDir: dir,
      name: "gift-cards",
      registry,
      dryRun: true,
      templatesRoot,
    });
    assert.equal(dry.files.length, 2);
    assert.equal(existsSync(join(dir, "src", "modules", "gift-cards.ts")), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("naba generate module works through the CLI and reports refusals as JSON", async () => {
  const registry = fixtureRegistry();
  const dir = makeProject(registry, "naba-v02-scaffold-cli-");
  try {
    const first = capture();
    const created = await runCli(["generate", "module", "reviews", "--yes", "--json"], {
      registry,
      cwd: dir,
      output: first.output,
      interactive: false,
    });
    assert.equal(created, 0);
    const payload = JSON.parse(first.text()) as {
      ok: boolean;
      applied: boolean;
      files: string[];
      factory: string;
      wired: boolean;
    };
    assert.equal(payload.ok, true);
    assert.equal(payload.applied, true);
    assert.equal(payload.factory, "createReviewsModule");
    assert.deepEqual(payload.files, ["src/modules/reviews.ts", "test/reviews.test.ts"]);
    assert.equal(payload.wired, false);

    const second = capture();
    const refused = await runCli(["generate", "module", "reviews", "--yes", "--json"], {
      registry,
      cwd: dir,
      output: second.output,
      interactive: false,
    });
    assert.equal(refused, 1);
    const refusal = JSON.parse(second.text()) as { ok: boolean; code: string };
    assert.equal(refusal.ok, false);
    assert.equal(refusal.code, "MODULE_EXISTS");

    const dry = capture();
    const dryRun = await runCli(["generate", "module", "returns", "--dry-run", "--json"], {
      registry,
      cwd: dir,
      output: dry.output,
      interactive: false,
    });
    assert.equal(dryRun, 0);
    assert.equal(existsSync(join(dir, "src", "modules", "returns.ts")), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("optimize reports counts, routes and frontend size without writing", async () => {
  const registry = fixtureRegistry();
  const dir = makeProject(registry, "naba-v02-optimize-");
  try {
    const dist = join(dir, "apps", "web", "dist");
    mkdirSync(dist, { recursive: true });
    writeFileSync(join(dist, "index.js"), "x".repeat(2048), "utf8");

    const before = readFileSync(join(dir, "src", "server.ts"), "utf8");
    const report = buildOptimizeReport(dir);
    assert.equal(report.app, "demo-store");
    assert.equal(report.routeCount, 13);
    assert.equal(report.dependencyCount, bdPlan(registry).required.length);
    assert.equal(report.devDependencyCount, 3);
    assert.equal(report.packageCount, report.dependencyCount + 3);
    assert.equal(report.features.cache.present, false);
    assert.equal(report.features.queue.present, false);
    assert.equal(report.frontendDist?.bytes, 2048);
    assert.ok(report.recommendations.length > 0);
    assert.equal(readFileSync(join(dir, "src", "server.ts"), "utf8"), before);

    const cli = capture();
    const code = await runCli(["optimize", "--json"], {
      registry,
      cwd: dir,
      output: cli.output,
      interactive: false,
    });
    assert.equal(code, 0);
    const payload = JSON.parse(cli.text()) as { routeCount: number; app: string };
    assert.equal(payload.app, "demo-store");
    assert.equal(payload.routeCount, 13);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("audit flags weak auth secrets and stays read-only", async () => {
  const registry = fixtureRegistry();
  const dir = makeProject(registry, "naba-v02-audit-");
  try {
    writeFileSync(join(dir, ".env"), "NABA_AUTH_SECRET=dev-only-change-me\n", "utf8");
    const serverBefore = readFileSync(join(dir, "src", "server.ts"), "utf8");

    const weak = buildAuditReport(dir, {});
    assert.equal(weak.summary.high > 0, true);
    assert.ok(weak.findings.some((finding) => finding.id === "auth-secret" && finding.severity === "high"));
    assert.ok(weak.findings.some((finding) => finding.id === "rate-limit"));
    assert.ok(weak.findings.some((finding) => finding.id === "providers-sandbox"));
    assert.equal(weak.ok, false);

    const strong = buildAuditReport(dir, { NABA_AUTH_SECRET: "a".repeat(64) });
    assert.equal(strong.summary.high, 0);
    assert.equal(strong.ok, true);
    assert.ok(strong.findings.some((finding) => finding.id === "env-file" && finding.severity === "info"));

    appendFileSync(join(dir, "naba.config.ts"), '\nconst leaked = { secret: "abcdefgh12345678" };\n', "utf8");
    const leaked = buildAuditReport(dir, { NABA_AUTH_SECRET: "a".repeat(64) });
    assert.ok(leaked.findings.some((finding) => finding.id === "config-secrets" && finding.severity === "high"));
    assert.ok(!JSON.stringify(leaked).includes("abcdefgh12345678"));

    assert.equal(readFileSync(join(dir, "src", "server.ts"), "utf8"), serverBefore);

    const cli = capture();
    const code = await runCli(["audit", "--json"], {
      registry,
      cwd: dir,
      output: cli.output,
      interactive: false,
      env: { NABA_AUTH_SECRET: "b".repeat(64) },
    });
    assert.equal(code, 0);
    const payload = JSON.parse(cli.text()) as { summary: Record<string, number>; findings: unknown[] };
    assert.ok(Array.isArray(payload.findings));
    assert.ok(!cli.text().includes("b".repeat(64)));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("integrations status maps env keys to live/sandbox without printing values", async () => {
  const registry = fixtureRegistry();
  const dir = makeProject(registry, "naba-v02-integrations-");
  try {
    const env = {
      BKASH_APP_KEY: "app-key-value",
      BKASH_APP_SECRET: "super-secret-app",
      BKASH_USERNAME: "user",
      BKASH_PASSWORD: "super-secret-pass",
      BKASH_BASE_URL: "https://tokenized.example.com",
    };
    const ctx = createContext({ registry, cwd: dir, env, interactive: false });
    const catalog = buildIntegrationsReport(
      createContext({ registry, cwd: dir, env: {}, interactive: false }),
      undefined
    );
    assert.equal(catalog.providers.length, 14);
    assert.equal(catalog.providers.filter((provider) => provider.liveCapable).length, 14);
    const report = buildIntegrationsReport(ctx, dir);
    const bkash = report.providers.find((provider) => provider.id === "bkash");
    const pathao = report.providers.find((provider) => provider.id === "pathao");
    const bulksms = report.providers.find((provider) => provider.id === "bulksms");
    assert.equal(bkash?.mode, "live");
    assert.deepEqual(bkash?.missingEnv, []);
    assert.equal(pathao?.mode, "sandbox");
    assert.ok((pathao?.missingEnv ?? []).includes("PATHAO_CLIENT_ID"));
    assert.equal(bulksms?.mode, "sandbox");
    assert.equal(bulksms?.liveCapable, true);
    assert.equal(bkash?.liveCapable, true);
    assert.equal(report.live, 1);
    assert.equal(report.sandbox, 2);
    assert.ok(!JSON.stringify(report).includes("super-secret-app"));

    const cli = capture();
    const code = await runCli(["integrations", "status", "--json"], {
      registry,
      cwd: dir,
      output: cli.output,
      interactive: false,
      env: {
        BKASH_APP_KEY: "app-key-value",
        BKASH_APP_SECRET: "super-secret-app",
        BKASH_USERNAME: "user",
        BKASH_PASSWORD: "super-secret-pass",
        BKASH_BASE_URL: "https://tokenized.example.com",
      },
    });
    assert.equal(code, 0);
    const payload = JSON.parse(cli.text()) as { live: number; providers: Array<{ id: string; mode: string }> };
    assert.equal(payload.live, 1);
    assert.equal(payload.providers.find((entry) => entry.id === "bkash")?.mode, "live");
    assert.ok(!cli.text().includes("super-secret-app"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
