/** `naba create` — plan, confirm, generate. */

import { basename, relative, resolve } from "node:path";
import type {
  Architecture,
  DatabaseProvider,
  FrontendFramework,
  NabaRegistry,
  ProjectRequest,
  ProviderCatalogEntry,
} from "@nabasolution/core";
import { type ParsedArgs, flagBool, flagString, splitList } from "../args.js";
import { CliError } from "../errors.js";
import { type CommandContext, printJson, registryOf } from "../context.js";
import { findRepoRoot, findTemplatesRoot, frameworkVersion, slugify, CLI_ROOT } from "../fsutil.js";
import { generateProject, isInsideFrameworkRepo } from "../generate.js";
import { assertPlanOk, formatPlan, planJson, providerMap, resolvePlan, selectedProviders } from "../plan.js";
import { createPrompter, type Prompter } from "../ui.js";

const FRONTENDS: FrontendFramework[] = ["react", "vue", "svelte", "none"];
const DATABASES: DatabaseProvider[] = ["postgresql", "mysql", "sqlite", "memory"];
const ARCHITECTURES: Architecture[] = ["modular-monolith", "microservices", "serverless", "hybrid"];

function failJson(ctx: CommandContext, value: Record<string, unknown>): number {
  printJson(ctx.output, value);
  return 1;
}

function checkEnum<T extends string>(value: string, allowed: readonly T[], flag: string): T {
  if (!(allowed as readonly string[]).includes(value)) {
    throw new CliError(
      "INVALID_FLAG",
      `Invalid --${flag} value "${value}". Expected one of: ${allowed.join(", ")}.`
    );
  }
  return value as T;
}

function providerDefaults(
  registry: NabaRegistry,
  country: string,
  kind: ProviderCatalogEntry["kind"]
): string[] {
  const definition = registry.getCountry(country);
  if (!definition) return [];
  const available = registry.listProviders(kind, country).map((provider) => provider.id);
  const preferred = kind === "payment" ? definition.payments : kind === "shipping" ? definition.shipping : definition.sms;
  const valid = preferred.filter((id) => available.includes(id));
  return valid.length > 0 ? valid : available.slice(0, 1);
}

function validateProviders(
  registry: NabaRegistry,
  ids: string[],
  kind: ProviderCatalogEntry["kind"]
): string[] {
  const result: string[] = [];
  for (const id of ids) {
    const provider = registry.getProvider(id, kind);
    if (!provider) {
      const available = registry.listProviders(kind).map((entry) => entry.id);
      throw new CliError(
        "UNKNOWN_PROVIDER",
        `Unknown ${kind} provider "${id}". Available: ${available.join(", ") || "none"}.`
      );
    }
    if (!result.includes(provider.id)) result.push(provider.id);
  }
  return result;
}

function countryDefault(registry: NabaRegistry): string {
  if (registry.getCountry("BD")) return "BD";
  const first = registry.listCountries()[0];
  if (!first) throw new CliError("EMPTY_REGISTRY", "The registry contains no countries.");
  return first.code;
}

/**
 * workspace:* only resolves for directories matched by pnpm-workspace.yaml
 * (packages and examples globs). Being inside the repository is not
 * enough: a project generated at the repo root would break pnpm install.
 */
function isWorkspaceMemberPath(repoRoot: string, targetDir: string): boolean {
  const rel = relative(repoRoot, targetDir).replaceAll("\\", "/");
  if (rel.startsWith("..") || rel === "") return false;
  return rel.startsWith("examples/") || rel.startsWith("apps/") || rel.startsWith("packages/");
}

function presetDefault(registry: NabaRegistry): string {
  if (registry.getPreset("ecommerce")) return "ecommerce";
  const first = registry.data.presets[0];
  if (!first) throw new CliError("EMPTY_REGISTRY", "The registry contains no presets.");
  return first.id;
}

interface CreateInput {
  request: ProjectRequest;
  appName: string;
  targetDir: string;
}

