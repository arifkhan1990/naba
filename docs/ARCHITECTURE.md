# NABA Architecture (v0.4)

NABA is an AI-native, country-aware, modular full-stack framework. The goal is
simple: a developer describes an application, chooses a country, and NABA
assembles the runtime, business modules and regional integrations into a
runnable project.

This document describes what exists in **v0.4** — the milestone that closes the
remaining *code-level* gaps after the v0.1 MVP, v0.2 hardening and v0.3
engineering risks — what is intentionally deferred, and why the architecture is
shaped this way. v0.4 is still an MVP: it is not production-certified, and the
closure of each prior risk is tracked in [docs/V0.4-STATUS.md](V0.4-STATUS.md)
(prior matrices: [V0.3-STATUS.md](V0.3-STATUS.md),
[V0.2-STATUS.md](V0.2-STATUS.md)). Three categories stay explicitly outside
the code: external accounts (npm publishing, merchant certification, IdP
provisioning), product scope (52 business domains), and architecture
(single-writer stock snapshots, no database RLS).

---

## 1. Design principles

1. **Build once, configure anywhere.** Country packs are data + adapters, not
   forks of the runtime. The same commerce module runs in Dhaka or Delaware.
2. **Small core, deep ecosystem.** The kernel knows about modules, config,
   events and services. Business logic lives in independently versioned
   packages.
3. **AI proposes, the resolver decides.** Natural language is converted into a
   `ProjectRequest`, but the deterministic registry resolver produces the final
   install plan. AI can never invent an installable package.
4. **Runtime does not need AI.** AI runs at construction time (CLI). Production
   request handling has no model dependency, latency or token cost.
5. **Country is more than a payment gateway.** A country pack owns currency,
   locale, tax, address/postal validation, phone rules and provider defaults.
6. **Modular monolith first.** One deployable process, strict module boundaries,
   domain events, and a path to extract services later.
7. **Sandbox by default.** Provider adapters are deterministic sandbox
   implementations. Real credentials and network calls are a separate step.

---

## 2. System overview

```
                     ┌──────────────────────────────┐
 Developer ─────────▶│  @nabasolution/cli  (conversational)│
                     │  create / add / ask / inspect│
                     └──────────────┬───────────────┘
                                    │ ProjectRequest
                                    ▼
                     ┌──────────────────────────────┐
                     │  @nabasolution/core                 │
                     │  registry · resolver ·       │
                     │  country engine · money ·    │
                     │  events · errors             │
                     └──────────────┬───────────────┘
                                    │ InstallPlan
                                    ▼
              ┌─────────────────────────────────────────┐
              │  Generated project                      │
              │  naba.config.ts · .naba/project.json  │
              │  src/server.ts · src/seed.ts · apps/web │
              └──────────────────┬──────────────────────┘
                                 │ createApp()
                                 ▼
   ┌──────────────────────────────────────────────────────────┐
   │  @nabasolution/runtime                                          │
   │  HTTP · router · services · event bus · module lifecycle │
   └───────┬───────────────┬───────────────┬──────────────────┘
           │               │               │
     @nabasolution/inventory  @nabasolution/payment  @nabasolution/commerce
           │               │               │
           └───────────────┴───────┬───────┘
                                   │
                            @nabasolution/accounting
                                   │
                    country packs + provider adapters
             (@nabasolution/country-bd, @nabasolution/payment-bkash, ...)
```

### Layers

