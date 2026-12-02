#!/usr/bin/env node
/**
 * NABA CLI entry point.
 *
 * Zero runtime dependencies: argument parsing, prompting and formatting are
 * implemented locally; all install decisions come from @nabasolution/core.
 */

import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseArgs, UsageError, type ParsedArgs } from "./args.js";
import { CliError } from "./errors.js";
import { createContext, printJson, type CommandContext } from "./context.js";
import { frameworkVersion } from "./fsutil.js";
import { createStyle } from "./ui.js";
import { runCreate } from "./commands/create.js";
import { runAdd, runRemove } from "./commands/addremove.js";
import { runAsk } from "./commands/ask.js";
import { runInspect } from "./commands/inspect.js";
import { runDoctor } from "./commands/doctor.js";
import { runBusiness } from "./commands/business.js";
import { runAi } from "./commands/ai.js";
import { runGenerate } from "./commands/generate-module.js";
import { runOptimize } from "./commands/optimize.js";
import { runAudit } from "./commands/audit.js";
import { runIntegrations } from "./commands/integrations.js";
import type { Output, Style } from "./ui.js";

export const VERSION = frameworkVersion();

const MAIN_HELP = `NABA v${VERSION} — country-aware modular full-stack framework

Usage:
  naba <command> [options]

Commands:
  create [directory]     Plan and generate a new project
  add <package...>       Add packages/providers to the current project
  remove <package...>    Remove modules/providers from the current project
  ask "<request>"        Turn a natural-language request into plan changes
  generate module <n>    Scaffold an in-project module with routes and a test
  optimize               Read-only performance and footprint report
  audit                  Read-only security posture report
  integrations status    Provider live/sandbox mode from environment keys
  inspect                Show .naba/project.json and dependency status
  doctor                 Check Node, registry, core/runtime and project health
  business <sub>         list | search <q> | inspect <id> | graph <pkg> | validate
  ai status|generate    AI planner status or propose a module from a request

Global:
  -h, --help             Show help (also: naba <command> --help)
  -v, --version          Print the CLI version
  --json                 Machine-readable output where supported
  --no-color             Disable ANSI colours (NO_COLOR is also honoured)

Examples:
  naba create my-store --country BD --preset ecommerce --yes
  naba create --country US --preset ecommerce --dry-run --yes
  naba ask "add subscriptions and SMS notifications" --dry-run
  naba ai generate "add a wishlist for customers" --dry-run
  naba business search payment
  naba add @nabasolution/auth --dry-run

Run "naba <command> --help" for command-specific flags.`;

const CREATE_HELP = `naba create [directory] — plan and generate a project

Flags:
  --country <code>        Country pack (e.g. BD, US). Default: BD
  --preset <id>           Solution preset. Default: ecommerce
  --name <app-name>       Package/app name. Default: directory basename
  --frontend <framework>  react | vue | svelte | none. Default: react
  --database <provider>   postgresql | mysql | sqlite | memory. Default: postgresql
  --payments <ids>        Comma separated payment provider ids
  --shipping <ids>        Comma separated shipping provider ids
  --sms <ids>             Comma separated SMS provider ids
  --architecture <kind>   modular-monolith | microservices | serverless | hybrid
  --yes                   Never prompt; accept defaults
  --dry-run               Print the resolved plan and write nothing
  --local                 Use workspace:* versions for @nabasolution/* dependencies
  --skip-install          Accepted for CI parity; the CLI never runs installs
  --force                 Allow writing into a non-empty directory
  --json                  Print the plan (and result) as JSON

The plan is produced by @nabasolution/core resolveInstallPlan(); the CLI never
invents packages. Interactive prompts only appear on a TTY without --yes.`;

const ADD_HELP = `naba add <package...> — add packages or providers

Flags:
  --yes        Apply without confirmation
  --dry-run    Show the diff and write nothing
  --json       Machine-readable output

Examples:
  naba add @nabasolution/auth
  naba add @nabasolution/payment-stripe @nabasolution/shipping-usps
  naba add @nabasolution/inventory --dry-run`;

const REMOVE_HELP = `naba remove <package...> — remove modules or providers

Flags:
  --yes        Apply without confirmation
  --dry-run    Show the diff and write nothing
  --json       Machine-readable output

Removing a module required by the preset is allowed with a warning. Core and
runtime cannot be removed.`;

