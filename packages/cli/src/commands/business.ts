/** `naba business` — domain catalog exploration and consistency checks. */

import { join } from "node:path";
import type { DomainCatalogEntry, NabaRegistry, PackageManifest } from "@nabasolution/core";
import { type ParsedArgs, flagBool } from "../args.js";
import { CliError } from "../errors.js";
import { type CommandContext, printJson, registryOf } from "../context.js";
import { exists, readJsonFile } from "../fsutil.js";
import { findProjectDir, loadProject, requestFromMetadata } from "../project.js";
import { resolvePlan } from "../plan.js";
import { keyValue, renderTable, section } from "../ui.js";

export function searchDomains(registry: NabaRegistry, query: string): DomainCatalogEntry[] {
  const needle = query.toLowerCase().trim();
  if (needle.length === 0) return [];
  return registry.listDomains().filter((domain) => {
    const fields = [
      domain.id,
      domain.name,
      domain.group,
      domain.description,
      ...domain.capabilities,
      ...domain.packages,
    ];
    return fields.some((field) => field.toLowerCase().includes(needle));
  });
}

export interface BusinessListSection {
  group: string;
  domains: DomainCatalogEntry[];
}

export function groupDomains(registry: NabaRegistry): BusinessListSection[] {
  const groups = new Map<string, DomainCatalogEntry[]>();
  for (const domain of registry.listDomains()) {
    const list = groups.get(domain.group) ?? [];
    list.push(domain);
    groups.set(domain.group, list);
  }
  return [...groups.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([group, domains]) => ({
      group,
      domains: [...domains].sort((a, b) => a.name.localeCompare(b.name)),
    }));
}

export interface RegistryValidation {
  ok: boolean;
  issues: Array<{ severity: "error" | "warning"; code: string; message: string }>;
}

export function validateRegistry(registry: NabaRegistry): RegistryValidation {
  const issues: RegistryValidation["issues"] = [];
  const data = registry.data;
  const push = (severity: "error" | "warning", code: string, message: string): void => {
    issues.push({ severity, code, message });
  };

  if (data.schemaVersion !== 1) push("error", "SCHEMA_VERSION", `Unsupported schemaVersion ${String(data.schemaVersion)}.`);

  const names = new Set<string>();
  for (const pkg of data.packages) {
    if (names.has(pkg.name)) push("error", "DUPLICATE_PACKAGE", `Duplicate package ${pkg.name}.`);
    names.add(pkg.name);
    if (pkg.naba.implemented && pkg.naba.maturity === "planned") {
      push("error", "MATURITY_MISMATCH", `${pkg.name} is implemented but marked planned.`);
    }
  }

  const capabilities = new Map<string, string>();
  for (const pkg of data.packages) {
    for (const capability of pkg.naba.provides ?? []) {
      const owner = capabilities.get(capability);
      if (owner !== undefined && owner !== pkg.name) {
        push("error", "DUPLICATE_CAPABILITY", `Capability "${capability}" provided by ${owner} and ${pkg.name}.`);
      }
      capabilities.set(capability, pkg.name);
    }
  }

  const providerIds = new Set<string>();
  for (const provider of data.providers) {
    if (providerIds.has(provider.id)) push("error", "DUPLICATE_PROVIDER", `Duplicate provider id ${provider.id}.`);
    providerIds.add(provider.id);
    if (!names.has(provider.package)) {
      push("error", "MISSING_PROVIDER_PACKAGE", `Provider ${provider.id} points at ${provider.package}, which is not in the registry.`);
    }
    if (provider.exportName.trim().length === 0) {
      push("error", "MISSING_EXPORT", `Provider ${provider.id} has no exportName.`);
    }
    if (provider.sandbox !== true) push("warning", "NOT_SANDBOX", `Provider ${provider.id} is not marked sandbox.`);
  }

  const countryCodes = new Set<string>();
  for (const country of data.countries) {
    if (countryCodes.has(country.code)) push("error", "DUPLICATE_COUNTRY", `Duplicate country ${country.code}.`);
    countryCodes.add(country.code);
    for (const id of [...country.payments, ...country.shipping, ...country.sms]) {
      if (!data.providers.some((provider) => provider.id === id)) {
        push("warning", "UNKNOWN_COUNTRY_PROVIDER", `${country.code} references unknown provider ${id}.`);
      }
    }
  }

  const domainIds = new Set<string>();
  for (const domain of data.domains) {
    if (domainIds.has(domain.id)) push("error", "DUPLICATE_DOMAIN", `Duplicate domain ${domain.id}.`);
    domainIds.add(domain.id);
    if (domain.status === "implemented") {
      for (const name of domain.packages) {
        if (!names.has(name)) push("error", "MISSING_DOMAIN_PACKAGE", `${domain.id} references missing package ${name}.`);
      }
    }
  }
  if (data.domains.length < 61) {
    push("warning", "DOMAIN_COUNT", `Only ${data.domains.length} domains catalogued (v0.1 requires at least 61).`);
  }

  const presetIds = new Set<string>();
  for (const preset of data.presets) {
    if (presetIds.has(preset.id)) push("error", "DUPLICATE_PRESET", `Duplicate preset ${preset.id}.`);
    presetIds.add(preset.id);
    for (const name of preset.modules) {
      const pkg = data.packages.find((candidate) => candidate.name === name);
      if (!pkg) push("error", "MISSING_PRESET_MODULE", `Preset ${preset.id} includes missing package ${name}.`);
      else if (!pkg.naba.implemented) {
        push("error", "PLANNED_PRESET_MODULE", `Preset ${preset.id} includes unimplemented package ${name}.`);
      }
    }
    for (const optional of preset.optional) {
      if (!names.has(optional) && !domainIds.has(optional)) {
        push("warning", "UNKNOWN_PRESET_OPTIONAL", `Preset ${preset.id} optional "${optional}" is not a package or domain id.`);
      }
    }
  }

  return { ok: !issues.some((issue) => issue.severity === "error"), issues };
}

