import { NabaError } from "./errors.js";
import type { Money } from "./types.js";

const CURRENCY_PATTERN = /^[A-Z]{3}$/;

/**
 * Round to the nearest integer, with exact halves moving away from zero.
 * Financial convention: 2.5 -> 3, -2.5 -> -3, 1499.85 -> 1500.
 */
export function roundHalfUp(value: number): number {
  if (!Number.isFinite(value)) {
    throw new NabaError("INVALID_NUMBER", `Cannot round non-finite value: ${String(value)}`);
  }
  return Math.sign(value) * Math.floor(Math.abs(value) + 0.5);
}

export function money(amount: number, currency: string): Money {
  if (typeof amount !== "number" || !Number.isFinite(amount) || !Number.isInteger(amount)) {
    throw new NabaError("INVALID_MONEY", `Money amount must be an integer minor unit, got ${String(amount)}`, {
      status: 400
    });
  }
  const normalized = typeof currency === "string" ? currency.trim().toUpperCase() : "";
  if (!CURRENCY_PATTERN.test(normalized)) {
    throw new NabaError("INVALID_CURRENCY", `Invalid ISO currency: ${String(currency)}`, { status: 400 });
  }
  return { amount, currency: normalized };
}

function assertSameCurrency(a: Money, b: Money): void {
  if (a.currency !== b.currency) {
    throw new NabaError(
      "CURRENCY_MISMATCH",
      `Cannot combine ${a.currency} and ${b.currency}`,
      { status: 400, details: { left: a.currency, right: b.currency } }
    );
  }
}

export function addMoney(a: Money, b: Money): Money {
  assertSameCurrency(a, b);
  return money(a.amount + b.amount, a.currency);
}

export function subtractMoney(a: Money, b: Money): Money {
  assertSameCurrency(a, b);
  return money(a.amount - b.amount, a.currency);
}

export function multiplyMoney(m: Money, factor: number): Money {
  if (typeof factor !== "number" || !Number.isFinite(factor)) {
    throw new NabaError("INVALID_FACTOR", `Money factor must be finite, got ${String(factor)}`, { status: 400 });
  }
  return money(roundHalfUp(m.amount * factor), m.currency);
}

export function sumMoney(items: Money[]): Money {
  if (!Array.isArray(items) || items.length === 0) {
    throw new NabaError("EMPTY_MONEY_LIST", "Cannot sum an empty money list", { status: 400 });
  }
  const first = items[0];
  if (!first) {
    throw new NabaError("EMPTY_MONEY_LIST", "Cannot sum an empty money list", { status: 400 });
  }
  return items.reduce((total, item) => addMoney(total, item), money(0, first.currency));
}

export function formatMoney(m: Money, locale = "en-US"): string {
  const formatter = new Intl.NumberFormat(locale, {
    style: "currency",
    currency: m.currency
  });
  const fractionDigits = formatter.resolvedOptions().maximumFractionDigits ?? 2;
  return formatter.format(m.amount / 10 ** fractionDigits);
}
