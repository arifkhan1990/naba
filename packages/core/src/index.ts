/**
 * @nabasolution/core public API.
 *
 * Implementations are split by concern (money, events, registry, resolver, ...)
 * and re-exported here so every consumer keeps a single stable import path.
 */

export * from "./types.js";

export { NabaError } from "./errors.js";
export { createId } from "./id.js";
export { createLogger } from "./logger.js";
export { DEFAULT_TENANT, normalizeTenantId, isValidTenantId } from "./tenancy.js";

export {
  money,
  addMoney,
  subtractMoney,
  multiplyMoney,
  sumMoney,
  formatMoney,
  roundHalfUp
} from "./money.js";

export {
  getCountry,
  listCountries,
  validatePhone,
  validatePostalCode,
  COUNTRY_DEFINITIONS
} from "./countries.js";

export { EventBus } from "./events.js";
export type { EventBusError, EventBusOptions } from "./events.js";

export {
  NabaRegistry,
  createRegistry,
  getRegistry,
  loadRegistry,
  validateRegistryData
} from "./registry.js";

export {
  builtinRegistryData,
  PACKAGE_MANIFESTS,
  DOMAIN_CATALOG,
  SOLUTION_PRESETS,
  PROVIDER_CATALOG,
  NABA_VERSION,
  REGISTRY_GENERATED_AT
} from "./catalog.js";

export { defineConfig, validateConfig } from "./config.js";
export { resolveInstallPlan, topologicalOrder, assertValidRequest } from "./resolver.js";
