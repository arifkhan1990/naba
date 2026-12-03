import { NabaError } from "./errors.js";
import { getRegistry, NabaRegistry } from "./registry.js";
import type {
  Architecture,
  CountryDefinition,
  DatabaseProvider,
  FrontendFramework,
  InstallPlan,
  ProjectRequest,
  ResolvedPackage,
  SolutionPreset
} from "./types.js";

type ProviderKind = "payment" | "shipping" | "sms" | "email";

const PROVIDER_KINDS: ProviderKind[] = ["payment", "shipping", "sms", "email"];

const UNKNOWN_COUNTRY: CountryDefinition = {
  code: "??",
  name: "Unknown",
  flag: "",
  currency: "USD",
  locale: "en-US",
  timezone: "UTC",
  phonePrefix: "+",
  postalCode: { pattern: "^.*$", example: "" },
  tax: { label: "Tax", rate: 0, inclusive: false },
  addressFormat: ["address", "city", "postalCode", "country"],
  payments: [],
  shipping: [],
  sms: []
};

const UNKNOWN_PRESET: SolutionPreset = {
  id: "unknown",
  name: "Unknown",
  description: "Unknown preset",
  modules: [],
  optional: []
};

function normalizeIdList(value: string[] | undefined): string[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) return [];
  return [...new Set(value.map((item) => String(item).trim().toLowerCase()).filter(Boolean))];
}

function supportsCountry(countries: string[], code: string): boolean {
  return countries.includes("*") || countries.includes(code);
}

/**
 * Turn a country + preset (+ overrides) into a deterministic, dependency-ordered
 * install plan. Follows docs/CONTRACTS.md section 4.3 rules 1-14.
 *
 * Resolver policy choices worth knowing:
 * - Explicitly requested providers are kept even when they do not list the
 *   country, but a warning is recorded (user intent wins; the CLI surfaces it).
 * - Planned or non-existent packages never enter `required`; they become
 *   warnings. Optional entries must also exist and be implemented.
 * - Missing database adapters warn but do not fail the plan.
 */
