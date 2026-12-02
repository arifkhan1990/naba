#!/usr/bin/env node
/**
 * Keep publishable package manifests consistent.
 *
 * Every workspace package that ships to npm must carry the same license,
 * repository, homepage, bug tracker and public access setting. Descriptions
 * come from `naba.package.json` when present so the catalog stays the source of
 * truth; the few core packages without a manifest use the fallback map below.
 *
 * Usage: node scripts/sync-metadata.mjs [--check]
 *   --check  exit 1 when a manifest is out of date instead of writing it
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const check = process.argv.includes("--check");

const REPO_URL = "https://github.com/arifkhan1990/naba";
const LICENSE = "MIT";
const AUTHOR = "NABA Contributors";
const HOMEPAGE = `${REPO_URL}#readme`;
const BUGS = `${REPO_URL}/issues`;

const FALLBACK_DESCRIPTIONS = {
  "@nabasolution/accounting": "Double-entry journals, trial balance and accounting periods for NABA.",
  "@nabasolution/auth": "HMAC-signed tokens and RBAC authorization helpers for NABA.",
  "@nabasolution/cli": "NABA command-line interface: create, add, ask, generate and inspect projects.",
  "@nabasolution/commerce": "Catalog, cart, checkout, orders and tax-aware quotes for NABA.",
  "@nabasolution/inventory": "Tenant-scoped stock reservations, commits, releases and restocking.",
  "@nabasolution/payment": "Payment orchestration, verification, refunds and signed webhooks.",
  "@nabasolution/runtime": "HTTP server, router, services, event bus and module lifecycle for NABA.",
};

/** Canonical key order; unknown keys keep their existing order at the end. */
const KEY_ORDER = [
  "name",
  "version",
  "description",
  "keywords",
  "license",
  "author",
  "homepage",
  "repository",
  "bugs",
  "type",
  "main",
  "types",
  "exports",
  "bin",
  "files",
  "engines",
  "scripts",
  "dependencies",
  "devDependencies",
  "publishConfig",
  "private",
];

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

function readJson(path) {
  return JSON.parse(readFileSync(path, "utf8"));
}

function keywordsFor(pkg, manifest) {
  const words = ["naba", "framework", "full-stack"];
  const naba = manifest?.naba ?? {};
  if (naba.type) words.push(naba.type);
  if (naba.domain) words.push(naba.domain);
  if (naba.capability) words.push(naba.capability);
  if (pkg.name.startsWith("@nabasolution/country-")) words.push("country", "localization");
  if (pkg.name.startsWith("@nabasolution/payment-") || pkg.name.startsWith("@nabasolution/shipping-")) {
    words.push("integration");
  }
  if (pkg.name.startsWith("@nabasolution/sms-") || pkg.name.startsWith("@nabasolution/email-")) {
    words.push("integration", "notifications");
  }
  return [...new Set(words.filter(Boolean).map((word) => String(word).toLowerCase()))].slice(0, 10);
}

function ordered(source) {
  const out = {};
  for (const key of KEY_ORDER) {
    if (key in source) out[key] = source[key];
  }
  for (const [key, value] of Object.entries(source)) {
    if (!(key in out)) out[key] = value;
  }
  return out;
}

function buildManifest(dir, pkg) {
  const manifestPath = join(dir, "naba.package.json");
  const manifest = existsSync(manifestPath) ? readJson(manifestPath) : undefined;
  const rel = relative(root, dir).split("\\").join("/");

  const description =
    manifest?.description ?? FALLBACK_DESCRIPTIONS[pkg.name] ?? pkg.description;
  const isPlaceholder = /^NABA @nabasolution\/\S+ package$/.test(description ?? "");
  if (!description || isPlaceholder) {
    throw new Error(`${rel}: no real description; add one to naba.package.json or the fallback map`);
  }

  return ordered({
    ...pkg,
    description,
    keywords: keywordsFor(pkg, manifest),
    license: LICENSE,
    author: AUTHOR,
    homepage: HOMEPAGE,
    repository: { type: "git", url: `git+${REPO_URL}.git`, directory: rel },
    bugs: { url: BUGS },
    engines: { node: ">=22.9.0" },
    publishConfig: { access: "public", ...(pkg.publishConfig ?? {}) },
  });
}

let failures = 0;
for (const dir of listPackageDirs()) {
  const pkgPath = join(dir, "package.json");
  const before = readJson(pkgPath);
  const after = buildManifest(dir, before);
  const next = `${JSON.stringify(after, null, 2)}\n`;
  const current = readFileSync(pkgPath, "utf8");
  if (current === next) continue;
  if (check) {
    failures += 1;
    console.error(`out of date: ${relative(root, pkgPath)}`);
  } else {
    writeFileSync(pkgPath, next, "utf8");
    console.log(`updated ${relative(root, pkgPath)}`);
  }
}

if (check && failures > 0) {
  console.error(`\n${failures} package manifest(s) out of date. Run: node scripts/sync-metadata.mjs`);
  process.exit(1);
}
console.log(check ? "\nmetadata OK" : "\nmetadata synced");