| Layer | Responsibility | v0.4 |
| --- | --- | --- |
| CLI | Conversational setup, plan preview, generation, inspection, `generate module` / `ai generate` / `optimize` / `audit` / `integrations status` | Implemented |
| Core | Registry, resolver, country engine, money, events, errors, tenancy helpers; optional `PaymentProvider.verifyWebhook` | Implemented |
| Runtime | HTTP, routing, DI container, module lifecycle, CORS, health, rate limiting, request IDs, metrics, audit (file or chained DB), security headers, optional `authorize` hook, injectable `rateLimiter`/`auditSink` | Implemented |
| Auth | HMAC tokens + RBAC `authorize`; OIDC/JWT verification (`@nabasolution/auth-oidc`, HTTPS JWKS, RS256/ES256) selected by env; HMAC token route absent in OIDC mode, partial config fails closed | Implemented (IdP provisioning external) |
| Persistence | `StateStore` (memory, file, PostgreSQL/PGlite) with schema + migration table (v1–v5); shared Postgres runtime (rate limit, SHA-256 chained audit with retention + verification, writer lease) | Implemented |
| Tax | Country/US-state engine (rules v2), region/category-aware quotes, economic-nexus evaluation (calendar/rolling), formula-injection-safe filing CSV | Implemented (no tax-authority calls) |
| Business modules | Commerce, inventory, payment, accounting, auth — tenant-scoped, snapshot-persisted; signature-verified webhooks confirm/cancel orders | Implemented |
| Country packs | BD, US, GB, AE, IN, SG, CA, SA | Implemented |
| Provider adapters | bKash, Nagad, SSLCommerz, Stripe, PayPal, Google Pay, Pathao, Steadfast, USPS, UPS, FedEx, BulkSMS, Twilio, Resend | Sandbox by default; **14/14 live-capable factories**; webhook signatures implemented for 5 payments (+ Google Pay via gateway); merchant certification external |
| Frontend | React + Vite storefront template with Vitest suite and US state tax UI | Implemented |
| Browser E2E | Playwright full-flow tests against the generated examples | Implemented (**Chromium + Firefox + WebKit, 15 tests**, CI runs all three) |
| AI planner | Provider-independent, strict JSON, deterministic fallback, plan+scaffold approval gates, `ai generate` proposals | Implemented in CLI |
| Deployment | Digest-pinned slim Docker image (≈154.8 MB), CycloneDX SBOM, docker-compose, nginx, Helm chart (incl. `image.digest`), CI (build/test/acceptance/release-check, storefront, 3-engine E2E, image SBOM), load test, release workflow | Implemented |
| Registry | Machine-readable catalog + 61-domain roadmap | Implemented |
| Public package registry | Hosted marketplace/trust levels | Deferred |

---

## 2.1 Repository layout

```
NABA/
├── packages/
│   ├── core/                  # registry, resolver, country engine, money, events, tenancy
│   ├── runtime/               # HTTP, router, services, module lifecycle, hardening
│   ├── cli/                   # conversational create/add/ask/business + audit/optimize
│   ├── auth/                  # HMAC tokens, RBAC authorize
│   ├── auth-oidc/             # OIDC/JWT verification (jose, JWKS, RS256/ES256)
│   ├── persistence/           # StateStore: memory + file adapters
│   ├── database-postgres/     # StateStore + runtime: PGlite/pg, shared limiter, audit, lease
│   ├── tax/                   # country + US-state tax engine (rules v2)
│   ├── commerce/              # catalog, cart, checkout, orders
│   ├── inventory/             # atomic stock reservations
│   ├── payment/               # payment orchestration
│   ├── accounting/            # double-entry journals
│   ├── countries/             # country-bd, country-us, GB, AE, IN, SG, CA, SA
│   └── integrations/          # payment-*, shipping-*, sms-*, email-*
├── templates/
│   ├── base/                  # generated server README, tsconfig, env
│   └── apps/web/              # standalone React + Vite storefront (Vitest)
├── e2e/                       # Playwright E2E: 5 specs × Chromium/Firefox/WebKit (15)
├── examples/
│   ├── demo-store/            # generated BD e-commerce example (current wiring)
│   └── us-store/              # generated US e-commerce example (current wiring)
├── deploy/                    # nginx.conf, web.Dockerfile, Helm chart, deploy README
├── Dockerfile, docker-compose.yml
├── .github/workflows/         # ci.yml (build/test/acceptance/release-check, storefront,
│                              #   3-engine E2E, image SBOM), release.yml
├── registry/catalog.json      # machine-readable package/domain registry
├── scripts/                   # export-registry, acceptance, check-release, loadtest, sbom
├── docs/                      # contracts, architecture, status, package standard
├── pnpm-workspace.yaml
├── tsconfig.base.json
└── package.json
```

### Deployment and testing (v0.4)

- **Image.** `Dockerfile` is multi-stage: a build stage compiles the
  `demo-store` dependency closure, then `pnpm deploy --prod --legacy` produces
  a self-contained production directory; a throwaway stage strips the Node
  binary's debug symbols; the runtime stage is Alpine with `NODE_ENV=production`,
  non-root uid 10001, `NABA_DATA_DIR=/data` and an `/api/health`
  HEALTHCHECK. **All three base images are pinned by digest**
  (`node:22-bookworm-slim@sha256:…`, `node:22-alpine@sha256:…`,
  `alpine:3.24@sha256:…`) with tag+digest comments. Result: **≈154.8 MB**
  (down from ≈315 MB), health verified.
