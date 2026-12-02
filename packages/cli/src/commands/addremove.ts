/** `naba add` / `naba remove` — plan-aware project mutation. */

import { join } from "node:path";
import type { NabaRegistry, ProjectRequest, ProviderCatalogEntry } from "@nabasolution/core";
import { type ParsedArgs, flagBool } from "../args.js";
import { CliError } from "../errors.js";
import { type CommandContext, printJson, registryOf } from "../context.js";
import { exists, readJsonFile, writeTextFile } from "../fsutil.js";
import {
  applyRemovals,
  findProjectDir,
  loadProject,
  metadataFromPlan,
  requestFromMetadata,
  saveProject,
  type ProjectMetadata,
} from "../project.js";
import { providerMap, resolvePlan, selectedProviders } from "../plan.js";
import { renderNabaConfig, renderPackageJson, renderServer, type RenderContext } from "../render.js";
import { mergePackageJson, usesWorkspaceVersions } from "../packagejson.js";

type Mode = "add" | "remove";

interface MutationResult {
  request: ProjectRequest;
  removed: string[];
  addedPackages: string[];
  removedPackages: string[];
  addedProviders: string[];
  removedProviders: string[];
  warnings: string[];
}

function normalizePackageName(registry: NabaRegistry, raw: string): string {
  if (raw.startsWith("@")) return raw;
  const candidate = `@nabasolution/${raw}`;
  if (registry.hasPackage(candidate)) return candidate;
  return raw;
}

function providerForPackage(registry: NabaRegistry, name: string): ProviderCatalogEntry | undefined {
  return registry.listProviders().find((provider) => provider.package === name);
}

function addToProviderList(request: ProjectRequest, kind: ProviderCatalogEntry["kind"], id: string): void {
  if (kind === "payment") request.payments = [...new Set([...(request.payments ?? []), id])];
  else if (kind === "shipping") request.shipping = [...new Set([...(request.shipping ?? []), id])];
  else if (kind === "sms") request.sms = [...new Set([...(request.sms ?? []), id])];
  else request.email = [...new Set([...(request.email ?? []), id])];
}

function removeFromProviderList(request: ProjectRequest, kind: ProviderCatalogEntry["kind"], id: string): void {
  const filter = (list: string[] | undefined): string[] => (list ?? []).filter((entry) => entry !== id);
  if (kind === "payment") request.payments = filter(request.payments);
  else if (kind === "shipping") request.shipping = filter(request.shipping);
  else if (kind === "sms") request.sms = filter(request.sms);
  else request.email = filter(request.email);
}

function providerKindOf(meta: ProjectMetadata, id: string): ProviderCatalogEntry["kind"] | undefined {
  return meta.providerPackages[id]?.kind;
}

