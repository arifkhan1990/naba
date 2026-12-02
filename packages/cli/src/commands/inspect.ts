/** `naba inspect` — canonical project metadata + on-disk dependency status. */

import { join } from "node:path";
import { type ParsedArgs, flagBool } from "../args.js";
import { CliError } from "../errors.js";
import { type CommandContext, printJson, registryOf } from "../context.js";
import { exists } from "../fsutil.js";
import { findProjectDir } from "../project.js";
import { dependencyStatus, loadProject, projectFilePath, type ProjectMetadata } from "../project.js";
import { keyValue, section } from "../ui.js";

export interface InspectReport {
  app: string;
  directory: string;
  metadata: ProjectMetadata;
  modules: Array<{ name: string; status: "installed" | "missing" }>;
  files: { config: boolean; server: boolean; metadata: boolean; packageJson: boolean };
  warnings: string[];
}

export function inspectProject(projectDir: string): InspectReport {
  const metadata = loadProject(projectDir);
  const warnings: string[] = [];
  const modules = metadata.modules.map((name) => ({
    name,
    status: dependencyStatus(projectDir, name) as "installed" | "missing",
  }));
  const files = {
    config: exists(join(projectDir, "naba.config.ts")),
    server: exists(join(projectDir, "src", "server.ts")),
    metadata: exists(projectFilePath(projectDir)),
    packageJson: exists(join(projectDir, "package.json")),
  };
  if (!files.config) warnings.push("naba.config.ts is missing.");
  if (!files.server) warnings.push("src/server.ts is missing.");
  if (!files.packageJson) warnings.push("package.json is missing.");
  const missing = modules.filter((entry) => entry.status === "missing");
  if (missing.length === metadata.modules.length && metadata.modules.length > 0) {
    warnings.push("No plan packages found in node_modules (dependencies are not installed yet).");
  } else if (missing.length > 0) {
    warnings.push(`${missing.length} plan package(s) are not resolvable from this project.`);
  }
  return { app: metadata.app, directory: projectDir, metadata, modules, files, warnings };
}

export async function runInspect(args: ParsedArgs, ctx: CommandContext): Promise<number> {
  const json = flagBool(args.flags, "json");
  const projectDir = findProjectDir(ctx.cwd);
  if (!projectDir) {
    throw new CliError("PROJECT_NOT_FOUND", "No NABA project found in this directory or its parents.", {
      hint: "Run `naba create <dir>` first, then run inspect from inside the project.",
    });
  }
  const registry = registryOf(ctx);
  const report = inspectProject(projectDir);
  if (json) {
    printJson(ctx.output, report);
    return 0;
  }

  const metadata = report.metadata;
  const style = ctx.style;
  const country = registry.getCountry(metadata.country);
  ctx.output.out(section(style, `NABA project: ${metadata.app}`));
  ctx.output.out(
    keyValue(style, [
      ["directory", projectDir],
      [
        "country",
        country
          ? `${country.flag} ${country.name} (${country.code}) · ${country.currency}`
          : metadata.country,
      ],
      ["preset", metadata.preset],
      ["frontend", metadata.frontend],
      ["database", metadata.database],
      ["architecture", metadata.architecture],
      ["created", metadata.createdAt],
      ["updated", metadata.updatedAt],
      ["naba", `v${metadata.nabaVersion}`],
    ])
  );

  ctx.output.out("");
  ctx.output.out(section(style, `Modules (${metadata.modules.length})`));
  for (const entry of report.modules) {
    const badge = entry.status === "installed" ? style.green("ok") : style.yellow("missing");
    ctx.output.out(`  ${badge}  ${entry.name}`);
  }

  ctx.output.out("");
  ctx.output.out(section(style, "Providers"));
  ctx.output.out(
    keyValue(style, [
      ["payments", metadata.providers.payments.join(", ") || style.gray("none")],
      ["shipping", metadata.providers.shipping.join(", ") || style.gray("none")],
      ["sms", metadata.providers.sms.join(", ") || style.gray("none")],
      ["email", metadata.providers.email.join(", ") || style.gray("none")],
    ])
  );

  if (metadata.capabilities.length > 0) {
    ctx.output.out("");
    ctx.output.out(section(style, "Capabilities"));
    ctx.output.out(`  ${metadata.capabilities.join(", ")}`);
  }

  if (report.warnings.length > 0) {
    ctx.output.out("");
    for (const warning of report.warnings) ctx.output.out(`  ${style.yellow("!")} ${warning}`);
  }
  return 0;
}
