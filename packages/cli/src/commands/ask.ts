/** `naba ask` — natural language intent -> validated plan changes. */

import { join } from "node:path";
import type { NabaRegistry, ProjectRequest, ProviderCatalogEntry } from "@nabasolution/core";
import { type ParsedArgs, flagBool } from "../args.js";
import { CliError } from "../errors.js";
import { type CommandContext, printJson, registryOf } from "../context.js";
import { exists, readJsonFile, writeTextFile } from "../fsutil.js";
import { planIntent, type Intent } from "../heuristics.js";
import { aiStatus, requestAiIntent } from "../ai.js";
import {
  applyRemovals,
  findProjectDir,
  loadProject,
  metadataFromPlan,
  requestFromMetadata,
  saveProject,
  type ProjectMetadata,
} from "../project.js";
import { formatPlan, providerMap, resolvePlan, selectedProviders } from "../plan.js";
import { renderNabaConfig, renderPackageJson, renderServer, type RenderContext } from "../render.js";
import { mergePackageJson, usesWorkspaceVersions } from "../packagejson.js";

function addProvider(request: ProjectRequest, kind: ProviderCatalogEntry["kind"], id: string): boolean {
  const list = kind === "payment" ? request.payments : kind === "shipping" ? request.shipping : kind === "sms" ? request.sms : request.email;
  if ((list ?? []).includes(id)) return false;
  const next = [...(list ?? []), id];
  if (kind === "payment") request.payments = next;
  else if (kind === "shipping") request.shipping = next;
  else if (kind === "sms") request.sms = next;
  else request.email = next;
  return true;
}

interface AskMerge {
  intent: Intent;
  usedAi: boolean;
  aiNote?: string;
}

async function mergeIntent(
  text: string,
  registry: NabaRegistry,
  ctx: CommandContext
): Promise<AskMerge> {
  const heuristic = planIntent(text, registry);
  const status = aiStatus(ctx.env);
  if (!status.configured) {
    return { intent: heuristic, usedAi: false };
  }
  const result = await requestAiIntent(text, registry, { env: ctx.env });
  if (!result.ok || !result.intent) {
    return {
      intent: heuristic,
      usedAi: false,
      aiNote: `AI planner unavailable (${result.error ?? "unknown error"}); used offline heuristics.`,
    };
  }

  const merged: Intent = {
    country: result.intent.country ?? heuristic.country,
    preset: result.intent.preset ?? heuristic.preset,
    addPackages: [...new Set([...result.intent.addPackages, ...heuristic.addPackages])],
    addProviders: [...heuristic.addProviders],
    providerKinds: [...heuristic.providerKinds],
    notes: [...heuristic.notes, ...result.intent.warnings],
    matched: [...heuristic.matched],
  };
  for (const id of result.intent.addProviders) {
    const provider = registry.getProvider(id);
    if (provider && !merged.addProviders.some((entry) => entry.id === id)) {
      merged.addProviders.push({ id: provider.id, kind: provider.kind, label: provider.label });
    }
  }
  return { intent: merged, usedAi: true };
}

function describeChange(label: string, before: string, after: string): string | undefined {
  if (before === after) return undefined;
  return `  ~ ${label}  ${before} → ${after}`;
}

interface AskDiff {
  lines: string[];
  moduleAdds: string[];
  moduleRemovals: string[];
  providerAdds: Array<{ kind: string; id: string }>;
}

function buildDiff(
  meta: ProjectMetadata | undefined,
  request: ProjectRequest,
  effectivePlanModules: string[],
  selectedProviderIds: { payments: string[]; shipping: string[]; sms: string[]; email: string[] }
): AskDiff {
  const lines: string[] = [];
  const before = new Set(meta?.modules ?? []);
  const after = new Set(effectivePlanModules);
  const moduleAdds = [...after].filter((name) => !before.has(name));
  const moduleRemovals = [...before].filter((name) => !after.has(name));

  if (meta) {
    const countryLine = describeChange("country", meta.country, request.country.toUpperCase());
    if (countryLine) lines.push(countryLine);
    const presetLine = describeChange("preset", meta.preset, request.preset);
    if (presetLine) lines.push(presetLine);
  }
  for (const name of moduleAdds) lines.push(`  + module  ${name}`);
  for (const name of moduleRemovals) lines.push(`  - module  ${name}`);

  const providerAdds: Array<{ kind: string; id: string }> = [];
  for (const kind of ["payments", "shipping", "sms", "email"] as const) {
    const beforeIds = meta?.providers[kind] ?? [];
    for (const id of selectedProviderIds[kind]) {
      if (!beforeIds.includes(id)) {
        lines.push(`  + ${kind}  ${id}`);
        providerAdds.push({ kind, id });
      }
    }
  }
  return { lines, moduleAdds, moduleRemovals, providerAdds };
}

