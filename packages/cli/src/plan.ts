/** Plan resolution and presentation. All install decisions come from @nabasolution/core. */

import {
  getRegistry,
  resolveInstallPlan,
  type InstallPlan,
  type NabaRegistry,
  type PackageManifest,
  type ProjectRequest,
  type ProviderCatalogEntry,
} from "@nabasolution/core";
import { CliError } from "./errors.js";
import { keyValue, section, type Style } from "./ui.js";
import type { ProviderMap } from "./project.js";

export function loadRegistrySafe(): NabaRegistry {
  try {
    return getRegistry();
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new CliError(
      "REGISTRY_UNAVAILABLE",
      `Could not load the NABA registry: ${detail}`,
      {
        hint: "Build the framework first: `pnpm --filter @nabasolution/core build` (or `pnpm build` at the repo root).",
      }
    );
  }
}

export function resolvePlan(request: ProjectRequest, registry: NabaRegistry): InstallPlan {
  try {
    return resolveInstallPlan(request, registry);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new CliError("PLAN_FAILED", `Could not resolve an install plan: ${detail}`, {
      hint: "The registry may be incomplete. Run `naba doctor` for details.",
    });
  }
}

export interface SelectedProviders {
  payments: ProviderCatalogEntry[];
  shipping: ProviderCatalogEntry[];
  sms: ProviderCatalogEntry[];
  email: ProviderCatalogEntry[];
}

export function selectedProviders(plan: InstallPlan, registry: NabaRegistry): SelectedProviders {
  const wanted = new Map<string, ProviderCatalogEntry>();
  for (const provider of registry.listProviders()) wanted.set(provider.package, provider);
  const result: SelectedProviders = { payments: [], shipping: [], sms: [], email: [] };
  for (const pkg of plan.required) {
    const provider = wanted.get(pkg.name);
    if (!provider) continue;
    if (provider.kind === "payment") result.payments.push(provider);
    else if (provider.kind === "shipping") result.shipping.push(provider);
    else if (provider.kind === "sms") result.sms.push(provider);
    else result.email.push(provider);
  }
  const byCountryOrder = (preferred: string[]) => (a: ProviderCatalogEntry, b: ProviderCatalogEntry) => {
    const ai = preferred.indexOf(a.id);
    const bi = preferred.indexOf(b.id);
    return (ai === -1 ? Number.MAX_SAFE_INTEGER : ai) - (bi === -1 ? Number.MAX_SAFE_INTEGER : bi);
  };
  result.payments.sort(byCountryOrder(plan.country.payments));
  result.shipping.sort(byCountryOrder(plan.country.shipping));
  result.sms.sort(byCountryOrder(plan.country.sms));
  result.email.sort((a, b) => a.id.localeCompare(b.id));
  return result;
}

export function providerMap(providers: SelectedProviders): ProviderMap {
  return {
    payments: providers.payments.map((provider) => provider.id),
    shipping: providers.shipping.map((provider) => provider.id),
    sms: providers.sms.map((provider) => provider.id),
    email: providers.email.map((provider) => provider.id),
  };
}

export interface ModuleSelection {
  inventory: boolean;
  payment: boolean;
  accounting: boolean;
  commerce: boolean;
  crm: boolean;
  procurement: boolean;
  manufacturing: boolean;
  hrm: boolean;
  payroll: boolean;
  auth: boolean;
}

const MODULE_PACKAGES = {
  inventory: "@nabasolution/inventory",
  payment: "@nabasolution/payment",
  accounting: "@nabasolution/accounting",
  commerce: "@nabasolution/commerce",
  crm: "@nabasolution/crm",
  procurement: "@nabasolution/procurement",
  manufacturing: "@nabasolution/manufacturing",
  hrm: "@nabasolution/hrm",
  payroll: "@nabasolution/payroll",
  auth: "@nabasolution/auth",
} as const;

export function moduleSelection(plan: InstallPlan): ModuleSelection {
  const installed = new Set(plan.required.map((pkg) => pkg.name));
  return {
    inventory: installed.has(MODULE_PACKAGES.inventory),
    payment: installed.has(MODULE_PACKAGES.payment),
    accounting: installed.has(MODULE_PACKAGES.accounting),
    commerce: installed.has(MODULE_PACKAGES.commerce),
    crm: installed.has(MODULE_PACKAGES.crm),
    procurement: installed.has(MODULE_PACKAGES.procurement),
    manufacturing: installed.has(MODULE_PACKAGES.manufacturing),
    hrm: installed.has(MODULE_PACKAGES.hrm),
    payroll: installed.has(MODULE_PACKAGES.payroll),
    auth: installed.has(MODULE_PACKAGES.auth),
  };
}

