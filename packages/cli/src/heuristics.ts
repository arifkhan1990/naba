/**
 * Deterministic, offline intent planner for `naba ask`.
 *
 * Keyword -> domain / capability / provider -> existing packages. It never
 * invents package names: everything is looked up in the registry, and planned
 * domains only produce a warning.
 */

import type { NabaRegistry, ProviderCatalogEntry } from "@nabasolution/core";

export interface ProviderIntent {
  id: string;
  kind: ProviderCatalogEntry["kind"];
  label: string;
}

export interface Intent {
  country?: string;
  preset?: string;
  addPackages: string[];
  addProviders: ProviderIntent[];
  providerKinds: ProviderCatalogEntry["kind"][];
  notes: string[];
  matched: string[];
}

const STOPWORDS = new Set([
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
  "naba",
  "project",
  "enable",
  "integrate",
  "integration",
  "module",
  "modules",
  "program",
  "programs",
  "system",
  "systems",
  "platform",
  "solution",
  "solutions",
  "feature",
  "features",
]);

/** Common product-language aliases -> registry vocabulary. */
const ALIASES: Record<string, string[]> = {
  billing: ["subscription", "invoice", "billing", "recurring"],
  subscriptions: ["subscription", "billing", "recurring"],
  subscription: ["billing", "recurring"],
  recurring: ["subscription", "billing"],
  invoicing: ["invoice", "billing", "accounting"],
  courier: ["shipping", "delivery", "logistics"],
  delivery: ["shipping", "courier"],
  shipping: ["courier", "delivery", "fulfillment"],
  sms: ["sms", "messaging", "notification"],
  messaging: ["sms", "notification"],
  notification: ["notification", "sms", "email"],
  notifications: ["notification", "sms", "email"],
  text: ["sms"],
  login: ["auth", "authentication", "token"],
  signin: ["auth", "authentication"],
  authentication: ["auth", "token"],
  jwt: ["auth", "token"],
  stock: ["inventory", "stock", "warehouse"],
  warehouse: ["inventory", "stock"],
  ledger: ["accounting", "journal", "bookkeeping"],
  bookkeeping: ["accounting", "ledger"],
  invoices: ["invoice", "billing"],
  payroll: ["payroll", "hr", "salary"],
  salary: ["payroll", "salary"],
  salaries: ["payroll", "salary"],
  shop: ["commerce", "ecommerce", "storefront"],
  store: ["commerce", "ecommerce", "storefront"],
  storefront: ["commerce", "storefront", "frontend"],
  marketplace: ["marketplace", "commerce"],
  crm: ["crm", "customers", "contacts"],
  lms: ["lms", "learning", "courses"],
  booking: ["booking", "appointments", "reservations"],
  logistics: ["logistics", "shipping", "fleet"],
  erp: ["erp", "accounting", "inventory"],
  email: ["email", "mail"],
  countries: ["country", "countries", "localization", "multi-country"],
  localization: ["country", "localization", "locale"],
  recommendation: ["recommendation", "personalization"],
  recommendations: ["recommendation", "personalization"],
  search: ["search"],
  analytics: ["analytics", "reporting"],
  reports: ["reporting", "analytics"],
  reporting: ["reporting", "analytics"],
};

const COUNTRY_ALIASES: Record<string, string[]> = {
  bangladesh: ["BD"],
  bangla: ["BD"],
  bd: ["BD"],
  america: ["US"],
  usa: ["US"],
  "united states": ["US"],
  us: ["US"],
  uk: ["GB"],
  britain: ["GB"],
  england: ["GB"],
  "great britain": ["GB"],
  gb: ["GB"],
  uae: ["AE"],
  emirates: ["AE"],
  dubai: ["AE"],
  ae: ["AE"],
  india: ["IN"],
  indian: ["IN"],
  in: ["IN"],
  singapore: ["SG"],
  sg: ["SG"],
  canada: ["CA"],
  canadian: ["CA"],
  ca: ["CA"],
  saudi: ["SA"],
  ksa: ["SA"],
  riyadh: ["SA"],
  sa: ["SA"],
};

function words(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9@/_-]+/)
    .map((word) => word.replace(/^[._-]+|[._-]+$/g, ""))
    .filter((word) => word.length >= 2);
}

/** Tiny plural stem so "subscriptions" matches the "subscription" domain id. */
function stem(word: string): string {
  if (word.length > 4 && word.endsWith("ies")) return `${word.slice(0, -3)}y`;
  if (word.length > 3 && word.endsWith("s") && !word.endsWith("ss")) return word.slice(0, -1);
  return word;
}

function withStems(values: Iterable<string>): Set<string> {
  const result = new Set<string>();
  for (const value of values) {
    result.add(value);
    result.add(stem(value));
  }
  return result;
}

function haystack(...parts: Array<string | undefined>): Set<string> {
  const result = new Set<string>();
  for (const part of parts) {
    if (!part) continue;
    for (const word of words(part)) result.add(word);
  }
  return result;
}

function intersects(a: Set<string>, b: Set<string>): string[] {
  const hits: string[] = [];
  for (const word of a) if (b.has(word)) hits.push(word);
  return hits;
}

function dedupe<T>(items: T[]): T[] {
  return [...new Set(items)];
}

