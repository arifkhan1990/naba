/** Project generation: template copy + deterministic file rendering. */

import { join } from "node:path";
import type { InstallPlan, NabaRegistry } from "@nabasolution/core";
import { CliError } from "./errors.js";
import {
  copyTree,
  exists,
  frameworkVersion,
  isDirectory,
  isDirectoryEmpty,
  writeTextFile,
} from "./fsutil.js";
import {
  metadataFromPlan,
  type ProjectMetadata,
  type ProviderMap,
} from "./project.js";
import { providerMap, selectedProviders } from "./plan.js";
import {
  renderAppTest,
  renderEnvExample,
  renderGitignore,
  renderNabaConfig,
  renderPackageJson,
  renderReadme,
  renderSeed,
  renderServer,
  renderTsconfig,
  buildPersistenceSection,
  buildAuthSection,
  buildProviderModeSection,
  planHas,
  type RenderContext,
} from "./render.js";
import { readTextFile } from "./fsutil.js";

export interface GenerateOptions {
  targetDir: string;
  app: string;
  plan: InstallPlan;
  registry: NabaRegistry;
  local: boolean;
  force?: boolean;
  dryRun?: boolean;
  templatesRoot?: string;
  metadata?: ProjectMetadata;
}

export interface GenerateResult {
  app: string;
  targetDir: string;
  files: string[];
  webIncluded: boolean;
  warnings: string[];
  metadata: ProjectMetadata;
}

const README_PLACEHOLDERS = [
  "APP_NAME",
  "NABA_VERSION",
  "COUNTRY_NAME",
  "COUNTRY_CODE",
  "COUNTRY_FLAG",
  "CURRENCY",
  "PRESET",
  "LOCALE",
  "TIMEZONE",
  "TAX_LABEL",
  "TAX_RATE",
  "PROVIDER_LINES",
  "PROVIDER_MODE_SECTION",
  "PERSISTENCE_SECTION",
  "AUTH_SECTION",
  "MODULE_LINES",
  "WEB_SECTION",
  "LOCAL_NOTE",
] as const;

function substitute(template: string, values: Record<string, string>): string {
  let result = template;
  for (const [key, value] of Object.entries(values)) {
    result = result.split(`{{${key}}}`).join(value);
  }
  return result;
}

function readTemplate(templatesRoot: string | undefined, name: string): string | undefined {
  if (!templatesRoot) return undefined;
  const path = join(templatesRoot, "base", name);
  return exists(path) ? readTextFile(path) : undefined;
}