export interface GraphResult {
  ok: boolean;
  lines: string[];
  errors: string[];
}

export function dependencyTree(registry: NabaRegistry, packageName: string): GraphResult {
  const lines: string[] = [];
  const errors: string[] = [];
  const manifest = registry.getPackage(packageName);
  if (!manifest) {
    return { ok: false, lines: [], errors: [`Unknown package ${packageName}.`] };
  }

  const visit = (name: string, prefix: string, isLast: boolean, trail: string[]): void => {
    const connector = prefix.length === 0 ? "" : isLast ? "└─ " : "├─ ";
    const suffix = trail.includes(name) ? " (cycle)" : "";
    lines.push(`${prefix}${connector}${name}${suffix}`);
    if (trail.includes(name)) {
      errors.push(`Cycle detected: ${[...trail, name].join(" → ")}`);
      return;
    }
    const current = registry.getPackage(name);
    if (!current) {
      errors.push(`Missing dependency ${name}.`);
      return;
    }
    const dependencies = Object.keys(current.naba.dependencies ?? {}).sort();
    dependencies.forEach((dependency, index) => {
      const childPrefix = prefix.length === 0 ? "  " : `${prefix}${isLast ? "   " : "│  "}`;
      visit(dependency, childPrefix, index === dependencies.length - 1, [...trail, name]);
    });
  };

  visit(packageName, "", true, []);
  if (!manifest.naba.implemented) {
    errors.push(`${packageName} is catalogued but not implemented.`);
  }
  return { ok: errors.length === 0, lines, errors };
}

function statusCell(status: "implemented" | "planned"): string {
  return status === "implemented" ? "implemented" : "planned";
}

