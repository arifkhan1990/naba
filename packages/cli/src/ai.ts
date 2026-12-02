/**
 * Optional AI-assisted intent parsing.
 *
 * Only the user's text plus public registry vocabulary (domain names,
 * capability names, country codes, preset ids, provider ids) is sent. No files,
 * no secrets, no project metadata. Any failure falls back to heuristics.
 */

import type { NabaRegistry } from "@nabasolution/core";
import { candidateModuleName, validateModuleName } from "./module-name.js";
import { plannedOnlyCapabilities, registryCapabilities } from "./registry-vocab.js";

export interface AiStatus {
  configured: boolean;
  baseUrlHost?: string;
  model?: string;
  reason?: string;
}

export type ProposalMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

export interface AiProposalRoute {
  method: ProposalMethod;
  path: string;
  purpose: string;
}

export interface AiProposal {
  moduleName: string;
  capabilities: string[];
  summary: string;
  routes: AiProposalRoute[];
  source: "ai" | "heuristic";
  warnings: string[];
}

export interface AiProposalResult {
  ok: boolean;
  proposal?: AiProposal;
  error?: string;
}

export interface AiIntent {
  country?: string;
  preset?: string;
  addPackages: string[];
  addProviders: string[];
  warnings: string[];
}

export interface AiResult {
  ok: boolean;
  intent?: AiIntent;
  error?: string;
}

interface EnvLike {
  NABA_AI_API_KEY?: string | undefined;
  NABA_AI_BASE_URL?: string | undefined;
  NABA_AI_MODEL?: string | undefined;
}

export const DEFAULT_AI_MODEL = "gpt-4o-mini";

function parseBaseUrl(value: string | undefined): URL | undefined {
  if (!value) return undefined;
  try {
    const url = new URL(value);
    if (url.protocol !== "http:" && url.protocol !== "https:") return undefined;
    return url;
  } catch {
    return undefined;
  }
}

export function aiStatus(env: EnvLike = process.env): AiStatus {
  const url = parseBaseUrl(env.NABA_AI_BASE_URL);
  if (!env.NABA_AI_API_KEY) {
    return { configured: false, reason: "NABA_AI_API_KEY is not set" };
  }
  if (!env.NABA_AI_BASE_URL) {
    return { configured: false, reason: "NABA_AI_BASE_URL is not set" };
  }
  if (!url) {
    return { configured: false, reason: "NABA_AI_BASE_URL is not a valid http(s) URL" };
  }
  return {
    configured: true,
    baseUrlHost: url.host,
    model: env.NABA_AI_MODEL ?? DEFAULT_AI_MODEL,
  };
}

function chatEndpoint(base: string): string {
  const trimmed = base.replace(/\/+$/, "");
  if (trimmed.endsWith("/chat/completions")) return trimmed;
  return `${trimmed}/chat/completions`;
}

function vocabulary(registry: NabaRegistry): string {
  const domains = registry
    .listDomains()
    .map((domain) => `${domain.id} (${domain.status}) [${domain.capabilities.join(", ")}]`)
    .join("\n");
  const presets = registry.data.presets.map((preset) => preset.id).join(", ");
  const countries = registry.listCountries().map((country) => country.code).join(", ");
  const providers = registry
    .listProviders()
    .map((provider) => `${provider.id}:${provider.kind}`)
    .join(", ");
  return [
    "DOMAINS:",
    domains,
    "",
    `PRESETS: ${presets}`,
    `COUNTRIES: ${countries}`,
    `PROVIDERS: ${providers}`,
  ].join("\n");
}

