/** Filesystem and path helpers for the generator and project commands. */

import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

export const CLI_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");

export function exists(path: string): boolean {
  return existsSync(path);
}

export function readJsonFile<T>(path: string): T {
  const raw = readFileSync(path, "utf8");
  return JSON.parse(raw) as T;
}

export function readTextFile(path: string): string {
  return readFileSync(path, "utf8");
}

export function writeTextFile(path: string, content: string): void {
  mkdirSync(dirname(path), { recursive: true });
  const normalized = content.endsWith("\n") ? content : `${content}\n`;
  if (existsSync(path)) {
    const current = readFileSync(path, "utf8");
    if (current === normalized) return;
  }
  writeFileSync(path, normalized, "utf8");
}

export function writeJsonFile(path: string, value: unknown): void {
  writeTextFile(path, `${JSON.stringify(value, null, 2)}\n`);
}

export function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

/** Returns entries of a directory, or [] when it does not exist. */
export function listDirectory(path: string): string[] {
  try {
    return readdirSync(path);
  } catch {
    return [];
  }
}

export function isDirectoryEmpty(path: string): boolean {
  if (!existsSync(path)) return true;
  if (!isDirectory(path)) return false;
  return listDirectory(path).filter((entry) => entry !== ".DS_Store").length === 0;
}

export function slugify(value: string): string {
  const slug = value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug.length > 0 ? slug : "naba-app";
}

export function isWithin(parent: string, child: string): boolean {
  const rel = relative(resolve(parent), resolve(child));
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

/** Walk up from a path (which may not exist) looking for a marker predicate. */
export function findUp(start: string, predicate: (dir: string) => boolean, maxDepth = 8): string | undefined {
  let current = resolve(start);
  for (let depth = 0; depth < maxDepth; depth += 1) {
    if (predicate(current)) return current;
    const parent = dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return undefined;
}

export function findRepoRoot(start: string = CLI_ROOT): string | undefined {
  return findUp(start, (dir) => {
    const pkg = join(dir, "package.json");
    if (!existsSync(pkg)) return false;
    try {
      const parsed = readJsonFile<{ name?: string }>(pkg);
      return parsed.name === "naba-framework";
    } catch {
      return false;
    }
  });
}

let cachedVersion: string | undefined;

/** Version of the installed `@nabasolution/cli` package (also the framework version). */
export function frameworkVersion(): string {
  if (cachedVersion) return cachedVersion;
  const pkg = readJsonFile<{ version?: string }>(join(CLI_ROOT, "package.json"));
  cachedVersion = pkg.version ?? "0.0.0";
  return cachedVersion;
}

/**
 * Locate templates/base.
 *
 * Checks the monorepo copy first so a stale packaged copy never shadows the
 * live templates during development, then the copy shipped inside the npm
 * package, then the current directory (for tarball / offline installs).
 */
export function findTemplatesRoot(start: string = CLI_ROOT): string | undefined {
  const envDir = process.env.NABA_TEMPLATES_DIR;
  if (envDir && existsSync(join(envDir, "base"))) return envDir;
  const repo = findRepoRoot(start);
  if (repo && existsSync(join(repo, "templates", "base"))) return join(repo, "templates");
  if (existsSync(join(start, "templates", "base"))) return join(start, "templates");
  const cwd = process.cwd();
  if (existsSync(join(cwd, "templates", "base"))) return join(cwd, "templates");
  return undefined;
}

const COPY_SKIP = new Set(["node_modules", "dist", ".git", ".DS_Store"]);

export interface CopyResult {
  files: string[];
}

/** Recursively copy a directory. Files ending in .tpl lose the suffix and are substituted. */
export function copyTree(
  source: string,
  target: string,
  options?: { substitute?: (content: string) => string; stripTpl?: boolean }
): CopyResult {
  const files: string[] = [];
  for (const entry of readdirSync(source, { withFileTypes: true })) {
    if (COPY_SKIP.has(entry.name)) continue;
    const from = join(source, entry.name);
    if (entry.isDirectory()) {
      const nested = copyTree(from, join(target, entry.name), options);
      files.push(...nested.files.map((file) => join(entry.name, file)));
      continue;
    }
    const isTemplate = entry.name.endsWith(".tpl");
    if (isTemplate && options?.stripTpl === false) continue;
    const toName = isTemplate && options?.stripTpl !== false ? entry.name.slice(0, -4) : entry.name;
    const to = join(target, toName);
    mkdirSync(dirname(to), { recursive: true });
    let content = readFileSync(from, "utf8");
    if (isTemplate && options?.substitute) content = options.substitute(content);
    writeFileSync(to, content, "utf8");
    files.push(toName);
  }
  return { files };
}

export function relativePath(from: string, to: string): string {
  return relative(resolve(from), resolve(to)).split(sep).join("/");
}
