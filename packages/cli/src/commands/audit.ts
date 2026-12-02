/** `naba audit` — read-only security posture report. */

import { join } from "node:path";
import { type ParsedArgs, flagBool } from "../args.js";
import { CliError } from "../errors.js";
import { type CommandContext, printJson } from "../context.js";
import { exists, readJsonFile, readTextFile } from "../fsutil.js";
import { findProjectDir, loadProject } from "../project.js";
import { providerMode } from "../provider-modes.js";
import { keyValue, renderTable, section, type Style } from "../ui.js";

export type Severity = "high" | "medium" | "low" | "info";

export interface AuditFinding {
  id: string;
  severity: Severity;
  title: string;
  detail: string;
  hint?: string;
}

export interface AuditReport {
  app: string;
  directory: string;
  environment: string;
  ok: boolean;
  summary: Record<Severity, number>;
  findings: AuditFinding[];
}

const SEVERITY_ORDER: Severity[] = ["high", "medium", "low", "info"];

const SECRET_PATTERNS: Array<{ id: string; pattern: RegExp; label: string }> = [
  { id: "stripe-key", pattern: /\bsk_(?:live|test)_[A-Za-z0-9]{8,}\b/, label: "Stripe API key" },
  { id: "aws-key", pattern: /\bAKIA[0-9A-Z]{16}\b/, label: "AWS access key id" },
  { id: "private-key", pattern: /-----BEGIN [A-Z ]*PRIVATE KEY-----/, label: "private key" },
  {
    id: "literal-secret",
    pattern: /(?:api[_-]?key|secret|password|token)\s*:\s*["'][^"']{8,}["']/i,
    label: "literal credential in config",
  },
];

