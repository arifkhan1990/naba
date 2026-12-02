/** `naba ai status|generate` — AI planner configuration and proposals. */

import { type ParsedArgs, flagBool } from "../args.js";
import { CliError } from "../errors.js";
import { type CommandContext, printJson } from "../context.js";
import { aiStatus } from "../ai.js";
import { runAiGenerate } from "./ai-generate.js";
import { keyValue, section } from "../ui.js";

export async function runAi(args: ParsedArgs, ctx: CommandContext): Promise<number> {
  const sub = args.positionals[0] ?? "status";
  if (sub === "generate") return runAiGenerate(args, ctx);
  if (sub !== "status") {
    throw new CliError("USAGE", `Unknown ai subcommand "${sub}".`, {
      hint: 'Use: naba ai status | naba ai generate "<request>"',
    });
  }
  const status = aiStatus(ctx.env);
  if (flagBool(args.flags, "json")) {
    printJson(ctx.output, {
      configured: status.configured,
      baseUrlHost: status.baseUrlHost,
      model: status.model,
      reason: status.reason,
    });
    return 0;
  }

  ctx.output.out(section(ctx.style, "NABA AI planner"));
  if (status.configured) {
    ctx.output.out(
      keyValue(ctx.style, [
        ["status", ctx.style.green("configured")],
        ["host", status.baseUrlHost ?? ""],
        ["model", status.model ?? ""],
        ["mode", "OpenAI-compatible chat completions"],
      ])
    );
    ctx.output.out("");
    ctx.output.out(
      ctx.style.gray(
        "Only the request text and public registry vocabulary are sent. Results are always validated by the deterministic resolver."
      )
    );
  } else {
    ctx.output.out(
      keyValue(ctx.style, [
        ["status", ctx.style.yellow("offline")],
        ["reason", status.reason ?? "not configured"],
      ])
    );
    ctx.output.out("");
    ctx.output.out("Set NABA_AI_API_KEY and NABA_AI_BASE_URL to enable AI-assisted `naba ask`.");
    ctx.output.out(ctx.style.gray("Offline heuristics keep working without configuration."));
  }
  return 0;
}
