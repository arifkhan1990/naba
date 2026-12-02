import { randomBytes } from "node:crypto";

/**
 * Prefixed, unguessable identifiers (`ord_`, `pay_`, `inv_`, ...).
 *
 * The timestamp keeps IDs roughly sortable; 72 bits of cryptographic randomness
 * make enumeration infeasible (IDs appear in public order/payment routes).
 */
let counter = 0;

export function createId(prefix: string): string {
  const safePrefix = String(prefix).trim().replace(/[^a-zA-Z0-9_-]/g, "") || "id";
  counter = (counter + 1) % 1_000_000;
  const random = randomBytes(9).toString("base64url");
  return `${safePrefix}_${Date.now().toString(36)}${counter.toString(36).padStart(2, "0")}${random}`;
}
