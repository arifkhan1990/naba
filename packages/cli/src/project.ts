/** `.naba/project.json` — the canonical metadata of a generated project. */

import { dirname, join } from "node:path";
import type {
  Architecture,
  DatabaseProvider,
  FrontendFramework,
  InstallPlan,
  NabaRegistry,
  ProjectRequest,
  ProviderCatalogEntry,
  ResolvedPackage,
} from "@nabasolution/core";
import { existsSync } from "node:fs";
import { findUp, frameworkVersion, readJsonFile, writeJsonFile } from "./fsutil.js";
import { CliError } from "./errors.js";

export const NABA_VERSION = frameworkVersion();
export const PROJECT_FILE = join(".naba", "project.json");

export interface ProviderMap {
  payments: string[];
  shipping: string[];
  sms: string[];
  email: string[];
}

export interface ProjectPlanSnapshot {
  request: ProjectRequest;
  frontend: FrontendFramework;
  database: DatabaseProvider;
  architecture: Architecture;
  required: ResolvedPackage[];
  optional: ResolvedPackage[];
  capabilities: string[];
  warnings: string[];
}

export interface ScaffoldedModule {
  name: string;
  file: string;
  test: string;
  capabilities: string[];
  createdAt: string;
}

export interface ProjectMetadata {
  schemaVersion: 1;
  app: string;
  createdAt: string;
  updatedAt: string;
  country: string;
  preset: string;
  frontend: FrontendFramework;
  database: DatabaseProvider;
  architecture: Architecture;
  modules: string[];
  optional: string[];
  providers: ProviderMap;
  providerPackages: Record<string, { package: string; exportName: string; kind: ProviderCatalogEntry["kind"] }>;
  capabilities: string[];
  warnings: string[];
  removed: string[];
  scaffolded?: ScaffoldedModule[];
  nabaVersion: string;
  plan: ProjectPlanSnapshot;
}

export function projectFilePath(projectDir: string): string {
  return join(projectDir, PROJECT_FILE);
}

export function findProjectDir(start: string = process.cwd()): string | undefined {
  return findUp(start, (dir) => existsSync(join(dir, PROJECT_FILE)));
}

export function loadProject(projectDir: string): ProjectMetadata {
  const path = projectFilePath(projectDir);
  if (!existsSync(path)) {
    throw new CliError(
      "PROJECT_NOT_FOUND",
      `No NABA project found at ${projectDir} (missing .naba/project.json).`,
      { hint: "Run this command inside a generated project, or create one with `naba create`." }
    );
  }
  const data = readJsonFile<ProjectMetadata>(path);
  if (!data || typeof data.app !== "string" || typeof data.country !== "string") {
    throw new CliError("INVALID_PROJECT", `Malformed project metadata at ${path}.`);
  }
  return normalizeMetadata(data);
}

function normalizeMetadata(data: ProjectMetadata): ProjectMetadata {
  return {
    ...data,
    modules: Array.isArray(data.modules) ? data.modules : [],
    optional: Array.isArray(data.optional) ? data.optional : [],
    warnings: Array.isArray(data.warnings) ? data.warnings : [],
    removed: Array.isArray(data.removed) ? data.removed : [],
    scaffolded: Array.isArray(data.scaffolded) ? data.scaffolded : [],
    capabilities: Array.isArray(data.capabilities) ? data.capabilities : [],
    providerPackages: data.providerPackages ?? {},
    providers: {
      payments: data.providers?.payments ?? [],
      shipping: data.providers?.shipping ?? [],
      sms: data.providers?.sms ?? [],
      email: data.providers?.email ?? [],
    },
    plan: data.plan ?? {
      request: requestFromMetadata(data),
      frontend: data.frontend,
      database: data.database,
      architecture: data.architecture,
      required: [],
      optional: [],
      capabilities: data.capabilities ?? [],
      warnings: data.warnings ?? [],
    },
  };
}

export function saveProject(projectDir: string, metadata: ProjectMetadata): void {
  writeJsonFile(projectFilePath(projectDir), metadata);
}