function mutate(
  mode: Mode,
  names: string[],
  meta: ProjectMetadata,
  registry: NabaRegistry,
  preset: { modules: string[] }
): MutationResult {
  const request = requestFromMetadata(meta);
  request.modules = [...(request.modules ?? [])];
  const removed = [...meta.removed];
  const warnings: string[] = [];
  const addedPackages: string[] = [];
  const removedPackages: string[] = [];
  const addedProviders: string[] = [];
  const removedProviders: string[] = [];
  const clearRemoval = (name: string): void => {
    const index = removed.indexOf(name);
    if (index >= 0) removed.splice(index, 1);
  };

  for (const raw of names) {
    const name = normalizePackageName(registry, raw);
    const provider = providerForPackage(registry, name);
    if (provider) {
      if (mode === "add") {
        if (!provider.countries.includes("*") && !provider.countries.includes(meta.country)) {
          warnings.push(`${provider.id} does not list ${meta.country} support; the resolver may warn.`);
        }
        addToProviderList(request, provider.kind, provider.id);
        clearRemoval(name);
        addedProviders.push(provider.id);
      } else {
        removeFromProviderList(request, provider.kind, provider.id);
        request.modules = request.modules.filter((entry) => entry !== name);
        if (!removed.includes(name)) removed.push(name);
        removedPackages.push(name);
        removedProviders.push(provider.id);
      }
      continue;
    }

    const manifest = registry.getPackage(name);
    if (mode === "add") {
      if (!manifest) {
        const plannedDomain = registry
          .listDomains()
          .find((domain) => domain.packages.includes(name) || domain.id === name.replace(/^@nabasolution\//, ""));
        if (plannedDomain) {
          throw new CliError(
            "PACKAGE_PLANNED",
            `${name} is catalogued as part of "${plannedDomain.name}" but is not implemented in this release.`
          );
        }
        throw new CliError("UNKNOWN_PACKAGE", `"${raw}" is not in the registry.`, {
          hint: "Use `naba business list` or `naba business search <query>` to discover packages.",
        });
      }
      if (!manifest.naba.implemented || manifest.naba.maturity === "planned") {
        throw new CliError(
          "PACKAGE_PLANNED",
          `${name} is catalogued but not implemented in this release, so it cannot be added.`
        );
      }
      if (name === "@nabasolution/core" || name === "@nabasolution/runtime") continue;
      if (!request.modules.includes(name)) {
        request.modules.push(name);
        addedPackages.push(name);
      }
      clearRemoval(name);
    } else {
      if (!manifest) {
        throw new CliError("UNKNOWN_PACKAGE", `"${raw}" is not in the registry.`);
      }
      if (name === "@nabasolution/core" || name === "@nabasolution/runtime") {
        throw new CliError("REQUIRED_PACKAGE", `${name} is required by every NABA project.`);
      }
      const wasRequired = meta.modules.includes(name);
      if (!wasRequired && !removed.includes(name)) {
        warnings.push(`${name} is not currently installed; nothing to remove.`);
        continue;
      }
      if (preset.modules.includes(name)) {
        warnings.push(
          `${name} is part of the "${meta.preset}" preset; it will be excluded from this project but can return if the preset changes.`
        );
      }
      request.modules = request.modules.filter((entry) => entry !== name);
      if (meta.modules.includes(name) && !removed.includes(name)) removed.push(name);
      removedPackages.push(name);
    }
  }

  if (mode === "remove") {
    // Removing a package that a remaining module depends on would generate a
    // project that boots into MODULE_NOT_READY. Block it with a clear message.
    const removedSet = new Set([...removed, ...removedPackages]);
    const blocked: string[] = [];
    for (const name of request.modules) {
      const manifest = registry.getPackage(name);
      if (!manifest) continue;
      for (const dependency of Object.keys(manifest.naba.dependencies ?? {})) {
        if (removedSet.has(dependency)) {
          blocked.push(`${name} depends on ${dependency}`);
        }
      }
    }
    if (blocked.length > 0) {
      throw new CliError(
        "DEPENDENCY_REQUIRED",
        `Cannot remove: ${blocked.join("; ")}.`,
        { hint: "Remove the dependent modules too, or keep the required package installed." }
      );
    }
  }

  return {
    request,
    removed,
    addedPackages,
    removedPackages,
    addedProviders,
    removedProviders,
    warnings,
  };
}

function diffLines(before: ProjectMetadata, after: ProjectMetadata): string[] {
  const lines: string[] = [];
  const beforeModules = new Set(before.modules);
  const afterModules = new Set(after.modules);
  for (const name of after.modules) if (!beforeModules.has(name)) lines.push(`  + module  ${name}`);
  for (const name of before.modules) if (!afterModules.has(name)) lines.push(`  - module  ${name}`);
  const beforeProviders = before.providers;
  const afterProviders = after.providers;
  for (const kind of ["payments", "shipping", "sms", "email"] as const) {
    const beforeSet = new Set(beforeProviders[kind]);
    const afterSet = new Set(afterProviders[kind]);
    for (const id of afterProviders[kind]) if (!beforeSet.has(id)) lines.push(`  + ${kind}  ${id}`);
    for (const id of beforeProviders[kind]) if (!afterSet.has(id)) lines.push(`  - ${kind}  ${id}`);
  }
  return lines;
}

export async function runMutation(mode: Mode, args: ParsedArgs, ctx: CommandContext): Promise<number> {
  const json = flagBool(args.flags, "json");
  const dryRun = flagBool(args.flags, "dry-run");
  const yes = flagBool(args.flags, "yes");
  const names = args.positionals.map((value) => value.trim()).filter(Boolean);
  if (names.length === 0) {
    throw new CliError("USAGE", `naba ${mode} requires at least one package name.`, {
      hint: `Example: naba ${mode} @nabasolution/auth`,
    });
  }

  const projectDir = findProjectDir(ctx.cwd);
  if (!projectDir) {
    throw new CliError("PROJECT_NOT_FOUND", "No NABA project found in this directory or its parents.", {
      hint: "Run this command inside a generated project.",
    });
  }

  const registry = registryOf(ctx);
  const meta = loadProject(projectDir);
  const preset = registry.getPreset(meta.preset);
  if (!preset) {
    throw new CliError("UNKNOWN_PRESET", `Project preset "${meta.preset}" is no longer in the registry.`);
  }

  const mutation = mutate(mode, names, meta, registry, preset);
  const plan = resolvePlan(mutation.request, registry);
  if (!plan.ok) {
    const errors = plan.errors.length > 0 ? plan.errors : ["Unknown resolver error."];
    throw new CliError("PLAN_INVALID", `The updated plan is invalid:\n  - ${errors.join("\n  - ")}`);
  }

  const effectivePlan = applyRemovals(plan, mutation.removed);
  const providers = selectedProviders(effectivePlan, registry);
  const nextMetadata = metadataFromPlan(effectivePlan, registry, {
    app: meta.app,
    removed: mutation.removed,
    createdAt: meta.createdAt,
  });
  nextMetadata.updatedAt = new Date().toISOString();
  nextMetadata.scaffolded = meta.scaffolded ?? [];

  const ctxRender: RenderContext = {
    app: nextMetadata.app,
    plan: effectivePlan,
    registry,
    providers,
  };

  const existingPackageJsonPath = join(projectDir, "package.json");
  const existingPackageJson = exists(existingPackageJsonPath)
    ? readJsonFile<Record<string, unknown>>(existingPackageJsonPath)
    : undefined;
  const local = usesWorkspaceVersions(existingPackageJson);

  const generatedPackageJson = JSON.parse(
    renderPackageJson({ app: nextMetadata.app, plan: effectivePlan, local })
  ) as Record<string, unknown>;
  const mergedPackageJson = mergePackageJson(existingPackageJson, generatedPackageJson);
  const nextPackageJsonText = `${JSON.stringify(mergedPackageJson, null, 2)}\n`;

  const beforeDeps = new Set(
    Object.keys((existingPackageJson?.dependencies as Record<string, string> | undefined) ?? {})
  );
  const afterDeps = new Set(Object.keys((mergedPackageJson.dependencies as Record<string, string>) ?? {}));
  const depDiff: string[] = [];
  for (const name of afterDeps) if (!beforeDeps.has(name)) depDiff.push(`  + dependency  ${name}`);
  for (const name of beforeDeps) if (!afterDeps.has(name)) depDiff.push(`  - dependency  ${name}`);

  const changes = [...diffLines(meta, nextMetadata), ...depDiff];

  if (json) {
    const applied = !dryRun && yes;
    printJson(ctx.output, {
      ok: true,
      mode,
      app: meta.app,
      directory: projectDir,
      dryRun,
      applied,
      changes,
      warnings: mutation.warnings,
      plan: {
        required: effectivePlan.required.map((pkg) => pkg.name),
        providers: providerMap(providers),
        country: effectivePlan.country.code,
      },
    });
    if (!applied) return 0;
    writeChanges(projectDir);
    return 0;
  }

  ctx.output.out(ctx.style.bold(`NABA ${mode} — ${meta.app}`));
  ctx.output.out(`  ${ctx.style.gray("project")}  ${projectDir}`);
  ctx.output.out("");
  if (changes.length === 0) {
    ctx.output.out(ctx.style.yellow("No changes."));
  } else {
    for (const line of changes) {
      const colored = line.startsWith("  +")
        ? ctx.style.green(line)
        : line.startsWith("  -")
          ? ctx.style.red(line)
          : line;
      ctx.output.out(colored);
    }
  }
  for (const warning of mutation.warnings) ctx.output.out(`  ${ctx.style.yellow("!")} ${warning}`);
  for (const warning of plan.warnings) ctx.output.out(`  ${ctx.style.yellow("!")} ${warning}`);

  if (dryRun) {
    ctx.output.out("");
    ctx.output.out(ctx.style.green("Dry run: no files were written."));
    return 0;
  }

  if (ctx.interactive && !yes) {
    const { createPrompter } = await import("../ui.js");
    const prompter = await createPrompter();
    try {
      const confirmed = await prompter.confirm("Apply these changes?", true);
      if (!confirmed) {
        ctx.output.out(ctx.style.yellow("Cancelled."));
        return 0;
      }
    } finally {
      prompter.close();
    }
  }

  writeChanges(projectDir);
  ctx.output.out("");
  ctx.output.out(ctx.style.green("Updated naba.config.ts, src/server.ts, package.json and .naba/project.json."));
  ctx.output.out(ctx.style.gray("Run `pnpm install` at the workspace root (or in this project) to link new dependencies, then `pnpm build`."));
  return 0;

  function writeChanges(directory: string): void {
    writeTextFile(join(directory, "naba.config.ts"), renderNabaConfig(ctxRender));
    writeTextFile(join(directory, "src", "server.ts"), renderServer(ctxRender));
    writeTextFile(join(directory, "package.json"), nextPackageJsonText);
    saveProject(directory, nextMetadata);
  }
}

export function runAdd(args: ParsedArgs, ctx: CommandContext): Promise<number> {
  return runMutation("add", args, ctx);
}

export function runRemove(args: ParsedArgs, ctx: CommandContext): Promise<number> {
  return runMutation("remove", args, ctx);
}

// Re-exported for tests.
export { mutate as mutateProject };
