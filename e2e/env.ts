import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** Absolute path to `e2e/`. */
export const E2E_DIR = dirname(fileURLToPath(import.meta.url));
/** Repository root (the parent of `e2e/`). */
export const REPO_ROOT = resolve(E2E_DIR, "..");

/** Temporary per-run API data, audit logs, and state. Gitignored. */
export const RUN_DIR = join(E2E_DIR, ".tmp", "run");
/** Where the global setup records child process ids for teardown. */
export const STATE_FILE = join(E2E_DIR, ".tmp", "state.json");
/** Server stdout/stderr, kept with the Playwright report artifacts. */
export const SERVER_LOGS_DIR = join(E2E_DIR, "test-results", "server-logs");

export const API = {
  bd: "http://127.0.0.1:3123",
  us: "http://127.0.0.1:3124",
  admin: "http://127.0.0.1:3125",
} as const;

export const WEB = {
  bd: "http://127.0.0.1:5173",
  us: "http://127.0.0.1:5174",
} as const;

/**
 * The admin API requires a 64-character issuer key. This value is deterministic
 * so the setup and the tests agree; it is only used inside the isolated E2E run.
 */
export const ADMIN_ISSUER_KEY = "naba-e2e-issuer-".padEnd(64, "0");
/** Strong enough to satisfy the auth module's production/privileged check. */
export const ADMIN_AUTH_SECRET = "naba-e2e-admin-secret-".padEnd(48, "x");
