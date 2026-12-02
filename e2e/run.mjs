#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";

/**
 * Thin `playwright test` wrapper used by the package scripts.
 *
 * Why: `test` must stay Chromium-only by default, but Playwright unions repeated
 * `--project` flags. Baking `--project=chromium` into the script means
 * `pnpm test -- --project=firefox` would run Chromium *and* Firefox (and a CI
 * matrix could report "Firefox green" without ever starting Firefox).
 *
 * So the default lives here instead: append `--project=chromium` only when the
 * caller did not ask for a project. Every other argument is forwarded untouched.
 */
const require = createRequire(import.meta.url);
const cli = require.resolve("@playwright/test/cli");

// `pnpm <script> -- --project=…` leaves the separator in argv (pnpm 10), and a
// literal `--` makes Playwright treat every later flag as a positional filter.
// Strip it so the documented command forms behave the same.
const args = process.argv.slice(2).filter((arg) => arg !== "--");
const asksForProject = args.some(
  (arg) => arg === "--project" || arg.startsWith("--project="),
);

const forwarded = asksForProject ? args : ["--project=chromium", ...args];

const result = spawnSync(process.execPath, [cli, "test", ...forwarded], {
  stdio: "inherit",
  env: process.env,
});

if (result.error) {
  console.error(`[e2e] could not start Playwright: ${result.error.message}`);
  process.exit(1);
}

process.exit(result.status ?? 1);