- **SBOM.** CI builds the image and publishes a CycloneDX SBOM artifact
  (`anchore/sbom-action`); `scripts/sbom.mjs` produces the same locally when
  `syft` or the Docker `sbom` plugin is available (it never fabricates
  output). Helm accepts `image.digest` to pin the deployed image immutably.
- **Local stack.** `docker-compose.yml` (api + web with healthchecks and a
  PostgreSQL profile) and `deploy/nginx.conf` (SPA fallback, `/api` proxy,
  security headers).
- **Kubernetes.** `deploy/helm/naba` — deployment, service, ingress,
  configmap, secret (no default is shipped), HPA, PVC, probes. The chart and
  the Helm README warn that an RWO volume must not be combined with HPA
  replicas, and the writer lease fails closed if two writers share one
  database.
- **CI.** `.github/workflows/ci.yml` runs: (1) build + unit tests +
  acceptance + `release:check`, (2) storefront `npm test` + `npm run build`,
  (3) Playwright E2E across **Chromium, Firefox and WebKit** (artifacts on
  failure), and (4) image build + CycloneDX SBOM. Every third-party `uses:`
  step is **pinned by full commit SHA** with a `# vX.Y.Z` comment (checkout,
  pnpm/setup, setup-node, upload-artifact, anchore/sbom-action).
  `release.yml` stays manual and gated (`publish: "publish"`).
- **Browser E2E.** `e2e/` starts the BD, US and admin APIs plus two Vite
  servers from `global-setup.ts` and runs 5 specs — BD full flow, US CA tax +
  shipping re-quote, admin auth 401/403/200 — on three engines (15 tests).
  The E2E package is excluded from `pnpm test` (unit scope): run
  `pnpm --filter @nabasolution/e2e test` for the Chromium set or `test:all` for all
  three. Tests run serially
  because the examples share seeded stock. See `e2e/README.md`.

## 3. Package system

A package is described by a manifest:

```ts
interface PackageManifest {
  name: string;
  version: string;
  naba: {
    apiVersion: "1";
    type: PackageType;
    domain?: string;
    countries?: string[];
    dependencies?: Record<string, string>;
    provides?: string[];
    consumes?: string[];
    events?: { publishes?: string[]; subscribes?: string[] };
    permissions?: string[];
    maturity: "experimental" | "beta" | "stable" | "planned";
    implemented: boolean;
  };
}
```

### Layers of the ecosystem

```
Solution presets       ecommerce, marketplace, saas, crm, erp, ...
        │
Business domains       commerce, inventory, payment, accounting, CRM, procurement, manufacturing, HRM, payroll (+ roadmap)
        │
Capabilities           orders, reservations, trials, refunds
        │
Shared foundation      money, country, party (roadmap), workflow (roadmap)
        │
Runtime + core         HTTP, DI, events, registry, resolver
        │
Country + providers    BD/US packs, bKash/Stripe/Pathao/USPS adapters
```

Dependency direction is enforced: core has zero dependencies; runtime and
business modules depend on core; country packs and adapters depend on core;
nothing depends upward on the CLI or a preset.

### Package granularity rule

A package boundary must be justified by independent lifecycle, data ownership,
public contract or reuse. NABA will not split a domain into thirty packages
just to look large. The current worktree ships ten business packages
(commerce, inventory, payment, accounting, auth, CRM, procurement,
manufacturing, HRM and payroll); the roadmap catalog lists 61 domains with the capabilities they will
own when implemented.

---

## 4. Country engine

A country definition is data:

```ts
interface CountryDefinition {
  code: string; name: string; flag: string;
  currency: string; locale: string; timezone: string;
  phonePrefix: string;
  postalCode: { pattern: string; example: string };
  tax: { label: string; rate: number; inclusive: boolean };
  addressFormat: string[];
  payments: string[]; shipping: string[]; sms: string[];
}
```

Bangladesh, for example, resolves to BDT, `bn-BD`, `Asia/Dhaka`, `+880`,
4-digit postal codes, 15% VAT, and default providers bKash/Nagad/SSLCommerz +
Pathao/Steadfast + BulkSMS. The United States resolves to USD, `en-US`,
`+1`, ZIP validation, state-level sales tax through `@nabasolution/tax` (19 state base
rates, unknown regions 0), and Stripe/PayPal/Google Pay + USPS/UPS/FedEx +
Twilio.

The resolver turns this into an install plan:

