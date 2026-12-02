import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, openSync, readFileSync, closeSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  ADMIN_AUTH_SECRET,
  ADMIN_ISSUER_KEY,
  API,
  E2E_DIR,
  REPO_ROOT,
  RUN_DIR,
  SERVER_LOGS_DIR,
  STATE_FILE,
  WEB,
} from "./env";

interface StartedProcess {
  name: string;
  pid: number;
}

const started: StartedProcess[] = [];

function recordState(): void {
  mkdirSync(join(E2E_DIR, ".tmp"), { recursive: true });
  writeFileSync(
    STATE_FILE,
    JSON.stringify({ pids: started.map(({ pid }) => pid) }, null, 2),
  );
}

function run(command: string, args: string[], cwd: string, label: string): void {
  const result = spawnSync(command, args, {
    cwd,
    encoding: "utf8",
    env: { ...process.env },
  });
  if (result.status !== 0) {
    throw new Error(
      `${label} failed (exit ${result.status ?? "signal"}).\n` +
        `stdout:\n${result.stdout ?? ""}\nstderr:\n${result.stderr ?? ""}`,
    );
  }
}

function tail(path: string, maxChars = 4000): string {
  try {
    const text = readFileSync(path, "utf8");
    return text.slice(-maxChars);
  } catch {
    return "(no log)";
  }
}

function startProcess(
  name: string,
  command: string,
  args: string[],
  options: { cwd: string; env?: Record<string, string> },
): void {
  mkdirSync(SERVER_LOGS_DIR, { recursive: true });
  const logPath = join(SERVER_LOGS_DIR, `${name}.log`);
  const fd = openSync(logPath, "a");
  let child;
  try {
    child = spawn(command, args, {
      cwd: options.cwd,
      env: { ...process.env, ...options.env },
      detached: true,
      stdio: ["ignore", fd, fd],
    });
  } finally {
    closeSync(fd);
  }

  if (child.pid === undefined) {
    throw new Error(`Could not start ${name}: ${command} ${args.join(" ")}`);
  }

  child.on("error", (error) => {
    console.error(`[e2e] ${name} failed: ${error.message}`);
  });

  started.push({ name, pid: child.pid });
  recordState();
  console.log(`[e2e] started ${name} (pid ${child.pid}) → ${logPath}`);
}

async function waitFor(url: string, label: string, timeoutMs = 60_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  let lastError = "";
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url);
      if (response.ok) return;
      lastError = `HTTP ${response.status}`;
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(
    `Timed out waiting for ${label} at ${url} (${lastError}).\n` +
      started
        .map(
          ({ name }) =>
            `--- ${name} ---\n${tail(join(SERVER_LOGS_DIR, `${name}.log`))}`,
        )
        .join("\n"),
  );
}

function stopStarted(): void {
  for (const { pid } of started.reverse()) {
    try {
      process.kill(-pid, "SIGTERM");
    } catch {
      try {
        process.kill(pid, "SIGTERM");
      } catch {
        // Already gone.
      }
    }
  }
}

export default async function globalSetup(): Promise<void> {
  rmSync(RUN_DIR, { recursive: true, force: true });
  rmSync(join(E2E_DIR, ".tmp", "state.json"), { force: true });
  mkdirSync(RUN_DIR, { recursive: true });
  mkdirSync(SERVER_LOGS_DIR, { recursive: true });

  const demoDir = join(REPO_ROOT, "examples", "demo-store");
  const usDir = join(REPO_ROOT, "examples", "us-store");
  const demoWeb = join(demoDir, "apps", "web");
  const usWeb = join(usDir, "apps", "web");

  // The API servers are started from compiled output. `demo-store...` /
  // `us-store...` include the workspace packages they depend on, so this also
  // works from a clean checkout where no `dist/` exists yet.
  console.log("[e2e] building example APIs and their workspace dependencies");
  run(
    "pnpm",
    [
      "--filter",
      "demo-store...",
      "--filter",
      "us-store...",
      "build",
    ],
    REPO_ROOT,
    "example API build",
  );

  // The storefronts are npm-based (not pnpm workspace members), so install
  // their dependencies on demand. CI starts from a clean checkout.
  for (const [label, webDir] of [
    ["demo-store", demoWeb],
    ["us-store", usWeb],
  ] as const) {
    if (!existsSync(join(webDir, "node_modules", ".bin", "vite"))) {
      console.log(`[e2e] installing ${label} storefront dependencies`);
      run("npm", ["ci", "--no-audit", "--no-fund"], webDir, `${label} npm ci`);
    }
  }

  try {
    const bdData = join(RUN_DIR, "data-bd");
    const usData = join(RUN_DIR, "data-us");
    const adminData = join(RUN_DIR, "data-admin");

    startProcess("api-bd", process.execPath, ["dist/src/server.js"], {
      cwd: demoDir,
      env: {
        PORT: "3123",
        NABA_ENV: "test",
        NABA_DATA_DIR: bdData,
        NABA_AUDIT_LOG: join(RUN_DIR, "audit-bd.jsonl"),
        NABA_AUTH_SECRET: "naba-e2e-auth-secret-".padEnd(40, "b"),
      },
    });

    startProcess("api-us", process.execPath, ["dist/src/server.js"], {
      cwd: usDir,
      env: {
        PORT: "3124",
        NABA_ENV: "test",
        NABA_DATA_DIR: usData,
        NABA_AUDIT_LOG: join(RUN_DIR, "audit-us.jsonl"),
        NABA_AUTH_SECRET: "naba-e2e-auth-secret-".padEnd(40, "u"),
      },
    });

    startProcess("api-admin", process.execPath, ["dist/src/server.js"], {
      cwd: demoDir,
      env: {
        PORT: "3125",
        NABA_ENV: "test",
        NABA_DATA_DIR: adminData,
        NABA_AUDIT_LOG: join(RUN_DIR, "audit-admin.jsonl"),
        NABA_AUTH_SECRET: ADMIN_AUTH_SECRET,
        NABA_AUTH_ISSUER_KEY: ADMIN_ISSUER_KEY,
        NABA_REQUIRE_ADMIN_AUTH: "1",
      },
    });

    // Storefront dev servers. VITE_API_BASE is read by Vite at startup; the
    // values are absolute so no proxy or persisted .env file is required.
    startProcess(
      "vite-bd",
      join(demoWeb, "node_modules", ".bin", "vite"),
      ["--host", "127.0.0.1", "--port", "5173", "--strictPort"],
      { cwd: demoWeb, env: { VITE_API_BASE: API.bd } },
    );

    startProcess(
      "vite-us",
      join(usWeb, "node_modules", ".bin", "vite"),
      ["--host", "127.0.0.1", "--port", "5174", "--strictPort"],
      { cwd: usWeb, env: { VITE_API_BASE: API.us } },
    );

    await Promise.all([
      waitFor(`${API.bd}/api/health`, "BD API"),
      waitFor(`${API.us}/api/health`, "US API"),
      waitFor(`${API.admin}/api/health`, "admin API"),
      waitFor(`${WEB.bd}/`, "BD Vite storefront"),
      waitFor(`${WEB.us}/`, "US Vite storefront"),
    ]);
    console.log("[e2e] all servers are ready");
  } catch (error) {
    stopStarted();
    recordState();
    throw error;
  }
}