export async function runBusiness(args: ParsedArgs, ctx: CommandContext): Promise<number> {
  const sub = args.positionals[0];
  const rest = args.positionals.slice(1);
  const registry = registryOf(ctx);
  const json = flagBool(args.flags, "json");

  if (!sub || sub === "list") {
    const sections = groupDomains(registry);
    const domains = registry.listDomains();
    if (json) {
      printJson(ctx.output, {
        total: domains.length,
        implemented: domains.filter((domain) => domain.status === "implemented").length,
        planned: domains.filter((domain) => domain.status === "planned").length,
        sections,
      });
      return 0;
    }
    ctx.output.out(
      `${ctx.style.bold("NABA business domains")} ${ctx.style.gray(
        `${domains.length} catalogued · ${domains.filter((domain) => domain.status === "implemented").length} implemented`
      )}`
    );
    for (const sectionEntry of sections) {
      ctx.output.out("");
      ctx.output.out(section(ctx.style, `${sectionEntry.group} (${sectionEntry.domains.length})`));
      for (const domain of sectionEntry.domains) {
        const badge = domain.status === "implemented" ? ctx.style.green("impl") : ctx.style.gray("plan");
        ctx.output.out(`  ${badge}  ${domain.id.padEnd(24)} ${domain.name}`);
      }
    }
    return 0;
  }

  if (sub === "search") {
    const query = rest.join(" ").trim();
    if (query.length === 0) {
      throw new CliError("USAGE", "naba business search requires a query.", {
        hint: 'Example: naba business search "payment"',
      });
    }
    const matches = searchDomains(registry, query);
    if (json) {
      printJson(ctx.output, { query, count: matches.length, domains: matches });
      return 0;
    }
    ctx.output.out(
      `${ctx.style.bold("Search")} ${ctx.style.gray(`"${query}"`)} — ${matches.length} match${matches.length === 1 ? "" : "es"}`
    );
    if (matches.length === 0) return 0;
    ctx.output.out("");
    ctx.output.out(
      renderTable(
        ["id", "name", "group", "status", "packages"],
        matches.map((domain) => [
          domain.id,
          domain.name,
          domain.group,
          statusCell(domain.status),
          String(domain.packages.length),
        ])
      )
    );
    return 0;
  }

  if (sub === "inspect") {
    const id = rest[0];
    if (!id) throw new CliError("USAGE", "naba business inspect requires a domain id.");
    const domain = registry.getDomain(id) ?? registry.listDomains().find((entry) => entry.name.toLowerCase() === id.toLowerCase());
    if (!domain) {
      throw new CliError("UNKNOWN_DOMAIN", `Unknown domain "${id}". Try \`naba business search ${id}\`.`);
    }
    if (json) {
      printJson(ctx.output, domain);
      return 0;
    }
    ctx.output.out(section(ctx.style, `${domain.name} (${domain.id})`));
    ctx.output.out(
      keyValue(ctx.style, [
        ["group", domain.group],
        ["status", domain.status],
        ["countries", domain.countries.join(", ")],
        ["description", domain.description],
        ["capabilities", domain.capabilities.join(", ") || "none"],
        ["packages", domain.packages.join(", ") || "none"],
        ["dependencies", domain.dependencies.join(", ") || "none"],
      ])
    );
    if (domain.packages.length > 0) {
      ctx.output.out("");
      ctx.output.out(section(ctx.style, "Package status"));
      for (const name of domain.packages) {
        const manifest: PackageManifest | undefined = registry.getPackage(name);
        const label = manifest
          ? manifest.naba.implemented
            ? ctx.style.green("implemented")
            : ctx.style.gray(manifest.naba.maturity)
          : ctx.style.yellow("not in registry");
        ctx.output.out(`  ${name.padEnd(32)} ${label}`);
      }
    }
    return 0;
  }

  if (sub === "graph") {
    const name = rest[0];
    if (!name) throw new CliError("USAGE", "naba business graph requires a package name.");
    const result = dependencyTree(registry, name);
    if (json) {
      printJson(ctx.output, result);
      return result.ok ? 0 : 1;
    }
    if (result.lines.length === 0) {
      ctx.output.err(ctx.style.red(result.errors.join("\n")));
      return 1;
    }
    ctx.output.out(section(ctx.style, `Dependency graph: ${name}`));
    ctx.output.out(result.lines.join("\n"));
    for (const error of result.errors) ctx.output.out(`  ${ctx.style.yellow("!")} ${error}`);
    return result.ok ? 0 : 1;
  }

  if (sub === "validate") {
    return runValidate(ctx, registry, json);
  }

  throw new CliError("USAGE", `Unknown business subcommand "${sub}".`, {
    hint: "Use: list | search <query> | inspect <id> | graph <package> | validate",
  });
}

