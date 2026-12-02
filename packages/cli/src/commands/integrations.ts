/** `naba integrations status` — configured providers and live/sandbox mode. */

import { join } from "node:path";
import { type ParsedArgs, flagBool } from "../args.js";
import { CliError } from "../errors.js";
import { type CommandContext, printJson, registryOf } from "../context.js";
import { exists, readTextFile } from "../fsutil.js";
import { findProjectDir, loadProject } from "../project.js";
import { liveProvider, missingEnvFor, providerMode } from "../provider-modes.js";
import { keyValue, renderTable, section, type Style } from "../ui.js";

export interface IntegrationStatusRow {
  id: string;
  kind: string;
  package: string;
  configured: boolean;
  mode: "live" | "sandbox";
  liveCapable: boolean;
  liveFactory?: string;
  missingEnv: string[];
}

export interface IntegrationsReport {
  project: string | null;
  app: string | null;
  environment: string;
  live: number;
  sandbox: number;
  providers: IntegrationStatusRow[];
}

function modeLabel(style: Style, row: IntegrationStatusRow): string {
  if (row.mode === "live") return style.green("live");
  return row.liveCapable ? style.yellow("sandbox") : style.gray("sandbox only");
}

export function buildIntegrationsReport(
  ctx: CommandContext,
  projectDir: string | undefined
): IntegrationsReport {
  const registry = registryOf(ctx);
  const project = projectDir !== undefined ? loadProject(projectDir) : undefined;
  const wanted = new Set<string>([
    ...(project?.providers.payments ?? []),
    ...(project?.providers.shipping ?? []),
    ...(project?.providers.sms ?? []),
    ...(project?.providers.email ?? []),
  ]);
  const providers = registry
    .listProviders()
    .filter((provider) => (project ? wanted.has(provider.id) : true))
    .map((provider) => {
      const spec = liveProvider(provider.id);
      const mode = providerMode(provider.id, ctx.env);
      return {
        id: provider.id,
        kind: provider.kind,
        package: provider.package,
        configured: project ? wanted.has(provider.id) : false,
        mode: mode === "live" ? ("live" as const) : ("sandbox" as const),
        liveCapable: spec !== undefined,
        ...(spec ? { liveFactory: spec.factory } : {}),
        missingEnv: missingEnvFor(provider.id, ctx.env),
      };
    })
    .sort((a, b) => a.kind.localeCompare(b.kind) || a.id.localeCompare(b.id));

  const environment =
    projectDir !== undefined
      ? (() => {
          const configPath = join(projectDir, "naba.config.ts");
          if (!exists(configPath)) return "development";
          const source = readTextFile(configPath);
          return /environment\s*:\s*["'](development|production|test)["']/.exec(source)?.[1] ?? "development";
        })()
      : "development";

  return {
    project: projectDir ?? null,
    app: project?.app ?? null,
    environment,
    live: providers.filter((provider) => provider.mode === "live").length,
    sandbox: providers.filter((provider) => provider.mode === "sandbox").length,
    providers,
  };
}

export async function runIntegrations(args: ParsedArgs, ctx: CommandContext): Promise<number> {
  const subcommand = args.positionals[0] ?? "status";
  if (subcommand !== "status") {
    throw new CliError("USAGE", "naba integrations supports only `status`.", {
      hint: "Example: naba integrations status --json",
    });
  }
  const json = flagBool(args.flags, "json");
  const projectDir = findProjectDir(ctx.cwd);
  const report = buildIntegrationsReport(ctx, projectDir);

  if (json) {
    printJson(ctx.output, report);
    return 0;
  }

  const style = ctx.style;
  ctx.output.out(section(style, "NABA integrations"));
  ctx.output.out(
    keyValue(style, [
      ["project", report.project ?? style.gray("no project detected")],
      ["environment", report.environment],
      [
        "mode",
        `${style.green(`${report.live} live`)} · ${style.yellow(`${report.sandbox} sandbox`)} ${style.gray(
          `(${report.providers.filter((provider) => !provider.liveCapable).length} without a live factory)`
        )}`,
      ],
    ])
  );

  if (report.providers.length === 0) {
    ctx.output.out("");
    ctx.output.out(style.gray("  No providers configured in this project."));
    return 0;
  }

  ctx.output.out("");
  ctx.output.out(
    renderTable(
      ["provider", "kind", "mode", "package", "missing env"],
      report.providers.map((provider) => [
        provider.id,
        provider.kind,
        modeLabel(style, provider),
        provider.package,
        provider.missingEnv.length > 0 ? provider.missingEnv.join(", ") : "-",
      ]),
      "  "
    )
  );
  ctx.output.out("");
  ctx.output.out(
    style.gray(
      "Live mode requires every listed env var. Generated servers import sandbox adapters until switched explicitly."
    )
  );
  return 0;
}
