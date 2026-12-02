#!/usr/bin/env node
/**
 * Release readiness check for the workspace packages.
 *
 * Validates package metadata and produces `npm pack --dry-run` artifacts for
 * every publishable @nabasolution/* package. Does not publish or contact a registry.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const packageDirs = [];

function walk(dir) {
  if (existsSync(join(dir, "package.json"))) packageDirs.push(dir);
}
for (const entry of readdirSync(join(root, "packages"), { withFileTypes: true })) {
  if (!entry.isDirectory()) continue;
  const base = join(root, "packages", entry.name);
  walk(base);
  if (entry.name === "countries" || entry.name === "integrations") {
    for (const nested of readdirSync(base, { withFileTypes: true })) {
      if (nested.isDirectory()) walk(join(base, nested.name));
    }
  }
}

const errors = [];
const rows = [];
const versions = new Set();
const REPO_URL = "https://github.com/arifkhan1990/naba";
for (const dir of packageDirs.sort()) {
  const pkgPath = join(dir, "package.json");
  const pkg = JSON.parse(readFileSync(pkgPath, "utf8"));
  const rel = dir.slice(root.length + 1);
  if (!pkg.name?.startsWith("@nabasolution/")) {
    errors.push(`${rel}: package name must be scoped @nabasolution/*`);
    continue;
  }
  if (!pkg.version) errors.push(`${rel}: missing version`);
  else versions.add(pkg.version);
  if (!pkg.exports?.["."]?.import) errors.push(`${rel}: missing exports["."].import`);
  if (!pkg.files?.includes("dist")) errors.push(`${rel}: files must include dist`);
  if (!pkg.description || /^NABA @nabasolution\/\S+ package$/.test(pkg.description)) {
    errors.push(`${rel}: missing a real description`);
  }
  if (pkg.license !== "MIT") errors.push(`${rel}: license must be MIT`);
  if (!pkg.repository?.url?.includes(REPO_URL)) errors.push(`${rel}: repository.url must point at ${REPO_URL}`);
  if (pkg.homepage !== `${REPO_URL}#readme`) errors.push(`${rel}: homepage must be ${REPO_URL}#readme`);
  if (pkg.bugs?.url !== `${REPO_URL}/issues`) errors.push(`${rel}: bugs.url must be ${REPO_URL}/issues`);
  if (pkg.publishConfig?.access !== "public") errors.push(`${rel}: publishConfig.access must be public`);
  if (!pkg.engines?.node) errors.push(`${rel}: missing engines.node`);
  if (!existsSync(join(dir, "dist", "src", "index.js"))) {
    errors.push(`${rel}: dist/src/index.js missing (run pnpm build)`);
  }
  if (pkg.name === "@nabasolution/cli") {
    if (!pkg.files?.includes("templates")) errors.push(`${rel}: files must include templates`);
    if (!existsSync(join(dir, "templates", "base"))) {
      errors.push(`${rel}: templates/base missing (run pnpm build for @nabasolution/cli)`);
    }
  }
  const manifestNote = existsSync(join(dir, "naba.package.json")) ? "present" : "catalog only";


  let packed = "not run";
  try {
    const output = execFileSync("npm", ["pack", "--dry-run", "--json", "--ignore-scripts"], {
      cwd: dir,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"]
    });
    const parsed = JSON.parse(output);
    const fileCount = parsed?.[0]?.entryCount ?? parsed?.[0]?.files?.length ?? 0;
    packed = `${fileCount} files`;
  } catch (error) {
    packed = "failed";
    errors.push(`${rel}: npm pack --dry-run failed: ${error instanceof Error ? error.message : String(error)}`);
  }
  rows.push({ package: pkg.name, version: pkg.version, dir: rel, manifest: manifestNote, packed });
}

console.log("NABA release readiness\n");
console.table(rows);
if (versions.size > 1) {
  errors.push(`packages have mixed versions (${[...versions].join(", ")}); publish uses one version for all`);
}
if (errors.length > 0) {
  console.error(`\n${errors.length} issue(s):`);
  for (const error of errors) console.error(`  - ${error}`);
  process.exit(1);
}
console.log(
  `\nPASS ${rows.length} packages are packable at v${[...versions][0]}. ` +
    "Publishing is a separate, explicit step — see docs/RELEASING.md."
);
