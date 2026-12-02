import type { Money } from "./types";

/**
 * Number of fraction digits used by a currency (BDT/USD = 2, JPY = 0,
 * KWD = 3). API money is always integer minor units, so this is the divisor.
 */
export function currencyDigits(currency: string, locale?: string): number {
  try {
    const options = new Intl.NumberFormat(locale, {
      style: "currency",
      currency,
    }).resolvedOptions();
    const digits = options.maximumFractionDigits;
    return typeof digits === "number" && digits >= 0 ? digits : 2;
  } catch {
    return 2;
  }
}

export interface FormatMoneyOptions {
  /** Overrides the currency carried by the money value (for example meta.currency). */
  currency?: string;
  locale?: string;
}

/**
 * Format integer minor units using the currency's own minor unit count.
 * Never hardcodes 2, so BDT/USD (2), JPY (0) and KWD (3) all render correctly.
 */
export function formatMoney(
  money: Money | null | undefined,
  options: FormatMoneyOptions = {},
): string {
  if (!money || typeof money.amount !== "number" || !Number.isFinite(money.amount)) {
    return "—";
  }

  const currency = options.currency || money.currency;
  if (!currency) {
    return (money.amount / 100).toFixed(2);
  }

  const digits = currencyDigits(currency, options.locale);
  const major = money.amount / 10 ** digits;

  try {
    return new Intl.NumberFormat(options.locale, {
      style: "currency",
      currency,
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    }).format(major);
  } catch {
    return `${major.toFixed(digits)} ${currency}`;
  }
}

/**
 * Human label like `VAT (15%)`; falls back to the plain label. When the API
 * reports a jurisdiction (US state sales tax), it is appended: `Sales Tax
 * (7.25%) · CA`.
 */
export function formatTaxLabel(
  label: string | undefined,
  rate?: number,
  jurisdiction?: string,
): string {
  const base = label?.trim() || "Tax";
  const suffix = jurisdiction?.trim() ? ` · ${jurisdiction.trim()}` : "";

  if (typeof rate !== "number" || !Number.isFinite(rate) || rate <= 0) {
    return `${base}${suffix}`;
  }
  try {
    const percent = new Intl.NumberFormat(undefined, {
      style: "percent",
      maximumFractionDigits: 2,
    }).format(rate);
    return `${base} (${percent})${suffix}`;
  } catch {
    return `${base} (${Math.round(rate * 100)}%)${suffix}`;
  }
}

/** Backwards-compatible alias; the app imports this as `formatTaxLabel`. */
export const taxLabel = formatTaxLabel;

export function formatDateTime(iso: string | undefined, locale?: string): string {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  try {
    return new Intl.DateTimeFormat(locale, {
      dateStyle: "medium",
      timeStyle: "short",
    }).format(date);
  } catch {
    return date.toLocaleString();
  }
}