1. base packages (`core`, `runtime`),
2. preset modules,
3. country pack,
4. default or explicitly requested providers,
5. transitive dependencies,
6. optional recommendations,
7. validation (unknown country, country/provider mismatch, missing packages,
   cycles) and deterministic ordering.

Country is never inferred from IP; it is an explicit project decision.
Checkout validates the customer's phone and postal code against the selected
country pack.

---

## 5. Runtime

`@nabasolution/runtime` is deliberately small:

- `createApp({ config, modules })` builds the application;
- modules register services and routes during `register(context)`;
- routes support `:params`, JSON helpers and stable error responses;
- an in-process `EventBus` decouples domains;
- `app.handle(Request)` works without opening a socket, which makes tests fast;
- `app.listen()` adapts Node's HTTP server to Fetch `Request`/`Response`;
- CORS, `/api/health`, `/api/meta` and `/api/routes` are built in.

### Hardening (v0.2)

- **Rate limiting** (opt-in at the runtime level via `config.runtime.rateLimit`):
  fixed window per client key, 429 `RATE_LIMITED` with `retry-after`;
  `/api/health`, `/metrics` and `/` are exempt. Counters are per process.
  Generated projects enable it: 60 000 ms window, max
  `NABA_RATE_LIMIT_MAX` (default 600), `trustProxy: false`.
- **Request IDs**: honour a valid incoming `x-request-id`, otherwise generate
  one; return it on every response.
- **Metrics** (default on): `GET /metrics` in Prometheus text format —
  request/response counters, duration sum/count, uptime, rate-limited total.
- **Audit log** (opt-in via `runtime.auditLog` or `NABA_AUDIT_LOG`): one JSONL
  line per state-changing request, flushed on close. Generated projects default
  to `.naba/audit.log`. With the Postgres runtime the same entries go to the
  `naba_audit` table as a SHA-256 hash chain with retention (section 8);
  entries are metadata only — no bodies, tokens or PII.
- **Security headers** on every response: `nosniff`, `X-Frame-Options: DENY`,
  `Referrer-Policy: no-referrer`, `Permissions-Policy`.
- **Optional `authorize` hook** on `createApp`: called before dispatch for
  non-public routes; public storefront routes stay open unless a generated
  server enables `NABA_REQUIRE_ADMIN_AUTH=1`.
- **Tenant context**: `x-naba-tenant` is honoured only when
  `NABA_ALLOW_TENANT_HEADER=1`; a verified token `tenantId` overrides it. It is
  context, not authentication.

### Service injection (v0.3)

The runtime no longer hard-wires its two stateful guards:

```ts
interface RateLimiter {
  consume(key: string, now?: number): RateLimitDecision | Promise<RateLimitDecision>;
}
interface AuditSink {
  record(entry: AuditEntry): void; flush(): Promise<void>; close(): Promise<void>;
}
createApp({ config, modules, authorize?, rateLimiter?, auditSink? })
```

- An injected `rateLimiter` replaces the in-memory fixed-window limiter (it may
  be async — the runtime awaits it); `config.runtime.rateLimit` still supplies
  fallback config and the 429 contract is unchanged.
- An injected `auditSink` replaces the JSONL file sink; `close()` flushes it.
  If both a sink and `runtime.auditLog` are configured, the sink wins.
- Generated apps with `database.postgresql` obtain both from
  `createPostgresRuntime` (section 8) and close them in `shutdown()`; apps
  without a store keep the file/in-memory behaviour.

### Module lifecycle

```
config → resolve modules → register services/routes → start → serve
                                              │
                                         stop (graceful close)
```

### Service contracts

Business modules expose narrow service interfaces through the container:
`inventory`, `payments`, `commerce`, `accounting`, `auth`. A module may only
call another module's public service, never its internals.

### Event flow

```
order.created
      │
      ├─▶ payment.initiated
      │
checkout ──▶ inventory.reserved
      │
      └─▶ payment.succeeded ──▶ order.confirmed ──▶ accounting journal
                                                        │
                                              trial balance (balanced)
```

Events are at-least-once in spirit; the accounting handler is idempotent by
checking the journal reference (v0.1 handler posts once per confirmation; a
persistent outbox is roadmap work).

---

## 6. Commerce flow (the demo)