async function runValidate(ctx: CommandContext, registry: NabaRegistry, json: boolean): Promise<number> {
  const projectDir = findProjectDir(ctx.cwd);
  const issues: Array<{ severity: "error" | "warning"; code: string; message: string }> = [];

  const registryValidation = validateRegistry(registry);
  issues.push(...registryValidation.issues);

  let projectSummary: Record<string, unknown> | undefined;
  if (projectDir) {
    try {
      const meta = loadProject(projectDir);
      projectSummary = { app: meta.app, country: meta.country, preset: meta.preset, modules: meta.modules.length };
      const plan = resolvePlan(requestFromMetadata(meta), registry);
      if (!plan.ok) {
        issues.push({
          severity: "error",
          code: "PLAN_INVALID",
          message: plan.errors.join("; ") || "resolver returned ok=false",
        });
      }
      const planned = new Set(plan.required.map((pkg) => pkg.name));
      for (const name of planned) {
        if (!meta.modules.includes(name) && !meta.removed.includes(name)) {
          issues.push({
            severity: "warning",
            code: "MISSING_MODULE",
            message: `${name} is in the resolved plan but missing from .naba/project.json modules.`,
          });
        }
      }
      for (const name of meta.modules) {
        if (!planned.has(name)) {
          issues.push({
            severity: "warning",
            code: "STALE_MODULE",
            message: `${name} is stored in .naba/project.json but not in the resolved plan.`,
          });
        }
        const manifest = registry.getPackage(name);
        if (!manifest) {
          issues.push({ severity: "error", code: "UNKNOWN_MODULE", message: `${name} is not in the registry.` });
        } else if (!manifest.naba.implemented) {
          issues.push({ severity: "error", code: "PLANNED_MODULE", message: `${name} is not implemented.` });
        }
      }
      const pkgPath = join(projectDir, "package.json");
      if (exists(pkgPath)) {
        const pkg = readJsonFile<{ dependencies?: Record<string, string> }>(pkgPath);
        const deps = new Set(Object.keys(pkg.dependencies ?? {}));
        for (const name of meta.modules) {
          if (!deps.has(name) && !meta.removed.includes(name)) {
            issues.push({
              severity: "error",
              code: "MISSING_DEPENDENCY",
              message: `${name} is in project metadata but missing from package.json dependencies.`,
            });
          }
        }
      }
    } catch (error) {
      issues.push({
        severity: "error",
        code: "PROJECT_INVALID",
        message: error instanceof Error ? error.message : String(error),
      });
    }
  }

  const errors = issues.filter((issue) => issue.severity === "error");
  const ok = errors.length === 0;
  if (json) {
    printJson(ctx.output, { ok, scope: projectDir ? "project+registry" : "registry", issues, project: projectSummary });
    return ok ? 0 : 1;
  }

  ctx.output.out(section(ctx.style, `Validate ${projectDir ? "project + registry" : "registry"}`));
  if (projectSummary) {
    ctx.output.out(
      keyValue(ctx.style, [
        ["app", String(projectSummary.app)],
        ["country", String(projectSummary.country)],
        ["preset", String(projectSummary.preset)],
        ["modules", String(projectSummary.modules)],
      ])
    );
    ctx.output.out("");
  }
  if (issues.length === 0) {
    ctx.output.out(ctx.style.green("No issues found."));
    return 0;
  }
  for (const issue of issues) {
    const badge = issue.severity === "error" ? ctx.style.red("error") : ctx.style.yellow("warn");
    ctx.output.out(`  ${badge}  ${issue.code.padEnd(24)} ${issue.message}`);
  }
  ctx.output.out("");
  ctx.output.out(`${errors.length} error(s), ${issues.length - errors.length} warning(s).`);
  return ok ? 0 : 1;
}