export function providerMapFromPlan(plan: InstallPlan, registry: NabaRegistry): ProviderMap {
  const required = new Set(plan.required.map((pkg) => pkg.name));
  const map: ProviderMap = { payments: [], shipping: [], sms: [], email: [] };
  for (const provider of registry.listProviders()) {
    if (!required.has(provider.package)) continue;
    if (provider.kind === "payment") map.payments.push(provider.id);
    else if (provider.kind === "shipping") map.shipping.push(provider.id);
    else if (provider.kind === "sms") map.sms.push(provider.id);
    else map.email.push(provider.id);
  }
  return map;
}

export function providerPackagesFromPlan(
  plan: InstallPlan,
  registry: NabaRegistry
): ProjectMetadata["providerPackages"] {
  const required = new Set(plan.required.map((pkg) => pkg.name));
  const result: ProjectMetadata["providerPackages"] = {};
  for (const provider of registry.listProviders()) {
    if (!required.has(provider.package)) continue;
    result[provider.id] = {
      package: provider.package,
      exportName: provider.exportName,
      kind: provider.kind,
    };
  }
  return result;
}

export function requestFromPlan(plan: InstallPlan): ProjectRequest {
  return {
    country: plan.country.code,
    preset: plan.request.preset,
    frontend: plan.frontend,
    database: plan.database,
    architecture: plan.architecture,
    payments: plan.request.payments,
    shipping: plan.request.shipping,
    sms: plan.request.sms,
    email: plan.request.email,
    modules: plan.request.modules,
  };
}

export function requestFromMetadata(meta: ProjectMetadata): ProjectRequest {
  return {
    country: meta.country,
    preset: meta.preset,
    frontend: meta.frontend,
    database: meta.database,
    architecture: meta.architecture,
    payments: [...meta.providers.payments],
    shipping: [...meta.providers.shipping],
    sms: [...meta.providers.sms],
    email: [...meta.providers.email],
    modules: [...meta.modules],
  };
}

export function metadataFromPlan(
  plan: InstallPlan,
  registry: NabaRegistry,
  options: {
    app: string;
    removed?: string[];
    createdAt?: string;
  }
): ProjectMetadata {
  const now = new Date().toISOString();
  const removed = options.removed ?? [];
  const required = plan.required.filter((pkg) => !removed.includes(pkg.name));
  const optional = plan.optional.filter((pkg) => !removed.includes(pkg.name));
  return {
    schemaVersion: 1,
    app: options.app,
    createdAt: options.createdAt ?? now,
    updatedAt: now,
    country: plan.country.code,
    preset: plan.preset.id,
    frontend: plan.frontend,
    database: plan.database,
    architecture: plan.architecture,
    modules: required.map((pkg) => pkg.name),
    optional: optional.map((pkg) => pkg.name),
    providers: providerMapFromPlan(plan, registry),
    providerPackages: providerPackagesFromPlan(plan, registry),
    capabilities: plan.capabilities,
    warnings: plan.warnings,
    removed,
    nabaVersion: NABA_VERSION,
    plan: {
      request: plan.request,
      frontend: plan.frontend,
      database: plan.database,
      architecture: plan.architecture,
      required,
      optional,
      capabilities: plan.capabilities,
      warnings: plan.warnings,
    },
  };
}

export type DiskStatus = "installed" | "missing";

export function dependencyStatus(projectDir: string, packageName: string): DiskStatus {
  const segments = packageName.split("/");
  let current = projectDir;
  for (let depth = 0; depth < 6; depth += 1) {
    if (existsSync(join(current, "node_modules", ...segments, "package.json"))) return "installed";
    const parent = dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return "missing";
}

/** Remove packages from a plan without mutating the resolver's result object. */
export function applyRemovals(plan: InstallPlan, removed: string[]): InstallPlan {
  if (removed.length === 0) return plan;
  const set = new Set(removed);
  return {
    ...plan,
    required: plan.required.filter((pkg) => !set.has(pkg.name)),
    optional: plan.optional.filter((pkg) => !set.has(pkg.name)),
  };
}