1. `GET /api/catalog` returns products with live stock.
2. `POST /api/cart/quote` validates items, reserves nothing, computes subtotal,
   tax through `@nabasolution/tax` (country default, `region` for US states, and the
   product's `taxCategory` under effective-dated v2 rules) and a shipping
   quote; the response may carry `taxRate` and `taxJurisdiction`.
3. `POST /api/checkout` validates customer phone/postal code, atomically
   reserves stock, creates the order and a sandbox payment intent, and passes
   `customer.region` to the tax engine.
4. `POST /api/payments/:id/verify` verifies with the provider, commits inventory,
   marks the order confirmed, emits `order.confirmed`, and accounting posts a
   balanced double-entry journal. This remains the sandbox/manual path.
5. **Webhooks (v0.4):** providers may instead call the public
   `POST /api/webhooks/:provider`. The payment module reads the raw body,
   has the provider verify its HMAC signature locally (no network), maps the
   provider reference to the payment and marks it succeeded/failed exactly
   once (duplicate deliveries are idempotent). `payment.succeeded` makes
   commerce confirm the order and commit stock through the same idempotent
   path; `payment.failed` cancels the order and releases stock. A later manual
   verify does not double-confirm.
6. `POST /api/orders/:id/cancel` releases pending reservations or refunds and
   restocks confirmed orders.

All money is integer minor units. All state transitions are explicit. Inventory
reservation checks every line before mutating anything, so concurrent requests
cannot oversell the last unit in a single process. Persisted state is
tenant-scoped: each mutation and event carries the request's tenant id (see
section 8).

---

## 7. AI layer

The AI layer is a **planning assistant with a hard safety boundary**:

```
user text
   │
   ▼
AI provider (optional, OpenAI-compatible)
   │  strict JSON intent
   ▼
deterministic resolver  ──▶ validated InstallPlan ──▶ approval ──▶ apply
   ▲
   └── heuristic fallback when no key / any AI error
```

- AI never writes files directly.
- AI never installs packages by name without registry validation.
- AI never receives project files or secrets, only the user's request and public
  capability names.
- `naba ask` shows a diff first; `--yes` is explicit approval.
- If AI is unavailable, the offline keyword planner still works.

v0.2 adds deterministic scaffolding commands — `naba generate module`
(module file + test + wiring instructions), `naba optimize` (read-only
performance report) and `naba audit` (read-only security posture report). All
of them are plan-and-scaffold with approval: they create new files or print
reports, and never autonomously modify existing code.

v0.3 adds `naba ai generate "<request>"` — an AI *proposal* stage in front of
the same deterministic scaffold:

```
user text ──▶ AI provider (strict JSON: moduleName, capabilities, summary, routes)
                    │
                    ├─ validation: registry names, path safety, existing files refused
                    ▼
        deterministic module scaffold ──▶ --dry-run preview ──▶ --yes writes
                    ▲
                    └── offline heuristic proposal when no key / any AI error
```

- Writes happen only with `--yes`; without it (or on any AI error) nothing is
  written and the offline heuristics propose the module name/capabilities.
- Existing source — including `src/server.ts` — is never edited; wiring
  instructions are printed instead (`--force` only overwrites the same
  scaffold).
- The AI never sees project files or secrets, only the request text and public
  capability names.

Future work: plan/code generation agents, sandboxed code generation, test
generation, review and optimization agents. **Autonomous AI codegen that
rewrites existing files is not implemented and is not claimed** — `ai generate`
is proposal + scaffold with approval.

---

## 8. Persistence and scaling

v0.2 replaces the v0.1 in-memory-only state with a pluggable `StateStore`:

```ts
interface StateStore {
  readonly provider: string;              // "memory" | "file" | "postgres"
  init(): Promise<void>;
  load<T>(key: string): Promise<T | undefined>;
  save<T>(key: string, value: T): Promise<void>;
  delete(key: string): Promise<void>;
  flush(): Promise<void>;                 // wait for queued writes
  close(): Promise<void>;
}
```

- `@nabasolution/persistence` provides the memory and file adapters (file writes are
  atomic: temp file + rename, one JSON file per key).
- `@nabasolution/database-postgres` provides the PostgreSQL adapter: embedded PGlite
  by default under `NABA_DATA_DIR` (default `.naba/data`), or `pg` against a
  real server when `DATABASE_URL` is set. It creates `naba_state(key, value,
  updated_at)` plus a `naba_migrations(version, name, applied_at)` table —
  the foundation for real migrations, not a full migration runner yet.
