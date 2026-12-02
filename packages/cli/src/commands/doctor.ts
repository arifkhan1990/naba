/** `naba doctor` — environment, registry, project and dependency health. */

import { join } from "node:path";
import { validateConfig, type NabaConfig } from "@nabasolution/core";
import { type ParsedArgs, flagBool } from "../args.js";
import { type CommandContext, printJson, registryOf } from "../context.js";
import { exists, findRepoRoot } from "../fsutil.js";
import { dependencyStatus, findProjectDir, loadProject, requestFromMetadata } from "../project.js";
import { resolvePlan } from "../plan.js";
import { statusBadge, type Style } from "../ui.js";

export type CheckStatus = "ok" | "warn" | "fail";

export interface DoctorCheck {
  name: string;
  status: CheckStatus;
  detail: string;
}

function checkNode(): DoctorCheck {
  const raw = process.versions.node;
  const major = Number.parseInt(raw.split(".")[0] ?? "0", 10);
  if (major >= 22) return { name: "node", status: "ok", detail: `v${raw} (>= 22)` };
  return { name: "node", status: "fail", detail: `v${raw} is too old; NABA requires Node.js >= 22` };
}

function resolveModule(specifier: string): string | undefined {
  try {
    return import.meta.resolve(specifier);
  } catch {
    return undefined;
  }
}

export function runDoctorChecks(ctx: CommandContext): DoctorCheck[] {
  const checks: DoctorCheck[] = [checkNode()];
  const projectDir = findProjectDir(ctx.cwd);

  let registryLoaded = false;
  try {
    const registry = registryOf(ctx);
    registryLoaded = true;
    checks.push({
      name: "registry",
      status: "ok",
      detail: `${registry.data.packages.length} packages · ${registry.data.domains.length} domains · ${registry.data.countries.length} countries · ${registry.data.providers.length} providers`,
    });
    const implemented = registry.data.domains.filter((domain) => domain.status === "implemented").length;
    checks.push({
      name: "catalog",
      status: implemented > 0 ? "ok" : "warn",
      detail: `${implemented} implemented / ${registry.data.domains.length} catalogued domains`,
    });
  } catch (error) {
    checks.push({
      name: "registry",
      status: "fail",
      detail: error instanceof Error ? error.message : String(error),
    });
  }

  const corePath = resolveModule("@nabasolution/core");
  checks.push({
    name: "core",
    status: corePath ? "ok" : "fail",
    detail: corePath ?? "@nabasolution/core is not resolvable from the CLI",
  });

  const repoRoot = findRepoRoot(ctx.cwd);
  const runtimePath = resolveModule("@nabasolution/runtime");
  const runtimeWorkspace =
    repoRoot !== undefined && exists(join(repoRoot, "packages", "runtime", "package.json"));
  const runtimeInstalled =
    projectDir !== undefined &&
    exists(join(projectDir, "node_modules", "@nabasolution", "runtime", "package.json"));
  checks.push({
    name: "runtime",
    status: runtimePath || runtimeWorkspace || runtimeInstalled ? "ok" : "fail",
    detail:
      runtimePath ??
      (runtimeInstalled
        ? join(projectDir ?? "", "node_modules", "@nabasolution", "runtime")
        : runtimeWorkspace
          ? "workspace package packages/runtime"
          : "@nabasolution/runtime is missing"),
  });

  if (!projectDir) {
    checks.push({
      name: "project",
      status: "warn",
      detail: "no .naba/project.json found; run doctor from inside a generated project",
    });
    return checks;
  }

  try {
    const meta = loadProject(projectDir);
    checks.push({ name: "project", status: "ok", detail: `${meta.app} · ${meta.country} · ${meta.preset}` });

    const config: NabaConfig = {
      app: { name: meta.app },
      country: { primary: meta.country, supported: [meta.country] },
      frontend: { framework: meta.frontend },
      database: { provider: meta.database },
      architecture: meta.architecture,
      modules: meta.modules,
      integrations: {
        payments: meta.providers.payments,
        shipping: meta.providers.shipping,
        sms: meta.providers.sms,
        email: meta.providers.email,
      },
      runtime: { port: 3000 },
    };
    try {
      const validation = validateConfig(config);
      if (validation.valid) {
        checks.push({ name: "config", status: "ok", detail: "naba.config metadata validates" });
      } else {
        checks.push({
          name: "config",
          status: "fail",
          detail: validation.errors.join("; ") || "validateConfig returned false",
        });
      }
    } catch (error) {
      checks.push({
        name: "config",
        status: "warn",
        detail: `validateConfig unavailable: ${error instanceof Error ? error.message : String(error)}`,
      });
    }

    const configFile = exists(join(projectDir, "naba.config.ts"));
    const serverFile = exists(join(projectDir, "src", "server.ts"));
    checks.push({
      name: "files",
      status: configFile && serverFile ? "ok" : "fail",
      detail: `naba.config.ts ${configFile ? "present" : "missing"} · src/server.ts ${serverFile ? "present" : "missing"}`,
    });

    const missing = meta.modules.filter((name) => dependencyStatus(projectDir, name) === "missing");
    checks.push({
      name: "dependencies",
      status: missing.length === 0 ? "ok" : "warn",
      detail:
        missing.length === 0
          ? `all ${meta.modules.length} plan packages resolvable`
          : `${missing.length}/${meta.modules.length} plan packages not installed (${missing.slice(0, 4).join(", ")}${missing.length > 4 ? "…" : ""})`,
    });

    if (registryLoaded) {
      try {
        const registry = registryOf(ctx);
        const plan = resolvePlan(requestFromMetadata(meta), registry);
        const planned = new Set(plan.required.map((pkg) => pkg.name));
        const stored = new Set(meta.modules);
        const drift = [...planned].filter((name) => !stored.has(name) && !meta.removed.includes(name));
        const extra = [...stored].filter((name) => !planned.has(name));
        checks.push({
          name: "plan",
          status: plan.ok && drift.length === 0 && extra.length === 0 ? "ok" : "warn",
          detail:
            plan.ok && drift.length === 0 && extra.length === 0
              ? "stored modules match the resolver"
              : `${drift.length} missing, ${extra.length} stale; run \`naba inspect\` or re-run add/remove`,
        });
      } catch (error) {
        checks.push({
          name: "plan",
          status: "warn",
          detail: error instanceof Error ? error.message : String(error),
        });
      }
    }
  } catch (error) {
    checks.push({
      name: "project",
      status: "fail",
      detail: error instanceof Error ? error.message : String(error),
    });
  }

  return checks;
}

// Kept as a function so the import stays static (Node ESM) while avoiding a
// cycle in modules that only need types.
export async function runDoctor(args: ParsedArgs, ctx: CommandContext): Promise<number> {
  const json = flagBool(args.flags, "json");
  const checks = runDoctorChecks(ctx);
  const ok = checks.every((check) => check.status !== "fail");
  if (json) {
    printJson(ctx.output, { ok, checks });
    return ok ? 0 : 1;
  }

  ctx.output.out(ctx.style.bold("NABA doctor"));
  const style: Style = ctx.style;
  for (const check of checks) {
    ctx.output.out(`  ${statusBadge(style, check.status)}  ${check.name.padEnd(12)} ${check.detail}`);
  }
  ctx.output.out("");
  if (ok) ctx.output.out(ctx.style.green("All required checks passed."));
  else ctx.output.out(ctx.style.red("Some required checks failed."));
  return ok ? 0 : 1;
}
