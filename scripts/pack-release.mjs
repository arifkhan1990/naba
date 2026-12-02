#!/usr/bin/env node
/**
 * Build installable tarballs for every publishable @nabasolution/* package.
 *
 * Uses `pnpm pack`, which rewrites `workspace:*` dependency ranges into real
 * versions — the same manifest npm would receive from `pnpm publish`. The
 * output directory is ignored by git and is safe to hand to offline users.
 *
 * Usage: node scripts/pack-release.mjs [--out <dir>]
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const outIndex = process.argv.indexOf("--out");
const outDir = resolve(outIndex === -1 ? join(root, "release", "packages") : process.argv[outIndex + 1]);

function listPackageDirs() {
  const dirs = [];
  for (const entry of readdirSync(join(root, "packages"), { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const base = join(root, "packages", entry.name);
    if (existsSync(join(base, "package.json"))) dirs.push(base);
    if (entry.name === "countries" || entry.name === "integrations") {
      for (const nested of readdirSync(base, { withFileTypes: true })) {
        if (!nested.isDirectory()) continue;
        const dir = join(base, nested.name);
        if (existsSync(join(dir, "package.json"))) dirs.push(dir);
      }
    }
  }
  return dirs.sort();
}

rmSync(outDir, { recursive: true, force: true });
mkdirSync(outDir, { recursive: true });

const packed = [];
for (const dir of listPackageDirs()) {
  const pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
  if (!existsSync(join(dir, "dist", "src", "index.js"))) {
    console.error(`${pkg.name}: dist missing. Run pnpm build first.`);
    process.exit(1);
  }
  const before = new Set(readdirSync(outDir));
  execFileSync("pnpm", ["pack", "--pack-destination", outDir], { cwd: dir, stdio: "pipe" });
  const created = readdirSync(outDir).filter((file) => !before.has(file));
  if (created.length !== 1) {
    console.error(`${pkg.name}: expected one tarball, got ${created.join(", ") || "none"}`);
    process.exit(1);
  }
  packed.push({ name: pkg.name, version: pkg.version, tarball: created[0] });
  console.log(`${pkg.name}@${pkg.version} → ${relative(root, join(outDir, created[0]))}`);
}

const version = packed[0]?.version ?? "0.0.0";
const lines = [
  `# NABA ${version} — local package bundle`,
  "",
  "These tarballs are built from the workspace with `pnpm pack`, so",
  "`workspace:*` dependencies already point at real versions. They are useful",
  "for testing a release or installing packages from a local mirror.",
  "",
  "## Install the CLI and core",
  "",
  "```bash",
  "mkdir naba-cli && cd naba-cli && npm init -y",
  ...packed
    .filter((pkg) => pkg.name === "@nabasolution/core" || pkg.name === "@nabasolution/cli")
    .map((pkg) => `npm install ${join(outDir, pkg.tarball)}`),
  "npx naba --help",
  "```",
  "",
  "## Run a generated project from the bundle",
  "",
  "```bash",
  "npx naba create my-store --country BD --preset ecommerce --yes --skip-install",
  "cd my-store",
  `npm install ${join(outDir, "naba-*.tgz")}`,
  "npm run build && npm start",
  "```",
  "",
  "(`npm` still needs the registry for the generated app's dev dependencies",
  "such as TypeScript and tsx.)",
  "",
  "## Packages",
  "",
  ...packed.map((pkg) => `- \`${pkg.name}@${pkg.version}\` — \`${pkg.tarball}\``),
  "",
];
writeFileSync(join(outDir, "README.md"), lines.join("\n"), "utf8");
writeFileSync(
  join(outDir, "PACKAGES.json"),
  `${JSON.stringify({ version, packages: packed }, null, 2)}\n`,
  "utf8"
);
console.log(`\n${packed.length} tarballs written to ${outDir}`);