export function planIntent(text: string, registry: NabaRegistry): Intent {
  const lower = text.toLowerCase();
  const tokens = words(text).filter((word) => !STOPWORDS.has(word));
  const direct = withStems(tokens);
  const expanded = new Set<string>(direct);
  for (const token of tokens) {
    const aliases = ALIASES[token];
    if (aliases) for (const alias of aliases) expanded.add(alias);
  }

  const addPackages: string[] = [];
  const addProviders: ProviderIntent[] = [];
  const providerKinds: ProviderCatalogEntry["kind"][] = [];
  const notes: string[] = [];
  const matched: string[] = [];
  let country: string | undefined;
  let preset: string | undefined;

  // Countries: explicit names/aliases, then registry codes.
  for (const [alias, codes] of Object.entries(COUNTRY_ALIASES)) {
    const uppercaseOnly = alias === "us" || alias === "in";
    const phraseHit = alias.includes(" ")
      ? lower.includes(alias)
      : uppercaseOnly
        ? new RegExp(`\\b${alias.toUpperCase()}\\b`).test(text)
        : tokens.includes(alias) || lower.split(/\s+/).includes(alias);
    if (!phraseHit) continue;
    for (const code of codes) {
      if (registry.getCountry(code)) {
        country = code;
        matched.push(code);
        break;
      }
    }
    if (country) break;
  }
  if (!country) {
    for (const definition of registry.listCountries()) {
      const code = definition.code.toLowerCase();
      const nameHit = lower.includes(definition.name.toLowerCase());
      const codeHit =
        tokens.includes(code) &&
        (code === "us" || code === "in"
          ? new RegExp(`\\b${definition.code}\\b`).test(text)
          : true);
      if (nameHit || codeHit) {
        country = definition.code;
        matched.push(definition.code);
        break;
      }
    }
  }

  // Presets.
  for (const candidate of registry.data.presets) {
    const candidateWords = haystack(candidate.id, candidate.name);
    if (intersects(expanded, candidateWords).length > 0) {
      preset = candidate.id;
      matched.push(candidate.id);
      break;
    }
  }

  // Direct package mentions.
  for (const token of tokens) {
    if (!token.startsWith("@nabasolution/")) continue;
    const manifest = registry.getPackage(token);
    if (!manifest) {
      notes.push(`${token} is not in the registry.`);
      continue;
    }
    if (!manifest.naba.implemented || manifest.naba.maturity === "planned") {
      notes.push(`${token} is planned, not installable in v0.1.`);
      continue;
    }
    addPackages.push(token);
    matched.push(token);
  }

  // Domains / capabilities. Only direct request words (plus aliases for ids)
  // count, so "subscriptions" does not drag in every domain that mentions billing.
  for (const domain of registry.listDomains()) {
    const idWords = withStems(haystack(domain.id, domain.name));
    const capabilityWords = withStems(haystack(...domain.capabilities));
    const strongHit = intersects(direct, idWords).length > 0;
    const capabilityHit = intersects(direct, capabilityWords).length > 0;
    const aliasHit = intersects(expanded, idWords).length > 0;
    const packageHit = domain.packages.some((name) => tokens.includes(name));
    if (!strongHit && !capabilityHit && !aliasHit && !packageHit) continue;

    const installable = domain.packages.filter((name) => {
      const manifest = registry.getPackage(name);
      return manifest !== undefined && manifest.naba.implemented && manifest.naba.maturity !== "planned";
    });
    if (domain.status === "planned") {
      const plannedNames = domain.packages.length > 0 ? ` (${domain.packages.join(", ")})` : "";
      notes.push(`${domain.name} is on the roadmap but planned${plannedNames}; nothing was added.`);
    } else if (installable.length === 0) {
      notes.push(`${domain.name} is catalogued but has no installable package in v0.1.`);
    }
    addPackages.push(...installable);
    matched.push(domain.id);
  }

  // Package-level keywords: auth/stock/accounting may not have a matching
  // domain entry, but the package advertises the capability.
  const PACKAGE_TYPES = new Set(["business-domain", "business-capability", "security", "backend"]);
  for (const token of expanded) {
    if (token.startsWith("@nabasolution/") || token.length < 3) continue;
    for (const manifest of registry.searchPackages(token)) {
      if (!manifest.naba.implemented || manifest.naba.maturity === "planned") continue;
      if (!PACKAGE_TYPES.has(manifest.naba.type)) continue;
      const manifestWords = withStems(
        haystack(manifest.name, manifest.description, ...(manifest.naba.provides ?? []), manifest.naba.capability)
      );
      if (intersects(expanded, manifestWords).length === 0) continue;
      addPackages.push(manifest.name);
      matched.push(manifest.name);
    }
  }

  // Providers.
  for (const provider of registry.listProviders()) {
    const providerWords = withStems(haystack(provider.id, provider.label));
    const kindWords = new Set([provider.kind, `${provider.kind}s`]);
    const hits = intersects(expanded, providerWords);
    const kindHit = intersects(direct, kindWords).length > 0;
    const explicit = tokens.includes(provider.id) || lower.includes(provider.label.toLowerCase());
    if (kindHit) providerKinds.push(provider.kind);
    if (explicit || hits.length > 0) {
      addProviders.push({ id: provider.id, kind: provider.kind, label: provider.label });
      matched.push(provider.id);
    }
  }

  // Explain multi-country requests, which v0.1 can model but not fully deliver.
  if (/\bmulti[- ]?country|international|global\b/.test(lower)) {
    const codes = registry.listCountries().map((definition) => definition.code);
    notes.push(
      `Multi-country support is modelled as a country list; v0.1 ships country packs for ${codes.join(", ")}.`
    );
  }

  return {
    country,
    preset,
    addPackages: dedupe(addPackages),
    addProviders: dedupe(addProviders.map((provider) => provider.id)).map(
      (id) => addProviders.find((provider) => provider.id === id) as ProviderIntent
    ),
    providerKinds: dedupe(providerKinds),
    notes: dedupe(notes),
    matched: dedupe(matched),
  };
}