export function resolveInstallPlan(
  request: ProjectRequest,
  registry: NabaRegistry = getRegistry()
): InstallPlan {
  const input: ProjectRequest = request ?? ({} as ProjectRequest);
  const countryCode = String(input.country ?? "").trim().toUpperCase();
  const presetId = String(input.preset ?? "").trim().toLowerCase();
  const warnings: string[] = [];
  const warningSet = new Set<string>();
  const errors: string[] = [];

  const warn = (message: string): void => {
    if (warningSet.has(message)) return;
    warningSet.add(message);
    warnings.push(message);
  };

  const country = registry.getCountry(countryCode);
  if (!country) errors.push(`Unknown country "${countryCode || "(empty)"}"`);
  const preset = registry.getPreset(presetId);
  if (!preset) errors.push(`Unknown preset "${presetId || "(empty)"}"`);
  const effectiveCountry = country ?? UNKNOWN_COUNTRY;
  const effectivePreset = preset ?? UNKNOWN_PRESET;

  const required = new Map<string, string>();

  const addRequired = (name: string, reason: string): void => {
    const pkg = registry.getPackage(name);
    if (!pkg) {
      warn(`Package "${name}" is not available (${reason})`);
      return;
    }
    if (!pkg.naba.implemented || pkg.naba.maturity === "planned") {
      warn(`Package "${name}" is planned and cannot be installed (${reason})`);
      return;
    }
    if (!required.has(name)) required.set(name, reason);
  };

  /* Rules 3-4: base + preset. */
  addRequired("@nabasolution/core", "base");
  addRequired("@nabasolution/runtime", "base");
  for (const name of effectivePreset.modules) addRequired(name, `preset:${effectivePreset.id}`);

  /* Rule 5: explicit modules. */
  for (const raw of input.modules ?? []) {
    const name = String(raw ?? "").trim();
    if (name) addRequired(name, "requested");
  }

  /* Rule 6: country package. */
  if (country) {
    const countryPackage =
      registry
        .listPackages({ type: "country" })
        .find((entry) => (entry.naba.countries ?? []).includes(countryCode)) ??
      registry.getPackage(`@nabasolution/country-${countryCode.toLowerCase()}`);
    if (countryPackage) {
      addRequired(countryPackage.name, `country:${countryCode}`);
    } else {
      warn(`No country package is installed for "${countryCode}"`);
    }
  }

  /* Rule 7: database adapter. */
  const database: DatabaseProvider = input.database ?? "postgresql";
  const databasePackage =
    database === "postgresql" ? "@nabasolution/database-postgres" : `@nabasolution/database-${database}`;
  if (registry.hasPackage(databasePackage)) {
    addRequired(databasePackage, `database:${database}`);
  } else if (database !== "memory") {
    warn(
      `Database adapter "${databasePackage}" is not available; ${database} will use the in-process fallback`
    );
  }

  /* Rule 8: frontend adapter package when one exists (templates are separate). */
  const frontend: FrontendFramework = input.frontend ?? "none";
  if (frontend !== "none") {
    const frontendPackage = `@nabasolution/frontend-${frontend}`;
    if (registry.hasPackage(frontendPackage)) addRequired(frontendPackage, `frontend:${frontend}`);
  }

  /* Rule 9: providers — explicit ids win, otherwise country defaults for
   * presets that actually use them. A CRM or procurement project must not pull
   * bKash/Pathao just because the country pack lists them. */
  const selectedModules = new Set([
    ...effectivePreset.modules,
    ...(input.modules ?? []).map((name) => String(name ?? "").trim())
  ]);
  const wantsCommerce = selectedModules.has("@nabasolution/commerce");
  const wantsPayments = selectedModules.has("@nabasolution/payment") || wantsCommerce;
  const wantsShipping = wantsCommerce || effectivePreset.id === "logistics";
  const wantsSms = wantsCommerce;
  const selections: Record<ProviderKind, string[]> = {
    payment:
      normalizeIdList(input.payments) ??
      (wantsPayments ? [...effectiveCountry.payments] : []),
    shipping:
      normalizeIdList(input.shipping) ??
      (wantsShipping ? [...effectiveCountry.shipping] : []),
    sms: normalizeIdList(input.sms) ?? (wantsSms ? [...effectiveCountry.sms] : []),
    email: normalizeIdList(input.email) ?? []
  };

  for (const kind of PROVIDER_KINDS) {
    for (const id of selections[kind]) {
      const provider = registry.getProvider(id, kind);
      if (!provider) {
        warn(`Unknown ${kind} provider "${id}"`);
        continue;
      }
      if (!supportsCountry(provider.countries, effectiveCountry.code)) {
        errors.push(
          `Provider "${id}" (${kind}) does not support country ${effectiveCountry.code}`
        );
        continue;
      }
      addRequired(provider.package, `provider:${kind}:${id}`);
    }
  }

  /* Rule 10: recursive dependency expansion. */
  const queue = [...required.keys()].sort();
  while (queue.length > 0) {
    const name = queue.shift();
    if (!name) break;
    const pkg = registry.getPackage(name);
    if (!pkg) continue;
    const dependencies = Object.keys(pkg.naba.dependencies ?? {}).sort();
    for (const dependency of dependencies) {
      if (required.has(dependency)) continue;
      const depPkg = registry.getPackage(dependency);
      if (!depPkg) {
        warn(`Package "${dependency}" is required by "${name}" but is not available`);
        continue;
      }
      if (!depPkg.naba.implemented || depPkg.naba.maturity === "planned") {
        warn(`Package "${dependency}" is required by "${name}" but is planned`);
        continue;
      }
      required.set(dependency, `dependency:${name}`);
      queue.push(dependency);
      queue.sort();
    }
  }

  /* Rule 11: recommendations only — still required to exist/implemented. */
  const optional = new Map<string, string>();
  const addOptional = (name: string, reason: string): void => {
    const pkg = registry.getPackage(name);
    if (!pkg) {
      warn(`Optional package "${name}" is not available`);
      return;
    }
    if (!pkg.naba.implemented || pkg.naba.maturity === "planned") return;
    if (!required.has(name) && !optional.has(name)) optional.set(name, reason);
  };

  for (const name of effectivePreset.optional) addOptional(name, `preset:${effectivePreset.id}`);

  const selectedSms = new Set(selections.sms);
  for (const id of effectiveCountry.sms) {
    if (selectedSms.has(id)) continue;
    const provider = registry.getProvider(id, "sms");
    if (provider) addOptional(provider.package, `provider:sms:${id}`);
  }

  const selectedEmail = new Set(selections.email);
  for (const provider of registry.listProviders("email", effectiveCountry.code)) {
    if (selectedEmail.has(provider.id)) continue;
    addOptional(provider.package, `provider:email:${provider.id}`);
  }

  /* Rule 12: cycle validation. */
  const topo = topologicalOrder([...required.keys()], registry);
  for (const cycle of topo.cycles) {
    errors.push(`Dependency cycle detected: ${cycle.join(" -> ")}`);
  }

  /* Rule 14: dependency order, then name; dedupe is inherent in the map. */
  const orderedNames = [...topo.order];
  const seen = new Set(orderedNames);
  for (const name of [...required.keys()].sort()) {
    if (!seen.has(name)) {
      seen.add(name);
      orderedNames.push(name);
    }
  }

  const requiredList: ResolvedPackage[] = orderedNames.map((name) => {
    const pkg = registry.getPackage(name);
    return {
      name,
      version: pkg?.version ?? "0.0.0",
      reason: required.get(name) ?? "required",
      kind: "required"
    };
  });

  const optionalList: ResolvedPackage[] = [...optional.keys()].sort().map((name) => {
    const pkg = registry.getPackage(name);
    return {
      name,
      version: pkg?.version ?? "0.0.0",
      reason: optional.get(name) ?? "optional",
      kind: "optional"
    };
  });

  const capabilities = [
    ...new Set(
      requiredList.flatMap((entry) => registry.getPackage(entry.name)?.naba.provides ?? [])
    )
  ].sort();

  const architecture: Architecture = input.architecture ?? "modular-monolith";

  return {
    ok: errors.length === 0,
    request: input,
    country: effectiveCountry,
    preset: effectivePreset,
    frontend,
    database,
    architecture,
    required: requiredList,
    optional: optionalList,
    capabilities,
    warnings,
    errors
  };
}

