import { money, NabaError, roundHalfUp } from "@nabasolution/core";
import type {
  CountryDefinition,
  Money,
  TaxBreakdownLine,
  TaxEngine,
  TaxInput,
  TaxResult
} from "@nabasolution/core";

/**
 * Country/region tax engine.
 *
 * Defaults come from `CountryDefinition.tax`; US states use the statutory
 * statewide sales-tax rates below (locals add more in reality — out of scope).
 * Custom `rates` ({ country -> region -> rate }) override both. An unknown US
 * region resolves to 0 rather than guessing a rate.
 *
 * All money is integer minor units. Exclusive tax is
 * `round(subtotal * rate)`; inclusive tax is
 * `round(total - total / (1 + rate))`. Rounding happens exactly once, half-up.
 */

export const US_STATE_RATES: Readonly<Record<string, number>> = Object.freeze({
  CA: 0.0725,
  NY: 0.04,
  TX: 0.0625,
  FL: 0.06,
  WA: 0.065,
  IL: 0.0625,
  PA: 0.06,
  OH: 0.0575,
  GA: 0.04,
  NC: 0.0475,
  MA: 0.0625,
  AZ: 0.056,
  CO: 0.029,
  NV: 0.0685,
  OR: 0,
  DE: 0,
  MT: 0,
  NH: 0,
  AK: 0
});

type RateMap = Record<string, Record<string, number>>;

export interface TaxRuleVersion {
  id?: string;
  country: string;
  effectiveFrom: string;
  effectiveTo?: string;
  /** region (or "*") -> rate for this version */
  rates?: Record<string, number>;
  /** category -> region (or "*") -> rate for this version */
  categories?: Record<string, Record<string, number>>;
  label?: string;
  inclusive?: boolean;
}

export interface TaxEngineOptions {
  country?: CountryDefinition;
  rates?: RateMap;
  ruleVersions?: TaxRuleVersion[];
  /** When true, a requested effectiveAt with no matching version is an error. */
  requireEffectiveRule?: boolean;
}

/**
 * Synchronous tax engine. The core `TaxEngine` interface allows a promise; this
 * implementation is pure arithmetic, so callers can read `.tax` directly.
 */
export interface SyncTaxEngine extends TaxEngine {
  calculate(input: TaxInput): TaxResult;
}

function normalizeRates(rates: RateMap | undefined): RateMap {
  if (rates === undefined) return {};
  if (typeof rates !== "object" || rates === null || Array.isArray(rates)) {
    throw new NabaError("INVALID_TAX_RATES", "rates must be a { country: { region: number } } map", {
      status: 400
    });
  }
  const normalized: RateMap = {};
  for (const [rawCountry, regionRates] of Object.entries(rates)) {
    const country = String(rawCountry).trim().toUpperCase();
    if (!country) continue;
    if (typeof regionRates !== "object" || regionRates === null || Array.isArray(regionRates)) {
      throw new NabaError("INVALID_TAX_RATES", `rates.${rawCountry} must be an object`, {
        status: 400
      });
    }
    const regions: Record<string, number> = {};
    for (const [rawRegion, rawRate] of Object.entries(regionRates)) {
      const region = String(rawRegion).trim().toUpperCase();
      if (!region) continue;
      if (typeof rawRate !== "number" || !Number.isFinite(rawRate) || rawRate < 0 || rawRate > 1) {
        throw new NabaError(
          "INVALID_TAX_RATE",
          `rates.${country}.${region} must be a finite rate between 0 and 1`,
          { status: 400, details: { country, region } }
        );
      }
      regions[region] = rawRate;
    }
    normalized[country] = regions;
  }
  return normalized;
}

function resolveRate(
  rates: RateMap,
  country: CountryDefinition,
  region: string | undefined
): number {
  const custom = rates[country.code] ?? {};
  if (region) {
    if (Object.prototype.hasOwnProperty.call(custom, region)) return custom[region] ?? 0;
    if (country.code === "US") {
      return Object.prototype.hasOwnProperty.call(US_STATE_RATES, region)
        ? US_STATE_RATES[region] ?? 0
        : 0;
    }
    return country.tax.rate;
  }
  if (Object.prototype.hasOwnProperty.call(custom, "*")) return custom["*"] ?? 0;
  return country.tax.rate;
}