async function promptForInput(
  registry: NabaRegistry,
  ctx: CommandContext,
  partial: {
    country?: string | undefined;
    preset?: string | undefined;
    name?: string | undefined;
    frontend?: string | undefined;
    database?: string | undefined;
    payments: string[] | undefined;
    shipping: string[] | undefined;
  },
  prompter: Prompter
): Promise<{
  country: string;
  preset: string;
  name: string;
  frontend: FrontendFramework;
  database: DatabaseProvider;
  payments: string[];
  shipping: string[];
}> {
  const countries = registry.listCountries();
  let country = partial.country;
  if (!country) {
    const fallback = countryDefault(registry);
    country = await prompter.select(
      "Country pack",
      countries.map((definition) => ({
        value: definition.code,
        label: `${definition.flag} ${definition.name} — ${definition.currency}`,
      })),
      fallback
    );
  }

  let preset = partial.preset;
  if (!preset) {
    preset = await prompter.select(
      "Solution preset",
      registry.data.presets.map((entry) => ({ value: entry.id, label: `${entry.name} — ${entry.description}` })),
      presetDefault(registry)
    );
  }

  let name = partial.name;
  if (!name) {
    const fallback = slugify(basename(ctx.cwd) === "." ? "naba-app" : basename(ctx.cwd));
    name = slugify(await prompter.ask("App name", fallback === "naba-app" ? "naba-app" : fallback));
  }

  const frontendRaw =
    partial.frontend ??
    (await prompter.select(
      "Frontend",
      FRONTENDS.map((value) => ({ value, label: value })),
      "react"
    ));
  const databaseRaw =
    partial.database ??
    (await prompter.select(
      "Database",
      DATABASES.map((value) => ({ value, label: value })),
      "postgresql"
    ));

  const paymentChoices = registry.listProviders("payment", country).map((provider) => ({
    value: provider.id,
    label: `${provider.label} (${provider.id})`,
  }));
  const shippingChoices = registry.listProviders("shipping", country).map((provider) => ({
    value: provider.id,
    label: `${provider.label} (${provider.id})`,
  }));

  const payments =
    partial.payments ??
    (paymentChoices.length > 0
      ? await prompter.multiSelect("Payment providers", paymentChoices, providerDefaults(registry, country, "payment"))
      : []);
  const shipping =
    partial.shipping ??
    (shippingChoices.length > 0
      ? await prompter.multiSelect(
          "Shipping providers",
          shippingChoices,
          providerDefaults(registry, country, "shipping")
        )
      : []);

  return {
    country,
    preset,
    name,
    frontend: checkEnum(frontendRaw, FRONTENDS, "frontend"),
    database: checkEnum(databaseRaw, DATABASES, "database"),
    payments,
    shipping,
  };
}

function buildRequest(input: {
  country: string;
  preset: string;
  frontend: FrontendFramework;
  database: DatabaseProvider;
  architecture: Architecture;
  payments: string[];
  shipping: string[];
  sms: string[];
}): ProjectRequest {
  const request: ProjectRequest = {
    country: input.country,
    preset: input.preset,
    frontend: input.frontend,
    database: input.database,
    architecture: input.architecture,
  };
  if (input.payments.length > 0) request.payments = input.payments;
  if (input.shipping.length > 0) request.shipping = input.shipping;
  if (input.sms.length > 0) request.sms = input.sms;
  return request;
}

export function nextSteps(appName: string, targetDir: string, local: boolean, webIncluded: boolean): string[] {
  const lines: string[] = [];
  lines.push("Next steps:");
  lines.push(`  cd ${targetDir}`);
  lines.push("  pnpm install");
  lines.push("  pnpm dev");
  if (webIncluded) {
    lines.push("  # storefront");
    lines.push("  cd apps/web && npm install && npm run dev");
  }
  if (local) {
    lines.push("");
    lines.push("  This project uses workspace:* dependencies. Run installs from the monorepo root.");
  } else {
    lines.push("");
    lines.push(`  Dependencies install @nabasolution/* v${frameworkVersion()} from npm.`);
    lines.push("  Inside the NABA monorepo, re-run with --local to use workspace packages.");
  }
  lines.push("");
  lines.push(`  naba inspect        # project metadata (from ${appName}/)`);
  return lines;
}