- Business modules (inventory, payment, commerce, accounting) accept an
  optional `store`: `register()` hydrates, every mutation schedules a save,
  `stop()` awaits `flush()`. Snapshots are tenant-scoped `"version": 2`;
  v1 snapshots migrate into the default tenant on load, unknown versions throw
  `STORE_VERSION_UNSUPPORTED`, corrupt JSON throws `STORE_CORRUPT`.
- Restart durability is covered by tests: mutate → close → reopen with the same
  data directory → state intact and seeds not re-applied.
- Writes are serialized and atomic **per key inside one process**. This is a
  single-writer snapshot model: there is no row-level locking, so horizontal
  scaling of stock across replicas is not safe yet (see the Helm notes: do not
  combine an RWO volume with HPA replicas).

### Shared Postgres runtime, writer lease and audit chain (v0.3–v0.4)

`createPostgresRuntime(options?)` bundles what a generated app needs from one
database:

```ts
const { store, rateLimiter, auditSink, ownerId, verifyAuditChain, purgeAudit, close } =
  await createPostgresRuntime({
    dataDir?, connectionString?, rateLimit?, singleWriter?, leaseTtlMs?, ownerId?,
    auditRetentionDays?,   // default 90; 0 keeps rows forever
  });
```

- **Tables / migrations v2–v5** (recorded in `naba_migrations`):
  - v2 `naba_rate_limits(key, window_start, count)` — atomic
    `INSERT … ON CONFLICT … DO UPDATE` so replicas share one window;
  - v3 `naba_audit(id, timestamp, request_id, method, path, status,
    duration_ms, client_key, tenant_id, entry)` — serialized inserts,
    `flush()`/`close()`, no request bodies or secrets;
  - v4 `naba_writer_leases(name, owner_id, expires_at)` — see below;
  - v5 `naba_audit.prev_hash` / `hash`, plus `naba_audit_archive` and
    `naba_audit_anchors` — see the audit chain below.
- **Writer lease**: acquired on `init()`, heartbeated every `ttl/3`
  (default TTL 30 s), released on `close()`. With `singleWriter` (default) a
  second live writer fails fast — `STORE_WRITER_LEASE_HELD`, HTTP 409 — and
  closes; `NABA_ALLOW_MULTI_WRITER=1` opts out explicitly. PGlite is
  inherently single-process so the lease is only recorded there; a real `pg`
  server gets cross-replica protection. The lease is **fail-closed**: losing
  the heartbeat stops writes rather than risking two writers.
- **Audit chain (v0.4)**: every row's `hash` is SHA-256 over a canonical
  encoding of the entry plus the previous row's `hash`, and appends run under
  a database advisory transaction lock (`pg_advisory_xact_lock`) so concurrent
  connections and replicas cannot fork the chain. `verifyAuditChain()` returns
  `{ valid, checked, brokenAt? }` for the live chain against the anchor.
  - **Head tracking**: one `naba_audit_heads` row stores the current chain
    head hash; verification requires it to match the newest live row, so **tail
    truncation** (deleting the newest rows) is detected in addition to
    mid-chain edits.
  - **Retention**: `auditRetentionDays` (default 90, `0` = keep forever)
    archives an all-older prefix into `naba_audit_archive` and advances the
    `naba_audit_anchors.last_hash`, so the live chain stays verifiable and
    every deletion is anchored; `purgeAudit()` runs it on demand.
  - **Backfill**: rows written before v5 are hashed in place during the
    migration, so legacy history joins the chain.
  - Entries stay metadata only — no bodies, tokens or PII.
- The returned `rateLimiter` and `auditSink` are passed straight into
  `createApp` (section 5), replacing the in-memory limiter and file sink.

Still roadmap:

- PostgreSQL module-owned schemas (`commerce.*`, `inventory.*`, ...) and a
  real migration runner per package (v2–v5 are recorded, not yet
  per-package-versioned),
- transactional outbox and idempotent consumers,
- row-level locking / shared store for multi-replica stock (the lease prevents
  two writers; it does not make concurrent stock updates safe),
- Redis cache, NATS queue, object storage,
- tenant isolation at the database level (shared schema with RLS,
  schema-per-tenant, database-per-tenant) — today tenancy is application-level,
- read models / warehouse for cross-domain analytics,
- extraction of bottleneck domains into services without changing public contracts,
- OpenTelemetry traces, metrics and structured logs (Prometheus `/metrics` and
  file/DB audit exist; OTel does not).

Modular monolith is the default because microservices add network, deployment
and distributed-transaction cost before a product has proven its bottlenecks.

---

## 9. Security posture

Implemented through v0.4:

