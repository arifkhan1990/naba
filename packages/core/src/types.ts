/**
 * Shared public types for NABA v0.1.
 *
 * These mirror docs/CONTRACTS.md section 4 and are re-exported from the package
 * root. Implementations live in sibling modules.
 */

import type { EventBus } from "./events.js";

export type Environment = "development" | "production" | "test";
export type Architecture = "modular-monolith" | "microservices" | "serverless" | "hybrid";
export type FrontendFramework = "react" | "vue" | "svelte" | "none";
export type DatabaseProvider = "postgresql" | "mysql" | "sqlite" | "memory";

export interface RateLimitOptions {
  windowMs: number;
  max: number;
  exemptPaths?: string[];
  trustProxy?: boolean;
}

export interface NabaConfig {
  app: { name: string; version?: string; environment?: Environment };
  country: { primary: string; supported?: string[] };
  frontend?: { framework: FrontendFramework };
  database?: { provider: DatabaseProvider };
  architecture?: Architecture;
  modules: string[];
  integrations: {
    payments: string[];
    shipping: string[];
    sms?: string[];
    email?: string[];
  };
  runtime?: {
    port?: number;
    host?: string;
    rateLimit?: RateLimitOptions;
    metrics?: boolean;
    auditLog?: string | false;
  };
}

export interface Money {
  amount: number;
  currency: string;
}

export interface CountryTax {
  label: string;
  rate: number;
  inclusive: boolean;
}

export interface CountryDefinition {
  code: string;
  name: string;
  flag: string;
  currency: string;
  locale: string;
  timezone: string;
  phonePrefix: string;
  postalCode: { pattern: string; example: string };
  tax: CountryTax;
  addressFormat: string[];
  payments: string[];
  shipping: string[];
  sms: string[];
  fiscalYearStart?: string;
}

export type PackageType =
  | "core"
  | "runtime"
  | "frontend"
  | "backend"
  | "business-domain"
  | "business-capability"
  | "country"
  | "integration"
  | "security"
  | "devtool";

export type Maturity = "experimental" | "beta" | "stable" | "planned";

export interface NabaPackageMeta {
  apiVersion: "1";
  type: PackageType;
  domain?: string;
  capability?: string;
  countries?: string[];
  dependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
  provides?: string[];
  consumes?: string[];
  permissions?: string[];
  events?: { publishes?: string[]; subscribes?: string[] };
  maturity: Maturity;
  implemented: boolean;
}

export interface PackageManifest {
  name: string;
  version: string;
  description: string;
  naba: NabaPackageMeta;
}

export interface DomainCatalogEntry {
  id: string;
  name: string;
  group: string;
  description: string;
  status: "implemented" | "planned";
  packages: string[];
  capabilities: string[];
  dependencies: string[];
  countries: string[];
}

export interface SolutionPreset {
  id: string;
  name: string;
  description: string;
  modules: string[];
  optional: string[];
}

export interface ProviderCatalogEntry {
  id: string;
  kind: "payment" | "shipping" | "sms" | "email";
  label: string;
  package: string;
  exportName: string;
  countries: string[];
  sandbox: true;
}

export interface Registry {
  schemaVersion: 1;
  generatedAt: string;
  packages: PackageManifest[];
  domains: DomainCatalogEntry[];
  presets: SolutionPreset[];
  providers: ProviderCatalogEntry[];
  countries: CountryDefinition[];
}

export interface ProjectRequest {
  country: string;
  preset: string;
  modules?: string[];
  frontend?: FrontendFramework;
  database?: DatabaseProvider;
  architecture?: Architecture;
  payments?: string[];
  shipping?: string[];
  sms?: string[];
  email?: string[];
}

export interface ResolvedPackage {
  name: string;
  version: string;
  reason: string;
  kind: "required" | "optional";
}

export interface InstallPlan {
  ok: boolean;
  request: ProjectRequest;
  country: CountryDefinition;
  preset: SolutionPreset;
  frontend: FrontendFramework;
  database: DatabaseProvider;
  architecture: Architecture;
  required: ResolvedPackage[];
  optional: ResolvedPackage[];
  capabilities: string[];
  warnings: string[];
  errors: string[];
}

export interface Logger {
  debug(message: string, meta?: Record<string, unknown>): void;
  info(message: string, meta?: Record<string, unknown>): void;
  warn(message: string, meta?: Record<string, unknown>): void;
  error(message: string, meta?: Record<string, unknown>): void;
  child(bindings: Record<string, unknown>): Logger;
}

