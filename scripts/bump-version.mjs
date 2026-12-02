#!/usr/bin/env node
/**
 * Bump every publishable package (and the repo root) to one version.
 *
 * NABA releases all @nabasolution/* packages together, so a single version string is
 * the only supported input. Run `pnpm install --lockfile-only` afterwards to
 * refresh the lockfile, then `pnpm verify && pnpm release:check`.
 *
 * Usage: node scripts/bump-version.mjs 0.2.0
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const version = process.argv[2];

if (!version || !/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(version)) {
  console.error("usage: node scripts/bump-version.mjs <semver>   (e.g. 0.2.0)");
  process.exit(1);
}

function listManifestPaths() {
  const paths = [join(root, "package.json")];
  for (const entry of readdirSync(join(root, "packages"), { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const base = join(root, "packages", entry.name);
    if (existsSync(join(base, "package.json"))) paths.push(join(base, "package.json"));
    if (existsSync(join(base, "naba.package.json"))) paths.push(join(base, "naba.package.json"));
    if (entry.name === "countries" || entry.name === "integrations") {
      for (const nested of readdirSync(base, { withFileTypes: true })) {
        if (!nested.isDirectory()) continue;
        const dir = join(base, nested.name);
        for (const file of ["package.json", "naba.package.json"]) {
          if (existsSync(join(dir, file))) paths.push(join(dir, file));
        }
      }
    }
  }
  return paths.sort();
}

for (const path of listManifestPaths()) {
  const data = JSON.parse(readFileSync(path, "utf8"));
  if (data.version === version) continue;
  data.version = version;
  writeFileSync(path, `${JSON.stringify(data, null, 2)}\n`, "utf8");
  console.log(`${relative(root, path)} → ${version}`);
}

console.log(`\nAll manifests at ${version}. Next: pnpm install --lockfile-only`);
