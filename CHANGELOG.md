# Changelog

## Unreleased — NABA rebrand

- Public distribution: all `@nabasolution/*` manifests now carry license, repository,
  homepage, bug tracker, keywords and `publishConfig.access: public`; the CLI
  ships its `templates/` so `npx @nabasolution/cli` works outside the checkout, and the
  npm bin entry now resolves through its symlink (previously `npx naba` exited
  silently). Generated projects pin the CLI version instead of a hardcoded
  range. Added `pnpm release:pack`, `scripts/bump-version.mjs`,
  `docs/RELEASING.md` and a provenance-enabled release workflow.
- **npm release `0.1.1` (2026-12-03):** all 39 `@nabasolution/*` packages are
  published, including the new CRM, procurement, HRM, payroll and manufacturing
  domains. `npx @nabasolution/cli` installs the CLI and its templates without a
  checkout.
- **npm scope is `@nabasolution/*`.** The `naba` org was unavailable on npm, so
  every package, import, registry entry, template and example moved to the
  `@nabasolution` scope. The CLI binary is still `naba`.
- Fresh checkouts work: embedded PGlite now creates a missing nested data
  directory (`.naba/data`) instead of failing with `STORE_UNAVAILABLE`.
- Renamed the framework from NEXUS to NABA (Naba Solution): all 34 publishable
  packages are now `@nabasolution/*`, including every import,
  `packages/core/src/catalog.ts`, `registry/catalog.json`, the
  `naba.package.json` manifests, the lockfile, example projects, CI/release
  workflows and docs. The private root package is `naba-framework`; project
  conventions are now `.naba/`, `naba.config.ts`, `naba.package.json` and the
  `naba` CLI bin. Tax-nexus terminology (`evaluateEconomicNexus`,
  `packages/tax/src/nexus.ts`) is intentionally unchanged.

## 0.4.0 — 2026-12-02

Closes the remaining code-level gaps from v0.3. **Still an MVP — not
production-certified.** Workspace `package.json` files remain at `0.1.0` until
an actual publish; this entry records the milestone, not a registry release.

### Added

- **Chained audit trail** (`@naba/database-postgres`, migration v5):
  `naba_audit` rows store `prev_hash`/`hash` (SHA-256 over a canonical entry
  plus the previous hash), appended under a database advisory transaction lock
  (`pg_advisory_xact_lock`) so replicas cannot fork the chain.
  `verifyAuditChain()` returns `{ valid, checked, brokenAt? }`, and a
  `naba_audit_heads` head row makes **tail truncation** detectable alongside
  mid-chain edits.
- **Audit retention**: `createPostgresRuntime({ auditRetentionDays })`
  (default 90, `0` keeps forever) archives rows older than the cutoff to
  `naba_audit_archive` and records the last hash in `naba_audit_anchors`,
  so the live chain stays verifiable and deletions stay auditable;
  `purgeAudit()` runs on demand. Legacy pre-v5 rows are backfilled on
  migration. Entries remain metadata only — no bodies, tokens or PII.
- **Payment webhooks**: optional `PaymentProvider.verifyWebhook({ headers,
  body })` in `@naba/core` (local signature check, no network) and a public
  `POST /api/webhooks/:provider` route in `@naba/payment`. HMAC
  implementations for Stripe (`stripe-signature` with timestamp tolerance,
  `STRIPE_WEBHOOK_TOLERANCE_SECONDS` default 300 s), bKash, SSLCommerz (IPN
  hash), Nagad and PayPal; Google Pay delegates to its gateway. Missing secret
  → `PROVIDER_CONFIG_ERROR`; invalid signature → 401
  `PROVIDER_WEBHOOK_INVALID`; unknown provider/reference are rejected;
  duplicate deliveries are idempotent. `.env.example` gains `*_WEBHOOK_SECRET`
  placeholders.
- **Webhook-driven order flow**: commerce subscribes to `payment.succeeded`
  (confirms the order, commits stock and posts exactly one journal — a later
  manual `/api/payments/:id/verify` does not double-confirm) and
  `payment.failed` (cancels the order and releases stock).
- **Tax nexus + filing**: `evaluateEconomicNexus(sales, { thresholds, asOf })`
  evaluates `calendar-year` or `rolling-12-months` thresholds, and
  `renderTaxFilingCsv({ jurisdiction, periodStart, periodEnd, currency, rows })`
  exports filing CSV with spreadsheet formula-injection escaped. Commerce
  quotes group lines by product `taxCategory` before calculating tax.
  Neither calls a tax authority.