function envValueFromFile(projectDir: string, key: string): string | undefined {
  const envPath = join(projectDir, ".env");
  if (!exists(envPath)) return undefined;
  for (const line of readTextFile(envPath).split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed.startsWith("#")) continue;
    const index = trimmed.indexOf("=");
    if (index <= 0) continue;
    if (trimmed.slice(0, index).trim() !== key) continue;
    const value = trimmed.slice(index + 1).trim();
    return value.replace(/^["']|["']$/g, "");
  }
  return undefined;
}

function environmentFromConfig(source: string): string {
  const match = /environment\s*:\s*["'](development|production|test)["']/.exec(source);
  return match?.[1] ?? "development";
}

function severitySummary(findings: AuditFinding[]): Record<Severity, number> {
  const summary: Record<Severity, number> = { high: 0, medium: 0, low: 0, info: 0 };
  for (const finding of findings) summary[finding.severity] += 1;
  return summary;
}

export function buildAuditReport(projectDir: string, env: NodeJS.ProcessEnv = process.env): AuditReport {
  const metadata = loadProject(projectDir);
  const findings: AuditFinding[] = [];
  const configPath = join(projectDir, "naba.config.ts");
  const configSource = exists(configPath) ? readTextFile(configPath) : "";
  const environment = environmentFromConfig(configSource);

  // 1. Secrets committed in config.
  const leaked: string[] = [];
  for (const rule of SECRET_PATTERNS) {
    if (rule.pattern.test(configSource)) leaked.push(rule.label);
  }
  if (leaked.length > 0) {
    findings.push({
      id: "config-secrets",
      severity: "high",
      title: "Credentials appear in naba.config.ts",
      detail: `Detected: ${leaked.join(", ")}. Config files are committed to version control.`,
      hint: "Move credentials to environment variables and rotate the exposed values.",
    });
  } else {
    findings.push({
      id: "config-secrets",
      severity: "info",
      title: "No literal credentials found in naba.config.ts",
      detail: "Configuration references environment variables only.",
    });
  }

  // 2. .env presence and ignore rules.
  const envPath = join(projectDir, ".env");
  const gitignorePath = join(projectDir, ".gitignore");
  const gitignore = exists(gitignorePath) ? readTextFile(gitignorePath) : "";
  if (!exists(envPath)) {
    findings.push({
      id: "env-file",
      severity: "low",
      title: ".env is missing",
      detail: "The app runs with defaults and process environment variables only.",
      hint: "Copy .env.example to .env and set NABA_AUTH_SECRET before deploying.",
    });
  } else if (!/(^|\n)\s*\.env\s*(\n|$)/.test(gitignore)) {
    findings.push({
      id: "env-ignored",
      severity: "high",
      title: ".env exists but is not git-ignored",
      detail: "A committed .env file would expose every credential it contains.",
      hint: "Add `.env` to .gitignore.",
    });
  } else {
    findings.push({
      id: "env-file",
      severity: "info",
      title: ".env exists and is git-ignored",
      detail: "Environment overrides are present locally.",
    });
  }

  // 3. Auth secret strength.
  const authSecret = env.NABA_AUTH_SECRET ?? envValueFromFile(projectDir, "NABA_AUTH_SECRET");
  if (authSecret === undefined || authSecret.trim().length === 0) {
    findings.push({
      id: "auth-secret",
      severity: "high",
      title: "NABA_AUTH_SECRET is not set",
      detail: "The auth module falls back to a development secret that is not safe in production.",
      hint: "Generate one with `openssl rand -hex 32` and set it in .env.",
    });
  } else if (
    authSecret.length < 24 ||
    /replace-me|change-me|changeme|dev-only|example|secret/i.test(authSecret)
  ) {
    findings.push({
      id: "auth-secret",
      severity: "high",
      title: "NABA_AUTH_SECRET looks weak or is a placeholder",
      detail: `Length ${authSecret.length}; placeholder patterns are rejected for production tokens.`,
      hint: "Use at least 32 random bytes (64 hex characters).",
    });
  } else if (authSecret.length < 48) {
    findings.push({
      id: "auth-secret",
      severity: "medium",
      title: "NABA_AUTH_SECRET is shorter than 48 characters",
      detail: `Length ${authSecret.length}.`,
      hint: "Prefer 64 hex characters from a CSPRNG.",
    });
  } else {
    findings.push({
      id: "auth-secret",
      severity: "info",
      title: "NABA_AUTH_SECRET has sufficient length",
      detail: `${authSecret.length} characters.`,
    });
  }

  // 4. Rate limiting.
  if (!configSource.includes("rateLimit")) {
    findings.push({
      id: "rate-limit",
      severity: environment === "production" ? "high" : "medium",
      title: "No runtime.rateLimit configuration",
      detail: "Public endpoints are not rate limited by default.",
      hint: "Add `runtime: { rateLimit: { windowMs: 60000, max: 120 } }` to naba.config.ts.",
    });
  } else {
    findings.push({
      id: "rate-limit",
      severity: "info",
      title: "Rate limiting is configured",
      detail: "runtime.rateLimit is present in naba.config.ts.",
    });
  }

  // 5. Sandbox providers with live factories.
  const configuredProviders = [
    ...metadata.providers.payments,
    ...metadata.providers.shipping,
    ...metadata.providers.sms,
    ...metadata.providers.email,
  ];
  const sandbox: string[] = [];
  const live: string[] = [];
  const unsupported: string[] = [];
  for (const id of new Set(configuredProviders)) {
    const mode = providerMode(id, env);
    if (mode === "live") live.push(id);
    else if (mode === "sandbox") sandbox.push(id);
    else unsupported.push(id);
  }
  if (live.length > 0) {
    findings.push({
      id: "providers-live",
      severity: "info",
      title: "Live provider credentials detected",
      detail: `${live.join(", ")} have complete credential sets; generated servers still import sandbox adapters until switched.`,
    });
  }
  if (sandbox.length > 0) {
    findings.push({
      id: "providers-sandbox",
      severity: environment === "production" ? "high" : "low",
      title: "Providers running in sandbox mode",
      detail: `${sandbox.join(", ")} lack complete live credentials.`,
      hint: "Set the provider env vars from .env.example, then switch the server import to the live factory.",
    });
  }
  if (unsupported.length > 0) {
    findings.push({
      id: "providers-sandbox-only",
      severity: "info",
      title: "Providers without a live factory",
      detail: `${unsupported.join(", ")} only ship deterministic sandbox adapters in this release.`,
    });
  }

  // 6. Database package.
  const packageJsonPath = join(projectDir, "package.json");
  const packageJson = exists(packageJsonPath)
    ? readJsonFile<{ dependencies?: Record<string, string> }>(packageJsonPath)
    : {};
  const dependencies = Object.keys(packageJson.dependencies ?? {});
  if (metadata.database === "postgresql" && !dependencies.includes("@nabasolution/database-postgres")) {
    findings.push({
      id: "database-package",
      severity: "high",
      title: "PostgreSQL configured without @nabasolution/database-postgres",
      detail: "The generated server will fall back to in-memory state.",
      hint: "Regenerate the project or add @nabasolution/database-postgres to package.json.",
    });
  } else if (metadata.database !== "postgresql" && dependencies.length > 0) {
    findings.push({
      id: "database-package",
      severity: "low",
      title: `Database provider is "${metadata.database}"`,
      detail: "Business state is not durable unless a database adapter is installed.",
      hint: "Use postgresql for production persistence.",
    });
  } else {
    findings.push({
      id: "database-package",
      severity: "info",
      title: "Database dependency present",
      detail: "A database adapter is installed for the configured provider.",
    });
  }

  // 7. Lockfile.
  const lockCandidates = ["pnpm-lock.yaml", "package-lock.json", "yarn.lock"];
  const lock = lockCandidates.find((name) => exists(join(projectDir, name)));
  if (lock === undefined) {
    findings.push({
      id: "lockfile",
      severity: "low",
      title: "No lockfile found",
      detail: "Dependency versions are not pinned for reproducible installs.",
      hint: "Commit a lockfile generated by your package manager.",
    });
  } else {
    findings.push({
      id: "lockfile",
      severity: "info",
      title: "Lockfile present",
      detail: lock,
    });
  }

  const sorted = [...findings].sort(
    (a, b) => SEVERITY_ORDER.indexOf(a.severity) - SEVERITY_ORDER.indexOf(b.severity)
  );
  const summary = severitySummary(sorted);
  return {
    app: metadata.app,
    directory: projectDir,
    environment,
    ok: summary.high === 0,
    summary,
    findings: sorted,
  };
}

function severityBadge(style: Style, severity: Severity): string {
  if (severity === "high") return style.red("HIGH");
  if (severity === "medium") return style.yellow("MED ");
  if (severity === "low") return style.blue("LOW ");
  return style.cyan("INFO");
}

export async function runAudit(args: ParsedArgs, ctx: CommandContext): Promise<number> {
  const json = flagBool(args.flags, "json");
  const projectDir = findProjectDir(ctx.cwd);
  if (!projectDir) {
    throw new CliError("PROJECT_NOT_FOUND", "No NABA project found in this directory or its parents.", {
      hint: "Run `naba audit` from inside a generated project.",
    });
  }
  const report = buildAuditReport(projectDir, ctx.env);
  if (json) {
    printJson(ctx.output, report);
    return 0;
  }

  const style = ctx.style;
  ctx.output.out(section(style, `NABA audit — ${report.app}`));
  ctx.output.out(
    keyValue(style, [
      ["directory", report.directory],
      ["environment", report.environment],
      ["high", String(report.summary.high)],
      ["medium", String(report.summary.medium)],
      ["low", String(report.summary.low)],
      ["info", String(report.summary.info)],
    ])
  );

  ctx.output.out("");
  ctx.output.out(
    renderTable(
      ["severity", "finding", "detail"],
      report.findings.map((finding) => [
        severityBadge(style, finding.severity),
        finding.title,
        finding.detail,
      ]),
      "  "
    )
  );

  const hints = report.findings.filter((finding) => finding.hint !== undefined);
  if (hints.length > 0) {
    ctx.output.out("");
    ctx.output.out(section(style, "Fixes"));
    for (const finding of hints) {
      ctx.output.out(`  ${severityBadge(style, finding.severity)} ${finding.hint}`);
    }
  }
  return 0;
}
