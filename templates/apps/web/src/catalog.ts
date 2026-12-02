import type { Product } from "./types";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

export interface StockInfo {
  /** Known quantity, or null when the API did not report a count. */
  quantity: number | null;
  /** Maximum quantity the UI should allow. */
  max: number;
  out: boolean;
  label: string;
  tone: "in" | "low" | "out";
}

const UNKNOWN_STOCK_MAX = 99;

/**
 * The commerce catalog adds live stock alongside the product shape. Accept the
 * common field names and an optional nested `inventory` object so newer
 * runtimes keep working without a frontend change.
 */
export function stockInfo(product: Product): StockInfo {
  const candidates: unknown[] = [
    product.available,
    product.stock,
    product.quantity,
  ];

  const inventory = (product as Record<string, unknown>).inventory;
  if (isRecord(inventory)) {
    candidates.push(inventory.available, inventory.stock, inventory.quantity);
  }

  for (const candidate of candidates) {
    if (typeof candidate === "number" && Number.isFinite(candidate)) {
      const quantity = Math.max(0, Math.floor(candidate));
      if (quantity === 0) {
        return { quantity, max: 0, out: true, label: "Out of stock", tone: "out" };
      }
      return {
        quantity,
        max: quantity,
        out: false,
        label: quantity <= 5 ? `Only ${quantity} left` : `${quantity} in stock`,
        tone: quantity <= 5 ? "low" : "in",
      };
    }
  }

  if (product.inStock === false) {
    return { quantity: 0, max: 0, out: true, label: "Out of stock", tone: "out" };
  }

  return {
    quantity: null,
    max: UNKNOWN_STOCK_MAX,
    out: false,
    label: product.inStock === true ? "In stock" : "Available",
    tone: "in",
  };
}

export function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return "NX";
  return words
    .slice(0, 2)
    .map((word) => word.charAt(0).toUpperCase())
    .join("");
}