- **OIDC-mode cleanup**: with all three `NABA_OIDC_*` vars set, the
  generated server does not register the HMAC `POST /api/auth/token` route and
  does not require `NABA_AUTH_ISSUER_KEY`; a partial OIDC configuration
  (1–2 of 3 vars) throws at boot instead of silently falling back; JWKS must
  be HTTPS (loopback `http` allowed, or `NABA_ALLOW_INSECURE_OIDC=1`); the
  auth module gains `tokenEndpoint: false`.
- **Cross-browser E2E**: Firefox and WebKit projects join Chromium
  (`pnpm --filter @naba/e2e test:all`), so the five specs run on three
  engines — **15/15 passing locally**; CI runs all three engines with
  artifacts on failure. Root `pnpm test` excludes browser E2E; run
  `pnpm --filter @naba/e2e test:all` for all engines.
- **Supply chain**: Docker base images pinned by digest
  (`node:22-bookworm-slim`, `node:22-alpine`, `alpine:3.24` with `@sha256:…`
  and tag+digest comments), a CycloneDX SBOM job in CI
  (`anchore/sbom-action`, artifact upload) plus `scripts/sbom.mjs` for local
  scans, Helm `image.digest` support (overrides the tag when set), and every
  third-party GitHub Actions `uses:` step pinned by full commit SHA with a
  `# vX.Y.Z` comment.

### Changed

- CI now runs image-build + SBOM and three-engine E2E jobs alongside build,
  unit tests, acceptance, `release:check` and the storefront job.
- Documentation updated for v0.4; risk closure is tracked in
  `docs/V0.4-STATUS.md` (the v0.3 and v0.2 matrices remain).

### Fixed

- OIDC deployments no longer expose the dev HMAC token endpoint next to
  IdP-verified guards — the route is simply not registered in OIDC mode.
- Partial OIDC configuration now fails at boot instead of silently degrading
  to HMAC token issuance.
- Concurrent audit appends from multiple connections can no longer fork the
  chain — they serialize under a database advisory lock.

### Remaining

- 57 of 61 business domains are a product roadmap; the CLI refuses to install
  them (never faked).
- npm publishing is external: 34 packages are packable and the release
  workflow is ready, but an npm token and a version bump are required —
  workspace packages are still `0.1.0`.
- Merchant certification, 3DS and payment-token decryption remain external
  even though webhook signatures are implemented; IdP provisioning and user
  lifecycle remain external even though OIDC verification is code.
- No database-level RLS; stock stays single-writer (fail-closed lease) with no
  horizontal scaling.
- No arbitrary autonomous codegen — `naba ai generate` is proposal + scaffold
  with approval only.
- Google Pay needs a configured gateway (Stripe default); rate limits are
  shared only through the Postgres runtime; audit verification covers live
  rows plus the anchor (archives are addressed by the anchor hash).

## 0.3.0 — 2026-12-02

Engineering-risk milestone on top of v0.2. **Still an MVP — not
production-certified.** Workspace `package.json` files remain at `0.1.0` until
an actual publish; this entry records the milestone, not a registry release.

### Added

- `@naba/auth-oidc`: OIDC/JWT verification with `jose` — `createOidcVerifier`
  (remote JWKS, RS256/ES256 allowlist, issuer/audience/exp enforced, clock
  tolerance, JWKS cache, `fetchImpl` for tests) and `createOidcAuthorize`
  (Bearer parsing, role/permission requirement, 401 vs 403). Claim mapping for
  `roles`/`permissions` (array or space-delimited) and tenant from `tenantId` /
  `tenant_id` / `org_id` or `NABA_OIDC_TENANT_CLAIM`. Tests mint tokens with a
  local key pair and a mock JWKS — no network (11 tests).
- Generated-server OIDC admin guards: when `NABA_OIDC_ISSUER`,
  `NABA_OIDC_AUDIENCE` and `NABA_OIDC_JWKS_URI` are set, admin routes verify
  IdP tokens; otherwise the HMAC path applies. `.env.example` gains the OIDC
  keys, and `@naba/auth` depends on `@naba/auth-oidc` so auth-based plans
  install it.