export interface DomainEvent<T = unknown> {
  id: string;
  type: string;
  version: number;
  tenantId: string;
  occurredAt: string;
  source: string;
  correlationId: string;
  data: T;
}

export type EventHandler<T = unknown> = (event: DomainEvent<T>) => void | Promise<void>;

export interface ServiceRegistry {
  set<T>(name: string, value: T): void;
  get<T>(name: string): T;
  tryGet<T>(name: string): T | undefined;
  has(name: string): boolean;
}

export interface NabaRequest {
  request: Request;
  params: Record<string, string>;
  query: URLSearchParams;
  services: ServiceRegistry;
  json<T = unknown>(): Promise<T>;
  /** Assigned by the runtime for tracing and audit logs. */
  requestId?: string;
  /** Runtime-derived tenant. Defaults to "default" when tenancy is not enabled. */
  tenantId?: string;
  /** Rate-limit/audit client identity (IP or trusted proxy value). */
  clientKey?: string;
}

export interface RouteDefinition {
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  path: string;
  handler: (ctx: NabaRequest) => Response | Promise<Response>;
}

export interface ModuleContext {
  config: NabaConfig;
  events: EventBus;
  logger: Logger;
  services: ServiceRegistry;
  addRoute(route: RouteDefinition): void;
}

export interface NabaModule {
  name: string;
  version?: string;
  register(context: ModuleContext): void | Promise<void>;
  start?(): void | Promise<void>;
  stop?(): void | Promise<void>;
}

export interface PaymentProvider {
  id: string;
  label: string;
  countries: string[];
  createPayment(input: {
    orderId: string;
    amount: Money;
    customer?: { name?: string; phone?: string; email?: string };
  }): Promise<{
    providerReference: string;
    status: "requires_confirmation";
    redirectUrl: string;
    raw?: unknown;
  }>;
  verifyPayment(input: {
    providerReference: string;
    paymentId: string;
  }): Promise<{ status: "succeeded" | "failed"; providerReference: string; raw?: unknown }>;
  refund(input: {
    providerReference: string;
    amount: Money;
  }): Promise<{ status: "refunded"; providerReference: string; raw?: unknown }>;
  /**
   * Verify a provider webhook locally (signature check, no network).
   * Optional so existing sandbox/custom providers remain source-compatible.
   */
  verifyWebhook?(input: {
    headers: Record<string, string>;
    body: string;
  }): Promise<{ providerReference: string; status: "succeeded" | "failed" }>;
}

export interface ShippingProvider {
  id: string;
  label: string;
  countries: string[];
  quote(input: {
    country: string;
    weightGrams?: number;
    subtotal: Money;
  }): Promise<{ amount: Money; etaDays: number; service: string }>;
  createShipment(input: {
    orderId: string;
    address: string;
    phone: string;
  }): Promise<{ trackingId: string; status: "created" }>;
  track(trackingId: string): Promise<{ trackingId: string; status: "in_transit" | "delivered" }>;
}

export interface SmsProvider {
  id: string;
  label: string;
  countries: string[];
  send(input: { to: string; message: string }): Promise<{ messageId: string; status: "queued" }>;
}

export interface EmailProvider {
  id: string;
  label: string;
  countries: string[];
  send(input: {
    to: string;
    subject: string;
    html: string;
  }): Promise<{ messageId: string; status: "queued" }>;
}

/* -------------------------------------------------------------------------- */
/* Persistence                                                                 */
/* -------------------------------------------------------------------------- */

export interface StateStore {
  readonly provider: string;
  init(): Promise<void>;
  load<T>(key: string): Promise<T | undefined>;
  save<T>(key: string, value: T): Promise<void>;
  delete(key: string): Promise<void>;
  flush(): Promise<void>;
  close(): Promise<void>;
}

/* -------------------------------------------------------------------------- */
/* Tax                                                                         */
/* -------------------------------------------------------------------------- */

export interface TaxBreakdownLine {
  name: string;
  rate: number;
  amount: Money;
}

export interface TaxInput {
  country: CountryDefinition;
  subtotal: Money;
  region?: string;
  category?: string;
  /** ISO timestamp used to select a versioned rule set. Defaults to now. */
  effectiveAt?: string;
}

export interface TaxResult {
  tax: Money;
  rate: number;
  label: string;
  jurisdiction: string;
  inclusive: boolean;
  breakdown: TaxBreakdownLine[];
}

export interface TaxEngine {
  calculate(input: TaxInput): Promise<TaxResult> | TaxResult;
}
