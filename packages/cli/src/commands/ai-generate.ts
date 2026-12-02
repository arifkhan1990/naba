/**
 * `naba ai generate "<request>"` — AI proposal + deterministic scaffold.
 *
 * The model only proposes metadata (name, capabilities, summary, route list).
 * All file content still comes from the deterministic `generate module`
 * scaffold. Existing source is never modified and nothing is written without
 * `--yes` and without `--dry-run`.
 */

import type { NabaRegistry } from "@nabasolution/core";
import { type ParsedArgs, flagBool } from "../args.js";
import { CliError } from "../errors.js";
import { type CommandContext, printJson, registryOf } from "../context.js";
import { findTemplatesRoot, CLI_ROOT } from "../fsutil.js";
import { findProjectDir } from "../project.js";
import { heuristicProposal, requestAiProposal, type AiProposal } from "../ai.js";
import {
  scaffoldModule,
  type ScaffoldResult,
} from "./generate-module.js";
import { renderTable } from "../ui.js";

export interface AiGenerateOutcome {
  proposal: AiProposal;
  preview: ScaffoldResult;
  warnings: string[];
}

export async function prepareAiProposal(
  text: string,
  projectDir: string,
  registry: NabaRegistry,
  options: {
    env?: NodeJS.ProcessEnv;
    fetchImpl?: typeof fetch;
    timeoutMs?: number;
    force?: boolean;
    templatesRoot?: string;
  } = {}
): Promise<AiGenerateOutcome> {
  const ai = await requestAiProposal(text, registry, {
    env: options.env,
    ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
    ...(options.timeoutMs ? { timeoutMs: options.timeoutMs } : {}),
  });
  const proposal = ai.ok && ai.proposal !== undefined
    ? ai.proposal
    : heuristicProposal(text, registry, ai.error);
  const warnings = [...proposal.warnings];
  if (ai.ok && ai.proposal !== undefined && ai.proposal.capabilities.length === 0) {
    warnings.push("The AI proposal did not select any registry capability.");
  }

  const preview = scaffoldModule({
    projectDir,
    name: proposal.moduleName,
    registry,
    capabilities: proposal.capabilities,
    force: options.force,
    dryRun: true,
    templatesRoot: options.templatesRoot ?? findTemplatesRoot(CLI_ROOT),
  });

  return { proposal, preview, warnings };
}

export interface AiGenerateOverrides {
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  env?: NodeJS.ProcessEnv;
}

export async function runAiGenerate(
  args: ParsedArgs,
  ctx: CommandContext,
  overrides: AiGenerateOverrides = {}
): Promise<number> {
  const text = args.positionals.slice(1).join(" ").trim();
  if (text.length === 0) {
    throw new CliError("USAGE", 'naba ai generate requires a request string.', {
      hint: 'Example: naba ai generate "add a wishlist for customers" --yes',
    });
  }

  const json = flagBool(args.flags, "json");
  const dryRun = flagBool(args.flags, "dry-run");
  const yes = flagBool(args.flags, "yes");
  const force = flagBool(args.flags, "force");

  const projectDir = findProjectDir(ctx.cwd);
  if (!projectDir) {
    throw new CliError("PROJECT_NOT_FOUND", "No NABA project found in this directory or its parents.", {
      hint: "Run `naba ai generate` inside a project created by `naba create`.",
    });
  }
  const registry = registryOf(ctx);

  const outcome = await prepareAiProposal(text, projectDir, registry, {
    env: overrides.env ?? ctx.env,
    force,
    ...(overrides.fetchImpl ? { fetchImpl: overrides.fetchImpl } : {}),
    ...(overrides.timeoutMs ? { timeoutMs: overrides.timeoutMs } : {}),
  });
  const applied = yes && !dryRun;

  if (applied) {
    scaffoldModule({
      projectDir,
      name: outcome.proposal.moduleName,
      registry,
      capabilities: outcome.proposal.capabilities,
      force,
      dryRun: false,
      templatesRoot: findTemplatesRoot(CLI_ROOT),
    });
  }

  if (json) {
    printJson(ctx.output, {
      ok: true,
      source: outcome.proposal.source,
      applied,
      dryRun,
      approvalRequired: !yes,
      moduleName: outcome.proposal.moduleName,
      capabilities: outcome.proposal.capabilities,
      summary: outcome.proposal.summary,
      routes: outcome.proposal.routes,
      files: outcome.preview.files.map((file) => file.path),
      wiring: outcome.preview.wiring,
      wired: outcome.preview.wired,
      warnings: outcome.warnings,
    });
    return 0;
  }

  const style = ctx.style;
  ctx.output.out(style.bold(`NABA AI module proposal — ${outcome.proposal.moduleName}`));
  ctx.output.out(`  ${style.gray("project")}  ${projectDir}`);
  ctx.output.out(`  ${style.gray("source")}   ${outcome.proposal.source === "ai" ? "AI proposal" : "offline heuristics"}`);
  ctx.output.out("");
  ctx.output.out(style.bold("Summary"));
  ctx.output.out(`  ${outcome.proposal.summary}`);
  ctx.output.out("");
  ctx.output.out(style.bold("Routes"));
  ctx.output.out(
    renderTable(
      ["method", "path", "purpose"],
      outcome.proposal.routes.map((route) => [route.method, route.path, route.purpose]),
      "  "
    )
  );
  if (outcome.proposal.capabilities.length > 0) {
    ctx.output.out("");
    ctx.output.out(`  ${style.gray("capabilities")}  ${outcome.proposal.capabilities.join(", ")}`);
  }
  ctx.output.out("");
  for (const file of outcome.preview.files) {
    ctx.output.out(`  ${applied ? style.green("create") : style.yellow("plan")}  ${file.path}`);
  }
  for (const warning of outcome.warnings) {
    ctx.output.out(`  ${style.yellow("!")} ${warning}`);
  }
  ctx.output.out("");
  if (outcome.preview.wired) {
    ctx.output.out(style.green("src/server.ts already imports this module."));
  } else {
    ctx.output.out(style.bold("Wire it into src/server.ts:"));
    outcome.preview.wiring.forEach((line, index) => {
      ctx.output.out(`  ${index + 1}. ${line}`);
    });
  }
  ctx.output.out("");
  if (applied) {
    ctx.output.out(style.green("Scaffold written. Run `pnpm build` and `pnpm test`."));
  } else if (dryRun) {
    ctx.output.out(style.green("Dry run: no files were written."));
  } else {
    ctx.output.out(style.yellow("No files were written. Re-run with --yes to apply this proposal."));
  }
  return 0;
}