- `createPostgresRuntime` (`@naba/database-postgres`): StateStore + shared
  rate limiter + audit sink + writer lease in one call — `naba_rate_limits`
  (atomic upsert so replicas share windows), `naba_audit` (DB rows,
  serialized inserts, flush/close, no bodies or secrets) and
  `naba_writer_leases` (acquire on init, heartbeat every ttl/3, release on
  close). Migration entries v2–v4 recorded in `naba_migrations`.
- Writer lease: `singleWriter` defaults to true; a second live writer throws
  `STORE_WRITER_LEASE_HELD` (409) and closes — fail-closed. Explicit opt-out:
  `NABA_ALLOW_MULTI_WRITER=1`. PGlite records the lease too; a real `pg`
  server gets cross-replica protection.
- Runtime injection: `createApp({ rateLimiter?, auditSink? })` with
  `RateLimiter`/`AuditSink` interfaces; generated Postgres apps pass the
  runtime's limiter/sink and close them via `shutdown()`. In-memory/file
  fallbacks are unchanged (a configured sink wins over the file sink).
- Live factories for the remaining 8 adapters — `createNagadLiveProvider`,
  `createPaypalLiveProvider`, `createGooglePayLiveProvider`,
  `createUspsLiveProvider`, `createUpsLiveProvider`, `createFedexLiveProvider`,
  `createBulksmsLiveProvider`, `createResendLiveProvider` — same fetch-only,
  timeout, redaction, stable-error and `providerMode()` rules, with
  mocked-fetch tests. **14/14 adapters are now live-capable.** Google Pay has
  no server-side charge API and delegates to a configured gateway
  `PaymentProvider` (Stripe default).
- `naba ai generate "<request>"`: strict-JSON proposal
  (`{ moduleName, capabilities, summary, routes }`) from the OpenAI-compatible
  planner, validated against the registry with path-safety checks, then the
  deterministic module scaffold. `--dry-run` previews; writes only with
  `--yes`; never edits existing source; offline heuristic fallback when AI is
  not configured.
- Browser E2E: `e2e/` Playwright package (Chromium) with 5 tests — BD full
  flow, US CA tax + shipping re-quote, admin auth (401/403/200) — wired as a
  CI job with artifacts on failure; 5/5 passing locally.
- Tax rules v2 (`@naba/tax`): `ruleVersions` with
  `effectiveFrom`/`effectiveTo`, per-category rates (`digital`, `reduced`,
  `zero`, ...), `effectiveAt` on `TaxInput`, and `requireEffectiveRule` (a
  requested date with no matching version is an error). Commerce product seeds
  accept `taxCategory`, which the quote passes through.
- CI: a `release:check` step and a Browser E2E (Playwright) job alongside
  build, unit tests, acceptance and the storefront job.

### Changed

- Docker API image slimmed from ≈315 MB to ≈155 MB: the runtime stage ships a
  production `pnpm deploy` of `examples/demo-store` (no dev dependencies, no
  workspace sources) on Alpine with a stripped Node binary, non-root uid,
  `NABA_DATA_DIR=/data` and an `/api/health` HEALTHCHECK; image health
  verified.
- Generated servers call `createPostgresRuntime` when `database.postgresql`
  and wire its `store`/`rateLimiter`/`auditSink` into `createApp`.
- Acceptance: the US probe now asserts state tax
  (`state tax applied — US-CA 7.25%`), giving BD 14 / US 15 checks.
- Documentation updated for v0.3; risk closure is tracked in
  `docs/V0.3-STATUS.md` (the v0.2 matrix remains at `docs/V0.2-STATUS.md`).

### Fixed

- The API image no longer ships dev dependencies, workspace sources or the
  storefront inside the runtime artifact — build-only material stays in the
  build stage.
- Two writers against one database can no longer silently interleave snapshot
  writes: the writer lease makes the second writer fail fast with
  `STORE_WRITER_LEASE_HELD` instead of racing (the opt-out is explicit).

### Remaining

- 57 of 61 business domains are catalogued only; the CLI refuses to install
  them (never faked).
- npm publishing is external: `pnpm release:check` (34 packages packable) and
  the release workflow are ready, but no token, version bump or publish has
  happened — workspace packages are still `0.1.0`.
- Merchant certification, webhooks, 3DS and payment-token decryption are
  external; Google Pay additionally needs a configured gateway.