/** Fill provider kinds mentioned in prose ("SMS") with the country defaults. */
function applyKindDefaults(
  request: ProjectRequest,
  registry: NabaRegistry,
  kinds: ProviderCatalogEntry["kind"][]
): void {
  const country = registry.getCountry(request.country);
  if (!country) return;
  for (const kind of kinds) {
    const current =
      kind === "payment"
        ? (request.payments ?? [])
        : kind === "shipping"
          ? (request.shipping ?? [])
          : kind === "sms"
            ? (request.sms ?? [])
            : (request.email ?? []);
    if (current.length > 0) continue;
    const available = registry.listProviders(kind, country.code).map((provider) => provider.id);
    const preferred =
      kind === "payment"
        ? country.payments
        : kind === "shipping"
          ? country.shipping
          : kind === "sms"
            ? country.sms
            : [];
    const chosen = preferred.filter((id) => available.includes(id));
    for (const id of chosen.length > 0 ? chosen : available.slice(0, 1)) {
      addProvider(request, kind, id);
    }
  }
}

export async function runAsk(args: ParsedArgs, ctx: CommandContext): Promise<number> {
  const json = flagBool(args.flags, "json");
  const yes = flagBool(args.flags, "yes");
  const dryRun = flagBool(args.flags, "dry-run");
  const text = args.positionals.join(" ").trim();
  if (text.length === 0) {
    throw new CliError("USAGE", "naba ask requires a request in quotes.", {
      hint: 'Example: naba ask "add subscriptions and SMS notifications"',
    });
  }

  const registry = registryOf(ctx);
  const projectDir = findProjectDir(ctx.cwd);
  const meta = projectDir ? loadProject(projectDir) : undefined;

  const { intent, usedAi, aiNote } = await mergeIntent(text, registry, ctx);

  const defaults: ProjectRequest = {
    country: registry.getCountry("BD") ? "BD" : (registry.listCountries()[0]?.code ?? "BD"),
    preset: registry.getPreset("ecommerce") ? "ecommerce" : (registry.data.presets[0]?.id ?? "ecommerce"),
    frontend: "react",
    database: "memory",
    architecture: "modular-monolith",
    modules: [],
  };
  const request: ProjectRequest = meta ? requestFromMetadata(meta) : defaults;
  request.modules = [...(request.modules ?? [])];
  if (intent.country) request.country = intent.country;
  if (intent.preset) request.preset = intent.preset;

  for (const name of intent.addPackages) {
    if (!request.modules.includes(name)) request.modules.push(name);
  }
  for (const provider of intent.addProviders) {
    addProvider(request, provider.kind, provider.id);
  }
  applyKindDefaults(request, registry, intent.providerKinds);

  const plan = resolvePlan(request, registry);
  if (!plan.ok) {
    const errors = plan.errors.length > 0 ? plan.errors : ["Unknown resolver error."];
    if (json) {
      printJson(ctx.output, { ok: false, errors, warnings: plan.warnings });
      return 1;
    }
    ctx.output.err(ctx.style.red("Could not build a valid plan from that request:"));
    for (const error of errors) ctx.output.err(`  - ${error}`);
    return 1;
  }

  const removed = meta?.removed ?? [];
  const effectivePlan = applyRemovals(plan, removed);
  const providers = selectedProviders(effectivePlan, registry);
  const providerIds = providerMap(providers);
  const diff = buildDiff(meta, request, effectivePlan.required.map((pkg) => pkg.name), providerIds);

  const notes = [...intent.notes];
  if (aiNote) notes.push(aiNote);
  if (intent.matched.length > 0) {
    // Matched terms are useful context but not an error.
    notes.push(`Matched: ${intent.matched.join(", ")}`);
  }

  if (json) {
    printJson(ctx.output, {
      ok: true,
      request: text,
      usedAi,
      ai: aiStatus(ctx.env),
      intent: {
        country: intent.country,
        preset: intent.preset,
        addPackages: intent.addPackages,
        addProviders: intent.addProviders.map((provider) => provider.id),
      },
      changes: diff.lines,
      notes,
      applied: Boolean(meta && yes && !dryRun),
      plan: {
        country: plan.country.code,
        preset: plan.preset.id,
        required: effectivePlan.required.map((pkg) => pkg.name),
        providers: providerIds,
        warnings: plan.warnings,
      },
    });
    if (!meta || dryRun || !yes) return 0;
  } else {
    ctx.output.out(ctx.style.bold("NABA ask"));
    ctx.output.out(`  ${ctx.style.gray("request")}  ${text}`);
    ctx.output.out(`  ${ctx.style.gray("planner")}  ${usedAi ? "AI + deterministic validation" : "offline heuristics"}`);
    ctx.output.out("");

    if (!meta) {
      const flags = [
        `--country ${request.country}`,
        `--preset ${request.preset ?? "ecommerce"}`,
        ...(providerIds.payments.length > 0 ? [`--payments ${providerIds.payments.join(",")}`] : []),
        ...(providerIds.shipping.length > 0 ? [`--shipping ${providerIds.shipping.join(",")}`] : []),
        ...((providerIds.sms ?? []).length > 0 ? [`--sms ${(providerIds.sms ?? []).join(",")}`] : []),
      ];
      ctx.output.out(ctx.style.gray("No project in this directory. Create one with:"));
      ctx.output.out(`  naba create my-app ${flags.join(" ")} --yes`);
      ctx.output.out("");
      ctx.output.out(
        formatPlan(ctx.style, effectivePlan, {
          providers,
          directory: "(dry run — no project)",
        })
      );
    } else if (diff.lines.length === 0) {
      ctx.output.out(ctx.style.yellow("No plan changes from that request."));
    } else {
      ctx.output.out(ctx.style.bold("Proposed changes:"));
      for (const line of diff.lines) {
        ctx.output.out(
          line.startsWith("  +")
            ? ctx.style.green(line)
            : line.startsWith("  -")
              ? ctx.style.red(line)
              : line
        );
      }
    }

    if (notes.length > 0) {
      ctx.output.out("");
      for (const note of notes) ctx.output.out(`  ${ctx.style.yellow("!")} ${note}`);
    }

    if (meta && (!yes || dryRun)) {
      ctx.output.out("");
      ctx.output.out(
        ctx.style.gray(
          dryRun ? "Dry run: nothing written." : "Preview only. Re-run with --yes to apply these changes."
        )
      );
    }
    if (!meta || dryRun || !yes) return 0;
  }

  if (!meta || !projectDir) return 0;

  const effectivePlanForMetadata = effectivePlan;
  const nextMetadata = metadataFromPlan(effectivePlanForMetadata, registry, {
    app: meta.app,
    removed,
    createdAt: meta.createdAt,
  });
  nextMetadata.updatedAt = new Date().toISOString();

  const renderContext: RenderContext = {
    app: meta.app,
    plan: effectivePlanForMetadata,
    registry,
    providers,
  };
  const existingPackageJsonPath = join(projectDir, "package.json");
  const existingPackageJson = exists(existingPackageJsonPath)
    ? readJsonFile<Record<string, unknown>>(existingPackageJsonPath)
    : undefined;
  const local = usesWorkspaceVersions(existingPackageJson);
  const generated = JSON.parse(
    renderPackageJson({ app: meta.app, plan: effectivePlanForMetadata, local })
  ) as Record<string, unknown>;
  const merged = mergePackageJson(existingPackageJson, generated);

  writeTextFile(join(projectDir, "naba.config.ts"), renderNabaConfig(renderContext));
  writeTextFile(join(projectDir, "src", "server.ts"), renderServer(renderContext));
  writeTextFile(existingPackageJsonPath, `${JSON.stringify(merged, null, 2)}\n`);
  saveProject(projectDir, nextMetadata);

  if (!json) {
    ctx.output.out(ctx.style.green("Applied changes to naba.config.ts, src/server.ts, package.json and .naba/project.json."));
  }
  return 0;
}
