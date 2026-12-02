import type { NormalizedMeta } from "./types";

/**
 * US destinations supported by the NABA tax engine (docs/V0.2-CLOSURE.md,
 * "Tax engine contract"). Rates are state-level base rates; the engine may add
 * no local surcharge. Keep this list in sync with the engine — an unknown state
 * is taxed at 0 by the server.
 */
export interface UsStateOption {
  /** Two-letter USPS code, sent as `region` in quote/checkout requests. */
  code: string;
  name: string;
  /** State base rate (0.0725 = 7.25%). Display only. */
  rate: number;
}

export const US_STATES: readonly UsStateOption[] = [
  { code: "AK", name: "Alaska", rate: 0 },
  { code: "AZ", name: "Arizona", rate: 0.056 },
  { code: "CA", name: "California", rate: 0.0725 },
  { code: "CO", name: "Colorado", rate: 0.029 },
  { code: "DE", name: "Delaware", rate: 0 },
  { code: "FL", name: "Florida", rate: 0.06 },
  { code: "GA", name: "Georgia", rate: 0.04 },
  { code: "IL", name: "Illinois", rate: 0.0625 },
  { code: "MA", name: "Massachusetts", rate: 0.0625 },
  { code: "MT", name: "Montana", rate: 0 },
  { code: "NC", name: "North Carolina", rate: 0.0475 },
  { code: "NH", name: "New Hampshire", rate: 0 },
  { code: "NV", name: "Nevada", rate: 0.0685 },
  { code: "NY", name: "New York", rate: 0.04 },
  { code: "OH", name: "Ohio", rate: 0.0575 },
  { code: "OR", name: "Oregon", rate: 0 },
  { code: "PA", name: "Pennsylvania", rate: 0.06 },
  { code: "TX", name: "Texas", rate: 0.0625 },
  { code: "WA", name: "Washington", rate: 0.065 },
];

const STATES_BY_CODE = new Map(US_STATES.map((state) => [state.code, state]));

/** True when the storefront's meta reports the United States. */
export function isUSStore(
  meta: Pick<NormalizedMeta, "countryCode"> | null | undefined,
): boolean {
  return meta?.countryCode?.trim().toUpperCase() === "US";
}

/** Look up a supported state by code (case-insensitive). */
export function usStateFor(
  code: string | null | undefined,
): UsStateOption | undefined {
  if (!code) return undefined;
  return STATES_BY_CODE.get(code.trim().toUpperCase());
}

/**
 * The region value to send to the API. Only US stores use state-level tax, so
 * everything else must stay `undefined` (BD keeps its single national VAT).
 */
export function regionForRequest(
  meta: Pick<NormalizedMeta, "countryCode"> | null | undefined,
  region: string | null | undefined,
): string | undefined {
  if (!isUSStore(meta)) return undefined;
  const state = usStateFor(region);
  return state?.code;
}

/** Compact rate label for the state select, e.g. `7.25%` or `0%`. */
export function formatStateRate(rate: number): string {
  if (!Number.isFinite(rate)) return "0%";
  const percent = rate * 100;
  const rounded = Math.round(percent * 100) / 100;
  return `${String(rounded)}%`;
}

/** `California (CA) · 7.25%` — used as the visible select option label. */
export function stateOptionLabel(state: UsStateOption): string {
  return `${state.name} (${state.code}) · ${formatStateRate(state.rate)}`;
}