export function generateProject(options: GenerateOptions): GenerateResult {
  const { targetDir, plan, registry, app } = options;
  const providers = selectedProviders(plan, registry);
  const providerIds: ProviderMap = providerMap(providers);
  const ctx: RenderContext = { app, plan, registry, providers };
  const warnings: string[] = [];

  if (!options.dryRun && exists(targetDir) && !isDirectory(targetDir)) {
    throw new CliError("TARGET_NOT_DIRECTORY", `Target path exists and is not a directory: ${targetDir}`);
  }
  if (!options.dryRun && exists(targetDir) && !isDirectoryEmpty(targetDir) && !options.force) {
    throw new CliError(
      "DIRECTORY_NOT_EMPTY",
      `Target directory is not empty: ${targetDir}`,
      { hint: "Choose an empty directory, or pass --force to write into it anyway." }
    );
  }

  const webSource = options.templatesRoot ? join(options.templatesRoot, "apps", "web") : undefined;
  const webAvailable = webSource !== undefined && exists(webSource);
  const webIncluded = plan.frontend === "react" && webAvailable;
  if (plan.frontend === "react" && !webAvailable) {
    warnings.push(
      "React was selected but templates/apps/web is not available; generated the API server only."
    );
  }
  if (plan.database === "postgresql" && !planHas(plan, "@nabasolution/database-postgres")) {
    warnings.push(
      "PostgreSQL was selected but @nabasolution/database-postgres is not in the install plan; the generated server runs with in-memory state."
    );
  }

  const metadata =
    options.metadata ??
    metadataFromPlan(plan, registry, { app, removed: [] });

  const files: string[] = [];
  const write = (relative: string, content: string): void => {
    files.push(relative);
    if (!options.dryRun) writeTextFile(join(targetDir, relative), content);
  };

  // Base templates (README / tsconfig / env / gitignore) with substitution fallbacks.
  const readmeValues: Record<string, string> = {
    APP_NAME: app,
    NABA_VERSION: metadata.nabaVersion,
    COUNTRY_NAME: plan.country.name,
    COUNTRY_CODE: plan.country.code,
    COUNTRY_FLAG: plan.country.flag,
    CURRENCY: plan.country.currency,
    PRESET: plan.preset.name,
    LOCALE: plan.country.locale,
    TIMEZONE: plan.country.timezone,
    TAX_LABEL: plan.country.tax.label,
    TAX_RATE: `${(plan.country.tax.rate * 100).toFixed(2).replace(/\.?0+$/, "")}%`,
    PROVIDER_LINES: buildProviderLines(providers),
    PROVIDER_MODE_SECTION: buildProviderModeSection(providers),
    PERSISTENCE_SECTION: buildPersistenceSection(plan),
    AUTH_SECTION: buildAuthSection(plan),
    MODULE_LINES: plan.required.map((pkg) => `- \`${pkg.name}\` — ${pkg.reason}`).join("\n"),
    WEB_SECTION: buildWebSection(webIncluded),
    LOCAL_NOTE: options.local
      ? "\n> Dependencies use `workspace:*` because this project lives inside the NABA monorepo.\n"
      : `\n> Dependencies install \`@nabasolution/*\` v${frameworkVersion()} from npm.\n`,
  };

  const readmeTemplate = readTemplate(options.templatesRoot, "README.md.tpl");
  if (readmeTemplate !== undefined) {
    const missing = README_PLACEHOLDERS.filter((key) => !readmeTemplate.includes(`{{${key}}}`));
    if (missing.length > 0) {
      warnings.push(`README template is missing placeholders: ${missing.join(", ")}`);
    }
    write(
      "README.md",
      substitute(readmeTemplate, readmeValues)
    );
  } else {
    write(
      "README.md",
      renderReadme({ app, plan, providers, webIncluded, local: options.local })
    );
  }

  const tsconfigTemplate = readTemplate(options.templatesRoot, "tsconfig.json");
  write("tsconfig.json", tsconfigTemplate ?? renderTsconfig());

  const envTemplate = readTemplate(options.templatesRoot, ".env.example");
  write(".env.example", envTemplate ? substitute(envTemplate, { APP_NAME: app }) : renderEnvExample(app));

  const gitignoreTemplate = readTemplate(options.templatesRoot, ".gitignore");
  write(".gitignore", gitignoreTemplate ?? renderGitignore());

  write("package.json", renderPackageJson({ app, plan, local: options.local }));
  write("naba.config.ts", renderNabaConfig(ctx));
  write("src/server.ts", renderServer(ctx));
  write("src/seed.ts", renderSeed(plan.country.currency, plan));
  write("test/app.test.ts", renderAppTest(plan.country.code, plan));
  write(".naba/project.json", `${JSON.stringify(metadata, null, 2)}\n`);

  // Optional React storefront (owned by frontend-dev). Missing template is non-fatal.
  if (webIncluded && webSource) {
    if (options.dryRun) {
      files.push("apps/web/");
    } else {
      const copied = copyTree(webSource, join(targetDir, "apps", "web"), {
        substitute: (content) =>
          substitute(content, {
            APP_NAME: app,
            COUNTRY_CODE: plan.country.code,
            CURRENCY: plan.country.currency,
          }),
      });
      for (const file of copied.files) files.push(`apps/web/${file}`);
    }
  }

  return {
    app,
    targetDir,
    files,
    webIncluded,
    warnings,
    metadata,
  };
}

function buildProviderLines(providers: ReturnType<typeof selectedProviders>): string {
  const lines = [
    `- Payments: ${providers.payments.map((p) => `\`${p.id}\``).join(", ") || "none"}`,
    `- Shipping: ${providers.shipping.map((p) => `\`${p.id}\``).join(", ") || "none"}`,
  ];
  if (providers.sms.length > 0) {
    lines.push(`- SMS: ${providers.sms.map((p) => `\`${p.id}\``).join(", ")}`);
  }
  if (providers.email.length > 0) {
    lines.push(`- Email: ${providers.email.map((p) => `\`${p.id}\``).join(", ")}`);
  }
  return lines.join("\n");
}

function buildWebSection(webIncluded: boolean): string {
  if (webIncluded) {
    return [
      "## Web storefront",
      "",
      "The React storefront lives in `apps/web` and proxies `/api` to `http://localhost:3000`.",
      "",
      "```bash",
      "cd apps/web",
      "npm install",
      "npm run dev",
      "```",
      "",
      "Or build it with `npm run build` inside `apps/web`.",
    ].join("\n");
  }
  return [
    "## Web storefront",
    "",
    "This project was generated without the React storefront. Re-run with",
    "`--frontend react` (and the web template present) to add `apps/web`.",
  ].join("\n");
}

/** True when the target is inside this framework repository (auto workspace mode). */
export function isInsideFrameworkRepo(repoRoot: string | undefined, targetDir: string): boolean {
  if (!repoRoot) return false;
  const normalizedRoot = repoRoot.endsWith("/") ? repoRoot : `${repoRoot}/`;
  return `${targetDir}/`.startsWith(normalizedRoot);
}
