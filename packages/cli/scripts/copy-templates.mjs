#!/usr/bin/env node
/**
 * Copy the repo-level templates into the CLI package so `npx @nabasolution/cli` and
 * tarball installs can generate projects without the monorepo checkout.
 */
import { cpSync, existsSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";

const cliDir = resolve(import.meta.dirname, "..");
const source = resolve(cliDir, "..", "..", "templates");
const target = join(cliDir, "templates");

if (!existsSync(join(source, "base"))) {
  console.error(`templates/base not found at ${source}`);
  process.exit(1);
}

const SKIP = new Set(["node_modules", "dist", ".git", ".DS_Store", ".naba", "coverage"]);
rmSync(target, { recursive: true, force: true });
cpSync(source, target, {
  recursive: true,
  filter: (path) => !SKIP.has(path.split(/[\\/]/).pop()),
});
console.log(`copied templates → ${target}`);