const ASK_HELP = `naba ask "<request>" — natural language to plan changes

Flags:
  --yes        Apply changes to the current project
  --dry-run    Show the proposed diff and write nothing
  --json       Machine-readable output

Offline keyword planning is always used. If NABA_AI_API_KEY and
NABA_AI_BASE_URL are set, an OpenAI-compatible planner is tried first and its
JSON is validated by the deterministic resolver; failures fall back offline.`;

const BUSINESS_HELP = `naba business <subcommand>

  list                     All catalogued domains grouped with status
  search <query>           Match name, description, capabilities, packages
  inspect <id>             Capabilities, packages, dependencies
  graph <package>          Dependency tree for a package
  validate                 Registry (and project) consistency

Flags: --json.`;

const INSPECT_HELP = `naba inspect — project metadata

Reads .naba/project.json, shows country, preset, modules, providers and
whether each plan package is resolvable from node_modules. Flags: --json.`;

const DOCTOR_HELP = `naba doctor — environment and project health

Checks Node >= 22, registry loading, @nabasolution/core and @nabasolution/runtime
resolution, naba.config validity, generated files and installed plan
packages. Flags: --json. Exit code 1 when a required check fails.`;

const AI_HELP = `naba ai status — AI planner configuration

Reports configured/offline, the base URL host and model. Never prints the API
key. Flags: --json.

naba ai generate "<request>" — propose and scaffold a module

Calls the OpenAI-compatible planner with a strict JSON schema
{moduleName, capabilities, summary, routes}. The proposal is validated against
the registry, then the deterministic module scaffold is reused. Existing source
is never edited; src/server.ts wiring is printed.

Flags:
  --dry-run    Preview the proposal and files; write nothing
  --yes        Apply the scaffold (required to write)
  --force      Overwrite an existing scaffold with the same name
  --json       Machine-readable output

Without --yes (or on any AI error) nothing is written; offline heuristics are
used when AI is not configured.`;

const GENERATE_HELP = `naba generate module <name> — scaffold a project module

Creates src/modules/<name>.ts (in-memory service + GET/POST routes) and
test/<name>.test.ts, then updates .naba/project.json. src/server.ts is never
edited: wiring instructions are printed instead.

Flags:
  --capabilities <a,b>  Registry capabilities to record (suggestions otherwise)
  --dry-run             Print the plan and write nothing
  --yes                 Skip the interactive confirmation
  --force               Overwrite an existing scaffold for the same name
  --json                Machine-readable output

Names must be kebab-case. Path separators, "..", reserved names and names over
40 characters are refused.`;

const OPTIMIZE_HELP = `naba optimize — read-only performance report

Reports package/dependency counts, installed modules, cache/queue/search/
realtime packages, estimated route count from src/server.ts (plus src/modules),
frontend dist size and recommendations. Never writes files. Flags: --json.`;

const AUDIT_HELP = `naba audit — read-only security report

Checks literal secrets in naba.config.ts, .env presence and ignore rules,
NABA_AUTH_SECRET strength, rateLimit configuration, sandbox providers, the
database package and lockfile presence. Severities: high, medium, low, info.
Flags: --json.`;

const INTEGRATIONS_HELP = `naba integrations status — provider modes

Table of providers configured in the project (or the catalog outside a project)
with live|sandbox mode based on required environment keys. Missing variables are
listed; generated servers still import sandbox adapters until switched.`;

function commandHelp(command: string | undefined): string | undefined {
  if (command === "create") return CREATE_HELP;
  if (command === "add") return ADD_HELP;
  if (command === "remove") return REMOVE_HELP;
  if (command === "ask") return ASK_HELP;
  if (command === "business") return BUSINESS_HELP;
  if (command === "inspect") return INSPECT_HELP;
  if (command === "doctor") return DOCTOR_HELP;
  if (command === "ai") return AI_HELP;
  if (command === "generate") return GENERATE_HELP;
  if (command === "optimize") return OPTIMIZE_HELP;
  if (command === "audit") return AUDIT_HELP;
  if (command === "integrations") return INTEGRATIONS_HELP;
  return undefined;
}