function stripFence(content: string): string {
  const trimmed = content.trim();
  if (!trimmed.startsWith("```")) return trimmed;
  return trimmed
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/```\s*$/i, "")
    .trim();
}

function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === "string");
}

export async function requestAiIntent(
  text: string,
  registry: NabaRegistry,
  options?: { env?: EnvLike; timeoutMs?: number; fetchImpl?: typeof fetch }
): Promise<AiResult> {
  const env = options?.env ?? process.env;
  const status = aiStatus(env);
  if (!status.configured) {
    return { ok: false, error: status.reason ?? "AI is not configured" };
  }

  const model = env.NABA_AI_MODEL ?? DEFAULT_AI_MODEL;
  const endpoint = chatEndpoint(env.NABA_AI_BASE_URL ?? "");
  const system = [
    "You convert a product request into NABA install-plan hints.",
    "Return ONLY a JSON object with optional keys: country, preset, addPackages, addProviders.",
    "Use only identifiers from the vocabulary. Do not invent package names.",
    "addPackages must be installable @nabasolution/* package names that exist and are implemented.",
    "addProviders must be provider ids from the PROVIDERS list.",
    "",
    vocabulary(registry),
  ].join("\n");

  let response: Response;
  try {
    const fetchImpl = options?.fetchImpl ?? fetch;
    response = await fetchImpl(endpoint, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${env.NABA_AI_API_KEY ?? ""}`,
      },
      body: JSON.stringify({
        model,
        temperature: 0,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: system },
          { role: "user", content: text },
        ],
      }),
      signal: AbortSignal.timeout(options?.timeoutMs ?? 15_000),
    });
  } catch (error) {
    return { ok: false, error: `AI request failed: ${error instanceof Error ? error.message : String(error)}` };
  }

  if (!response.ok) {
    return { ok: false, error: `AI endpoint returned HTTP ${response.status}` };
  }

  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    return { ok: false, error: "AI endpoint returned invalid JSON" };
  }

  const content = extractContent(payload);
  if (content === undefined) {
    return { ok: false, error: "AI response did not contain a message" };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(stripFence(content));
  } catch {
    return { ok: false, error: "AI message was not valid JSON" };
  }
  if (typeof parsed !== "object" || parsed === null) {
    return { ok: false, error: "AI response was not a JSON object" };
  }

  const record = parsed as Record<string, unknown>;
  const warnings: string[] = [];
  let country: string | undefined;
  if (typeof record.country === "string") {
    const candidate = record.country.trim().toUpperCase();
    if (registry.getCountry(candidate)) country = candidate;
    else warnings.push(`AI suggested unknown country "${record.country}" (ignored).`);
  }
  let preset: string | undefined;
  if (typeof record.preset === "string") {
    const candidate = record.preset.trim().toLowerCase();
    if (registry.getPreset(candidate)) preset = candidate;
    else warnings.push(`AI suggested unknown preset "${record.preset}" (ignored).`);
  }

  const addPackages: string[] = [];
  for (const name of asStringArray(record.addPackages)) {
    const manifest = registry.getPackage(name);
    if (!manifest) {
      warnings.push(`AI suggested unknown package "${name}" (ignored).`);
      continue;
    }
    if (!manifest.naba.implemented || manifest.naba.maturity === "planned") {
      warnings.push(`AI suggested planned package "${name}" (ignored).`);
      continue;
    }
    addPackages.push(name);
  }

  const addProviders: string[] = [];
  for (const id of asStringArray(record.addProviders)) {
    const provider = registry.getProvider(id);
    if (!provider) {
      warnings.push(`AI suggested unknown provider "${id}" (ignored).`);
      continue;
    }
    if (
      country &&
      !provider.countries.includes("*") &&
      !provider.countries.includes(country)
    ) {
      warnings.push(`AI suggested provider "${id}", which does not list support for ${country} (ignored).`);
      continue;
    }
    addProviders.push(provider.id);
  }

  return {
    ok: true,
    intent: {
      country,
      preset,
      addPackages,
      addProviders,
      warnings,
    },
  };
}

function extractContent(payload: unknown): string | undefined {
  if (typeof payload !== "object" || payload === null) return undefined;
  const choices = (payload as { choices?: unknown }).choices;
  if (!Array.isArray(choices) || choices.length === 0) return undefined;
  const first = choices[0] as { message?: { content?: unknown } } | undefined;
  const content = first?.message?.content;
  return typeof content === "string" ? content : undefined;
}

const PROPOSAL_METHODS: ProposalMethod[] = ["GET", "POST", "PUT", "PATCH", "DELETE"];

const PROPOSAL_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["moduleName", "capabilities", "summary", "routes"],
  properties: {
    moduleName: { type: "string", pattern: "^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$", maxLength: 40 },
    capabilities: { type: "array", items: { type: "string" }, maxItems: 8 },
    summary: { type: "string", maxLength: 500 },
    routes: {
      type: "array",
      minItems: 1,
      maxItems: 12,
      items: {
        type: "object",
        additionalProperties: false,
        required: ["method", "path", "purpose"],
        properties: {
          method: { enum: PROPOSAL_METHODS },
          path: { type: "string", pattern: "^/", maxLength: 120 },
          purpose: { type: "string", maxLength: 200 },
        },
      },
    },
  },
} as const;

function proposalVocabulary(registry: NabaRegistry): string {
  const domains = registry
    .listDomains()
    .map((domain) => `${domain.id} (${domain.status}) [${domain.capabilities.join(", ")}]`)
    .join("\n");
  const packages = registry.data.packages
    .filter((manifest) => manifest.naba.implemented && manifest.naba.maturity !== "planned")
    .map((manifest) => `${manifest.name} [${(manifest.naba.provides ?? []).join(", ")}]`)
    .join("\n");
  return ["DOMAINS:", domains, "", "IMPLEMENTED PACKAGES:", packages].join("\n");
}