- No secrets in `naba.config.ts`; `.env.example` only contains placeholders.
- Auth tokens are HMAC-SHA256 signed with expiry and constant-time comparison.
  Production refuses to boot with a missing, placeholder or short
  `NABA_AUTH_SECRET`.
- `POST /api/auth/token` is issuer-key gated: production returns 503 until
  `NABA_AUTH_ISSUER_KEY` is set, and a matching `x-naba-issuer-key`
  (constant-time compare) is required afterwards.
- **OIDC SSO verification** (`@nabasolution/auth-oidc`): when `NABA_OIDC_ISSUER`,
  `NABA_OIDC_AUDIENCE` and `NABA_OIDC_JWKS_URI` are set, generated admin
  guards verify IdP-issued JWTs — JWKS via `jose`, RS256/ES256 algorithm
  allowlist, issuer/audience/exp enforced, clock tolerance, cached keys,
  `roles`/`permissions`/tenant claim mapping — with 401 vs 403 semantics.
  **In OIDC mode the HMAC token route is not registered at all**, a partial
  configuration (1–2 of 3 vars) **fails at boot** instead of silently falling
  back, and JWKS must be HTTPS (loopback `http`, or
  `NABA_ALLOW_INSECURE_OIDC=1`). Without those vars the HMAC `authorize`
  path applies. IdP provisioning and user lifecycle are out of scope.
- RBAC: `AuthService.authorize(token, { role | permission })` distinguishes
  401 (missing/invalid) from 403 (insufficient claims); generated servers can
  enable `NABA_REQUIRE_ADMIN_AUTH=1` to guard `/api/accounting*`
  (`accounting.read`), `GET /api/orders*` (`orders.read`),
  `POST /api/orders/:id/cancel` (`orders.cancel`), `GET /api/payments*`
  (`payments.read`), `POST /api/payments/:id/verify` (`payments.verify`),
  `GET /api/inventory` (`inventory.read`) and `/api/routes` (`system.read`).
  Public storefront routes stay open.
- Runtime hardening: rate limiting (shared across replicas through
  `naba_rate_limits` when the Postgres runtime is used), request IDs,
  security headers on every response, Prometheus `/metrics`, audit of
  state-changing requests to a JSONL file or the **SHA-256 chained**
  `naba_audit` table (migration v5): advisory-lock serialized appends,
  `verifyAuditChain()` with head tracking (`naba_audit_heads` detects tail
  truncation), 90-day retention with archive + anchor rows, legacy backfill —
  metadata only, no bodies, tokens or PII.
- **Webhooks**: `POST /api/webhooks/:provider` is public *because* it is
  signature-verified — local HMAC checks for Stripe (with timestamp tolerance,
  `STRIPE_WEBHOOK_TOLERANCE_SECONDS`, default 300 s), bKash, SSLCommerz,
  Nagad and PayPal (Google Pay via gateway); missing secret →
  `PROVIDER_CONFIG_ERROR`, bad signature → 401 `PROVIDER_WEBHOOK_INVALID`;
  deliveries are idempotent, `payment.failed` cancels and releases stock.
  Secrets live in `*_WEBHOOK_SECRET` env vars, never in logs or errors.
- Single-writer lease: a second writer against one database fails closed with
  409 `STORE_WRITER_LEASE_HELD` instead of interleaving snapshot writes.
- Tenant header is honoured only when `NABA_ALLOW_TENANT_HEADER=1`; a verified
  token tenant claim overrides it. It is context, not authentication — a
  trusted gateway or identity layer must set tenant and user identity in
  production.
- Payment adapters are sandbox by default and store no card data. All 14
  adapters have live-capable factories with mocked-fetch tests; secrets are
  never logged and request bodies are redacted. Google Pay delegates charging
  to a configured gateway.
- Supply chain: Docker base images pinned by digest, CycloneDX SBOM published
  in CI (`scripts/sbom.mjs` locally), Helm `image.digest`, and every GitHub
  Actions `uses:` step pinned by full commit SHA with a version comment.
- All user input is validated at service boundaries.
- Error responses do not leak stack traces.
- Package installation is plan-based and deterministic; planned packages cannot
  be installed.

Remaining risks (tracked in [V0.4-STATUS.md](V0.4-STATUS.md)):

- OIDC verification code is ready, but there is no IdP provisioning, user
  lifecycle or session management; the HMAC token endpoint remains for
  non-OIDC/dev use.