export interface CliOptions {
  registry?: CommandContext["registry"];
  output?: Output;
  style?: Style;
  interactive?: boolean;
  cwd?: string;
  env?: NodeJS.ProcessEnv;
}

function wantsHelp(args: ParsedArgs): boolean {
  return args.flags.help === true;
}

export async function runCli(argv: readonly string[], options: CliOptions = {}): Promise<number> {
  const ctx = createContext({
    registry: options.registry,
    output: options.output,
    style: options.style,
    interactive: options.interactive,
    cwd: options.cwd,
    env: options.env,
  });

  let args: ParsedArgs;
  try {
    args = parseArgs(argv);
  } catch (error) {
    if (error instanceof UsageError) {
      ctx.output.err(`Error: ${error.message}`);
      return 2;
    }
    throw error;
  }

  if (args.flags["no-color"] === true) {
    ctx.style = createStyle({ enabled: false });
  }

  if (args.flags.version === true) {
    ctx.output.out(VERSION);
    return 0;
  }

  const command = args.positionals[0];
  if (!command) {
    ctx.output.out(MAIN_HELP);
    return 0;
  }

  if (wantsHelp(args)) {
    const help = commandHelp(command) ?? MAIN_HELP;
    ctx.output.out(help);
    return 0;
  }

  if (command === "--version" || command === "-v") {
    ctx.output.out(VERSION);
    return 0;
  }

  // Strip the command so handlers see only their own positionals.
  const restArgs: ParsedArgs = {
    positionals: args.positionals.slice(1),
    flags: args.flags,
  };

  try {
    switch (command) {
      case "create":
        return await runCreate(restArgs, ctx);
      case "add":
        return await runAdd(restArgs, ctx);
      case "remove":
        return await runRemove(restArgs, ctx);
      case "ask":
        return await runAsk(restArgs, ctx);
      case "inspect":
        return await runInspect(restArgs, ctx);
      case "doctor":
        return await runDoctor(restArgs, ctx);
      case "business":
        return await runBusiness(restArgs, ctx);
      case "ai":
        return await runAi(restArgs, ctx);
      case "generate":
        return await runGenerate(restArgs, ctx);
      case "optimize":
        return await runOptimize(restArgs, ctx);
      case "audit":
        return await runAudit(restArgs, ctx);
      case "integrations":
        return await runIntegrations(restArgs, ctx);
      case "help":
        ctx.output.out(commandHelp(args.positionals[1]) ?? MAIN_HELP);
        return 0;
      case "version":
        ctx.output.out(VERSION);
        return 0;
      default:
        throw new CliError("UNKNOWN_COMMAND", `Unknown command "${command}".`, {
          hint: "Run `naba --help` to list commands.",
        });
    }
  } catch (error) {
    if (error instanceof CliError) {
      if (args.flags.json === true) {
        printJson(ctx.output, {
          ok: false,
          code: error.code,
          error: error.message,
          ...(error.hint ? { hint: error.hint } : {}),
        });
      } else {
        ctx.output.err(`Error: ${error.message}`);
        if (error.hint) ctx.output.err(`Hint: ${error.hint}`);
      }
      return error.exitCode;
    }
    if (error instanceof UsageError) {
      ctx.output.err(`Error: ${error.message}`);
      return 2;
    }
    const message = error instanceof Error ? error.message : String(error);
    ctx.output.err(`Unexpected failure: ${message}`);
    if (process.env.NABA_DEBUG === "1" && error instanceof Error && error.stack) {
      ctx.output.err(error.stack);
    }
    return 1;
  }
}

/**
 * True when this module is the process entry point.
 *
 * npm installs `bin` entries as symlinks (and `npx` runs them through one), so
 * comparing `import.meta.url` with `pathToFileURL(argv[1])` misses: Node
 * reports the real path for the module but the symlink path in argv. Resolve
 * both sides before comparing.
 */
function isEntrypoint(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return realpathSync(fileURLToPath(import.meta.url)) === realpathSync(entry);
  } catch {
    return false;
  }
}

const isMain = isEntrypoint();

if (isMain) {
  runCli(process.argv.slice(2))
    .then((code) => {
      process.exitCode = code;
    })
    .catch((error: unknown) => {
      process.stderr.write(`Fatal: ${error instanceof Error ? error.message : String(error)}\n`);
      process.exitCode = 1;
    });
}
