/** `naba optimize` — read-only performance and footprint report. */

import { join } from "node:path";
import { readdirSync, statSync } from "node:fs";
import { type ParsedArgs, flagBool } from "../args.js";
import { CliError } from "../errors.js";
import { type CommandContext, printJson } from "../context.js";
import { exists, readJsonFile, readTextFile, listDirectory } from "../fsutil.js";
import { dependencyStatus, findProjectDir, loadProject } from "../project.js";
import { keyValue, renderTable, section } from "../ui.js";

const KNOWN_MODULE_ROUTES: Record<string, number> = {
  inventory: 1,
  payment: 2,
  commerce: 7,
  accounting: 3,
  auth: 2,
};

interface FeatureGroup {
  present: boolean;
  packages: string[];
}

export interface OptimizeReport {
  app: string;
  directory: string;
  packageCount: number;
  dependencyCount: number;
  devDependencyCount: number;
  installedModules: Array<{ name: string; status: "installed" | "missing" }>;
  installedModuleCount: number;
  features: {
    cache: FeatureGroup;
    queue: FeatureGroup;
    search: FeatureGroup;
    realtime: FeatureGroup;
  };
  routeCount: number | null;
  routeSource: string;
  frontendDist: { directory: string; bytes: number; files: number } | null;
  recommendations: string[];
}

const FEATURE_PATTERNS: Record<keyof OptimizeReport["features"], RegExp> = {
  cache: /cache|redis|memcach/i,
  queue: /queue|kafka|rabbit|sqs|bullmq/i,
  search: /search|meili|elastic|algolia|opensearch/i,
  realtime: /realtime|websocket|socket\.io|pusher|socket$/i,
};

function sumDirectory(directory: string): { bytes: number; files: number } {
  let bytes = 0;
  let files = 0;
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      const nested = sumDirectory(path);
      bytes += nested.bytes;
      files += nested.files;
    } else if (entry.isFile()) {
      bytes += statSync(path).size;
      files += 1;
    }
  }
  return { bytes, files };
}

