import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { NabaRegistry } from "@nabasolution/core";
import { runAiGenerate } from "../src/commands/ai-generate.js";
import { runCli } from "../src/index.js";
import { createContext, type CommandContext } from "../src/context.js";
import { generateProject } from "../src/generate.js";
import { findTemplatesRoot } from "../src/fsutil.js";
import { bdPlan, fixtureRegistry } from "./fixtures.js";

const templatesRoot = findTemplatesRoot(process.cwd());
const tempRoot = "/tmp/opencode";

const AI_ENV: NodeJS.ProcessEnv = {
  NABA_AI_API_KEY: "sk-test-ai-secret-value",
  NABA_AI_BASE_URL: "https://ai.example.com/v1",
  NABA_AI_MODEL: "gpt-test",
};

function makeTemp(prefix: string): string {
  mkdirSync(tempRoot, { recursive: true });
  return mkdtempSync(join(tempRoot, prefix));
}

function makeProject(registry: NabaRegistry, prefix: string): string {
  const dir = makeTemp(prefix);
  generateProject({
    targetDir: dir,
    app: "demo-ai",
    plan: bdPlan(registry),
    registry,
    local: true,
    templatesRoot,
  });
  return dir;
}

function capture(): {
  output: { out(text?: string): void; err(text?: string): void };
  text(): string;
} {
  const out: string[] = [];
  return {
    output: {
      out(text = ""): void {
        out.push(text);
      },
      err(text = ""): void {
        out.push(text);
      },
    },
    text: () => out.join("\n"),
  };
}

function aiProposal(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    moduleName: "wishlist",
    capabilities: ["inventory.stock"],
    summary: "Customer wishlists",
    routes: [
      { method: "GET", path: "/api/wishlist", purpose: "List wishlists" },
      { method: "POST", path: "/api/wishlist", purpose: "Create a wishlist" },
    ],
    ...overrides,
  };
}

function mockAi(
  proposal: unknown,
  captureBody?: (body: Record<string, unknown>) => void
): typeof fetch {
  return async (_input, init) => {
    if (captureBody) captureBody(JSON.parse(String(init?.body)) as Record<string, unknown>);
    return new Response(
      JSON.stringify({ choices: [{ message: { content: JSON.stringify(proposal) } }] }),
      { status: 200, headers: { "content-type": "application/json" } }
    );
  };
}

function args(flags: Record<string, boolean>, request = "add a wishlist for customers") {
  return { positionals: ["generate", ...request.split(" ")], flags };
}

