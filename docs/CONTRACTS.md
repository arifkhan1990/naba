# NABA — Shared Contracts & Workstream Boundaries (v0.1 baseline + v0.2–v0.4 additions)

> This document is the single source of truth for the v0.1 implementation. Do not
> change a public signature here without flagging it to the team lead. Everything
> below is what we build and verify in this milestone.
>
> **v0.2 note:** sections 1–12 are the v0.1 baseline and remain valid. The v0.2
> hardening additions (persistence, tax, tenant context, RBAC/authorize, runtime
> config, live factories) are recorded additively in
> [section 13](#13-v02-additions); nothing in sections 1–12 was rewritten.
>
> **v0.3 note:** the engineering-risk additions (OIDC SSO, shared Postgres
> runtime + writer lease, injected limiter/audit, tax rules v2, `ai generate`,
> browser E2E) are recorded additively in
> [section 14](#14-v03-additions), again without touching sections 1–13.
>
> **v0.4 note:** the code-gap closures (chained audit + retention, payment
> webhooks, tax nexus/filing, OIDC-mode cleanup, cross-browser E2E, supply
> chain) are recorded additively in [section 15](#15-v04-additions).

## 1. What v0.1 is

NABA v0.1 is a **working, installable proof of the architecture**:

- a conversational CLI that turns a country + preset into a runnable project,
- a deterministic, machine-readable package registry and dependency resolver,
- country packs (BD, US, plus basic UK/AE/IN/SG/CA/SA metadata),
- real sandbox adapters for BD/US payment, shipping and SMS providers,
- a modular runtime with HTTP routing, DI-style services, and domain events,
- four real business modules: commerce, inventory, payment, accounting,
- a React storefront template,
- tests that prove the generated project boots and completes an order end to end.

61 business domains are catalogued as the long-term roadmap. Only catalogued,
not all implemented. The registry must say which are `implemented` and which are
`planned`. No fake packages in an install plan.

## 2. Repository layout (ownership)

```
packages/core                 @nabasolution/core            [backend-dev]
packages/runtime              @nabasolution/runtime         [team lead]
packages/cli                  @nabasolution/cli             [automation]
packages/auth                 @nabasolution/auth            [team lead]
packages/commerce             @nabasolution/commerce        [team lead]
packages/inventory            @nabasolution/inventory       [team lead]
packages/payment              @nabasolution/payment         [team lead]
packages/accounting           @nabasolution/accounting      [team lead]
packages/countries/*          @nabasolution/country-*       [backend-dev]
packages/integrations/*       @nabasolution/payment-*, etc. [backend-dev]
templates/base/**             project server scaffold [automation]
templates/apps/web/**         React storefront       [frontend-dev]
registry/catalog.json         generated registry      [backend-dev]
docs/CONTRACTS.md             this file               [team lead]
docs/ARCHITECTURE.md          architecture            [team lead]
README.md                     landing/docs            [team lead]
```

Agents must not edit files outside their ownership. The root `package.json`,
`pnpm-workspace.yaml`, `tsconfig.base.json` are team-lead owned. Never run
`pnpm install` inside the repo (workspace links are already installed); never
edit another package's files.

## 3. Engineering conventions

- TypeScript, ESM only, Node.js >= 22. `"type": "module"`.
- Package output: `dist/src/index.js` + `dist/src/index.d.ts` (rootDir `.`,
  include `src` and `test`). `package.json` `exports` points at `dist/src/index.js`.
- Tests: Node built-in test runner. Source tests in `test/*.test.ts`, compiled to
  `dist/test`. Package scripts:
  - `build`: `tsc -p tsconfig.json`
  - `test`: `node --test dist/test/*.test.js`
  - `typecheck`: `tsc -p tsconfig.json --noEmit`
- Use `.js` suffixes in relative TS imports (NodeNext).
- No external runtime dependencies for core/runtime/CLI/business packages.
  React/Vite dependencies are allowed only inside `templates/apps/web`.
- Every public API is typed and exported from the package root.
- Errors use `NabaError` from `@nabasolution/core` with stable `code` strings.
- All money is integer **minor units** + ISO currency, handled through `Money`.
- All timestamps are ISO strings. All IDs are prefixed (`ord_`, `pay_`, `inv_`).

## 4. `@nabasolution/core` public API (contract)

### 4.1 Types

```ts
export type Environment = "development" | "production" | "test";
export type Architecture = "modular-monolith" | "microservices" | "serverless" | "hybrid";
export type FrontendFramework = "react" | "vue" | "svelte" | "none";
export type DatabaseProvider = "postgresql" | "mysql" | "sqlite" | "memory";

export interface NabaConfig {
  app: { name: string; version?: string; environment?: Environment };
  country: { primary: string; supported?: string[] };
  frontend?: { framework: FrontendFramework };
  database?: { provider: DatabaseProvider };
  architecture?: Architecture;
  modules: string[];                    // installed package names
  integrations: {
    payments: string[];                 // provider ids: bkash, stripe...
    shipping: string[];
    sms?: string[];
    email?: string[];
  };
  runtime?: { port?: number; host?: string };
}

export interface Money { amount: number; currency: string } // integer minor units

export interface CountryTax { label: string; rate: number; inclusive: boolean }
export interface CountryDefinition {
  code: string; name: string; flag: string;
  currency: string; locale: string; timezone: string;
  phonePrefix: string;
  postalCode: { pattern: string; example: string };
  tax: CountryTax;
  addressFormat: string[];
  payments: string[]; shipping: string[]; sms: string[];
  fiscalYearStart?: string;
}

export type PackageType =
  | "core" | "runtime" | "frontend" | "backend" | "business-domain"
  | "business-capability" | "country" | "integration" | "security" | "devtool";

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
  countries: string[]; // ["*"] means all
}

export interface SolutionPreset {
  id: string;
  name: string;
  description: string;
  modules: string[];   // installable package names
  optional: string[];
}

export interface ProviderCatalogEntry {
  id: string;                     // "bkash"
  kind: "payment" | "shipping" | "sms" | "email";
  label: string;
  package: string;                // "@nabasolution/payment-bkash"
  exportName: string;             // "bkashProvider"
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
```

### 4.2 Functions

```ts
export function defineConfig(config: NabaConfig): NabaConfig;
export function validateConfig(value: unknown): { valid: boolean; errors: string[] };
export function money(amount: number, currency: string): Money;
export function addMoney(a: Money, b: Money): Money;
export function subtractMoney(a: Money, b: Money): Money;
export function multiplyMoney(m: Money, factor: number): Money;
export function sumMoney(items: Money[]): Money;
export function formatMoney(m: Money, locale?: string): string;
export function getCountry(code: string): CountryDefinition | undefined;
export function listCountries(): CountryDefinition[];
export function validatePhone(countryCode: string, phone: string): boolean;
export function validatePostalCode(countryCode: string, code: string): boolean;
export function getRegistry(): NabaRegistry;
export function loadRegistry(path: string): Promise<NabaRegistry>;
export function createRegistry(data: Registry): NabaRegistry;
export function resolveInstallPlan(request: ProjectRequest, registry?: NabaRegistry): InstallPlan;
export function topologicalOrder(names: string[], registry?: NabaRegistry): {
  order: string[]; cycles: string[][];
};
export function createId(prefix: string): string;
export function createLogger(level?: "debug" | "info" | "warn" | "error"): Logger;
export class NabaError extends Error {
  code: string;
  status: number;
  details?: unknown;
  constructor(code: string, message: string, options?: { status?: number; details?: unknown });
}
```

### 4.3 `NabaRegistry` class

```ts
export class NabaRegistry {
  readonly data: Registry;
  getPackage(name: string): PackageManifest | undefined;
  hasPackage(name: string): boolean;
  listPackages(filter?: { type?: PackageType; country?: string; implemented?: boolean }): PackageManifest[];
  searchPackages(query: string): PackageManifest[];
  getPreset(id: string): SolutionPreset | undefined;
  getCountry(code: string): CountryDefinition | undefined;
  listCountries(): CountryDefinition[];
  getProvider(id: string, kind?: ProviderCatalogEntry["kind"]): ProviderCatalogEntry | undefined;
  listProviders(kind?: ProviderCatalogEntry["kind"], country?: string): ProviderCatalogEntry[];
  listDomains(filter?: { status?: "implemented" | "planned"; group?: string }): DomainCatalogEntry[];
  getDomain(id: string): DomainCatalogEntry | undefined;
}
```

`resolveInstallPlan` rules:

1. Normalize country to uppercase, preset to lowercase.
2. Errors for unknown country or preset.
3. Base required: `@nabasolution/core`, `@nabasolution/runtime`.
4. Add preset modules.
5. Add explicit `request.modules`.
6. Add country package (manifest `type === "country"` whose `naba.countries`
   includes the code, or name `@nabasolution/country-<lowercase>` when it exists).
7. Add `@nabasolution/database-<provider>` when that manifest exists
   (`memory`/`sqlite` may only warn).
8. Add `@nabasolution/frontend-<framework>` when framework is not `none` and manifest exists.
9. Resolve providers: requested ids, else country defaults. Map each id via
   registry provider catalog to its package. Add selected provider packages.
   An explicitly requested provider that does not support the country is an
   error, not a silent runtime failure.
10. Expand all `naba.dependencies` recursively. Mark reasons. Never include a
    `planned` or non-existent package in `required`; those become warnings.
11. Optional: country SMS/email providers not selected, and preset.optional
    packages that exist. Optional packages are recommendations only.
12. Validate cycles with `topologicalOrder`; cycle produces an error.
13. `ok = errors.length === 0`.
14. Deterministic: same input + registry => byte-identical plan ordering.
    Required list ordered by dependency order, then name. No duplicates.

## 5. Runtime contract (`@nabasolution/runtime`)

```ts
export interface RouteDefinition {
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  path: string; // supports :param
  handler: (ctx: NabaRequest) => Response | Promise<Response>;
}
export interface NabaRequest {
  request: Request;
  params: Record<string, string>;
  query: URLSearchParams;
  services: ServiceRegistry;
  json<T = unknown>(): Promise<T>;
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
export interface ServiceRegistry {
  set<T>(name: string, value: T): void;
  get<T>(name: string): T;
  tryGet<T>(name: string): T | undefined;
  has(name: string): boolean;
}
export interface NabaApp {
  handle(request: Request): Promise<Response>;
  listen(port?: number, host?: string): Promise<{ url: string; close(): Promise<void> }>;
  close(): Promise<void>;
  readonly services: ServiceRegistry;
}
export function createApp(options: {
  config: NabaConfig;
  modules: NabaModule[];
  logger?: Logger;
}): NabaApp;
export function json(data: unknown, init?: ResponseInit): Response;
export function problem(status: number, code: string, message: string, details?: unknown): Response;
```

Built-in routes:

- `GET /api/health` → `{ status: "ok", app, version, country, uptimeMs, modules }`
- `GET /api/meta` → app/country/frontend/database/module summary
- `GET /` → small HTML page linking `/api/health` and `/api/catalog`
- CORS: `access-control-allow-origin: *`, methods and headers, and `OPTIONS`
  returns 204. All responses JSON unless HTML.

`handle()` may be called before `listen()` for tests. `close()` stops modules.

## 6. Business modules

All factories return `NabaModule` objects and register services under these
names: `"inventory"`, `"payments"`, `"commerce"`, `"accounting"`, `"auth"`.

### 6.1 `@nabasolution/inventory`

```ts
export interface StockItem { sku: string; productId: string; name: string; quantity: number; reserved: number; }
export interface StockSeed { sku: string; productId: string; name: string; quantity: number; }
export interface Reservation {
  id: string; reference: string;
  items: Array<{ sku: string; quantity: number }>;
  status: "reserved" | "committed" | "released";
  createdAt: string;
}
export interface InventoryService {
  list(): StockItem[];
  get(sku: string): StockItem | undefined;
  available(sku: string): number;
  reserve(items: Array<{ sku: string; quantity: number }>, reference: string): Reservation;
  commit(reservationId: string): void;
  release(reservationId: string): void;
  restock(sku: string, quantity: number): void;
}
export function createInventoryModule(options?: { seed?: StockSeed[] }): NabaModule & { service: InventoryService };
```

Rules: reserve is atomic in-process (check-and-mutate before any await), throws
`NabaError("INSUFFICIENT_STOCK", ...)` when any line is short. Emits
`inventory.reserved`, `inventory.released`, `inventory.committed`.

### 6.2 `@nabasolution/payment`

Uses `PaymentProvider` from core. Default providers list is passed by caller.

```ts
export interface PaymentRecord {
  id: string; orderId: string; provider: string;
  amount: Money;
  status: "requires_confirmation" | "succeeded" | "failed" | "refunded";
  reference?: string; redirectUrl?: string; createdAt: string;
}
export interface PaymentService {
  list(): PaymentRecord[];
  get(id: string): PaymentRecord | undefined;
  create(input: { orderId: string; amount: Money; provider: string; customer?: { name?: string; phone?: string; email?: string } }): Promise<PaymentRecord>;
  verify(id: string): Promise<PaymentRecord>;
  refund(id: string, amount?: Money): Promise<PaymentRecord>;
}
export function createPaymentModule(options: { providers: PaymentProvider[] }): NabaModule & { service: PaymentService };
```

Emits `payment.initiated`, `payment.succeeded`, `payment.refunded`.
Unknown provider => `NabaError("PROVIDER_NOT_FOUND")`.

### 6.3 `@nabasolution/commerce`

```ts
export interface ProductSeed { id: string; sku: string; name: string; description?: string; price: Money; image?: string; }
export interface Product { id: string; sku: string; name: string; description: string; price: Money; image?: string; }
export interface CartLineInput { productId: string; quantity: number; }
export interface Quote { items: Array<{ productId: string; sku: string; name: string; quantity: number; unitPrice: Money; lineTotal: Money }>; subtotal: Money; tax: Money; shipping: Money; total: Money; currency: string; }
export interface Order { id: string; status: "pending_payment" | "confirmed" | "cancelled"; customer: {...}; items: ...; totals: Quote; paymentId?: string; reservationId?: string; createdAt: string; updatedAt: string; }
export function createCommerceModule(options: {
  country: CountryDefinition;
  shippingProviders?: ShippingProvider[];
  seedProducts?: ProductSeed[];
}): NabaModule & { service: CommerceService };
```

It reads `services.get("inventory")` and `services.get("payments")` during
`register`, so it must be listed after those modules.

Routes (JSON, all under `/api`):

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/api/catalog` | `{ products: [...] }` with live stock |
| GET | `/api/products/:id` | product or 404 |
| POST | `/api/cart/quote` | `{ items }` → `Quote` |
| POST | `/api/checkout` | creates order + reservation + payment intent |
| POST | `/api/payments/:id/verify` | verify payment, confirm order |
| POST | `/api/orders/:id/cancel` | cancel + release stock |
| GET | `/api/orders/:id` | order detail |
| GET | `/api/inventory` | stock list (from commerce route or inventory module) |

Checkout body:

```json
{
  "items": [{ "productId": "prod_tshirt", "quantity": 1 }],
  "customer": {
    "name": "Ayesha Rahman",
    "phone": "+8801712345678",
    "address": "House 12, Road 5, Dhanmondi, Dhaka 1205",
    "postalCode": "1205"
  },
  "paymentProvider": "bkash",
  "shippingProvider": "pathao",
  "idempotencyKey": "optional-client-generated-key-123"
}
```

Validation errors: 400 `VALIDATION_ERROR`; missing product 404 `PRODUCT_NOT_FOUND`;
stock shortage 409 `INSUFFICIENT_STOCK`; payment failure 402 `PAYMENT_FAILED`.
On checkout emits `order.created`; on verify emits `order.confirmed` after the
payment succeeds and inventory is committed. Tax from `country.tax.rate`, on the
subtotal, rounded half-up to integer minor units. Shipping comes from the chosen
`ShippingProvider.quote()`; if none, default 0.

### 6.4 `@nabasolution/accounting`

```ts
export interface JournalLine { account: string; debit: number; credit: number; }
export interface JournalEntry { id: string; reference: string; lines: JournalLine[]; createdAt: string; }
export interface TrialBalanceRow { account: string; debit: number; credit: number; balance: number; }
export interface AccountingService {
  list(): JournalEntry[];
  trialBalance(): TrialBalanceRow[];
  post(reference: string, lines: JournalLine[]): JournalEntry;
}
export function createAccountingModule(options?: { currency?: string }): NabaModule & { service: AccountingService };
```

On `order.confirmed` it posts a balanced journal using `order.totals`:

- Debit `accounts_receivable` total
- Credit `sales_revenue` subtotal
- Credit `tax_payable` tax (if > 0)
- Credit `shipping_income` shipping (if > 0)

Posted journals are immutable. Unbalanced input throws `UNBALANCED_JOURNAL`.
Route `GET /api/accounting/trial-balance` returns `{ rows, balanced, totalDebit,
totalCredit, currency }`.

### 6.5 `@nabasolution/auth`

```ts
export function createAuthModule(options?: { secret?: string }): NabaModule & { service: AuthService };
export interface AuthService {
  sign(payload: Record<string, unknown>, ttlSeconds?: number): string;
  verify(token: string): Record<string, unknown>;
}
```

Routes: `POST /api/auth/token` (`{ subject }` → `{ token, expiresIn }` using
`NABA_AUTH_SECRET` or dev secret) and `POST /api/auth/verify` (`{ token }`).
Never store secrets in config. HMAC-SHA256 via `node:crypto`.

## 7. Provider adapter contract

`@nabasolution/core` exports:

```ts
export interface PaymentProvider {
  id: string; label: string; countries: string[];
  createPayment(input: { orderId: string; amount: Money; customer?: { name?: string; phone?: string; email?: string } }): Promise<{ providerReference: string; status: "requires_confirmation"; redirectUrl: string; raw?: unknown }>;
  verifyPayment(input: { providerReference: string; paymentId: string }): Promise<{ status: "succeeded" | "failed"; providerReference: string; raw?: unknown }>;
  refund(input: { providerReference: string; amount: Money }): Promise<{ status: "refunded"; providerReference: string; raw?: unknown }>;
}
export interface ShippingProvider {
  id: string; label: string; countries: string[];
  quote(input: { country: string; weightGrams?: number; subtotal: Money }): Promise<{ amount: Money; etaDays: number; service: string }>;
  createShipment(input: { orderId: string; address: string; phone: string }): Promise<{ trackingId: string; status: "created" }>;
  track(trackingId: string): Promise<{ trackingId: string; status: "in_transit" | "delivered" }>;
}
export interface SmsProvider {
  id: string; label: string; countries: string[];
  send(input: { to: string; message: string }): Promise<{ messageId: string; status: "queued" }>;
}
export interface EmailProvider {
  id: string; label: string; countries: string[];
  send(input: { to: string; subject: string; html: string }): Promise<{ messageId: string; status: "queued" }>;
}
```

Every adapter package exports its provider both as a named const and default,
for example `export const bkashProvider: PaymentProvider = {...};
export default bkashProvider;`. Adapters are deterministic sandbox
implementations: no real network calls, prefix references with the provider id,
return `redirectUrl` like `https://sandbox.naba.dev/pay/bkash/<ref>`, verify
returns succeeded, refunds return refunded. Add a `// SANDBOX` header comment.

Required adapter packages and export names:

| Package | Export | Countries |
| --- | --- | --- |
| `@nabasolution/payment-bkash` | `bkashProvider` | BD |
| `@nabasolution/payment-nagad` | `nagadProvider` | BD |
| `@nabasolution/payment-sslcommerz` | `sslcommerzProvider` | BD |
| `@nabasolution/payment-stripe` | `stripeProvider` | US, GB, CA, AE, SG, IN |
| `@nabasolution/payment-paypal` | `paypalProvider` | US, GB, CA, AE, SG, SA |
| `@nabasolution/payment-googlepay` | `googlePayProvider` | US, GB, CA, IN, SG |
| `@nabasolution/shipping-pathao` | `pathaoProvider` | BD |
| `@nabasolution/shipping-steadfast` | `steadfastProvider` | BD |
| `@nabasolution/shipping-usps` | `uspsProvider` | US |
| `@nabasolution/shipping-ups` | `upsProvider` | US, GB, CA, AE, IN, SG, SA |
| `@nabasolution/shipping-fedex` | `fedexProvider` | US, GB, CA, AE, IN, SG, SA |
| `@nabasolution/sms-bulksms` | `bulksmsProvider` | BD |
| `@nabasolution/sms-twilio` | `twilioProvider` | US, GB, CA, AE, IN, SG, SA, AU |
| `@nabasolution/email-resend` | `resendProvider` | * |

Shipping quote amounts (minor units): pathao 7000 BDT, steadfast 6000 BDT,
usps 599 USD, ups 899 USD, fedex 999 USD; other countries use provider-specific
minor amounts. ETA 2–5 days. All packages depend on `@nabasolution/core` and have a
manifest source of truth in `packages/core/src/catalog.ts` plus their own
`naba.package.json` for reference.

Country packages export `countryDefinition` and default. They are data-only,
depend on `@nabasolution/core` for the type.

## 8. Registry content requirements

`packages/core/src/catalog.ts` must define and export a `Registry` value named
`builtinRegistryData` with:

- every package actually present under `packages/**` (except internal: core has
  itself; CLI included; business modules; countries; integrations),
- at least 61 domain catalog entries across the groups from requirements.md,
  status `implemented` for commerce/inventory/payment/accounting, `planned` for
  the rest,
- 8 presets: ecommerce, marketplace, saas, crm, erp, lms, booking, logistics.
  Presets may only include implemented package names in `modules`; planned
  capabilities belong in `optional` (with names present in the domain catalog),
- provider catalog for all adapters above,
- 8 country definitions: BD, US, GB, AE, IN, SG, CA, SA with correct currency,
  locale, phone prefix, postal pattern, tax label/rate, payment/shipping/sms ids.
  BD: VAT 15%, BDT, bn-BD, +880. US: Sales Tax 0 (state-based), USD, en-US, +1.
- no duplicate package names; registry tests enforce consistency with the
  filesystem package names, and that every `provides` capability is unique.

`registry/catalog.json` is generated from `getRegistry().data` by
`node scripts/export-registry.mjs` (team-lead owned) and committed.

## 9. CLI contract (`@nabasolution/cli`)

Binary: `naba` → `dist/src/index.js` with shebang. Zero runtime deps. All
commands support `--help` and `--json` where sensible.

```text
naba create [directory] [--country BD] [--preset ecommerce]
  [--name <app-name>] [--frontend react|vue|svelte|none]
  [--database postgresql|mysql|sqlite|memory]
  [--payments bkash,nagad] [--shipping pathao,steadfast] [--sms bulksms]
  [--architecture modular-monolith] [--yes] [--dry-run] [--local]
  [--skip-install] [--force]
naba add <package...> [--yes]
naba remove <package...> [--yes]
naba ask "<natural language request>" [--yes] [--dry-run]
naba inspect [--json]
naba doctor
naba business list|search <query>|inspect <id>|graph <package>|validate
naba ai status
naba --version | --help
```

Behavior:

- Interactive when stdin is TTY and required flags are absent. Use `node:readline`.
  Prompts: country, preset, frontend, database, payments (multi-select by comma
  or numbers), shipping, name. Show defaults and accept Enter.
- `--yes` never prompts, uses defaults from the plan.
- `--dry-run` prints the plan and does not write files.
- Generated project structure:

```
<project>/
  package.json            name, private, type module, scripts dev/build/start/test
  tsconfig.json
  naba.config.ts         defineConfig({...}) with placeholders filled
  .env.example
  .naba/project.json     canonical generated metadata + plan + provider map
  src/server.ts           composes selected modules + providers
  src/app.test.ts         health + catalog smoke test (node:test)
  src/seed.ts             seeded products matching inventory SKUs
  apps/web/               copied from templates/apps/web when frontend=react
  README.md
```

- Generated `src/server.ts` must follow this composition shape (adapters are
  imported statically by the selected provider's `exportName`):

```ts
import { defineConfig } from "@nabasolution/core";
import { createApp } from "@nabasolution/runtime";
import { createInventoryModule } from "@nabasolution/inventory";
import { createPaymentModule } from "@nabasolution/payment";
import { createCommerceModule } from "@nabasolution/commerce";
import { createAccountingModule } from "@nabasolution/accounting";
import { bkashProvider } from "@nabasolution/payment-bkash";
// ...
const config = defineConfig({ /* ... */ });
const inventory = createInventoryModule({ seed: seedStock });
const payments = createPaymentModule({ providers: [bkashProvider] });
const accounting = createAccountingModule({ currency: "BDT" });
const commerce = createCommerceModule({ country: countryDefinition, shippingProviders: [pathaoProvider], seedProducts });
export const app = createApp({ config, modules: [inventory, payments, accounting, commerce] });
export const modules = app;
const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) await app.listen(config.runtime?.port ?? 3000);
```

- `--local` (and automatic when generated inside this monorepo) writes
  `"workspace:*"` for `@nabasolution/*` dependencies. Otherwise writes `^0.1.0`.
  Always include `typescript`, `@types/node` devDeps and `tsx` for dev.
- `naba ask`: offline deterministic planner first (keyword → domain/capability
  → packages, using the registry), prints a diff of required/optional additions.
  If `NABA_AI_API_KEY` and `NABA_AI_BASE_URL` are set, call an
  OpenAI-compatible chat completions endpoint with a strict JSON schema to
  parse intent, then **validate through the deterministic resolver**. On any AI
  error, fall back to heuristics with a warning. `naba ai status` reports
  provider configured/offline. Never send files or secrets, only the user text
  and registry capability names.
- `naba add`/`remove` update `.naba/project.json`, regenerate
  `naba.config.ts`, `src/server.ts`, and package.json deps from the plan.
  Refuse to add planned packages. `--dry-run` prints changes.
- `naba inspect`: shows project country, modules, providers, disk status.
- `naba business list`: table of 61 domains with implemented/planned.
  `search`: name/description/capability match. `inspect`: depth report.
  `graph`: package dependency tree. `validate`: registry/install consistency.

## 10. Generated project & demo acceptance

The team-lead will generate `examples/demo-store` with:

```bash
node packages/cli/dist/src/index.js create examples/demo-store \
  --country BD --preset ecommerce --yes --local
```

Acceptance (must pass):

1. `pnpm build` at root succeeds.
2. `pnpm test` at root: core resolver/country tests, adapter contract tests,
   business module tests, CLI generator tests all green.
3. `pnpm --filter demo-store build` succeeds; `pnpm --filter demo-store test`
   passes its smoke test.
4. Start demo store, then:
   - `GET /api/health` 200 with country BD
   - `GET /api/catalog` returns ≥ 3 products
   - `POST /api/cart/quote` totals correct (15% VAT)
   - `POST /api/checkout` with bkash/pathao returns order + sandbox redirect
   - `POST /api/payments/:id/verify` confirms order, inventory decrements
   - `GET /api/accounting/trial-balance` balanced true
5. `naba create --country US --preset ecommerce --dry-run --yes` shows Stripe,
   PayPal, USPS/UPS/FedEx and USD; no BD providers.
6. `apps/web` builds with `npm install && npm run build` (or Vite build) and its
   API client matches section 6.3 response shapes.

## 11. Frontend template contract (`templates/apps/web`)

Standalone Vite + React + TypeScript single-page storefront:

- `npm install && npm run build` works with normal registry versions (no
  workspace deps).
- Vite dev proxy `/api` → `http://localhost:3000`.
- Pages/sections: header with country/currency/API status, product grid from
  `/api/catalog`, cart drawer, checkout form (name, phone, address, postal code,
  payment + shipping selectors), quote totals, checkout result with sandbox
  payment link, order/accounting summary after verification.
- Styling: hand-written CSS, no UI library. Dark, modern, responsive. Accessible
  labels, keyboard-friendly cart/checkout, focus states.
- `VITE_API_BASE` env fallback `http://localhost:3000`.
- No secrets. No direct dependency on `@nabasolution/*` packages.
- README inside the template with run instructions.

## 12. Verification & reporting

Each agent must run its own package `build`, `typecheck`, and `test` and paste
the exact result in its final report. Do not report success without command
output. The team lead reruns root verification independently. QA-tester runs the
end-to-end reproduction on a clean checkout/build and reports severity.

## 13. v0.2 additions

Everything below is **additive** to the v0.1 baseline above: existing callers
keep working, and no signature from sections 4–11 was removed or renamed.
v0.2 is a hardening milestone, not a production-certified release.

### 13.1 StateStore (persistence + database)

```ts
// @nabasolution/core
export interface StateStore {
  readonly provider: string;              // "memory" | "file" | "postgres"
  init(): Promise<void>;
  load<T>(key: string): Promise<T | undefined>;
  save<T>(key: string, value: T): Promise<void>;
  delete(key: string): Promise<void>;
  flush(): Promise<void>;
  close(): Promise<void>;
}

// @nabasolution/persistence
export function createMemoryStateStore(): StateStore;
export function createFileStateStore(options: { directory: string }): StateStore;

// @nabasolution/database-postgres
export function createPostgresStateStore(options?: {
  dataDir?: string;             // PGlite directory, default ".naba/data"
  connectionString?: string;    // when set, use `pg` against a real server
  keyPrefix?: string;
}): Promise<StateStore>;
```

- PGlite (`@electric-sql/pglite`) is the default engine; `DATABASE_URL` (or
  `connectionString`) switches to `pg`.
- Adapter creates `naba_state(key, value, updated_at)` and
  `naba_migrations(version, name, applied_at)` — a migration foundation, not a
  full migration runner.
- Writes are serialized and atomic per key; `flush()` drains pending writes.
- Missing key → `undefined`. Corrupt JSON → `NabaError("STORE_CORRUPT")`;
  never a silent reset.
- Module snapshot contract: inventory/payment/commerce/accounting persist
  tenant-scoped snapshots with `"version": 2`; `version: 1` snapshots migrate
  into the default tenant on load; unknown versions →
  `STORE_VERSION_UNSUPPORTED`.
- Factory option: `create*Module({ ..., store })`. `register()` hydrates,
  mutations schedule `store.save`, `stop()` awaits `store.flush()`. Omitting
  `store` keeps the v0.1 in-memory behaviour.

### 13.2 Tax engine (`@nabasolution/tax`)

```ts
export function createTaxEngine(options?: {
  country?: CountryDefinition;
  rates?: Record<string, Record<string, number>>;   // country -> region -> rate
}): TaxEngine;

interface TaxInput { country: string; subtotal: Money; region?: string; category?: string }
interface TaxResult {
  tax: Money; rate: number; label: string; jurisdiction: string;
  inclusive: boolean; breakdown: TaxBreakdownLine[];
}
```

- Default rate comes from `country.tax.rate`; 19 US state base rates are
  built in; unknown US region → 0.
- Money is integer minor units; tax rounded half-up once. Inclusive:
  `tax = round(total - total / (1 + rate))`.
- Commerce: `quote(items, shippingProvider?, region?)` and checkout accept
  `customer.region`. `Quote` gains **additive optional** fields `taxRate` and
  `taxJurisdiction`; existing quote consumers ignore them.

### 13.3 Tenant context

- Request tenant comes from a verified auth-token `tenantId` when the authorize
  hook returns one; otherwise from `x-naba-tenant` only when
  `NABA_ALLOW_TENANT_HEADER=1` (trusted-gateway deployments).
  `x-forwarded-*` is never used for tenant selection.
- Unset/invalid → normalized default tenant; module service methods and domain
  events accept/emit `tenantId`.
- The header is **context, not authentication**: production needs a trusted
  gateway or identity layer to set tenant and user identity.

### 13.4 RBAC / authorize (`@nabasolution/auth`, `@nabasolution/runtime`)

```ts
export interface AuthService {
  sign(payload: Record<string, unknown>, ttlSeconds?: number): string;
  verify(token: string): Record<string, unknown>;
  authorize(token: string | undefined, requirement: { role?: string; permission?: string }): Record<string, unknown>;
}
// @nabasolution/runtime
export function createAuthGuard(auth: AuthService, requirement: { role?: string; permission?: string }):
  (authorization: string | null | undefined) => Record<string, unknown>;
// createApp({ config, modules, authorize? })   // optional pre-dispatch hook
```

- `authorize` verifies the token, then checks the `roles`/`permissions` arrays:
  missing/invalid → 401 `UNAUTHORIZED`, valid but insufficient → 403 `FORBIDDEN`.
- `POST /api/auth/token`: in production returns 503 until `NABA_AUTH_ISSUER_KEY`
  is set; when set, requests must present a matching `x-naba-issuer-key`
  (constant-time compare). Privileged claims require the issuer key.
- Generated server: `NABA_REQUIRE_ADMIN_AUTH=1` (requires
  `NABA_AUTH_ISSUER_KEY`) guards `/api/accounting*` (`accounting.read`),
  `GET /api/orders*` (`orders.read`), `POST /api/orders/:id/cancel`
  (`orders.cancel`), `GET /api/payments*` (`payments.read`),
  `POST /api/payments/:id/verify` (`payments.verify`), `GET /api/inventory`
  (`inventory.read`) and `/api/routes` (`system.read`). Default is off — public
  storefront routes stay open.

### 13.5 Runtime config and observability

```ts
runtime?: {
  rateLimit?: { windowMs: number; max: number; exemptPaths?: string[]; trustProxy?: boolean };
  metrics?: boolean;        // default true
  auditLog?: string | false; // path, or NABA_AUDIT_LOG env; off when unset
}
```

- Rate limit: fixed window per client key; exempt `/api/health`, `/metrics`,
  `/` and configured paths; 429 `RATE_LIMITED` with `retry-after`. Counters are
  per process.
- Request ID: honour a valid incoming `x-request-id` (8–128 chars), else
  `createId("req")`; returned on every response.
- `GET /metrics` (Prometheus text): `naba_http_requests_total`,
  `naba_http_responses_total{status}`, `naba_http_request_duration_ms_sum`,
  `naba_http_request_duration_ms_count`, `naba_app_uptime_seconds`,
  `naba_rate_limited_total`.
- Audit: one JSONL line per state-changing request (timestamp, requestId,
  method, path, status, durationMs, clientKey), flushed on close.
- Security headers on every response: `x-content-type-options: nosniff`,
  `x-frame-options: DENY`, `referrer-policy: no-referrer`,
  `permissions-policy: camera=(), microphone=(), geolocation=()`.

### 13.6 Live provider factories (opt-in)

- New exports alongside the unchanged sandbox defaults:
  `createStripeLiveProvider`, `createBkashLiveProvider`,
  `createSslcommerzLiveProvider`, `createPathaoLiveProvider`,
  `createSteadfastLiveProvider`, `createTwilioLiveProvider`, each accepting
  `{ fetchImpl?: typeof fetch }` for tests and exposing
  `providerMode(): "live" | "sandbox"`.
- Sandbox adapters remain the default import in generated servers; switching to
  a live factory is a deliberate code change. 8 of 14 adapters stay
  sandbox-only. Webhooks and merchant certification are external prerequisites.

### 13.7 Other v0.2 surface

- CLI: `naba generate module <name> [--dry-run] [--yes] [--capabilities a,b]`,
  `naba optimize` (read-only report), `naba audit` (read-only findings),
  `naba integrations status`. Default `--database` is now `postgresql`.
- Storefront: `npm test` (Vitest + jsdom); US stores render a required State
  select and re-fetch the quote on state/shipping change.
- Verification for this milestone: see [V0.2-STATUS.md](V0.2-STATUS.md)
  (matrix + commands). Section 10 acceptance still applies unchanged.

## 14. v0.3 additions

Additive to sections 1–13, which remain valid. v0.3 closes the remaining
*engineering* risks; product/external items stay out of scope. Verification:
[V0.3-STATUS.md](V0.3-STATUS.md).

### 14.1 OIDC SSO (`@nabasolution/auth-oidc`)

```ts
export function createOidcVerifier(options: {
  issuer: string;
  audience: string;
  jwksUri: string;
  clockToleranceSeconds?: number;   // default 0
  fetchImpl?: typeof fetch;         // tests — no network in tests
  cacheMaxAgeSeconds?: number;      // default 600
  timeoutMs?: number;               // default 5000
  claimPaths?: OidcClaimPaths;      // multi-tenant IdPs (Keycloak etc.)
}): OidcVerifier;                   // { verify(token): Promise<OidcIdentity> }

export function createOidcAuthorize(
  verifier: OidcVerifier,
  requirement?: { role?: string; permission?: string }
): (request: Request) => Promise<Record<string, unknown>>;

interface OidcIdentity {
  sub: string; email?: string;
  roles: string[]; permissions: string[];
  tenantId?: string; claims: Record<string, unknown>;
}
```

- Verification uses `jose` (`createRemoteJWKSet` + `jwtVerify`): RS256/ES256
  allowlist only, issuer/audience/exp enforced, cached JWKS, request timeout.
- Claim mapping: `roles`/`permissions` accept an array or a space-delimited
  string; tenant from `tenantId` | `tenant_id` | `org_id` or `claimPaths`.
  Errors map to `NabaError`: 401 invalid/missing, 403 requirement unmet.
- Generated server: when **all** of `NABA_OIDC_ISSUER`,
  `NABA_OIDC_AUDIENCE`, `NABA_OIDC_JWKS_URI` are set, admin guards use
  `createOidcAuthorize` (with `NABA_OIDC_TENANT_CLAIM` as a tenant-claim
  override); otherwise the HMAC path from §6.5/§13.4 applies unchanged.
  `.env.example` carries the keys; `@nabasolution/auth` depends on `@nabasolution/auth-oidc`.
- Tests generate a key pair locally, serve a mock JWKS through `fetchImpl` and
  cover valid/wrong-audience/wrong-issuer/expired/tampered tokens, role and
  permission pass/fail, tenant claims and malformed headers — no network.
- **Boundary:** production `POST /api/auth/token` still requires
  `NABA_AUTH_ISSUER_KEY` (503 otherwise) and placeholder secrets are still
  rejected; the HMAC endpoint is a dev/local facility. IdP provisioning and
  user lifecycle are not part of this contract.

### 14.2 Postgres runtime + writer lease (`@nabasolution/database-postgres`)

```ts
export function createPostgresRuntime(options?: {
  dataDir?: string;              // PGlite directory, default ".naba/data"
  connectionString?: string;      // when set, use `pg`
  rateLimit?: { windowMs: number; max: number };
  singleWriter?: boolean;        // default true
  leaseTtlMs?: number;           // default 30_000
  ownerId?: string;              // default hostname:pid:random
}): Promise<PostgresRuntime>;

interface PostgresRuntime {
  store: StateStore;
  rateLimiter?: RateLimiter;     // present when rateLimit configured
  auditSink: AuditSink;
  ownerId: string;
  lease?: PostgresLeaseInfo;     // present only when singleWriter
  close(): Promise<void>;
}
```

Tables created by `init`, recorded in `naba_migrations`:

| Version | Table | Purpose |
| --- | --- | --- |
| v1 | `naba_state(key, value, updated_at)` | snapshot storage (§13.1) |
| v2 | `naba_rate_limits(key, window_start, count)` | atomic `INSERT … ON CONFLICT … DO UPDATE` shared windows |
| v3 | `naba_audit(id, timestamp, request_id, method, path, status, duration_ms, client_key, tenant_id, entry)` | serialized inserts, `flush()`/`close()`, metadata only — no bodies/secrets |
| v4 | `naba_writer_leases(name, owner_id, expires_at)` | single-writer guard |

- Lease: acquired on init, heartbeated every `ttl/3`, released on close. A
  second live writer throws `STORE_WRITER_LEASE_HELD` (HTTP 409) and closes —
  **fail-closed** (losing the heartbeat stops writes rather than allowing two
  writers). `singleWriter: false` / `NABA_ALLOW_MULTI_WRITER=1` opts out
  explicitly. PGlite records the lease but is single-process by nature; a real
  `pg` server gets cross-replica protection.
- Generated server: with `database.postgresql` it calls `createPostgresRuntime`
  and passes `store`, `rateLimiter`, `auditSink` to `createApp`, closing them
  in `shutdown()`. Without a store, memory/file fallbacks apply.

### 14.3 Injected rate limiter and audit sink (`@nabasolution/runtime`)

```ts
export interface RateLimitDecision { allowed: boolean; retryAfter: number; remaining: number; limit: number; }
export interface RateLimiter { consume(key: string, now?: number): RateLimitDecision | Promise<RateLimitDecision>; }
export interface AuditEntry { timestamp: string; requestId: string; method: string; path: string;
  status: number; durationMs: number; clientKey: string; tenantId: string; }
export interface AuditSink { record(entry: AuditEntry): void; flush(): Promise<void>; close(): Promise<void>; }

export function createApp(options: {
  config: NabaConfig; modules: NabaModule[]; logger?: Logger;
  authorize?: (request: Request) => void | Record<string, unknown> | Promise<...>;   // §13.4
  rateLimiter?: RateLimiter;    // replaces the in-memory fixed-window limiter
  auditSink?: AuditSink;        // replaces the JSONL file sink
}): NabaApp;
```

- The runtime awaits the limiter decision (async allowed); the 429
  `RATE_LIMITED` contract, exemptions and metrics are unchanged.
- The runtime owns sink lifecycle: `record` per state-changing request,
  `flush`/`close` on shutdown. When both a sink and `runtime.auditLog` are set,
  the sink wins. File/in-memory fallbacks are unchanged.

### 14.4 Tax rules v2 (`@nabasolution/tax`)

```ts
interface TaxRuleVersion {
  effectiveFrom: string;                 // ISO date, validated
  effectiveTo?: string;                  // must be >= effectiveFrom
  rates?: Record<string, number>;        // region -> rate (v0.2 shape)
  categories?: Record<string, Record<string, number>>;  // category -> region -> rate
}
createTaxEngine({ country?, rates?, ruleVersions?, ... })
// TaxInput gains effectiveAt?: string; engine option requireEffectiveRule?: boolean
```

- `effectiveAt` selects the matching version; category overrides (e.g.
  `digital`, `reduced`, `zero`) win over the version's base rates. With
  `requireEffectiveRule: true`, a date with no matching version is an error;
  default behaviour preserves v0.2 (country/region fallback, unknown → 0).
- Commerce: product seeds may carry `taxCategory`, which `quote`/checkout pass
  to the engine. Existing quotes and tests are unchanged.

### 14.5 AI proposal CLI (`naba ai generate`)

```text
naba ai generate "<request>" [--dry-run] [--yes] [--force] [--json]
```

- Calls the existing OpenAI-compatible adapter with a strict JSON schema:
  `{ moduleName, capabilities, summary, routes: [{ method, path, purpose }] }`.
- Validation before any write: module name and capabilities checked against the
  registry, existing files refused, path-safety checks (no traversal outside
  the project), then the deterministic scaffold from `generate module` is
  reused. `src/server.ts` is never edited — wiring instructions are printed.
- `--dry-run` previews; **writes require `--yes`**; `--force` only overwrites
  the same scaffold. On any AI error (or no key) offline heuristics propose the
  module and nothing is written without approval. AI never sees project files
  or secrets.
- Contract with §7: this is proposal + scaffold, **not** autonomous codegen.

### 14.6 Browser E2E (`e2e/`)

- `@nabasolution/e2e` package using `@playwright/test` (Chromium only); tests run
  serially (`workers: 1`) because the example APIs share seeded stock.
- Five tests across three specs: BD catalog → cart → quote → checkout →
  sandbox verify → confirmed order + journal; US state required, CA 7.25%
  re-quote on shipping change → checkout → verify; admin auth mode (401
  without token, 403 with insufficient claims, 200 after minting with the
  issuer key).
- `global-setup.ts` builds the example stores, `npm ci`s their storefronts and
  starts five child processes (BD/US/admin APIs on 3123/3124/3125, Vite on
  5173/5174) with temp `NABA_DATA_DIR`s; teardown kills the process group.
- Wired as a CI job with artifacts on failure (`e2e/playwright-report/`,
  `e2e/test-results/`). See `e2e/README.md` for limits.

### 14.7 Other v0.3 surface

- All 14 adapters export live-capable factories (§13.6 plus Nagad, PayPal,
  Google Pay, USPS, UPS, FedEx, BulkSMS, Resend) with the same fetch-only,
  timeout, redaction, stable-error and `providerMode()` rules; Google Pay has
  no server-side charge API and delegates to a configured gateway
  `PaymentProvider` (Stripe default).
- Docker: slim multi-stage API image (≈155 MB, from ≈315 MB) — production
  `pnpm deploy`, stripped Node, non-root, `/data`, healthcheck; image health
  verified. CI adds `release:check` and the browser E2E job.
- Acceptance unchanged except the US probe now asserts state tax: **BD 14,
  US 15** checks. Workspace suite: ~326 tests (last full run 324 passed, 0
  failed, 2 optional PostgreSQL-server skips that need `DATABASE_URL`);
  `pnpm release:check` reports 39 packages packable (publishing still external,
  versions still `0.1.0`).

## 15. v0.4 additions

Additive to sections 1–14, which remain valid. v0.4 closes the remaining
*code-level* gaps; external accounts, the 52-domain product scope and the
single-writer/RLS architecture boundary stay outside. Verification:
[V0.4-STATUS.md](V0.4-STATUS.md).

### 15.1 Chained audit + retention (`@nabasolution/database-postgres`, migration v5)

```ts
interface PostgresRuntime {
  // … v0.3 members unchanged …
  auditRetentionDays: number;                       // default 90; 0 = keep forever
  verifyAuditChain(): Promise<AuditChainVerification>;
  purgeAudit(retentionDays?: number): Promise<AuditPurgeResult>;
}
interface AuditChainVerification { valid: boolean; checked: number; brokenAt?: number }
interface AuditPurgeResult { archived: number; deleted: number; cutoff: string | null; lastHash: string | null }
```

- Schema v5 adds `naba_audit.prev_hash text` / `hash text`, plus
  `naba_audit_archive` (same columns) and `naba_audit_anchors`.
  `hash = SHA-256(canonical entry + previous hash)`, per database.
- Appends run inside a transaction holding `pg_advisory_xact_lock`, so
  concurrent connections and replicas serialize instead of forking the chain.
- **Head tracking:** a single `naba_audit_heads` row stores the current head
  hash; verification requires it to match the newest live row, so **tail
  truncation** is detected in addition to mid-chain edits. Verification covers
  live rows plus the anchor; archived rows are addressed by the anchor hash.
- **Retention:** rows older than the cutoff are archived to
  `naba_audit_archive` and deleted from the live table, advancing
  `naba_audit_anchors.last_hash` so deletions remain auditable.
  `auditRetentionDays` must be a non-negative integer; `0` disables purging.
- **Backfill:** pre-v5 rows are hashed during migration so legacy history
  joins the chain.
- Entries remain metadata only (timestamp, request id, method, path, status,
  duration, client key, tenant) — no bodies, tokens or PII. `flush()`/`close()`
  and the injected-sink contract from §14.3 are unchanged.

### 15.2 Payment webhooks (`@nabasolution/core`, `@nabasolution/payment`, `@nabasolution/commerce`)

```ts
// @nabasolution/core — optional, so sandbox/custom providers stay source-compatible
interface PaymentProvider {
  // … existing members …
  verifyWebhook?(input: { headers: Record<string, string>; body: string }):
    Promise<{ providerReference: string; status: "succeeded" | "failed" }>;
}

// @nabasolution/payment — public route, signature-verified, exempt from admin auth
POST /api/webhooks/:provider  →  { received: true; duplicate: boolean; payment: PaymentRecord }
```

- Implementations: Stripe (HMAC `stripe-signature` with timestamp tolerance —
  `STRIPE_WEBHOOK_TOLERANCE_SECONDS`, default 300 s), bKash, SSLCommerz (IPN
  hash), Nagad, PayPal; Google Pay delegates to its gateway. Signatures are
  verified locally — **no network calls**.
- Error contract: missing secret → `PROVIDER_CONFIG_ERROR`; invalid signature
  → 401 `PROVIDER_WEBHOOK_INVALID`; unknown provider/reference rejected;
  secrets never appear in errors or logs. Env placeholders:
  `STRIPE_WEBHOOK_SECRET`, `BKASH_WEBHOOK_SECRET`, `SSLCZ_WEBHOOK_SECRET`,
  `NAGAD_WEBHOOK_SECRET`, `PAYPAL_WEBHOOK_SECRET` (generated `.env.example`).
- Idempotency: duplicate deliveries return `duplicate: true` and do not
  re-emit; `payment.succeeded` makes commerce confirm the order, commit stock
  and post exactly one journal through the existing idempotent path (a later
  manual `/api/payments/:id/verify` does not double-confirm);
  `payment.failed` cancels the order and releases stock.

### 15.3 Tax nexus + filing CSV (`@nabasolution/tax`)

```ts
export function evaluateEconomicNexus(sales: TaxSale[], options: NexusEvaluatorOptions): NexusResult[];
// EconomicNexusThreshold { country, region?, amount, currency, period?: "calendar-year" | "rolling-12-months" }
// TaxSale { country, region?, amount, currency, occurredAt }
// NexusResult { country, region?, threshold, grossSales, exceeded, periodStart, periodEnd }

export function renderTaxFilingCsv(input: TaxFilingExport): string;
// TaxFilingExport { jurisdiction, periodStart, periodEnd, currency, rows: TaxFilingRow[] }
// TaxFilingRow { jurisdiction, category?, taxableAmount, taxAmount, rate }
```

- Calendar-year and rolling-12-month windows; `asOf` defaults to now; invalid
  dates/ranges raise `NabaError` (`INVALID_TAX_DATE`, `INVALID_TAX_FILING`).
- CSV cells starting with `=`, `+`, `-`, `@`, tab or CR are prefixed with `'`
  (spreadsheet formula-injection safe); currency validated as ISO minor-unit
  money.
- Commerce quotes group lines by product `taxCategory` before calculating tax.
- Neither function calls a tax authority — preparation only.

### 15.4 OIDC-mode cleanup (`@nabasolution/auth`, generated server)

- Auth module option `tokenEndpoint: false`; the generated server also skips
  `POST /api/auth/token` automatically when all three of
  `NABA_OIDC_ISSUER`, `NABA_OIDC_AUDIENCE`, `NABA_OIDC_JWKS_URI` are set —
  and no longer requires `NABA_AUTH_ISSUER_KEY` in that mode.
- **Partial configuration fails closed:** 1–2 of the 3 vars → boot error
  ("set … together, or none"); OIDC env without `@nabasolution/auth-oidc` installed →
  boot error with the `naba add` hint.
- JWKS URI must be `https:` (loopback `http` allowed, or explicit
  `NABA_ALLOW_INSECURE_OIDC=1`). Non-OIDC deployments keep the HMAC endpoint
  and its issuer-key/503 rules from §13.4 unchanged.

### 15.5 Cross-browser E2E + supply chain

- `e2e/` Playwright config adds `firefox` and `webkit` projects alongside
  `chromium`; scripts: `test` (Chromium via `run.mjs`), `test:all` (all three
  engines), per-engine variants, `install:browsers`. The E2E package is
  excluded from root `pnpm test` (`--filter '!@nabasolution/e2e'`, unit scope).
  Five specs × three engines = **15 tests**; CI runs each engine as its own
  step with artifacts on failure. `e2e/README.md` documents limits (serial
  workers, engine-specific selectors).
- Dockerfile pins all base images by digest
  (`node:22-bookworm-slim@sha256:…`, `node:22-alpine@sha256:…`,
  `alpine:3.24@sha256:…`) with tag+digest comments.
- SBOM: CI job builds the image and publishes CycloneDX JSON
  (`anchore/sbom-action`, artifact `sbom-naba-api`); `scripts/sbom.mjs`
  does the same locally via `syft` or `docker sbom` and never fabricates
  output (exit 2 when no scanner exists).
- Helm: `image.digest` overrides the tag when set (`image: repo@sha256:…`).
- CI: every third-party `uses:` step is pinned by full commit SHA with a
  `# vX.Y.Z` comment.

### 15.6 Verification for v0.4

- Workspace suite: **353 tests — 351 passed, 0 failed, 2 optional
  PostgreSQL-server skips** (need `DATABASE_URL`; last full run
  2026-12-02).
- Acceptance: **BD 14 / US 15** (US includes `US-CA` 7.25% state tax).
- Browser E2E: **15/15** across Chromium, Firefox and WebKit.
- `pnpm release:check`: **39 packages packable** (publishing external,
  versions still `0.1.0`).
- API image: **≈154.8 MB**, digest-pinned, healthcheck verified.
