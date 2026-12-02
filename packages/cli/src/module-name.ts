/** Module naming rules shared by `generate module` and `ai generate`. */

import { CliError } from "./errors.js";
import { slugify } from "./fsutil.js";

export const MODULE_NAME_PATTERN = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
export const RESERVED_MODULE_NAMES = new Set([
  "core",
  "runtime",
  "auth",
  "commerce",
  "inventory",
  "payment",
  "accounting",
  "server",
  "app",
  "index",
  "modules",
  "test",
  "api",
  "http",
  "node",
]);

export function validateModuleName(raw: string): string {
  const name = raw.trim();
  if (name.length === 0) {
    throw new CliError("INVALID_MODULE_NAME", "Module name is required.", {
      hint: "Example: naba generate module wishlist",
    });
  }
  if (name.includes("..") || name.includes("/") || name.includes("\\")) {
    throw new CliError("INVALID_MODULE_NAME", `Module name "${raw}" contains a path separator.`, {
      hint: "Use a kebab-case name such as wishlist or gift-cards.",
    });
  }
  if (name.length > 40) {
    throw new CliError("INVALID_MODULE_NAME", "Module name must be 40 characters or fewer.");
  }
  if (!MODULE_NAME_PATTERN.test(name)) {
    throw new CliError(
      "INVALID_MODULE_NAME",
      `Module name "${raw}" must be kebab-case (lowercase letters, digits and hyphens, starting with a letter).`
    );
  }
  if (RESERVED_MODULE_NAMES.has(name)) {
    throw new CliError("INVALID_MODULE_NAME", `"${name}" is reserved by the framework.`, {
      hint: "Pick a domain-specific name such as wishlist or returns.",
    });
  }
  return name;
}

/** Normalize AI/heuristic text into a candidate kebab-case module name. */
export function candidateModuleName(value: string): string {
  return slugify(value).slice(0, 40).replace(/-+$/g, "") || "custom-module";
}

export function pascalCase(name: string): string {
  return name
    .split("-")
    .map((part) => `${part.charAt(0).toUpperCase()}${part.slice(1)}`)
    .join("");
}

export function idPrefixFor(name: string): string {
  const compact = name.replace(/-/g, "");
  return compact.slice(0, 4).padEnd(3, "x");
}
