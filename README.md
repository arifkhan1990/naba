# NABA

**AI-native, country-aware, modular full-stack framework.**

Describe the application you want, pick a country, and NABA assembles a
runnable full-stack project with the right business modules and regional
integrations — bKash for Bangladesh, Stripe for the US, Pathao for delivery,
and so on.

> **Status: v0.4 milestone — still an MVP, not production-certified.**
> v0.1 proved the loop (CLI → deterministic plan → generated project →
> country-aware order flow), v0.2 hardened it (durable persistence, tax
> engine, runtime guards, RBAC), v0.3 closed the engineering risks (OIDC SSO,
> shared Postgres runtime, 14 live factories, `ai generate`, Playwright E2E,
> slim image). **v0.4 closes the remaining code gaps:**
> **SHA-256 chained audit** — `naba_audit` rows carry `prev_hash`/`hash`
> (migration v5) written under a database advisory lock, with
> `verifyAuditChain()`, a `naba_audit_heads` row so **tail truncation is
> detected**, 90-day retention that archives to `naba_audit_archive` and
> advances `naba_audit_anchors`, and legacy-row backfill (metadata only,
> no bodies/PII); **payment webhooks** — public `POST /api/webhooks/:provider`
> with HMAC signature verification for Stripe (timestamp tolerance), bKash,
> SSLCommerz, Nagad and PayPal (Google Pay delegates to its gateway), where
> `payment.succeeded` confirms the order and commits stock idempotently and
> `payment.failed` cancels and releases; **economic-nexus tools** —
> `evaluateEconomicNexus` (calendar/rolling windows) and `renderTaxFilingCsv`
> (formula-injection-safe CSV) plus category-grouped quotes; **OIDC-mode
> cleanup** — the HMAC `/api/auth/token` route is not registered in OIDC mode,
> partial OIDC config fails at boot, JWKS must be HTTPS; **cross-browser E2E**
> — Chromium, Firefox and WebKit, 15/15 tests; and a **hardened supply
> chain** — digest-pinned base images, CycloneDX SBOM in CI, SHA-pinned GitHub
> Actions, Helm `image.digest`. What it is **not**: production- or
> merchant-certified, IdP-provisioned, RLS-backed, or horizontally scalable
> for stock. 52 of 61 business domains remain catalogued but planned. Read
> [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for scope and non-goals and
> [docs/V0.4-STATUS.md](docs/V0.4-STATUS.md) for the current
> risk-closure matrix (prior matrices: [V0.3](docs/V0.3-STATUS.md),
> [V0.2](docs/V0.2-STATUS.md)).
>
> **Distribution.** The source tree is public and all 39 `@nabasolution/*`
> packages are published to npm at **v0.1.1**, so `npx @nabasolution/cli` needs
> no checkout. `pnpm release:check` validates the set and
> `pnpm release:pack` builds installable tarballs. See
> [docs/RELEASING.md](docs/RELEASING.md).
>
> **Post-v0.4 worktree additions.** `@nabasolution/crm` and
> `@nabasolution/procurement` are now implemented domains with tenant-scoped
> services, REST routes, events, snapshots, tests and generated-project
> wiring. Nine of 61 business domains are implemented; 52 remain planned. The
> `crm`, `procurement`, `manufacturing`, `hrm` and `erp` presets generate
> runnable projects.

---

## Use it

**From this repository (works now).** Generate inside the checkout so the
`workspace:*` dependencies resolve:

```bash
git clone https://github.com/arifkhan1990/naba.git
cd naba
pnpm install
pnpm build

node packages/cli/dist/src/index.js create examples/my-store \
  --country BD --preset ecommerce --yes --local
pnpm install
pnpm --filter my-store start
```

Open <http://localhost:3000/api/health> and
<http://localhost:3000/api/catalog>.

**From npm.** No clone or build step:

```bash
npx @nabasolution/cli create my-store --country BD --preset ecommerce --yes
cd my-store
npm install
npm run build
npm start
```

The CLI ships its templates, and generated projects pin the CLI version, so the
two paths produce the same project. Release steps are in
[docs/RELEASING.md](docs/RELEASING.md).

---

## Quick start

Requirements: Node.js 22.9+, pnpm 10+.

```bash
pnpm install
pnpm build

# conversational (omit flags) — or non-interactive:
node packages/cli/dist/src/index.js create examples/my-store \
  --country BD --preset ecommerce --yes --local
pnpm install

pnpm --filter my-store build
pnpm --filter my-store test
pnpm --filter my-store start
```

Then:

```bash
curl http://localhost:3000/api/health
curl http://localhost:3000/api/catalog
```

Six generated examples are included: `examples/demo-store` (Bangladesh
e-commerce), `examples/us-store` (United States e-commerce),
`examples/crm-demo` (CRM API), `examples/procurement-demo` (procurement API),
`examples/manufacturing-demo` (manufacturing API) and `examples/hrm-demo`
(HR + payroll API). The storefront examples use the
PostgreSQL store, tax engine, OIDC-capable RBAC guards and the shared Postgres
runtime, and both pass the same acceptance probe. The CRM, procurement and HR
examples are backend-only and use the same generated project path with
`--frontend none`.

### Data, auth, webhooks and providers (v0.4)

- **Data directory.** New projects default to `--database postgresql`: state
  is stored by embedded PGlite under `NABA_DATA_DIR` (default `.naba/data`).
  Set `DATABASE_URL` to use a real PostgreSQL server instead. Orders, stock,
  payments and journals survive a restart (proven by the persistence restart
  tests).
- **Shared runtime + audit chain (PostgreSQL).** Generated apps with
  `database.postgresql` call `createPostgresRuntime`, which returns the
  `StateStore`, a database-backed rate limiter (`naba_rate_limits` — windows
  shared across replicas), an audit sink and a **single-writer lease**
  (`naba_writer_leases`): a second live writer fails fast with 409
  `STORE_WRITER_LEASE_HELD` (fail-closed; opt out with
  `NABA_ALLOW_MULTI_WRITER=1`). The audit sink now writes a **SHA-256 hash
  chain** — each `naba_audit` row stores `prev_hash`/`hash` (migration v5),
  serialized under a database advisory lock so replicas cannot fork it:
  - `verifyAuditChain()` → `{ valid, checked, brokenAt? }`, with a
    `naba_audit_heads` head row so **tail truncation** (newest rows deleted)
    is detected alongside mid-chain edits;
  - **retention** `auditRetentionDays` defaults to 90 (`0` keeps forever):
    older rows are archived to `naba_audit_archive` and the last hash is
    stored in `naba_audit_anchors`, so deletions stay auditable;
  - legacy v3-era rows are backfilled on migration;
  - entries are metadata only (timestamp, request id, method, path, status,
    duration, client key, tenant) — no bodies, tokens or PII.
- **Admin auth (off by default).** `NABA_REQUIRE_ADMIN_AUTH=1` protects
  `/api/accounting*`, order/payment/inventory list+mutate routes and
  `/api/routes` with permission claims (`accounting.read`, `orders.read`,
  `orders.cancel`, `payments.read`, `payments.verify`, `inventory.read`,
  `system.read`). Two verifiers:
  - **OIDC (preferred when configured).** Set `NABA_OIDC_ISSUER`,
    `NABA_OIDC_AUDIENCE` and `NABA_OIDC_JWKS_URI` (plus optional
    `NABA_OIDC_TENANT_CLAIM`) and admin guards verify IdP-issued JWTs with
    `@nabasolution/auth-oidc` (jose, JWKS cache, RS256/ES256 only, issuer/audience/exp
    enforced, roles/permissions/tenant claim mapping). In OIDC mode the HMAC
    `/api/auth/token` route **is not registered at all**, and a *partial* OIDC
    configuration (1–2 of the 3 vars) **fails at boot** instead of silently
    falling back. JWKS must be HTTPS (loopback `http` only, or
    `NABA_ALLOW_INSECURE_OIDC=1`).
  - **HMAC fallback (non-OIDC).** Mint tokens with `POST /api/auth/token` and
    the `x-naba-issuer-key` header, then send `Authorization: Bearer <token>`.
    In production the token endpoint returns 503 until an issuer key is
    configured, and placeholder/short secrets are rejected. It remains a
    dev/local facility.
- **Payment webhooks.** `POST /api/webhooks/:provider` accepts provider
  callbacks, verifies the signature locally (no network) and updates the
  payment: Stripe (`stripe-signature` HMAC with timestamp tolerance,
  `STRIPE_WEBHOOK_TOLERANCE_SECONDS` default 300 s), bKash, SSLCommerz (IPN
  hash), Nagad and PayPal (Google Pay delegates to its gateway). Missing
  secret → `PROVIDER_CONFIG_ERROR`; bad signature → 401
  `PROVIDER_WEBHOOK_INVALID`.
  `payment.succeeded` confirms the order, commits stock and posts one journal
  (idempotent — a later manual verify does not double-confirm);
  `payment.failed` cancels the order and releases stock. The route is exempt
  from admin auth *because* it is signature-verified; secrets live in
  `*_WEBHOOK_SECRET` env vars (placeholders in `.env.example`).
- **Tax tools.** Beyond the v0.2/v0.3 engine: `evaluateEconomicNexus` decides
  threshold crossing over `calendar-year` or `rolling-12-months` windows, and
  `renderTaxFilingCsv` exports filing rows with spreadsheet formula-injection
  escaped. Commerce quotes group lines by product `taxCategory` before
  calculating tax. Neither calls a tax authority.
- **Live providers (14/14 code-ready).** Every adapter has a live-capable
  factory; generated servers still import sandbox adapters and never go live
  silently — switch the import when credentials exist and check
  `naba integrations status`. Google Pay has no server-side charge API: its
  factory delegates to a configured gateway `PaymentProvider` (Stripe by
  default). Merchant certification, webhooks *approval*, 3DS and token
  decryption remain external.
- **Tenant context.** `x-naba-tenant` is honoured only when
  `NABA_ALLOW_TENANT_HEADER=1` and must be set by a trusted gateway; a
  verified auth-token `tenantId` claim overrides it. It is context, not
  authentication.

React storefront:

```bash
cd templates/apps/web        # or <generated-project>/apps/web
npm install
npm test                     # Vitest suite (~57 tests)
npm run build
npm run dev
```

The Vite dev server proxies `/api` to `http://localhost:3000`.

### Try the US instead

```bash
node packages/cli/dist/src/index.js create examples/us-store-copy \
  --country US --preset ecommerce --yes --local
```

The plan contains Stripe/PayPal/Google Pay and USPS/UPS/FedEx — no bKash or
Pathao. Country packs are selected by the resolver, not hardcoded per project.
US checkouts get a state select; the quote re-fetches when the state or
shipping provider changes.

---

## CLI

```text
naba create [dir]       Create a project (interactive or flag-driven)
naba add <packages...>  Add installed capabilities to an existing project
naba remove <packages>  Remove capabilities and regenerate wiring
naba ask "<request>"    Natural-language change planning with approval
naba ai generate "<request>"  AI module proposal → validated deterministic scaffold
naba generate module <n>  Scaffold a module inside a generated project
naba optimize           Read-only performance/footprint report
naba audit              Read-only security posture report
naba integrations status  Live vs sandbox provider mode from env keys
naba inspect            Inspect project config, providers and packages
naba doctor             Environment and project health checks
naba business list      Browse the 61-domain business catalog
naba business search    Search domains and capabilities
naba business inspect   Deep-dive a domain
naba business graph     Dependency tree for a package
naba business validate  Validate registry/install consistency
naba ai status          Show whether the optional AI planner is configured
```

`naba ask` works fully offline with a deterministic keyword planner. If
`NABA_AI_API_KEY` and `NABA_AI_BASE_URL` are set, it can use any
OpenAI-compatible chat-completions endpoint to parse intent, but the result is
always validated by the deterministic resolver before anything changes.
`naba ai generate "<request>"` asks the same adapter for a strict-JSON
proposal (`moduleName`, `capabilities`, `summary`, `routes`), validates it
against the registry, refuses existing files, then reuses the deterministic
module scaffold: `--dry-run` previews, **writes require `--yes`**, offline
heuristics fill in when AI is unavailable, and `src/server.ts` is never edited
(wiring instructions are printed). `generate module` / `optimize` / `audit`
are plan-and-scaffold with approval — there is no autonomous AI codegen that
rewrites existing files.

---

## What is inside

| Package | Purpose |
| --- | --- |
| `@nabasolution/core` | Registry, resolver, country engine, money, events, errors, tenancy |
| `@nabasolution/runtime` | HTTP, router, services, event bus, module lifecycle, rate limit, metrics, audit, security headers; injectable `rateLimiter`/`auditSink` |
| `@nabasolution/cli` | Conversational setup, planning, generation, audit/optimize reports, AI module proposals |
| `@nabasolution/persistence` | `StateStore` adapters: memory and file |
| `@nabasolution/database-postgres` | PostgreSQL `StateStore` + runtime: PGlite default / `pg` via `DATABASE_URL`, shared rate limiter, SHA-256 chained audit with retention + verification, single-writer lease |
| `@nabasolution/tax` | Country/US-state tax engine (rules v2), economic-nexus evaluation, formula-injection-safe filing CSV |
| `@nabasolution/commerce` | Catalog, cart, checkout, orders, cancellation, region/category-aware tax quote, webhook-driven confirmation |
| `@nabasolution/inventory` | Atomic reservations, commits, releases, restocking (tenant-scoped) |
| `@nabasolution/payment` | Payment orchestration, verification, refunds, signature-verified webhooks (tenant-scoped) |
| `@nabasolution/accounting` | Double-entry journals and trial balance (tenant-scoped) |
| `@nabasolution/crm` | Accounts, contacts, lead conversion, opportunities, pipeline analytics and activities (tenant-scoped) |
| `@nabasolution/procurement` | Suppliers, requisitions, RFQs, quotes, purchase orders, receiving, invoice matching and scorecards (tenant-scoped) |
| `@nabasolution/hrm` | Departments, positions, employees, contracts, attendance, shifts, leave and lifecycle (tenant-scoped) |
| `@nabasolution/payroll` | Salary structures, payroll runs, payslips, deductions and flat-rate tax (tenant-scoped) |
| `@nabasolution/manufacturing` | Work centers, BOMs, routings, work orders, production reporting and quality inspections (tenant-scoped) |
| `@nabasolution/auth` | HMAC-signed tokens, `authorize` RBAC helper |
| `@nabasolution/auth-oidc` | OIDC/JWT verification (jose, JWKS, RS256/ES256) for admin guards |
| `@nabasolution/country-*` | BD, US, GB, AE, IN, SG, CA, SA country data |
| `@nabasolution/payment-*` | bKash, Nagad, SSLCommerz, Stripe, PayPal, Google Pay (sandbox default; 6 live-capable factories, Google Pay via gateway) |
| `@nabasolution/shipping-*` | Pathao, Steadfast, USPS, UPS, FedEx (sandbox default; 5 live-capable factories) |
| `@nabasolution/sms-*`, `@nabasolution/email-*` | BulkSMS, Twilio, Resend (sandbox default; 3 live-capable factories) |

Generated project:

```
my-store/
  naba.config.ts        declarative project config
  .naba/project.json    canonical plan, providers, metadata
  .naba/data/           PGlite data directory (default NABA_DATA_DIR)
  src/server.ts          module + provider + store/tax wiring
  src/seed.ts            products and stock
  test/app.test.ts       in-process HTTP smoke test
  apps/web/              React + Vite storefront
  README.md
```

---

## Verify

```bash
pnpm verify                       # build + workspace unit tests + both acceptance probes
pnpm release:check                # pack-readiness (39 packages) — does not publish
pnpm release:pack                 # installable tarballs in release/packages
pnpm --filter demo-store build
pnpm --filter demo-store test

cd templates/apps/web && npm test && npm run build   # storefront suite (~57 tests)
pnpm --filter @nabasolution/e2e test:all # Chromium + Firefox + WebKit (15 tests)
pnpm --filter @nabasolution/e2e report   # HTML report after a run

docker build -t naba-api .       # digest-pinned bases, ~154.8 MB, healthcheck
node scripts/sbom.mjs             # CycloneDX SBOM for the image (needs syft or `docker sbom`)
NABA_AUTH_SECRET="$(openssl rand -hex 32)" docker compose config   # validate compose (when Docker is installed)
helm lint deploy/helm/naba \
  --set auth.secret="$(openssl rand -hex 32)"        # chart needs a secret (when Helm is installed)
```

The end-to-end acceptance probe proves: quote with 15% VAT → checkout →
sandbox payment verify → inventory commit → order confirmed → balanced trial
balance — 14 checks for BD and 15 for US (including `US-CA` 7.25% state tax),
against a temporary data directory. The workspace test count changes as code
lands: the last full run reported **353 tests — 351 passed, 0 failed and 2
optional PostgreSQL-server skips** (the skips need `DATABASE_URL`). Unit tests
exclude browser E2E; run `pnpm --filter @nabasolution/e2e test:all` for the same five
tests across Chromium, Firefox and WebKit (15/15). Rerun for the current
numbers.

---

## Design docs

- [docs/CONTRACTS.md](docs/CONTRACTS.md) — public interfaces and acceptance criteria (v0.1 baseline + v0.2–v0.4 additions)
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — system design, roadmap, risks
- [docs/RELEASING.md](docs/RELEASING.md) — npm release, provenance and tarball bundle
- [docs/NPM-PUBLISH-BATCHES.md](docs/NPM-PUBLISH-BATCHES.md) — 25 + 14 staged publish plan
- [docs/V0.4-STATUS.md](docs/V0.4-STATUS.md) — current risk-closure matrix and verification commands
- [docs/REQUIREMENTS-TRACEABILITY.md](docs/REQUIREMENTS-TRACEABILITY.md) — requirements-to-implementation matrix (done / partial / missing)
- [docs/V0.3-STATUS.md](docs/V0.3-STATUS.md), [docs/V0.2-STATUS.md](docs/V0.2-STATUS.md) — prior milestone matrices
- [e2e/README.md](e2e/README.md) — Playwright browser E2E setup and limits
- [registry/catalog.json](registry/catalog.json) — machine-readable package and domain registry

## Security notes

- Provider adapters are **sandbox by default**; no real money moves and no card
  data is stored. All 14 adapters have live-capable factories that activate
  only when you switch the import and provide credentials; Google Pay
  delegates to a gateway provider (Stripe by default) because it has no
  server-side charge API. Webhook callbacks are verified by local HMAC
  signature (`*_WEBHOOK_SECRET`); a bad signature is 401 and never touches
  state.
- The audit trail is a SHA-256 hash chain in `naba_audit` (migration v5),
  appended under a database advisory lock, verifiable with `verifyAuditChain()`
  (head row `naba_audit_heads` catches tail truncation) and retention-managed
  (default 90 days) via archive + anchor rows. Entries are metadata only — no
  request bodies, tokens or PII.
- OIDC admin guards verify IdP tokens (RS256/ES256, HTTPS JWKS,
  issuer/audience/exp). In OIDC mode the HMAC token endpoint is not registered
  and partial configuration fails at boot. Without OIDC the HMAC path applies;
  production still requires a strong `NABA_AUTH_SECRET` (placeholders
  rejected) and returns 503 from the token endpoint until an issuer key is set.
- The `x-naba-tenant` header is request context, not authentication. It is
  honoured only with `NABA_ALLOW_TENANT_HEADER=1`; a trusted gateway or real
  identity layer must set tenant and user identity.
- Supply chain: Docker base images are pinned by digest, CI publishes a
  CycloneDX SBOM artifact for the API image, and Helm supports
  `image.digest`. Never commit real credentials — use `.env` and a secrets
  manager in production.

## Limitations and risks (v0.4)

v0.4 closes the remaining **code-level** gaps; it is **not a
production-certified release**:

- **52 of 61 business domains are a product roadmap.** They stay catalogued
  and unplanned-installable; nothing is faked.
- **Releases are maintainer-gated.** All 39 `@nabasolution/*` packages are
  published at `0.1.1`; future releases need an npm token (or trusted
  publishing) and `node scripts/bump-version.mjs`.
- **Merchant certification, 3DS and payment-token decryption are external.**
  Webhook signature verification is implemented for five providers (Google Pay
  via gateway), but real provider accounts and approval are not ours.
- **IdP provisioning and user lifecycle are external.** OIDC *verification*
  is code; identity administration belongs to the IdP.
- **No database-level RLS, and stock stays single-writer.** The writer lease
  is fail-closed, but there is no row-level locking — horizontal stock
  scaling is a separate architecture milestone.
- **No arbitrary autonomous codegen.** `naba ai generate` is proposal +
  scaffold with approval; it never rewrites existing files.
- **Google Pay needs a configured gateway** (Stripe default) — it has no
  server-side charge API of its own.
- **Rate limiting is shared only through the Postgres runtime**; the
  in-memory fallback remains per process.
- **Audit chain scope:** verification covers live rows plus the anchor;
  archived rows are addressed by the anchor hash rather than re-chained.

## License

MIT
