/**
 * Tenant identifiers are used in data keys and audit records. Keep them
 * predictable and safe for filesystem/database keys.
 */
export const DEFAULT_TENANT = "default";

const TENANT_PATTERN = /^[a-z0-9][a-z0-9_-]{0,31}$/;

export function normalizeTenantId(value: string | null | undefined): string {
  if (typeof value !== "string") return DEFAULT_TENANT;
  const normalized = value.trim().toLowerCase();
  return TENANT_PATTERN.test(normalized) ? normalized : DEFAULT_TENANT;
}

export function isValidTenantId(value: string): boolean {
  return TENANT_PATTERN.test(value);
}
