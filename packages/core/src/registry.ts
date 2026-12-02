import { readFile } from "node:fs/promises";
import { builtinRegistryData } from "./catalog.js";
import { NabaError } from "./errors.js";
import type {
  CountryDefinition,
  DomainCatalogEntry,
  PackageManifest,
  PackageType,
  ProviderCatalogEntry,
  Registry,
  SolutionPreset
} from "./types.js";

/**
 * Immutable-by-convention query surface over a `Registry` snapshot.
 *
 * Lookups are case-insensitive for country codes, preset ids and provider ids,
 * matching the CLI's forgiving input handling. Listing methods preserve catalog
 * order so generated artifacts are deterministic.
 */
export class NabaRegistry {
  readonly data: Registry;
  private readonly packageIndex: Map<string, PackageManifest>;
  private readonly presetIndex: Map<string, SolutionPreset>;
  private readonly countryIndex: Map<string, CountryDefinition>;
  private readonly providerIndex: Map<string, ProviderCatalogEntry>;
  private readonly domainIndex: Map<string, DomainCatalogEntry>;

  constructor(data: Registry) {
    this.data = data;
    this.packageIndex = new Map(data.packages.map((entry) => [entry.name, entry]));
    this.presetIndex = new Map(data.presets.map((entry) => [entry.id.toLowerCase(), entry]));
    this.countryIndex = new Map(data.countries.map((entry) => [entry.code.toUpperCase(), entry]));
    this.providerIndex = new Map(data.providers.map((entry) => [entry.id.toLowerCase(), entry]));
    this.domainIndex = new Map(data.domains.map((entry) => [entry.id.toLowerCase(), entry]));
  }

  getPackage(name: string): PackageManifest | undefined {
    return this.packageIndex.get(name);
  }

  hasPackage(name: string): boolean {
    return this.packageIndex.has(name);
  }

  listPackages(filter?: {
    type?: PackageType;
    country?: string;
    implemented?: boolean;
  }): PackageManifest[] {
    const country = filter?.country?.trim().toUpperCase();
    return this.data.packages.filter((entry) => {
      if (filter?.type && entry.naba.type !== filter.type) return false;
      if (filter?.implemented !== undefined && entry.naba.implemented !== filter.implemented) {
        return false;
      }
      if (country) {
        const countries = entry.naba.countries ?? [];
        if (!countries.includes("*") && !countries.includes(country)) return false;
      }
      return true;
    });
  }

  searchPackages(query: string): PackageManifest[] {
    const term = String(query ?? "").trim().toLowerCase();
    if (!term) return [...this.data.packages];
    const haystack = (entry: PackageManifest): string =>
      [
        entry.name,
        entry.description,
        entry.naba.type,
        entry.naba.domain ?? "",
        entry.naba.capability ?? "",
        ...(entry.naba.provides ?? []),
        ...(entry.naba.permissions ?? [])
      ]
        .join(" ")
        .toLowerCase();
    return this.data.packages.filter((entry) => haystack(entry).includes(term));
  }

  getPreset(id: string): SolutionPreset | undefined {
    return this.presetIndex.get(String(id ?? "").trim().toLowerCase());
  }

  getCountry(code: string): CountryDefinition | undefined {
    return this.countryIndex.get(String(code ?? "").trim().toUpperCase());
  }

  listCountries(): CountryDefinition[] {
    return [...this.data.countries];
  }

  getProvider(id: string, kind?: ProviderCatalogEntry["kind"]): ProviderCatalogEntry | undefined {
    const provider = this.providerIndex.get(String(id ?? "").trim().toLowerCase());
    if (!provider) return undefined;
    if (kind && provider.kind !== kind) return undefined;
    return provider;
  }

  listProviders(
    kind?: ProviderCatalogEntry["kind"],
    country?: string
  ): ProviderCatalogEntry[] {
    const code = country?.trim().toUpperCase();
    return this.data.providers.filter((provider) => {
      if (kind && provider.kind !== kind) return false;
      if (code && !provider.countries.includes("*") && !provider.countries.includes(code)) {
        return false;
      }
      return true;
    });
  }

