import { existsSync, readFileSync, rmSync } from "node:fs";
import { RUN_DIR, STATE_FILE } from "./env";

interface RunState {
  pids?: number[];
}

function readState(): RunState | null {
  if (!existsSync(STATE_FILE)) return null;
  try {
    return JSON.parse(readFileSync(STATE_FILE, "utf8")) as RunState;
  } catch {
    return null;
  }
}

function signal(pid: number, sig: NodeJS.Signals): void {
  try {
    // Detached children are their own process group, so this also stops the
    // Vite/node children that the npm wrapper would otherwise leave behind.
    process.kill(-pid, sig);
  } catch {
    try {
      process.kill(pid, sig);
    } catch {
      // Already exited.
    }
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export default async function globalTeardown(): Promise<void> {
  const state = readState();
  const pids = state?.pids ?? [];

  for (const pid of pids) signal(pid, "SIGTERM");
  await sleep(750);
  for (const pid of pids) signal(pid, "SIGKILL");

  // Per-run API data and audit logs are disposable. Server stdout/stderr stays
  // in test-results/server-logs so failed runs keep diagnostics.
  rmSync(RUN_DIR, { recursive: true, force: true });
  rmSync(STATE_FILE, { force: true });
}