export function estimateRoutes(projectDir: string): { count: number | null; source: string } {
  const serverPath = join(projectDir, "src", "server.ts");
  if (!exists(serverPath)) {
    return { count: null, source: "src/server.ts not found" };
  }
  const server = readTextFile(serverPath);
  let count = 0;
  const modules = new Set<string>();
  for (const match of server.matchAll(/create([A-Z][A-Za-z0-9]*)Module/g)) {
    const key = (match[1] ?? "").toLowerCase();
    if (modules.has(key)) continue;
    modules.add(key);
    count += KNOWN_MODULE_ROUTES[key] ?? 0;
  }
  const parsed = modules.size;
  // Explicit addRoute calls in the server itself.
  count += (server.match(/addRoute\s*\(/g) ?? []).length;

  // Scaffolded modules live in src/modules and are not imported into server.ts
  // until the developer wires them, so count their declared routes too.
  const modulesDir = join(projectDir, "src", "modules");
  if (exists(modulesDir)) {
    for (const file of listDirectory(modulesDir)) {
      if (!file.endsWith(".ts")) continue;
      const source = readTextFile(join(modulesDir, file));
      count += (source.match(/addRoute\s*\(/g) ?? []).length;
    }
  }
  if (parsed === 0 && count === 0) {
    return { count: null, source: "src/server.ts has no recognisable module factories" };
  }
  return {
    count,
    source: parsed > 0 ? "src/server.ts module factories + addRoute calls" : "addRoute calls",
  };
}

function featureGroups(packageNames: string[]): OptimizeReport["features"] {
  const groups = {} as OptimizeReport["features"];
  for (const [key, pattern] of Object.entries(FEATURE_PATTERNS) as Array<
    [keyof OptimizeReport["features"], RegExp]
  >) {
    const matches = packageNames.filter((name) => pattern.test(name));
    groups[key] = { present: matches.length > 0, packages: matches.sort() };
  }
  return groups;
}

export function buildOptimizeReport(projectDir: string): OptimizeReport {
  const metadata = loadProject(projectDir);
  const packageJsonPath = join(projectDir, "package.json");
  const packageJson = exists(packageJsonPath)
    ? readJsonFile<{
        dependencies?: Record<string, string>;
        devDependencies?: Record<string, string>;
      }>(packageJsonPath)
    : {};
  const dependencies = Object.keys(packageJson.dependencies ?? {});
  const devDependencies = Object.keys(packageJson.devDependencies ?? {});
  const allPackages = [...dependencies, ...devDependencies];

  const installedModules = metadata.modules.map((name) => ({
    name,
    status: dependencyStatus(projectDir, name) as "installed" | "missing",
  }));

  const distPath = join(projectDir, "apps", "web", "dist");
  const frontendDist = exists(distPath) && statSync(distPath).isDirectory()
    ? { directory: distPath, ...sumDirectory(distPath) }
    : null;

  const routes = estimateRoutes(projectDir);
  const features = featureGroups(allPackages);
  const recommendations: string[] = [];

  if (metadata.database === "memory") {
    recommendations.push("Database provider is memory; use postgresql when state must survive restart.");
  } else if (
    metadata.database === "postgresql" &&
    !dependencies.includes("@nabasolution/database-postgres")
  ) {
    recommendations.push(
      "PostgreSQL is configured but @nabasolution/database-postgres is not a dependency; regenerate the project or add the package."
    );
  }
  const configPath = join(projectDir, "naba.config.ts");
  const configSource = exists(configPath) ? readTextFile(configPath) : "";
  if (!configSource.includes("rateLimit")) {
    recommendations.push("No runtime.rateLimit block found in naba.config.ts; add one before exposing the API.");
  }
  if (!features.cache.present) {
    recommendations.push("No cache package detected; cache catalog reads if traffic grows.");
  }
  if (frontendDist !== null && frontendDist.bytes > 1_500_000) {
    recommendations.push(
      `Frontend dist is ${(frontendDist.bytes / 1_000_000).toFixed(2)} MB; consider route-level code splitting.`
    );
  }
  if (dependencies.length > 25) {
    recommendations.push(`Project has ${dependencies.length} production dependencies; review unused packages.`);
  }
  if (recommendations.length === 0) {
    recommendations.push("No obvious optimisation flags detected.");
  }

  return {
    app: metadata.app,
    directory: projectDir,
    packageCount: allPackages.length,
    dependencyCount: dependencies.length,
    devDependencyCount: devDependencies.length,
    installedModules,
    installedModuleCount: installedModules.filter((entry) => entry.status === "installed").length,
    features,
    routeCount: routes.count,
    routeSource: routes.source,
    frontendDist,
    recommendations,
  };
}

export async function runOptimize(args: ParsedArgs, ctx: CommandContext): Promise<number> {
  const json = flagBool(args.flags, "json");
  const projectDir = findProjectDir(ctx.cwd);
  if (!projectDir) {
    throw new CliError("PROJECT_NOT_FOUND", "No NABA project found in this directory or its parents.", {
      hint: "Run `naba optimize` from inside a generated project.",
    });
  }
  const report = buildOptimizeReport(projectDir);
  if (json) {
    printJson(ctx.output, report);
    return 0;
  }

  const style = ctx.style;
  ctx.output.out(section(style, `NABA optimize — ${report.app}`));
  ctx.output.out(
    keyValue(style, [
      ["directory", report.directory],
      ["packages", `${report.packageCount} total · ${report.dependencyCount} runtime · ${report.devDependencyCount} dev`],
      ["modules", `${report.installedModuleCount}/${report.installedModules.length} installed`],
      ["routes", report.routeCount === null ? style.gray("unavailable") : String(report.routeCount)],
      ["route source", style.gray(report.routeSource)],
      [
        "frontend dist",
        report.frontendDist === null
          ? style.gray("not built")
          : `${(report.frontendDist.bytes / 1024).toFixed(1)} KiB across ${report.frontendDist.files} files`,
      ],
    ])
  );

  ctx.output.out("");
  ctx.output.out(section(style, "Feature packages"));
  const featureRows = (Object.entries(report.features) as Array<[string, FeatureGroup]>).map(
    ([name, group]) => [name, group.present ? "yes" : "no", group.packages.join(", ") || "-"]
  );
  ctx.output.out(renderTable(["feature", "present", "packages"], featureRows, "  "));

  ctx.output.out("");
  ctx.output.out(section(style, "Installed modules"));
  if (report.installedModules.length === 0) {
    ctx.output.out("  (none)");
  } else {
    ctx.output.out(
      renderTable(
        ["module", "status"],
        report.installedModules.map((entry) => [entry.name, entry.status]),
        "  "
      )
    );
  }

  ctx.output.out("");
  ctx.output.out(section(style, "Recommendations"));
  for (const recommendation of report.recommendations) {
    ctx.output.out(`  ${style.yellow("!")} ${recommendation}`);
  }
  return 0;
}