export function findCountryPackage(plan: InstallPlan, registry: NabaRegistry): PackageManifest | undefined {
  const installed = new Set(plan.required.map((pkg) => pkg.name));
  const fallbackName = `@nabasolution/country-${plan.country.code.toLowerCase()}`;
  if (installed.has(fallbackName)) {
    const manifest = registry.getPackage(fallbackName);
    if (manifest) return manifest;
  }
  for (const pkg of plan.required) {
    const manifest = registry.getPackage(pkg.name);
    if (!manifest) continue;
    if (manifest.naba.type !== "country") continue;
    const countries = manifest.naba.countries ?? [];
    if (countries.includes("*") || countries.includes(plan.country.code)) return manifest;
  }
  return undefined;
}

export function planJson(plan: InstallPlan): Record<string, unknown> {
  return {
    ok: plan.ok,
    country: plan.country.code,
    currency: plan.country.currency,
    preset: plan.preset.id,
    frontend: plan.frontend,
    database: plan.database,
    architecture: plan.architecture,
    capabilities: plan.capabilities,
    required: plan.required.map((pkg) => pkg.name),
    optional: plan.optional.map((pkg) => pkg.name),
    warnings: plan.warnings,
    errors: plan.errors,
  };
}

export interface PlanSummaryOptions {
  app?: string;
  directory?: string;
  local?: boolean;
  providers: SelectedProviders;
}

export function formatPlan(style: Style, plan: InstallPlan, options: PlanSummaryOptions): string {
  const lines: string[] = [];
  lines.push(section(style, "NABA install plan"));
  const pairs: Array<[string, string]> = [];
  if (options.app) pairs.push(["app", style.bold(options.app)]);
  if (options.directory) pairs.push(["directory", options.directory]);
  pairs.push([
    "country",
    `${plan.country.flag} ${plan.country.name} (${plan.country.code}) · ${plan.country.currency} · ${plan.country.locale}`,
  ]);
  pairs.push(["preset", `${plan.preset.name} (${plan.preset.id})`]);
  pairs.push(["frontend", plan.frontend]);
  pairs.push(["database", plan.database]);
  pairs.push(["architecture", plan.architecture]);
  pairs.push([
    "tax",
    `${plan.country.tax.label} ${(plan.country.tax.rate * 100).toFixed(2).replace(/\.?0+$/, "")}%`,
  ]);
  lines.push(keyValue(style, pairs));

  lines.push("");
  lines.push(
    `${section(style, `Required packages (${plan.required.length})`)}`
  );
  for (const pkg of plan.required) {
    lines.push(`  ${style.green("+")} ${pkg.name} ${style.gray(`(${pkg.reason})`)}`);
  }

  if (plan.optional.length > 0) {
    lines.push("");
    lines.push(`${section(style, `Optional recommendations (${plan.optional.length})`)}`);
    for (const pkg of plan.optional) {
      lines.push(`  ${style.gray("~")} ${pkg.name} ${style.gray(`(${pkg.reason})`)}`);
    }
  }

  const providerLines: Array<[string, string]> = [
    ["payments", options.providers.payments.map((p) => p.id).join(", ") || style.gray("none")],
    ["shipping", options.providers.shipping.map((p) => p.id).join(", ") || style.gray("none")],
  ];
  if (options.providers.sms.length > 0) {
    providerLines.push(["sms", options.providers.sms.map((p) => p.id).join(", ")]);
  }
  if (options.providers.email.length > 0) {
    providerLines.push(["email", options.providers.email.map((p) => p.id).join(", ")]);
  }
  lines.push("");
  lines.push(section(style, "Providers"));
  lines.push(keyValue(style, providerLines));

  if (plan.capabilities.length > 0) {
    lines.push("");
    lines.push(section(style, "Capabilities"));
    lines.push(`  ${plan.capabilities.join(", ")}`);
  }

  if (plan.warnings.length > 0) {
    lines.push("");
    lines.push(section(style, "Warnings"));
    for (const warning of plan.warnings) lines.push(`  ${style.yellow("!")} ${warning}`);
  }
  if (plan.errors.length > 0) {
    lines.push("");
    lines.push(section(style, "Errors"));
    for (const error of plan.errors) lines.push(`  ${style.red("x")} ${error}`);
  }
  if (options.local) {
    lines.push("");
    lines.push(style.gray("  Using workspace:* dependency versions (local monorepo mode)."));
  }
  return lines.join("\n");
}

export function assertPlanOk(plan: InstallPlan): void {
  if (plan.ok && plan.errors.length === 0) return;
  const errors = plan.errors.length > 0 ? plan.errors : ["Resolver returned ok=false without an error message."];
  throw new CliError("PLAN_INVALID", `The install plan is not valid:\n  - ${errors.join("\n  - ")}`);
}