function normalizeRegion(region: unknown): string | undefined {
  if (region === undefined || region === null) return undefined;
  if (typeof region !== "string") {
    throw new NabaError("VALIDATION_ERROR", "region must be a string", { status: 400 });
  }
  const trimmed = region.trim().toUpperCase();
  if (!trimmed) return undefined;
  if (!/^[A-Z0-9-]{1,16}$/.test(trimmed)) {
    throw new NabaError("VALIDATION_ERROR", "region must be 1-16 letters, digits or hyphens", {
      status: 400
    });
  }
  return trimmed;
}

function parseIsoDate(value: string, field: string): number {
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed)) {
    throw new NabaError("INVALID_TAX_DATE", `${field} must be an ISO date`, {
      status: 400,
      details: { field, value }
    });
  }
  return parsed;
}

function rateFromMap(
  map: Record<string, number> | undefined,
  region: string | undefined
): number | undefined {
  if (!map) return undefined;
  if (region && Object.prototype.hasOwnProperty.call(map, region)) return map[region];
  if (Object.prototype.hasOwnProperty.call(map, "*")) return map["*"];
  return undefined;
}

function normalizeRuleVersions(input: TaxRuleVersion[] | undefined): TaxRuleVersion[] {
  if (input === undefined) return [];
  if (!Array.isArray(input)) {
    throw new NabaError("INVALID_TAX_RULES", "ruleVersions must be an array", { status: 400 });
  }
  return input
    .map((rule, index) => {
      if (!rule || typeof rule !== "object" || Array.isArray(rule)) {
        throw new NabaError("INVALID_TAX_RULES", `ruleVersions[${index}] must be an object`, {
          status: 400
        });
      }
      const country = String(rule.country ?? "").trim().toUpperCase();
      if (!/^[A-Z]{2}$/.test(country)) {
        throw new NabaError("INVALID_TAX_RULES", `ruleVersions[${index}].country is invalid`, {
          status: 400
        });
      }
      parseIsoDate(rule.effectiveFrom, `ruleVersions[${index}].effectiveFrom`);
      if (rule.effectiveTo !== undefined) {
        parseIsoDate(rule.effectiveTo, `ruleVersions[${index}].effectiveTo`);
        if (Date.parse(rule.effectiveTo) < Date.parse(rule.effectiveFrom)) {
          throw new NabaError("INVALID_TAX_RULES", `ruleVersions[${index}] ends before it starts`, {
            status: 400
          });
        }
      }
      const validateMap = (map: unknown, field: string): Record<string, number> | undefined => {
        if (map === undefined) return undefined;
        if (typeof map !== "object" || map === null || Array.isArray(map)) {
          throw new NabaError("INVALID_TAX_RULES", `${field} must be an object`, { status: 400 });
        }
        const normalized: Record<string, number> = {};
        for (const [rawRegion, rawRate] of Object.entries(map)) {
          const region = String(rawRegion).trim().toUpperCase();
          if (!region) continue;
          if (typeof rawRate !== "number" || !Number.isFinite(rawRate) || rawRate < 0 || rawRate > 1) {
            throw new NabaError("INVALID_TAX_RULES", `${field}.${region} must be a rate between 0 and 1`, {
              status: 400
            });
          }
          normalized[region] = rawRate;
        }
        return normalized;
      };
      const rates = validateMap(rule.rates, `ruleVersions[${index}].rates`);
      let categories: Record<string, Record<string, number>> | undefined;
      if (rule.categories !== undefined) {
        if (typeof rule.categories !== "object" || rule.categories === null || Array.isArray(rule.categories)) {
          throw new NabaError("INVALID_TAX_RULES", `ruleVersions[${index}].categories must be an object`, {
            status: 400
          });
        }
        categories = {};
        for (const [rawCategory, map] of Object.entries(rule.categories)) {
          const category = String(rawCategory).trim().toLowerCase();
          if (!/^[a-z0-9_-]{1,32}$/.test(category)) {
            throw new NabaError("INVALID_TAX_RULES", `ruleVersions[${index}] has an invalid category`, {
              status: 400
            });
          }
          const normalized = validateMap(map, `ruleVersions[${index}].categories.${category}`);
          categories[category] = normalized ?? {};
        }
      }
      return {
        ...rule,
        country,
        ...(rates === undefined ? {} : { rates }),
        ...(categories === undefined ? {} : { categories })
      };
    })
    .sort((a, b) => Date.parse(a.effectiveFrom) - Date.parse(b.effectiveFrom));
}

class TaxEngineImpl implements SyncTaxEngine {
  private readonly country: CountryDefinition | undefined;
  private readonly rates: RateMap;
  private readonly ruleVersions: TaxRuleVersion[];
  private readonly requireEffectiveRule: boolean;

