/**
 * Tiny dependency-free argument parser.
 *
 * Supports `--flag`, `--flag=value`, `--flag value`, `--` and positionals.
 * Unknown flags are rejected so typos never silently do nothing.
 */

export interface ParsedArgs {
  positionals: string[];
  flags: Record<string, string | boolean>;
}

const VALUE_FLAGS = new Set([
  "country",
  "preset",
  "name",
  "frontend",
  "database",
  "payments",
  "shipping",
  "sms",
  "architecture",
  "out",
  "capabilities",
]);

const BOOLEAN_FLAGS = new Set([
  "help",
  "version",
  "json",
  "yes",
  "dry-run",
  "force",
  "local",
  "skip-install",
  "no-color",
]);

export class UsageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UsageError";
  }
}

export function parseArgs(argv: readonly string[]): ParsedArgs {
  const positionals: string[] = [];
  const flags: Record<string, string | boolean> = {};
  let literal = false;

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === undefined) continue;
    if (literal) {
      positionals.push(token);
      continue;
    }
    if (token === "--") {
      literal = true;
      continue;
    }
    if (token === "-h") {
      flags.help = true;
      continue;
    }
    if (token === "-v") {
      flags.version = true;
      continue;
    }
    if (!token.startsWith("-") || token === "-") {
      positionals.push(token);
      continue;
    }
    if (!token.startsWith("--")) {
      throw new UsageError(`Unknown option "${token}". Use --help to list supported flags.`);
    }

    const body = token.slice(2);
    const eq = body.indexOf("=");
    const key = (eq >= 0 ? body.slice(0, eq) : body).trim();
    const inline = eq >= 0 ? body.slice(eq + 1) : undefined;

    if (key.length === 0) throw new UsageError(`Invalid option "${token}".`);

    if (BOOLEAN_FLAGS.has(key)) {
      if (inline !== undefined) {
        if (inline === "true" || inline === "false") {
          flags[key] = inline === "true";
          continue;
        }
        throw new UsageError(`Option "--${key}" does not take a value.`);
      }
      flags[key] = true;
      continue;
    }

    if (VALUE_FLAGS.has(key)) {
      if (inline !== undefined) {
        if (inline.length === 0) throw new UsageError(`Option "--${key}" requires a value.`);
        flags[key] = inline;
        continue;
      }
      const next = argv[i + 1];
      if (next === undefined || next.startsWith("--")) {
        throw new UsageError(`Option "--${key}" requires a value.`);
      }
      flags[key] = next;
      i += 1;
      continue;
    }

    throw new UsageError(`Unknown option "--${key}". Use --help to list supported flags.`);
  }

  return { positionals, flags };
}

export function flagString(flags: ParsedArgs["flags"], name: string): string | undefined {
  const value = flags[name];
  return typeof value === "string" ? value : undefined;
}

export function flagBool(flags: ParsedArgs["flags"], name: string): boolean {
  return flags[name] === true;
}

export function splitList(value: string | undefined): string[] {
  if (!value) return [];
  return value
    .split(",")
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
}