  listDomains(filter?: {
    status?: "implemented" | "planned";
    group?: string;
  }): DomainCatalogEntry[] {
    const group = filter?.group?.trim().toLowerCase();
    return this.data.domains.filter((domain) => {
      if (filter?.status && domain.status !== filter.status) return false;
      if (group && domain.group.toLowerCase() !== group) return false;
      return true;
    });
  }

  getDomain(id: string): DomainCatalogEntry | undefined {
    return this.domainIndex.get(String(id ?? "").trim().toLowerCase());
  }
}

/**
 * Basic structural validation for registry files. Returns a list of problems
 * (empty means valid) so callers can choose between warnings and hard failures.
 */
export function validateRegistryData(value: unknown): string[] {
  const errors: string[] = [];
  if (!value || typeof value !== "object") return ["registry must be an object"];
  const data = value as Partial<Registry>;
  if (data.schemaVersion !== 1) errors.push("schemaVersion must be 1");
  if (typeof data.generatedAt !== "string" || !data.generatedAt) {
    errors.push("generatedAt must be an ISO timestamp string");
  }
  const arrayFields: Array<keyof Pick<Registry, "packages" | "domains" | "presets" | "providers" | "countries">> = [
    "packages",
    "domains",
    "presets",
    "providers",
    "countries"
  ];
  for (const field of arrayFields) {
    if (!Array.isArray(data[field])) errors.push(`${field} must be an array`);
  }
  if (Array.isArray(data.packages)) {
    const seen = new Set<string>();
    data.packages.forEach((entry, index) => {
      if (!entry || typeof entry !== "object") {
        errors.push(`packages[${index}] must be an object`);
        return;
      }
      if (typeof entry.name !== "string" || !entry.name.startsWith("@nabasolution/")) {
        errors.push(`packages[${index}].name must be an @nabasolution/* string`);
      } else if (seen.has(entry.name)) {
        errors.push(`duplicate package name: ${entry.name}`);
      } else {
        seen.add(entry.name);
      }
      if (!entry.naba || entry.naba.apiVersion !== "1") {
        errors.push(`packages[${index}].naba.apiVersion must be "1"`);
      }
    });
  }
  if (Array.isArray(data.domains)) {
    const seen = new Set<string>();
    data.domains.forEach((entry, index) => {
      if (!entry || typeof entry.id !== "string") {
        errors.push(`domains[${index}].id must be a string`);
      } else if (seen.has(entry.id)) {
        errors.push(`duplicate domain id: ${entry.id}`);
      } else {
        seen.add(entry.id);
      }
      if (entry && entry.status !== "implemented" && entry.status !== "planned") {
        errors.push(`domains[${index}].status must be implemented|planned`);
      }
    });
  }
  return errors;
}

let builtin: NabaRegistry | undefined;

/** Process-wide builtin registry assembled from `catalog.ts`. */
export function getRegistry(): NabaRegistry {
  builtin ??= new NabaRegistry(builtinRegistryData);
  return builtin;
}

export function createRegistry(data: Registry): NabaRegistry {
  return new NabaRegistry(data);
}

export async function loadRegistry(path: string): Promise<NabaRegistry> {
  let raw: string;
  try {
    raw = await readFile(path, "utf8");
  } catch (error) {
    throw new NabaError("REGISTRY_NOT_FOUND", `Could not read registry at ${path}`, {
      status: 404,
      details: { path, cause: error instanceof Error ? error.message : String(error) }
    });
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new NabaError("REGISTRY_INVALID", `Registry at ${path} is not valid JSON`, {
      status: 400,
      details: { path, cause: error instanceof Error ? error.message : String(error) }
    });
  }
  const errors = validateRegistryData(parsed);
  if (errors.length > 0) {
    throw new NabaError("REGISTRY_INVALID", `Registry at ${path} is invalid`, {
      status: 400,
      details: { path, errors }
    });
  }
  return new NabaRegistry(parsed as Registry);
}