  constructor(options: TaxEngineOptions) {
    this.country = options.country;
    if (this.country) {
      if (
        typeof this.country.code !== "string" ||
        !this.country.code.trim() ||
        typeof this.country.currency !== "string" ||
        !this.country.currency.trim()
      ) {
        throw new NabaError("INVALID_COUNTRY", "country requires a code and currency", {
          status: 400
        });
      }
    }
    this.rates = normalizeRates(options.rates);
    this.ruleVersions = normalizeRuleVersions(options.ruleVersions);
    this.requireEffectiveRule = options.requireEffectiveRule === true;
  }

  calculate(input: TaxInput): TaxResult {
    if (!input || typeof input !== "object" || Array.isArray(input)) {
      throw new NabaError("VALIDATION_ERROR", "Tax input must be an object", { status: 400 });
    }
    const country = (input.country ?? this.country) as CountryDefinition | undefined;
    if (!country) {
      throw new NabaError("TAX_COUNTRY_REQUIRED", "A country definition is required to calculate tax", {
        status: 400
      });
    }

    // `money()` validates integer minor units and an ISO-4217 currency.
    const subtotal: Money = money(input.subtotal?.amount, input.subtotal?.currency);
    if (subtotal.amount < 0) {
      throw new NabaError("INVALID_AMOUNT", "Tax subtotal cannot be negative", {
        status: 400,
        details: { amount: subtotal.amount }
      });
    }
    if (subtotal.currency !== country.currency) {
      throw new NabaError(
        "CURRENCY_MISMATCH",
        `Tax subtotal is ${subtotal.currency} but country ${country.code} uses ${country.currency}`,
        { status: 400, details: { subtotal: subtotal.currency, country: country.currency } }
      );
    }

    const region = normalizeRegion(input.region);
    const category =
      typeof input.category === "string" && input.category.trim()
        ? input.category.trim().toLowerCase()
        : undefined;
    if (category && !/^[a-z0-9_-]{1,32}$/.test(category)) {
      throw new NabaError("VALIDATION_ERROR", "category must be 1-32 letters, digits, _ or -", {
        status: 400
      });
    }
    const effectiveAt =
      input.effectiveAt === undefined ? Date.now() : parseIsoDate(input.effectiveAt, "effectiveAt");
    const version = this.ruleVersions
      .filter(
        (rule) =>
          rule.country === country.code &&
          Date.parse(rule.effectiveFrom) <= effectiveAt &&
          (rule.effectiveTo === undefined || Date.parse(rule.effectiveTo) >= effectiveAt)
      )
      .at(-1);
    if (!version && this.ruleVersions.length > 0 && this.requireEffectiveRule) {
      throw new NabaError(
        "TAX_VERSION_NOT_FOUND",
        `No tax rule version for ${country.code} at ${new Date(effectiveAt).toISOString()}`,
        { status: 422, details: { country: country.code, effectiveAt: input.effectiveAt } }
      );
    }

    let rate: number | undefined;
    if (version && category) {
      rate = rateFromMap(version.categories?.[category], region);
    }
    rate ??= rateFromMap(version?.rates, region);
    rate ??= resolveRate(this.rates, country, region);
    const label = version?.label ?? country.tax.label;
    const inclusive = version?.inclusive ?? country.tax.inclusive === true;
    const total = subtotal.amount;

    const raw = inclusive ? total - total / (1 + rate) : total * rate;
    const taxAmount = roundHalfUp(raw);

    const tax: Money = { amount: taxAmount, currency: subtotal.currency };
    const jurisdiction = region ? `${country.code}-${region}` : country.code;
    const breakdownName = category ? `${label} (${category})` : label;
    const breakdown: TaxBreakdownLine[] = [
      { name: breakdownName, rate, amount: { ...tax } }
    ];

    return {
      tax,
      rate,
      label,
      jurisdiction,
      inclusive,
      breakdown
    };
  }
}

export function createTaxEngine(options: TaxEngineOptions = {}): SyncTaxEngine {
  if (options === null || typeof options !== "object" || Array.isArray(options)) {
    throw new NabaError("INVALID_TAX_OPTIONS", "Tax engine options must be an object", {
      status: 400
    });
  }
  return new TaxEngineImpl(options);
}

export {
  evaluateEconomicNexus,
  renderTaxFilingCsv
} from "./nexus.js";
export type {
  EconomicNexusThreshold,
  NexusEvaluatorOptions,
  NexusResult,
  TaxFilingExport,
  TaxFilingRow,
  TaxSale
} from "./nexus.js";