export async function runCreate(args: ParsedArgs, ctx: CommandContext): Promise<number> {
  const registry = registryOf(ctx);
  const json = flagBool(args.flags, "json");
  const yes = flagBool(args.flags, "yes");
  const dryRun = flagBool(args.flags, "dry-run");
  const force = flagBool(args.flags, "force");
  const localFlag = flagBool(args.flags, "local");
  const skipInstall = flagBool(args.flags, "skip-install");

  const dirArg = args.positionals[0];
  const explicitName = flagString(args.flags, "name");

  const countryFlag = flagString(args.flags, "country")?.toUpperCase();
  const presetFlag = flagString(args.flags, "preset")?.toLowerCase();
  const frontendFlag = flagString(args.flags, "frontend");
  const databaseFlag = flagString(args.flags, "database");
  const architectureFlag = flagString(args.flags, "architecture");
  const paymentsFlag = splitList(flagString(args.flags, "payments")).map((id) => id.toLowerCase());
  const shippingFlag = splitList(flagString(args.flags, "shipping")).map((id) => id.toLowerCase());
  const smsFlag = splitList(flagString(args.flags, "sms")).map((id) => id.toLowerCase());

  if (countryFlag && !registry.getCountry(countryFlag)) {
    const available = registry.listCountries().map((definition) => definition.code).join(", ");
    throw new CliError(
      "UNKNOWN_COUNTRY",
      `Unknown country "${countryFlag}". Available country packs: ${available}.`
    );
  }
  if (presetFlag && !registry.getPreset(presetFlag)) {
    const available = registry.data.presets.map((preset) => preset.id).join(", ");
    throw new CliError("UNKNOWN_PRESET", `Unknown preset "${presetFlag}". Available presets: ${available}.`);
  }

  let prompter: Prompter | undefined;
  const shouldPrompt = ctx.interactive && !yes && !json;
  try {
    let country = countryFlag;
    let preset = presetFlag;
    let appName = explicitName ? slugify(explicitName) : dirArg ? slugify(basename(dirArg)) : undefined;
    let frontend = frontendFlag ? checkEnum(frontendFlag, FRONTENDS, "frontend") : undefined;
    let database = databaseFlag ? checkEnum(databaseFlag, DATABASES, "database") : undefined;
    let payments = paymentsFlag.length > 0 ? validateProviders(registry, paymentsFlag, "payment") : undefined;
    let shipping = shippingFlag.length > 0 ? validateProviders(registry, shippingFlag, "shipping") : undefined;
    const sms = smsFlag.length > 0 ? validateProviders(registry, smsFlag, "sms") : [];

    if (shouldPrompt) {
      prompter = await createPrompter();
      const input = await promptForInput(
        registry,
        ctx,
        { country, preset, name: appName, frontend, database, payments, shipping },
        prompter
      );
      country = input.country;
      preset = input.preset;
      appName = slugify(input.name);
      frontend = input.frontend;
      database = input.database;
      payments = input.payments;
      shipping = input.shipping;
    }

    country = country ?? countryDefault(registry);
    preset = preset ?? presetDefault(registry);
    appName = appName ?? "naba-app";
    frontend = frontend ?? "react";
    database = database ?? "postgresql";

    const request = buildRequest({
      country,
      preset,
      frontend,
      database,
      architecture: architectureFlag
        ? checkEnum(architectureFlag, ARCHITECTURES, "architecture")
        : "modular-monolith",
      payments: payments ?? [],
      shipping: shipping ?? [],
      sms,
    });

    const plan = resolvePlan(request, registry);
    const targetDir = resolve(ctx.cwd, dirArg ?? appName);
    const monorepoRoot = findRepoRoot(ctx.cwd) ?? findRepoRoot(targetDir);
    const local =
      localFlag ||
      (isInsideFrameworkRepo(monorepoRoot, targetDir) &&
        monorepoRoot !== undefined &&
        isWorkspaceMemberPath(monorepoRoot, targetDir));
    const providers = selectedProviders(plan, registry);

    if (json) {
      if (!plan.ok) {
        return failJson(ctx, {
          ok: false,
          app: appName,
          directory: targetDir,
          plan: planJson(plan),
          errors: plan.errors,
        });
      }
    } else {
      ctx.output.out(
        formatPlan(ctx.style, plan, {
          app: appName,
          directory: targetDir,
          local,
          providers,
        })
      );
      if (!plan.ok) {
        ctx.output.err("");
        ctx.output.err(ctx.style.red("Plan contains errors; nothing was generated."));
        return 1;
      }
    }

    assertPlanOk(plan);

    const planPayload = {
      ok: true,
      app: appName,
      directory: targetDir,
      local,
      providers: providerMap(providers),
      plan: planJson(plan),
    };

    if (dryRun) {
      if (json) printJson(ctx.output, { ...planPayload, dryRun: true });
      else {
        ctx.output.out("");
        ctx.output.out(ctx.style.green("Dry run: no files were written."));
        ctx.output.out(
          ctx.style.gray(
            "Run the same command without --dry-run to generate the project."
          )
        );
      }
      return 0;
    }

    if (shouldPrompt && prompter) {
      const confirmed = await prompter.confirm("Create this project?", true);
      if (!confirmed) {
        if (json) printJson(ctx.output, { ...planPayload, ok: false, cancelled: true });
        else ctx.output.out(ctx.style.yellow("Cancelled. No files were written."));
        return 0;
      }
    }

    const result = generateProject({
      targetDir,
      app: appName,
      plan,
      registry,
      local,
      force,
      templatesRoot: findTemplatesRoot(CLI_ROOT),
    });

    if (json) {
      printJson(ctx.output, {
        ...planPayload,
        files: result.files,
        webIncluded: result.webIncluded,
        warnings: [...plan.warnings, ...result.warnings],
        skippedInstall: skipInstall,
      });
      return 0;
    }

    ctx.output.out("");
    ctx.output.out(
      `${ctx.style.green("Created")} ${ctx.style.bold(appName)} in ${targetDir} ${ctx.style.gray(
        `(${result.files.length} files)`
      )}`
    );
    if (result.webIncluded) ctx.output.out(`  ${ctx.style.green("+")} apps/web storefront`);
    for (const warning of [...plan.warnings, ...result.warnings]) {
      ctx.output.out(`  ${ctx.style.yellow("!")} ${warning}`);
    }
    ctx.output.out("");
    if (skipInstall) {
      ctx.output.out(ctx.style.gray("Install skipped (--skip-install)."));
      ctx.output.out("");
    }
    ctx.output.out(
      nextSteps(appName, targetDir, local, result.webIncluded)
        .map((line) => (line.startsWith("Next steps") ? ctx.style.bold(line) : line))
        .join("\n")
    );
    return 0;
  } finally {
    prompter?.close();
  }
}