- Full autonomous codegen is not shipped: `naba ai generate` is
  proposal + scaffold with approval and never edits existing files.
- No database-level RLS and no IdP provisioning/user lifecycle (OIDC
  verification code is ready); tenancy remains application-level.
- Snapshot persistence remains single-writer (lease fail-closed) with no
  row-level locking — no horizontal stock scaling; rate limits are shared only
  through the Postgres runtime (the in-memory fallback is per process).
- `naba_audit` rows have no hash chain or retention policy; the HMAC dev
  token endpoint remains (production OIDC deployments should ignore it).

## 0.2.0 — 2026-12-02

Hardening milestone on top of the v0.1 MVP. **Still an MVP — not
production-certified.** Workspace `package.json` files remain at `0.1.0` until
an actual publish; this entry records the milestone, not a registry release.

### Added

- `@naba/persistence`: `StateStore` adapters for memory and file (atomic
  temp-file + rename writes, one JSON file per key).
- `@naba/database-postgres`: PostgreSQL `StateStore` — embedded PGlite by
  default (`NABA_DATA_DIR`, default `.naba/data`), `pg` against a real server
  when `DATABASE_URL` is set; creates `naba_state` plus a `naba_migrations`
  version table (migration foundation).
- `@naba/tax`: country and US-state tax engine with inclusive handling,
  half-up rounding in minor units, 19 US state base rates (unknown region → 0);
  commerce `quote`/checkout accept a region and add `taxRate` and
  `taxJurisdiction` to the quote.
- Runtime hardening: configurable fixed-window rate limiting (429
  `RATE_LIMITED` + `retry-after`), request IDs (`x-request-id`), Prometheus
  `GET /metrics`, opt-in JSONL audit log (`runtime.auditLog` /
  `NABA_AUDIT_LOG`) for state-changing requests, and security headers
  (`nosniff`, `DENY`, `no-referrer`, `permissions-policy`).
- Auth/RBAC: `AuthService.authorize(token, { role | permission })` with
  401-vs-403 semantics, `createAuthGuard`, an optional `authorize` hook on
  `createApp`, issuer-key-gated `POST /api/auth/token` (`x-naba-issuer-key`),
  and optional `NABA_REQUIRE_ADMIN_AUTH=1` protecting accounting,
  order-list/cancel, payment-list, inventory-list and route-table endpoints with
  `accounting.read` / `orders.read` / `orders.cancel` / `payments.read` / `payments.verify` /
  `inventory.read` / `system.read`.
- Tenant context: `x-naba-tenant` is honoured only with an explicit
  `NABA_ALLOW_TENANT_HEADER=1` (trusted-gateway deployments), and a verified
  auth-token `tenantId` claim overrides the header; domain events carry
  `tenantId`.
- Live provider factories (mocked-`fetch` tests, no network):
  `createStripeLiveProvider`, `createBkashLiveProvider`,
  `createSslcommerzLiveProvider`, `createPathaoLiveProvider`,
  `createSteadfastLiveProvider`, `createTwilioLiveProvider`, each with
  `providerMode(): "live" | "sandbox"` and explicit env requirements.
- CLI: `naba generate module`, `naba optimize`, `naba audit`,
  `naba integrations status`; scaffold metadata in generated projects.
- Storefront: Vitest + jsdom suite (~57 tests), US state select with the
  engine's 19 rates, and quote re-fetch when state or shipping provider
  changes.
- Deployment: multi-stage `Dockerfile`, `docker-compose.yml` (api + web with
  healthchecks and a PostgreSQL profile), `deploy/nginx.conf`, Helm chart
  (`deploy/helm/naba`), CI workflow, `scripts/loadtest.mjs`, `pnpm
  release:check` and a manual `release` workflow.
- `examples/demo-store` and `examples/us-store` regenerated with the full v0.2
  wiring: PostgreSQL store, tax engine, RBAC guards, and runtime defaults
  (rate limit 600 req/min, audit log at `.naba/audit.log`, metrics on).

### Changed

- Generated projects default to `--database postgresql` instead of memory and
  wire `store` + `taxEngine` into inventory/payment/accounting/commerce;
  `.env.example` gains `NABA_DATA_DIR`, `DATABASE_URL`, admin-auth
  (`NABA_REQUIRE_ADMIN_AUTH`, `NABA_AUTH_ISSUER_KEY`), tenant-header
  (`NABA_ALLOW_TENANT_HEADER`), runtime (`NABA_RATE_LIMIT_MAX`,
  `NABA_AUDIT_LOG`) and live provider placeholders.
