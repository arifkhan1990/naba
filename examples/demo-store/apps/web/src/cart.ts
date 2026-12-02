import type { Money } from "./types";

/**
 * Clamp a requested quantity to `[min, max]` with whole units. Used for the
 * catalog add button and the cart stepper so the UI never asks the API for
 * more stock than the catalog reported.
 */
export function clampQuantity(value: number, max: number, min = 1): number {
  const safeMin = Number.isFinite(min) ? Math.floor(min) : 1;
  const safeMax = Number.isFinite(max) ? Math.floor(max) : safeMin;

  // A sold-out line has max 0; keep a single unit so the stepper/keyboard flow
  // stays usable and the "out of stock" warning remains visible.
  if (safeMax < safeMin) return safeMin;
  if (!Number.isFinite(value)) return safeMin;

  return Math.min(Math.max(Math.floor(value), safeMin), safeMax);
}

/** Integer minor-unit multiplication for a cart line (no rounding needed). */
export function lineTotal(unitPrice: Money, quantity: number): Money {
  const safeQuantity = Number.isFinite(quantity) ? Math.max(0, Math.floor(quantity)) : 0;
  return {
    amount: Math.round(unitPrice.amount * safeQuantity),
    currency: unitPrice.currency,
  };
}

/** Total units across cart lines, used for the header badge. */
export function cartQuantity(lines: ReadonlyArray<{ quantity: number }>): number {
  return lines.reduce(
    (sum, line) =>
      sum + (Number.isFinite(line.quantity) ? Math.max(0, Math.floor(line.quantity)) : 0),
    0,
  );
}