/**
 * Deterministic topological sort over the `naba.dependencies` graph.
 *
 * Only names in the input scope are ordered (unknown dependency edges are
 * ignored). Ties are broken alphabetically, so identical input always yields an
 * identical order. Cycles are returned as concrete paths, e.g. `[a, b, a]`.
 */
export function topologicalOrder(
  names: string[],
  registry: NabaRegistry = getRegistry()
): { order: string[]; cycles: string[][] } {
  const unique = [
    ...new Set(
      (Array.isArray(names) ? names : [])
        .filter((name): name is string => typeof name === "string" && name.trim().length > 0)
        .map((name) => name.trim())
    )
  ].sort();
  const scope = new Set(unique);
  const state = new Map<string, 0 | 1 | 2>();
  const stack: string[] = [];
  const order: string[] = [];
  const cycles: string[][] = [];
  const cycleKeys = new Set<string>();

  const visit = (name: string): void => {
    const current = state.get(name) ?? 0;
    if (current === 2) return;
    if (current === 1) return;
    state.set(name, 1);
    stack.push(name);

    const pkg = registry.getPackage(name);
    const dependencies = Object.keys(pkg?.naba.dependencies ?? {})
      .filter((dependency) => scope.has(dependency))
      .sort();

    for (const dependency of dependencies) {
      const dependencyState = state.get(dependency) ?? 0;
      if (dependencyState === 0) {
        visit(dependency);
      } else if (dependencyState === 1) {
        const index = stack.indexOf(dependency);
        const cycle = [...stack.slice(index >= 0 ? index : 0), dependency];
        const key = [...new Set(cycle.slice(0, -1))].sort().join("|");
        if (!cycleKeys.has(key)) {
          cycleKeys.add(key);
          cycles.push(cycle);
        }
      }
    }

    stack.pop();
    state.set(name, 2);
    order.push(name);
  };

  for (const name of unique) visit(name);
  return { order, cycles };
}

export function assertValidRequest(request: ProjectRequest): void {
  if (!request || typeof request !== "object") {
    throw new NabaError("INVALID_REQUEST", "Project request must be an object", { status: 400 });
  }
  if (typeof request.country !== "string" || !request.country.trim()) {
    throw new NabaError("INVALID_REQUEST", "Project request requires a country", { status: 400 });
  }
  if (typeof request.preset !== "string" || !request.preset.trim()) {
    throw new NabaError("INVALID_REQUEST", "Project request requires a preset", { status: 400 });
  }
}