- Business modules accept an optional `store`: `register()` hydrates,
  mutations schedule saves, `stop()` flushes. State now survives restart.
- Module snapshots are tenant-scoped `"version": 2`; existing `version: 1`
  snapshots migrate into the default tenant on load, unknown versions throw
  `STORE_VERSION_UNSUPPORTED`.
- US sales tax is no longer a flat 0: the quote/checkout pass the customer's
  region and the engine applies state rates (BD keeps its single 15% VAT).
- Security posture: token issuance in production requires `NABA_AUTH_SECRET`
  (placeholder/short secrets are rejected) and returns 503 until
  `NABA_AUTH_ISSUER_KEY` is set.
- Documentation now frames v0.2 as an MVP/hardening milestone, with an
  explicit risk-closure matrix (`docs/V0.2-STATUS.md`).

### Fixed

- `POST /api/auth/token` no longer issues tokens unauthenticated in
  production: a matching `x-naba-issuer-key` is required, and privileged
  claims need the issuer key.
- Persisted state cannot be silently reset: corrupt JSON raises
  `STORE_CORRUPT` and unsupported snapshot versions raise
  `STORE_VERSION_UNSUPPORTED` instead of starting empty.
- Storefront quotes now re-fetch when the US state or shipping provider
  changes, so the tax row no longer shows a stale jurisdiction.

### Remaining

- 57 of 61 business domains are catalogued only; the CLI refuses to install
  them (never faked).
- Autonomous AI code generation is not implemented — plan/scaffold with
  explicit approval only.
- Live merchant certification and webhook endpoints are external
  prerequisites; 8 of 14 adapters stay sandbox-only (Nagad, PayPal, Google
  Pay, USPS, UPS, FedEx, BulkSMS, Resend).
- npm publishing is external: the release workflow and `pnpm release:check`
  are ready, but no token, version bump or publish has been performed.
- Persistence is single-writer per process with no row-level locking — not
  safe for horizontal stock scaling; rate limits are per-process; the audit
  log is a JSONL file rather than a database table.
- No SSO/IdP and no database row-level security; admin protection is opt-in
  (`NABA_REQUIRE_ADMIN_AUTH=1`).

## 0.1.0 — 2026-12-02

Initial public MVP of NABA.

### Added

- `@naba/core`: registry, deterministic install-plan resolver, country engine,
  money helpers, event bus, structured logger, stable errors, 61-domain catalog,
  8 country packs, 14 provider records, 8 solution presets.
- `@naba/runtime`: Fetch-based HTTP runtime, router, service container, module
  lifecycle, CORS, body-size limit, `/api/health`, `/api/meta`, `/api/routes`.
- Business modules: `@naba/commerce`, `@naba/inventory`, `@naba/payment`,
  `@naba/accounting`, `@naba/auth`.
- Country packages: BD, US, GB, AE, IN, SG, CA, SA.
- Sandbox adapters: bKash, Nagad, SSLCommerz, Stripe, PayPal, Google Pay,
  Pathao, Steadfast, USPS, UPS, FedEx, BulkSMS, Twilio, Resend.
- `@naba/cli`: conversational `create`, `add`, `remove`, `ask`, `inspect`,
  `doctor`, `business` catalog commands, optional AI planner, deterministic
  offline fallback, plan previews and approval gates.
- React + Vite storefront template with cart, quote, checkout, sandbox payment
  verification, order history, responsive/accessible UI.
- Generated examples for Bangladesh (`examples/demo-store`) and the United
  States (`examples/us-store`).
- Acceptance probe (`scripts/acceptance.mjs`) and package/registry tests.
- Architecture, contracts, and package-standard documentation.

### Known limitations

- State is in memory; database adapters and migrations are not implemented.
- Provider integrations are deterministic sandboxes; no live credentials,
  webhooks, settlement or reconciliation.
- `@naba/*` packages are not published to npm; generate inside the monorepo
  with `workspace:*` dependencies.
- 57 of 61 business domains are catalogued only; the CLI refuses to install them.
- No RBAC enforcement, rate limiting, multi-tenancy, telemetry, or deployment
  automation yet.