function proposalSystemPrompt(registry: NabaRegistry): string {
  return [
    "You propose a new NABA business module from a user request.",
    "Return ONLY a JSON object matching this schema:",
    JSON.stringify(PROPOSAL_SCHEMA),
    "Rules:",
    "- moduleName is kebab-case, lowercase, starts with a letter, at most 40 characters, not a reserved framework name.",
    "- capabilities must be exact names from the vocabulary below and must not be planned-only.",
    "- routes are metadata only: method, absolute path beginning with /, and a short purpose.",
    "- Do not include code, files, secrets, package names or commentary.",
    "",
    proposalVocabulary(registry),
  ].join("\n");
}

function proposalError(message: string): Error {
  return new Error(message);
}

function parseProposal(value: unknown, registry: NabaRegistry): AiProposal {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw proposalError("AI response was not a JSON object");
  }
  const record = value as Record<string, unknown>;
  if (typeof record.moduleName !== "string" || record.moduleName.trim().length === 0) {
    throw proposalError("AI response is missing moduleName");
  }
  const rawName = record.moduleName.trim();
  if (rawName.includes("..") || rawName.includes("/") || rawName.includes("\\")) {
    throw proposalError("AI moduleName contains a path separator");
  }
  let moduleName: string;
  try {
    moduleName = validateModuleName(candidateModuleName(rawName));
  } catch (error) {
    throw proposalError(error instanceof Error ? error.message : "AI moduleName is invalid");
  }

  if (!Array.isArray(record.capabilities)) {
    throw proposalError("AI response is missing capabilities");
  }
  const known = new Set(registryCapabilities(registry));
  const planned = plannedOnlyCapabilities(registry);
  const capabilities: string[] = [];
  for (const entry of record.capabilities) {
    if (typeof entry !== "string" || entry.trim().length === 0) {
      throw proposalError("AI capabilities must be non-empty strings");
    }
    const capability = entry.trim();
    if (!known.has(capability)) {
      throw proposalError(`AI capability "${capability}" is not in the registry`);
    }
    if (planned.has(capability)) {
      throw proposalError(`AI capability "${capability}" belongs to a planned package`);
    }
    if (!capabilities.includes(capability)) capabilities.push(capability);
  }
  if (capabilities.length > 8) throw proposalError("AI proposed too many capabilities");

  if (typeof record.summary !== "string") {
    throw proposalError("AI response is missing summary");
  }
  const summary = record.summary.trim();
  if (summary.length === 0 || summary.length > 500) {
    throw proposalError("AI summary must be 1-500 characters");
  }

  if (!Array.isArray(record.routes) || record.routes.length === 0) {
    throw proposalError("AI response is missing routes");
  }
  if (record.routes.length > 12) throw proposalError("AI proposed too many routes");
  const routes: AiProposalRoute[] = [];
  for (const entry of record.routes) {
    if (typeof entry !== "object" || entry === null || Array.isArray(entry)) {
      throw proposalError("AI route entries must be objects");
    }
    const route = entry as Record<string, unknown>;
    const method = typeof route.method === "string" ? route.method.toUpperCase() : "";
    if (!PROPOSAL_METHODS.includes(method as ProposalMethod)) {
      throw proposalError(`AI route method "${String(route.method)}" is invalid`);
    }
    const path = typeof route.path === "string" ? route.path.trim() : "";
    if (
      !path.startsWith("/") ||
      path.startsWith("//") ||
      path.includes("..") ||
      path.length > 120
    ) {
      throw proposalError(`AI route path "${path}" is invalid`);
    }
    const purpose = typeof route.purpose === "string" ? route.purpose.trim() : "";
    if (purpose.length === 0 || purpose.length > 200) {
      throw proposalError("AI route purpose must be 1-200 characters");
    }
    routes.push({ method: method as ProposalMethod, path, purpose });
  }

  return {
    moduleName,
    capabilities,
    summary,
    routes,
    source: "ai",
    warnings: [],
  };
}