test("ai generate scaffolds a valid AI proposal only with --yes and keeps server.ts untouched", async () => {
  const registry = fixtureRegistry();
  const dir = makeProject(registry, "naba-ai-success-");
  try {
    const serverBefore = readFileSync(join(dir, "src", "server.ts"), "utf8");
    const out = capture();
    const ctx: CommandContext = createContext({
      registry,
      cwd: dir,
      env: AI_ENV,
      interactive: false,
      output: out.output,
    });

    let sent: Record<string, unknown> | undefined;
    const code = await runAiGenerate(args({ yes: true, json: true }), ctx, {
      fetchImpl: mockAi(aiProposal(), (body) => {
        sent = body;
      }),
      env: AI_ENV,
    });
    assert.equal(code, 0);

    const payload = JSON.parse(out.text()) as {
      ok: boolean;
      source: string;
      applied: boolean;
      moduleName: string;
      capabilities: string[];
      files: string[];
      warnings: string[];
    };
    assert.equal(payload.ok, true);
    assert.equal(payload.source, "ai");
    assert.equal(payload.applied, true);
    assert.equal(payload.moduleName, "wishlist");
    assert.deepEqual(payload.capabilities, ["inventory.stock"]);
    assert.deepEqual(payload.files, ["src/modules/wishlist.ts", "test/wishlist.test.ts"]);
    assert.deepEqual(payload.warnings, []);

    assert.ok(existsSync(join(dir, "src", "modules", "wishlist.ts")));
    assert.ok(existsSync(join(dir, "test", "wishlist.test.ts")));
    assert.match(
      readFileSync(join(dir, "src", "modules", "wishlist.ts"), "utf8"),
      /createWishlistModule/
    );
    assert.equal(readFileSync(join(dir, "src", "server.ts"), "utf8"), serverBefore);

    // Only prompt + registry vocabulary are sent; the schema is enforced.
    assert.ok(sent);
    const body = sent as Record<string, unknown>;
    const format = body.response_format as { type?: string; json_schema?: { strict?: boolean } };
    assert.equal(format.type, "json_schema");
    assert.equal(format.json_schema?.strict, true);
    const messages = body.messages as Array<{ role: string; content: string }>;
    assert.match(messages[0]?.content ?? "", /DOMAINS:/);
    assert.match(messages[0]?.content ?? "", /inventory\.stock/);
    assert.equal(messages[1]?.content, "add a wishlist for customers");
    assert.ok(!JSON.stringify(body).includes(AI_ENV.NABA_AI_API_KEY ?? "never"));
    assert.ok(!JSON.stringify(body).includes(dir));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("ai generate falls back on invalid AI JSON and never writes without --yes", async () => {
  const registry = fixtureRegistry();
  const dir = makeProject(registry, "naba-ai-invalid-");
  try {
    const out = capture();
    const ctx = createContext({ registry, cwd: dir, env: AI_ENV, interactive: false, output: out.output });
    const code = await runAiGenerate(args({ json: true }), ctx, {
      fetchImpl: async () =>
        new Response(
          JSON.stringify({ choices: [{ message: { content: "this is not json" } }] }),
          { status: 200, headers: { "content-type": "application/json" } }
        ),
      env: AI_ENV,
    });
    assert.equal(code, 0);
    const payload = JSON.parse(out.text()) as {
      source: string;
      applied: boolean;
      moduleName: string;
      warnings: string[];
    };
    assert.equal(payload.source, "heuristic");
    assert.equal(payload.applied, false);
    assert.ok(payload.warnings.some((warning) => warning.includes("not valid JSON")));
    assert.equal(existsSync(join(dir, "src", "modules", `${payload.moduleName}.ts`)), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("ai generate rejects planned capabilities and falls back to implemented ones", async () => {
  const registry = fixtureRegistry();
  const dir = makeProject(registry, "naba-ai-planned-");
  try {
    const out = capture();
    const ctx = createContext({ registry, cwd: dir, env: AI_ENV, interactive: false, output: out.output });
    const code = await runAiGenerate(args({ json: true }, "track subscriptions and billing"), ctx, {
      fetchImpl: mockAi(
        aiProposal({
          moduleName: "subscriptions",
          capabilities: ["billing.recurring"],
        })
      ),
      env: AI_ENV,
    });
    assert.equal(code, 0);
    const payload = JSON.parse(out.text()) as {
      source: string;
      applied: boolean;
      capabilities: string[];
      warnings: string[];
    };
    assert.equal(payload.source, "heuristic");
    assert.equal(payload.applied, false);
    assert.ok(payload.warnings.some((warning) => /planned/i.test(warning)));
    assert.ok(!payload.capabilities.includes("billing.recurring"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("ai generate previews on --dry-run and refuses an existing module without --force", async () => {
  const registry = fixtureRegistry();
  const dir = makeProject(registry, "naba-ai-dry-");
  try {
    const serverBefore = readFileSync(join(dir, "src", "server.ts"), "utf8");
    const out = capture();
    const ctx = createContext({ registry, cwd: dir, env: AI_ENV, interactive: false, output: out.output });
    const fetchImpl = mockAi(aiProposal());

    const dry = await runAiGenerate(args({ yes: true, "dry-run": true, json: true }), ctx, {
      fetchImpl,
      env: AI_ENV,
    });
    assert.equal(dry, 0);
    const payload = JSON.parse(out.text()) as { applied: boolean; files: string[] };
    assert.equal(payload.applied, false);
    assert.deepEqual(payload.files, ["src/modules/wishlist.ts", "test/wishlist.test.ts"]);
    assert.equal(existsSync(join(dir, "src", "modules", "wishlist.ts")), false);

    mkdirSync(join(dir, "src", "modules"), { recursive: true });
    writeFileSync(join(dir, "src", "modules", "wishlist.ts"), "// existing\n", "utf8");
    const refusalOut = capture();
    const refusalCtx = createContext({
      registry,
      cwd: dir,
      env: AI_ENV,
      interactive: false,
      output: refusalOut.output,
    });
    await assert.rejects(
      () => runAiGenerate(args({ yes: true, json: true }), refusalCtx, { fetchImpl, env: AI_ENV }),
      /already exists/
    );
    assert.equal(readFileSync(join(dir, "src", "server.ts"), "utf8"), serverBefore);

    const forced = await runAiGenerate(args({ yes: true, force: true, json: true }), refusalCtx, {
      fetchImpl,
      env: AI_ENV,
    });
    assert.equal(forced, 0);
    assert.doesNotMatch(readFileSync(join(dir, "src", "modules", "wishlist.ts"), "utf8"), /existing/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("ai generate works offline and never prints the AI key", async () => {
  const registry = fixtureRegistry();
  const dir = makeProject(registry, "naba-ai-fallback-");
  try {
    const out = capture();
    const ctx = createContext({ registry, cwd: dir, env: {}, interactive: false, output: out.output });
    const code = await runCli(["ai", "generate", "add a returns desk", "--json"], {
      registry,
      cwd: dir,
      env: {},
      interactive: false,
      output: out.output,
    });
    assert.equal(code, 0);
    const payload = JSON.parse(out.text()) as {
      source: string;
      applied: boolean;
      warnings: string[];
    };
    assert.equal(payload.source, "heuristic");
    assert.equal(payload.applied, false);
    assert.ok(payload.warnings.some((warning) => warning.includes("AI proposal unavailable")));

    const secretOut = capture();
    const secretCtx = createContext({
      registry,
      cwd: dir,
      env: AI_ENV,
      interactive: false,
      output: secretOut.output,
    });
    const failure = await runAiGenerate(args({ json: true }), secretCtx, {
      env: AI_ENV,
      fetchImpl: async () =>
        new Response(JSON.stringify({ error: AI_ENV.NABA_AI_API_KEY }), { status: 500 }),
    });
    assert.equal(failure, 0);
    assert.ok(!secretOut.text().includes(AI_ENV.NABA_AI_API_KEY ?? "never"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