- No database-level RLS — tenancy stays application-level.
- The writer lease prevents two writers, but there is still no row-level
  locking: horizontal stock scaling is not safe.
- Rate limits are shared only through the Postgres runtime; the in-memory
  fallback is per process.
- Merchant certification, 3DS and payment-token decryption are external; Google
  Pay needs a gateway. Webhook *signatures* are code; provider *approval* is
  not.
- An SBOM is produced, but there is no automated vulnerability gate, no signed
  image attestation, and no PCI scope review yet.

---

## 10. 61-domain roadmap

The registry catalogues 61 business domains in eight groups:

1. Commerce, retail and digital business
2. Sales, marketing and customer intelligence
3. Finance, accounting and revenue
4. Procurement, inventory and supply chain
5. Manufacturing and industrial operations
6. People, workforce and organization
7. Service, support and digital operations
8. Governance, legal, risk and compliance
9. Industry systems (healthcare, education, hospitality, construction, ...)

Nine domains are implemented (commerce, inventory, payment, accounting, CRM,
procurement, manufacturing, HRM and payroll — ten business packages including
auth); the other **52 domains remain explicitly marked `planned`** and the CLI refuses to
install them. This keeps the architecture honest and gives the ecosystem a
machine-readable backlog.

---

## 11. Deliberate non-goals (still true for v0.4)

- Replacing npm/pnpm with a new package registry.
- Publishing `@nabasolution/*` packages to npm (the workspace is source-distributed;
  `pnpm release:check` — 39 packages packable — and the release workflow
  exist, but publishing needs an npm token, a version bump from `0.1.0`, and
  happens outside this milestone).
- A full production migration runner with module-owned relational schemas
  (the `StateStore` records migration versions v1–v5 in `naba_migrations` —
  the foundation, not per-package migrations).
- Live provider operations: all 14 adapters have live-capable factories and
  five payment providers verify webhook signatures locally, but merchant
  certification, provider webhook approval, 3DS and payment token decryption
  stay external.
- Microservice orchestration and Kubernetes deployment as a product preset
  (a Helm chart, a slim digest-pinned image and an SBOM exist; scale-out
  behaviour is not certified beyond the fail-closed writer lease).
- Full code-generation agents or autonomous repository modification
  (`naba ai generate` proposes and scaffolds with approval only).
- Implementing all 61 domains.
- A hosted marketplace with trust levels and package signing.
- IdP provisioning, user lifecycle and session management (OIDC *verification*
  is in; identity administration is not).
- Filing taxes with authorities (`evaluateEconomicNexus` and
  `renderTaxFilingCsv` prepare data; they do not submit anything).

These are roadmap items, not hidden omissions. The value of v0.4 is closing
the remaining code gaps: conversational request → deterministic plan →
generated project → country-aware order flow that survives a restart, accepts
signed provider webhooks, keeps a tamper-evident audit chain with retention,
and ships digest-pinned with an SBOM — verified by unit, acceptance and
three-browser E2E tests — while staying honest about what is external.

## 12. Roadmap after v0.4

1. **Publish the release (external).** npm token, version bump from `0.1.0`,
   run the gated `release.yml`. Everything packable-side is ready.
2. **Architecture: relational scale-out (v0.5+).** Sharded/relational
   inventory with row-level locking for multi-replica stock, database-level
   tenant isolation (RLS), module-owned schemas and a per-package migration
   runner — without changing module contracts.
3. **Identity and certification (external + v0.5).** IdP provisioning and
   user lifecycle around the OIDC verifier; merchant certification, webhook
   approval, 3DS and token decryption for the live providers; Google Pay
   gateway coverage beyond the Stripe default.
4. **Security hardening (v0.5).** Automated vulnerability gating on the SBOM,
   signed image attestation, audit export/retention policy tooling, dependency
   scanning, PCI scope review.
5. **AI execution (v0.5+).** Sandboxed code generation, test generation, review
   agents and optimization proposals — still requiring explicit approval;
   autonomous modification of existing files stays out of scope until it can be
   proven safe.
6. **More domains (v0.5+).** Logistics, billing and the remaining 52
   catalogued domains, one deep capability at a time.
7. **Registry and ecosystem (v1.0).** Hosted package registry, trust levels,
   signing, compatibility matrices, SDK and community publishing (requires the
   npm release first).
8. **Scale-out (v1.0).** Extract bottleneck domains, Redis/NATS adapters,
   read models, OpenTelemetry, load testing and Kubernetes deployment preset.