async function proposalChat(
  text: string,
  registry: NabaRegistry,
  env: EnvLike,
  options?: { timeoutMs?: number; fetchImpl?: typeof fetch }
): Promise<{ ok: true; content: string } | { ok: false; error: string }> {
  const model = env.NABA_AI_MODEL ?? DEFAULT_AI_MODEL;
  const endpoint = chatEndpoint(env.NABA_AI_BASE_URL ?? "");
  const system = proposalSystemPrompt(registry);
  const formats: unknown[] = [
    {
      type: "json_schema",
      json_schema: { name: "naba_module_proposal", strict: true, schema: PROPOSAL_SCHEMA },
    },
    { type: "json_object" },
  ];

  for (let attempt = 0; attempt < formats.length; attempt += 1) {
    let response: Response;
    try {
      const fetchImpl = options?.fetchImpl ?? fetch;
      response = await fetchImpl(endpoint, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${env.NABA_AI_API_KEY ?? ""}`,
        },
        body: JSON.stringify({
          model,
          temperature: 0,
          response_format: formats[attempt],
          messages: [
            { role: "system", content: system },
            { role: "user", content: text },
          ],
        }),
        signal: AbortSignal.timeout(options?.timeoutMs ?? 15_000),
      });
    } catch (error) {
      return {
        ok: false,
        error: `AI request failed: ${error instanceof Error ? error.message : String(error)}`,
      };
    }

    if (!response.ok) {
      if (attempt === 0 && (response.status === 400 || response.status === 422)) continue;
      return { ok: false, error: `AI endpoint returned HTTP ${response.status}` };
    }
    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      return { ok: false, error: "AI endpoint returned invalid JSON" };
    }
    const content = extractContent(payload);
    if (content === undefined) return { ok: false, error: "AI response did not contain a message" };
    return { ok: true, content };
  }
  return { ok: false, error: "AI endpoint rejected the response format" };
}

/** Ask the configured OpenAI-compatible model for a module proposal. */
export async function requestAiProposal(
  text: string,
  registry: NabaRegistry,
  options?: { env?: EnvLike; timeoutMs?: number; fetchImpl?: typeof fetch }
): Promise<AiProposalResult> {
  const env = options?.env ?? process.env;
  const status = aiStatus(env);
  if (!status.configured) {
    return { ok: false, error: status.reason ?? "AI is not configured" };
  }
  const response = await proposalChat(text, registry, env, options);
  if (!response.ok) return { ok: false, error: response.error };

  let parsed: unknown;
  try {
    parsed = JSON.parse(stripFence(response.content));
  } catch {
    return { ok: false, error: "AI message was not valid JSON" };
  }
  try {
    return { ok: true, proposal: parseProposal(parsed, registry) };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}

const HEURISTIC_STOPWORDS = new Set([
  "add",
  "and",
  "the",
  "for",
  "with",
  "into",
  "from",
  "our",
  "app",
  "please",
  "want",
  "need",
  "support",
  "using",
  "use",
  "new",
  "create",
  "build",
  "make",
  "module",
  "modules",
  "feature",
  "features",
  "management",
  "manager",
  "tracking",
  "track",
  "records",
  "record",
  "data",
  "list",
  "system",
  "page",
  "pages",
  "customers",
  "customer",
  "users",
  "user",
]);

/** Deterministic offline proposal used when AI is absent or invalid. */
export function heuristicProposal(
  text: string,
  registry: NabaRegistry,
  reason?: string
): AiProposal {
  const tokens = text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((token) => token.length >= 2 && !HEURISTIC_STOPWORDS.has(token));

  let moduleName = candidateModuleName(tokens.slice(0, 2).join("-") || "custom-module");
  try {
    validateModuleName(moduleName);
  } catch {
    moduleName = candidateModuleName(`${moduleName}-module`);
    try {
      validateModuleName(moduleName);
    } catch {
      moduleName = "custom-module";
    }
  }

  const planned = plannedOnlyCapabilities(registry);
  const capabilities = registryCapabilities(registry)
    .filter((capability) => !planned.has(capability))
    .filter((capability) => {
      const lower = capability.toLowerCase();
      return tokens.some((token) => token.length >= 3 && lower.includes(token));
    })
    .slice(0, 5);

  return {
    moduleName,
    capabilities,
    summary: `Offline proposal for: ${text.trim().slice(0, 200)}`,
    routes: [
      { method: "GET", path: `/api/${moduleName}`, purpose: `List ${moduleName}` },
      { method: "POST", path: `/api/${moduleName}`, purpose: `Create a ${moduleName} record` },
      { method: "GET", path: `/api/${moduleName}/:id`, purpose: `Read one ${moduleName} record` },
    ],
    source: "heuristic",
    warnings: [
      reason
        ? `AI proposal unavailable (${reason}); used offline heuristics.`
        : "AI proposal unavailable; used offline heuristics.",
    ],
  };
}
