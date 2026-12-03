# NABA Requirements Traceability Matrix

**Source:** `requierments.md` (9,012-line design transcript)
**Repository state:** v0.4 MVP, commit `d7983a2`
**Audit date:** 2026-12-02
**Method:** static audit of `packages/`, `registry/`, `templates/`, `deploy/`,
`docs/`, plus a local verification run.

> This is not a 100% implementation of the requirements. It is a traceability
> map showing what exists, what is partial, and what is still missing. The
> repository itself documents the same scope in `README.md`,
> `docs/ARCHITECTURE.md` and `docs/V0.4-STATUS.md`.

## Verification run

| Command | Result |
| --- | --- |
| `pnpm test` | 430 tests, 428 passed, **0 failed**, 2 optional PostgreSQL-server skips |
| `pnpm acceptance` | BD 14/14 checks, US 15/15 checks |
| `pnpm typecheck` | exit 0 (all packages and both examples) |
| Browser E2E | 15/15 (Chromium + Firefox + WebKit) per `docs/V0.4-STATUS.md` |

The test count is not a completeness score. It proves the implemented slice is
healthy; it does not prove the missing requirements exist.

## Status legend

| Status | Meaning |
| --- | --- |
| ✅ Done | Implemented in code and covered by tests |
| 🟡 Partial | Real implementation exists, but with explicit limits |
| ❌ Missing | No implementation |
| 📋 Planned | Catalogued only; not installable |
| ⚪ External | Code is ready, completion needs credentials/certification/publishing |

## Scorecard

Percentages are judgement estimates for requirement coverage, not measured
code coverage.

| Area | Coverage | Summary |
| --- | ---: | --- |
| Core, runtime, CLI, resolver | ~70% | Working kernel loop, deterministic resolver, HTTP runtime, CLI |
| Country engine | ~55% | 8 data packs, provider defaults, tax/phone/postal validation |
| Integrations | ~45% | 14 sandbox-default adapters; live factories; webhook verification |
| Business domains | ~13% | 9 of 61 domains; CRM, procurement, manufacturing, HRM and payroll added as deep slices |
| Deep business capabilities | ~23% | Commerce/inventory/accounting/CRM/procurement/manufacturing/HRM/payroll slices |
| AI layer | ~25% | Optional single-model planner + scaffold; no agent system |
| Frontend | ~20% | React storefront template only |
| Database / data layer | ~35% | PGlite/Postgres `StateStore`; no ORM or per-module schemas |
| Security | ~50% | OIDC/HMAC, RBAC, rate limit, audit chain; no RLS/MFA/CSRF |
| Performance / scale | ~15% | Metrics, rate limit, load-test script; no cache/queue/profiler |
| Registry / ecosystem | ~8% | Local `registry/catalog.json`; no hosted registry or signing |
| Deployment / ops | ~50% | Docker, Helm, CI, SBOM; no `naba deploy` or cloud presets |
| Testing / QA | ~65% | Strong unit/acceptance/E2E; no compatibility or security suites |
| Documentation | ~80% | Architecture, contracts, status, package standard, examples |
| **Overall (requirements surface)** | **~30–35%** | Long-term scope is much larger than the current MVP |

**Row counts:** 203 tracked requirements — **62 done, 74 partial, 66 missing,
1 external**. These counts are not effort-weighted: many "done" rows are small
CLI/runtime behaviors, while a single "missing" row (for example, 61 business
domains or the AI agent system) can represent months of work. The percentage
scorecard above reflects relative scope, not row count.

---

## A. Vision and framework architecture

| ID | Requirement | Status | Evidence | Gap |
| --- | --- | --- | --- | --- |
| A01 | Universal full-stack framework | 🟡 | `packages/core`, `packages/runtime`, `packages/cli` | Frontend/backend/runtime breadth is far below "universal" |
| A02 | AI-native framework | 🟡 | `packages/cli/src/ai.ts` | AI is an optional planner, not a first-class engine |
| A03 | Hybrid build approach | ✅ | TypeScript on Node; no rewrite of foundational infra | Rust/native layer not started |
| A04 | Country-aware | 🟡 | `packages/countries/*`, `packages/core/src/countries.ts` | Data-level packs, not full regional business rules |
| A05 | Everything modular | ✅ | 39 packages, `registry/catalog.json`, resolver | Some packages are coarse; presets can be placeholders |
| A06 | Production-ready generated app | 🟡 | Generated app boots, persists, passes acceptance | Not production- or merchant-certified |
| A07 | Build once, configure anywhere | 🟡 | Country + preset + provider selection | Limited to 8 countries and 4 domains |
| A08 | Performance by architecture | 🟡 | Small runtime, metrics, rate limit | No lazy loading, cache, queue or profiling |
| A09 | Security as a foundation | 🟡 | Auth, OIDC, RBAC, audit, headers, rate limit | No RLS, MFA, CSRF, secrets manager |
| A10 | 61-domain business ecosystem | 🟡 | All 61 catalogued in `registry/catalog.json` | 52 have no implementation |

## B. Country-based package system

| ID | Requirement | Status | Evidence | Gap |
| --- | --- | --- | --- | --- |
| B01 | CLI asks target country | ✅ | `packages/cli/src/commands/create.ts` | — |
| B02 | CLI asks application type | 🟡 | Preset selection (`ecommerce`, `crm`, ...) | Free-form project type is keyword/preset based |
| B03 | Payment provider selection | ✅ | `create.ts`, country defaults | — |
| B04 | Shipping provider selection | ✅ | `create.ts`, country defaults | — |
| B05 | SMS provider selection | 🟡 | `--sms` flag and country defaults | Not part of the interactive prompt |
| B06 | Frontend selection | 🟡 | Prompt lists React/Vue/Svelte | Only React is generated; Vue/Svelte have no adapter |
| B07 | Database selection | 🟡 | Prompt lists PostgreSQL/MySQL/SQLite/memory | Only PostgreSQL works; others fall back to memory |
| B08 | Architecture selection | 🟡 | `--architecture` recorded in config | Microservices/serverless/hybrid are not generated |
| B09 | Bangladesh pack | 🟡 | `packages/countries/country-bd` | Currency/locale/phone/postal/VAT/providers only; no invoice/compliance |
| B10 | USA pack | 🟡 | `packages/countries/country-us` + `@nabasolution/tax` | State tax for 19 states; no full sales-tax nexus/compliance |
| B11 | UK, UAE, Saudi, India, Singapore, Canada | 🟡 | 6 additional country packages | Data-only packs |
| B12 | Country pack = business rules + localization + logistics + communication + compliance | ❌ | Packs are `CountryDefinition` data objects | No invoice templates, compliance rules or localized business workflows |
| B13 | Install individual modules without the full country pack | ✅ | `naba add @nabasolution/<package>` | — |
| B14 | Country never inferred from IP | ✅ | Explicit config/CLI decision; documented | — |
| B15 | Multi-country application | 🟡 | `country.primary` + `country.supported` in config | Per-request country resolution is limited; no multi-jurisdiction tax engine |
| B16 | Versioned regional rules | 🟡 | Package versions | No effective-dated rule versions or migration policy |

## C. Package ecosystem

| ID | Requirement | Status | Evidence | Gap |
| --- | --- | --- | --- | --- |
| C01 | Core packages (core, runtime, cli, config, container, events, logger, errors, validation, security, plugin system, module resolver) | 🟡 | `packages/core`, `packages/runtime`, `packages/cli` | No separate container, validation, plugin-system or module-resolver packages |
| C02 | Frontend packages (core, React/Vue/Svelte, UI, router, state, query, SSR, i18n) | ❌ | `templates/apps/web` only | No frontend packages or adapters |
| C03 | Backend packages (HTTP, API, REST, GraphQL, RPC, WebSocket, auth, DB, cache, queue, storage, search, notifications) | 🟡 | Runtime HTTP/router, auth, database-postgres | GraphQL, RPC, WebSocket, cache, queue, scheduler, storage, search, notifications absent |
| C04 | Business modules as optional packages | 🟡 | commerce, inventory, payment, accounting, crm, procurement, manufacturing, hrm, payroll | Only 9 domains |
| C05 | Country packages | ✅ | 8 packages under `packages/countries/` | Data depth, not package count |
| C06 | Integration packages | 🟡 | 14 payment/shipping/SMS/email adapters | Sandbox default; more providers (WhatsApp, etc.) absent |
| C07 | AI and developer-tool packages | 🟡 | CLI `ai` command, `optimize`, `audit` reports | No `ai-engine`, planner/generator/reviewer, testing, profiler, deployment or monitoring packages |
| C08 | Standard package manifest | 🟡 | 32 `naba.package.json` files | 7 packages lack one: auth, accounting, commerce, inventory, payment, runtime, cli |
| C09 | `@nabasolution/*` namespace | ✅ | All workspace packages | — |
| C10 | Independent versioning | 🟡 | Single-version releases; 39 packages published at 0.1.1 | No per-package version history; every release bumps all packages together |
| C11 | Boundaries justified by lifecycle/data ownership/reuse | ✅ | `docs/PACKAGE-STANDARD.md` | Domain-level packages are coarse; few capability packages exist |
| C12 | Lockfile | ❌ | No `naba.lock`; pnpm lock only | No NABA-specific lock/integrity model |
| C13 | Deterministic dependency resolver | ✅ | `packages/core/src/resolver.ts` | — |
| C14 | Dependency graph and cycle detection | ✅ | `resolver.ts`, `topologicalOrder` | — |
| C15 | Security/license compatibility validation | ❌ | Resolver checks availability/country only | No license, vulnerability or provenance checks |
| C16 | Installation plan with approval | ✅ | `naba ask`, `naba add`, `--yes`, dry-run | — |
| C17 | Add/remove modules | ✅ | `packages/cli/src/commands/addremove.ts` | `naba update` is missing |

## D. Ten engines

| ID | Engine | Status | Evidence | Gap |
| --- | --- | --- | --- | --- |
| D01 | Core | ✅ | `@nabasolution/core` | — |
| D02 | Frontend | 🟡 | React + Vite template, ~57 tests | No Vue/Svelte, SSR, hydration, i18n, router package |
| D03 | Backend | ✅ | `@nabasolution/runtime` HTTP/router/services | No GraphQL/RPC/WebSocket/controllers layer |
| D04 | Database | 🟡 | `@nabasolution/database-postgres`, `@nabasolution/persistence` | No ORM, per-module schemas, query optimizer or MySQL/SQLite |
| D05 | Country | 🟡 | 8 country packs | Data-only; no compliance/invoice engine |
| D06 | Integration | 🟡 | 14 adapters | Sandbox default; certification external |
| D07 | Security | 🟡 | auth, auth-oidc, audit, rate limit, headers | No RLS/MFA/CSRF/secrets manager |
| D08 | Performance | 🟡 | metrics, rate limit, `naba optimize`, load-test script | No cache/queue/profiler/automatic optimization |
| D09 | AI | 🟡 | `packages/cli/src/ai.ts` | No multi-agent engine or context index |
| D10 | Deployment | 🟡 | `Dockerfile`, `deploy/helm/naba`, GitHub Actions | No `naba deploy` command or cloud presets |
| D11 | Module registry | 🟡 | `registry/catalog.json`, CLI business commands | No hosted registry/API |
| D12 | Automatic testing | 🟡 | Unit, integration, acceptance, Playwright E2E | No generated per-module test suite or contract matrix |
| D13 | Monitoring | 🟡 | `/metrics` Prometheus text, structured logs | No OpenTelemetry, tracing or alerting |
| D14 | Logging | ✅ | `@nabasolution/core` logger, runtime request logs | — |
| D15 | Documentation | ✅ | `README.md`, `docs/*`, examples | Some docs describe roadmap as if it were current scope |

## E. AI engine and AI CLI

| ID | Requirement | Status | Evidence | Gap |
| --- | --- | --- | --- | --- |
| E01 | Conversational `naba create` | ✅ | `commands/create.ts` interactive prompts | Prompt set is narrower than the design conversation |
| E02 | Requirement analysis | 🟡 | Keyword heuristics + optional OpenAI-compatible intent call | No structured requirement extraction/ambiguity handling |
| E03 | Architecture planner | 🟡 | Preset + `--architecture` flag | No AI architecture recommendation beyond a stored string |
| E04 | Module/package resolver | ✅ | Deterministic resolver | — |
| E05 | Code generation | 🟡 | `naba ai generate` module scaffold | No full application/feature code generation |
| E06 | Code reviewer agent | ❌ | — | No review agent |
| E07 | Optimization advisor | 🟡 | `naba optimize` read-only report | No profiling data or automated fixes |
| E08 | Multi-stage agent system (requirement, planner, architect, package, generator, DB, testing, review, security, optimization) | ❌ | Single AI adapter/planner | No agent orchestration |
| E09 | Project context index (`.naba/context`, `ai/rules`, `policies`, `plans`) | ❌ | Only `.naba/project.json` | No context index or retrieval |
| E10 | Modify existing project without unnecessary rewrites | 🟡 | `naba ask` plan + `--yes`; regenerates config/server wiring | Existing source can be regenerated; no semantic diff/merge |
| E11 | Approval and validation before install/migration/code change | ✅ | Plan preview, `--yes`, dry-run, deterministic validation | No sandboxed execution |
| E12 | Sandbox execution + automated tests | ❌ | — | No sandbox runner |
| E13 | AI action audit log | 🟡 | Runtime audit log; plan output | No AI-specific decision/audit record |
| E14 | Provider-independent AI adapter | 🟡 | OpenAI-compatible base URL | Not provider-agnostic (no Anthropic/Gemini/local adapters) |
| E15 | AI business module discovery | 🟡 | Keyword mapping to domains/packages | No domain map, conflict detection or dependency planning |
| E16 | No arbitrary autonomous codegen | ✅ | Documented limit; scaffold never rewrites `src/server.ts` | — |
| E17 | Strict-JSON AI proposal validation | ✅ | `naba ai generate`, registry validation | — |

## F. CLI

| ID | Command / feature | Status | Evidence | Gap |
| --- | --- | --- | --- | --- |
| F01 | `naba create` | ✅ | `commands/create.ts` | — |
| F02 | `naba dev` | ❌ | Not registered | Generated project uses `pnpm start`/`npm run dev` |
| F03 | `naba build` | ❌ | Not registered | Build is per workspace/project |
| F04 | `naba test` | ❌ | Not registered | Tests run via pnpm |
| F05 | `naba add` / `naba remove` / `naba update` | 🟡 | add/remove implemented | `update` missing |
| F06 | `naba ask` | ✅ | Natural-language plan + approval | Deterministic keyword planner; optional LLM |
| F07 | `naba inspect` | ✅ | Project/config/package inspection | — |
| F08 | `naba optimize` | ✅ | Read-only report | No automated optimization |
| F09 | `naba audit` | ✅ | Read-only security posture report | No vulnerability scan |
| F10 | `naba deploy` | ❌ | Not registered | Docker/Helm assets only |
| F11 | `naba business list/search/inspect/graph/validate` | ✅ | `commands/business.ts` | Catalog is local; 52 domains are planned |
| F12 | `naba integrations status` | ✅ | `commands/integrations.ts` | — |
| F13 | `naba doctor` | ✅ | Environment/project checks | — |
| F14 | Command autocomplete | ❌ | — | No shell completion |
| F15 | Interactive prompts | ✅ | Prompter with select/multi-select | No SMS/architecture prompts |
| F16 | Flags, non-interactive, JSON output | ✅ | `--country`, `--preset`, `--yes`, `--json` | — |

## G. Universal runtime

| ID | Requirement | Status | Evidence | Gap |
| --- | --- | --- | --- | --- |
| G01 | Kernel and application lifecycle | 🟡 | `packages/runtime/src/app.ts` | No separate `@nabasolution/kernel` |
| G02 | Dependency injection / container | 🟡 | `packages/runtime/src/services.ts` | Lightweight service registry, not a full DI container |
| G03 | Module registry and lifecycle | ✅ | module `register()` contract | — |
| G04 | Event dispatcher | ✅ | `packages/core/src/events.ts` | In-process only; no durable outbox |
| G05 | HTTP server and router | ✅ | `runtime/src/router.ts`, `app.ts` | — |
| G06 | Security headers/CORS | ✅ | `runtime/src/security.ts` | No CSRF |
| G07 | Request context and tenant | ✅ | `core/src/tenancy.ts`, runtime context | Application-level only |
| G08 | Stable error handling | ✅ | `core/src/errors.ts` | — |
| G09 | Graceful shutdown | ✅ | `app.close()` | — |
| G10 | Lazy module loading | ❌ | All modules register at startup | No lazy boundaries |
| G11 | Realtime/WebSocket | ❌ | — | — |
| G12 | RPC/GraphQL | ❌ | — | — |
| G13 | Object storage | ❌ | — | — |
| G14 | Cache | ❌ | — | — |
| G15 | Queue/background jobs | ❌ | — | — |
| G16 | Scheduler | ❌ | — | — |
| G17 | Search | ❌ | — | — |
| G18 | Notification service | ❌ | SMS/email adapters only | No notification/template/delivery package |

## H. Configuration and data architecture

| ID | Requirement | Status | Evidence | Gap |
| --- | --- | --- | --- | --- |
| H01 | Declarative `naba.config.ts` | ✅ | `packages/cli/src/render.ts`, generated config | — |
| H02 | Secrets outside config | ✅ | Env vars in `.env.example` | No secrets manager |
| H03 | PostgreSQL support | ✅ | `@nabasolution/database-postgres` | — |
| H04 | Embedded PGlite default | ✅ | PGlite data dir under `.naba/data` | — |
| H05 | MySQL/SQLite adapters | ❌ | CLI lists them; resolver warns and falls back to memory | No adapters |
| H06 | Type-safe queries/ORM | 🟡 | TypeScript interfaces and `StateStore` | No SQL ORM or query builder |
| H07 | Migrations | 🟡 | Global `naba_migrations` v1–v5 | No per-package migration ownership |
| H08 | Module-owned database schemas | ❌ | Single `naba_state` key/value snapshots | No `commerce.*`, `inventory.*` schemas |
| H09 | Transactions | 🟡 | `database-postgres` transaction helper; audit advisory lock | Business-module cross-writes are not one transaction |
| H10 | Connection pooling | 🟡 | `pg` Pool in `database-postgres` | — |
| H11 | Query profiling | ❌ | — | — |
| H12 | Index recommendations | ❌ | — | — |
| H13 | Soft delete | ❌ | — | — |
| H14 | Audit logging | ✅ | SHA-256 chained `naba_audit` + retention | Archive rows not re-chained |
| H15 | Shared-DB multi-tenancy | 🟡 | Tenant-partitioned snapshots, auth tenant claim | Application-level filtering only |
| H16 | Schema-per-tenant / DB-per-tenant | ❌ | — | — |
| H17 | PostgreSQL RLS | ❌ | — | — |
| H18 | Read replicas | ❌ | — | — |
| H19 | Backup integration | ❌ | — | — |
| H20 | Cross-domain data via API/events | 🟡 | Events and service contracts | No durable outbox; snapshots share one store |
| H21 | Transactional outbox | ❌ | — | — |

## I. Security

| ID | Requirement | Status | Evidence | Gap |
| --- | --- | --- | --- | --- |
| I01 | Authentication | ✅ | HMAC tokens, OIDC/JWT verification | — |
| I02 | Session management | ❌ | Token-based only | No session lifecycle |
| I03 | RBAC | ✅ | `@nabasolution/auth` `authorize` helper, admin guards | — |
| I04 | ABAC | ❌ | — | — |
| I05 | MFA | ❌ | — | — |
| I06 | API key management | ❌ | Provider keys in env | No API-key product feature |
| I07 | Rate limiting | ✅ | Runtime + Postgres shared limiter | In-memory fallback per process |
| I08 | Input validation | 🟡 | Manual checks in modules | No shared schema validation package |
| I09 | CORS | ✅ | Runtime | — |
| I10 | CSRF | ❌ | — | — |
| I11 | Secure headers | ✅ | `runtime/src/security.ts` | Basic set only |
| I12 | Encryption at rest | ❌ | — | — |
| I13 | TLS | 🟡 | External ingress/Helm | No in-app TLS |
| I14 | Audit trail | ✅ | Hash chain, heads, retention, anchors | — |
| I15 | Dependency vulnerability scanning | ❌ | SBOM only | No automated gate |
| I16 | Secrets management | 🟡 | Env vars, placeholders rejected in production | No vault integration |
| I17 | PCI DSS scope | ❌ | No card data stored | External certification/review |
| I18 | AI code security policy | 🟡 | Approval + scaffold limits | No sandbox/review agent |
| I19 | Tenant-isolation tests | ✅ | Module and tenancy tests | No DB-level isolation |

## J. Performance, architecture modes and scale

| ID | Requirement | Status | Evidence | Gap |
| --- | --- | --- | --- | --- |
| J01 | Modular monolith default | ✅ | Generated config and apps | — |
| J02 | Microservices mode | ❌ | `--architecture` is stored only | No service generation/gateway |
| J03 | Serverless mode | ❌ | — | — |
| J04 | Edge mode | ❌ | — | — |
| J05 | Hybrid mode | 🟡 | Config enum only | No mixed deployment support |
| J06 | Lazy module loading | ❌ | — | — |
| J07 | Tree shaking | ❌ | — | — |
| J08 | Intelligent caching | ❌ | — | — |
| J09 | Background jobs/queue | ❌ | — | — |
| J10 | Connection pooling | 🟡 | `pg` Pool | — |
| J11 | Automatic profiling | 🟡 | `naba optimize` read-only static report | No runtime profiler |
| J12 | Horizontal scaling | ❌ | Fail-closed single-writer lease | No row-level locking |
| J13 | Load testing | 🟡 | `scripts/loadtest.mjs` standalone | Not part of CI/acceptance |
| J14 | OpenTelemetry | ❌ | — | — |
| J15 | Read models / BI | ❌ | — | — |

## K. Business ecosystem

| ID | Requirement | Status | Evidence | Gap |
| --- | --- | --- | --- | --- |
| K01 | 61-domain catalog | ✅ | `registry/catalog.json` | Catalog only for 52 |
| K02 | Implemented domains | 🟡 | commerce, inventory, payment, accounting, CRM, procurement, manufacturing, HRM, payroll | 9 of 61 |
| K03 | 300+ independently installable modules | ❌ | 39 packages total | No capability/feature package explosion |
| K04 | 1000+ capabilities | ❌ | Catalog capability labels only | No implementations |
| K05 | Shared business foundation (party, organization, identity, address, product, pricing, money, document, workflow, approval, notification, communication, audit, scheduling, entitlement, geography) | 🟡 | money, geography/countries, audit, events | Party, organization, identity, address, product, pricing, document, workflow, approval, notification, communication, scheduling, entitlement missing |
| K06 | Business workflow engine | ❌ | — | No workflow/BPM package |
| K07 | Business events and interoperability | 🟡 | In-process event bus, order/payment/stock events | No durable outbox, retry, DLQ or event versioning |
| K08 | Business solution presets | 🟡 | 11 presets | CRM/Procurement/Manufacturing/HRM/ERP wire real domains; LMS, Booking and Logistics remain foundation shells |
| K09 | Industry-specific packs | ❌ | — | Healthcare, education, manufacturing, etc. |
| K10 | Cross-domain BI | ❌ | — | No semantic model, dashboards or reporting layer |
| K11 | Business capability registry | 🟡 | `registry/catalog.json` fields | No API contracts, data ownership or test status per capability |
| K12 | Package quality standard | ✅ | `docs/PACKAGE-STANDARD.md` | Not enforced automatically; 7 packages lack manifests |
| K13 | Garment/factory cross-domain lifecycle | ❌ | — | CRM → sales → manufacturing → procurement → inventory → HRM → logistics → finance chain absent |

### Deep specification coverage (8 priority domains)

| Domain | Required subsystems | Current implementation | Coverage |
| --- | --- | --- | ---: |
| Commerce | PIM, pricing/promotions, cart/checkout, OMS, customer commerce, returns/exchanges, analytics | Catalog, cart, checkout, orders, cancellation, tax-aware quote | ~25% |
| Finance & accounting | GL, AP, AR, bank, cash, budget, cost, assets, tax, consolidation, treasury, FP&A, reporting, audit | Journals, trial balance, tax posting | ~10% |
| Inventory & warehouse | Stock core, WMS, movements, reservations, lots/serials, counting, valuation, replenishment, planning, barcode/RFID, quality, inbound/outbound, analytics | Stock list/get/available, reserve, commit, release, restock | ~15% |
| Procurement & supplier | Requisition, RFQ, sourcing, supplier lifecycle, PO, receiving, invoice matching | Suppliers, requisitions, RFQ/quotes, approval chain, PO lifecycle, receiving, 3-way-style invoice matching, scorecards | ~65% |
| Manufacturing | BOM, routing, MPS/MRP, capacity, scheduling, work orders, shop floor, quality, costing, traceability | Work centers, BOMs, routings, work orders, production reporting, quality inspections, inventory reservation/commit | ~65% |
| HRM | Employee master, recruitment, lifecycle, attendance, shifts, leave, performance, learning | Departments, positions, employees, contracts, attendance, shifts, leave, lifecycle | ~65% |
| Payroll | Salary structures, pay runs, deductions, tax, payslips, revisions | Salary structures, preview/create/process/cancel runs, payslips, deductions, flat-rate tax | ~60% |
| CRM & sales | Leads, accounts, contacts, opportunities, pipeline, sales automation, customer intelligence, marketing | Accounts, contacts, lead scoring/qualification/conversion, opportunity stages/win-loss, activities, pipeline metrics | ~55% |
| Logistics & freight | Shipment, carrier, dispatch, routing, last-mile, freight, customs, fleet | Shipping adapters only | ~10% |

## L. Registry and ecosystem

| ID | Requirement | Status | Evidence | Gap |
| --- | --- | --- | --- | --- |
| L01 | Hosted registry (`registry.naba.dev`) | ❌ | Local `registry/catalog.json` | No registry API/server |
| L02 | Package metadata, versions, dependency graph, compatibility, security | 🟡 | Catalog + manifests | No security/compatibility index |
| L03 | Package archives, integrity hashes, signatures, docs | ❌ | `release:pack` tarballs | No storage/signing |
| L04 | Publishing validation and approval | 🟡 | `pnpm release:check` packability | No publish pipeline/test gate for community packages |
| L05 | Trust levels (official/verified/experimental) | ❌ | — | — |
| L06 | AI installs only verified/provenanced packages | 🟡 | Resolver validates known/implemented packages | No provenance/signature check |
| L07 | Developer SDK | ❌ | — | — |
| L08 | Community marketplace | ❌ | — | — |
| L09 | npm publication | ⚪ | 39 packages packable, release workflow ready | Needs token, version bump, publish |

## M. Testing and QA

| ID | Requirement | Status | Evidence | Gap |
| --- | --- | --- | --- | --- |
| M01 | Unit tests | ✅ | 99 source test files, 430 tests | — |
| M02 | Integration tests | ✅ | Module and runtime integration | — |
| M03 | Contract tests | 🟡 | Provider and module tests | No formal contract-test suite |
| M04 | E2E | ✅ | Playwright, 3 browsers, 15 tests | Serial workers; limited flows |
| M05 | Load tests | 🟡 | `scripts/loadtest.mjs` | Not in CI |
| M06 | Security tests | 🟡 | `naba audit` read-only report | No automated security suite |
| M07 | Migration tests | 🟡 | Migration v1–v5 tests | No per-package migration matrix |
| M08 | Country-pack compatibility matrix | ❌ | — | No automated provider/country matrix |
| M09 | CI | ✅ | `.github/workflows/ci.yml` | No vulnerability gate |

## N. Deployment and operations

| ID | Requirement | Status | Evidence | Gap |
| --- | --- | --- | --- | --- |
| N01 | Docker | ✅ | `Dockerfile`, `docker-compose.yml`, digest-pinned bases | — |
| N02 | CI/CD | ✅ | GitHub Actions | No automated production deploy |
| N03 | Kubernetes | 🟡 | `deploy/helm/naba` | No product preset; scale-out not certified |
| N04 | `naba deploy` | ❌ | Not registered | — |
| N05 | Cloud provider presets | ❌ | — | — |
| N06 | Monitoring | 🟡 | `/metrics`, structured logs | No tracing/alerting |
| N07 | SBOM | ✅ | CycloneDX in CI | No vulnerability gate/signing |
| N08 | Backup/restore | ❌ | — | — |

## O. Roadmap phase status

| Phase | Requirement | Status | Note |
| --- | --- | --- | --- |
| 1 | Foundation: monorepo, kernel, module system, CLI, config, manifests | ✅ | Working minimal framework |
| 2 | Universal runtime: HTTP, DI, DB, events, auth, frontend | 🟡 | Core loop works; breadth limited |
| 3 | Business ecosystem: commerce, CRM, inventory, subscription, notifications, marketplace | 🟡 | Only commerce + inventory; no CRM/subscription/notification/marketplace |
| 4 | Country engine: BD/US packs, payments, shipping, localization | 🟡 | 8 data packs, 14 adapters; no full localization/compliance |
| 5 | AI intelligence: conversational CLI, analysis, planning, codegen, verification | 🟡 | Planner/scaffold only; no agents/context index |
| 6 | Optimization and security: profiling, caching, audits, load tests, Rust candidates | 🟡 | Audit/rate limit/reports; no cache/profiler/Rust |
| 7 | Registry and ecosystem: public registry, publishing, SDK, community | ❌ | Local catalog only |
| 8 | Production release: compatibility, migrations, deployment, certification | ❌ | v0.4 MVP, npm unpublished |

## P. MVP 0.1 acceptance

| Requirement | Status | Evidence |
| --- | --- | --- |
| CLI, kernel, module registry, config, resolver | ✅ | CLI + core + runtime |
| React adapter, basic routing, UI | ✅ | `templates/apps/web` |
| HTTP API, DI, PostgreSQL adapter, auth | ✅ | runtime/auth/database-postgres |
| Commerce, inventory, users, orders | 🟡 | Commerce/inventory/orders; no standalone users package |
| BD and US country packs | ✅ | 8 packs, BD/US examples |
| bKash, Stripe, Pathao, Steadfast | ✅ | Adapters present |
| AI natural-language setup, module selection, config generation, basic codegen | 🟡 | Heuristic/optional LLM + module scaffold |
| Generated app builds/tests/runs locally | ✅ | Acceptance + tests |
| BD e-commerce end-to-end | ✅ | `pnpm acceptance` 14/14 |
| US e-commerce end-to-end | ✅ | `pnpm acceptance` 15/15 |

---

## Appendix A — All 61 catalogued domains

Legend: ✅ implemented, 📋 planned (catalog only).

<details>
<summary>Expand the 61-domain table</summary>

| # | Domain | Status | Packages / note |
| ---: | --- | --- | --- |
| 1 | Commerce | ✅ | `@nabasolution/commerce` — catalog, cart, checkout, orders |
| 2 | Retail & POS | 📋 | `@nabasolution/retail-pos`, `-offline` |
| 3 | Marketplace | 📋 | `@nabasolution/marketplace`, `-payouts` |
| 4 | Wholesale | 📋 | `@nabasolution/wholesale` |
| 5 | Franchise | 📋 | `@nabasolution/franchise` |
| 6 | CRM | ✅ | `@nabasolution/crm` — accounts, contacts, leads, opportunities, activities |
| 7 | Sales Automation | 📋 | `@nabasolution/sales-automation` |
| 8 | Marketing Automation | 📋 | `@nabasolution/marketing-automation` |
| 9 | Advertising & Affiliate | 📋 | `@nabasolution/advertising-affiliate` |
| 10 | Customer Experience | 📋 | `@nabasolution/customer-experience` |
| 11 | Financial Management | 📋 | `@nabasolution/financial-management` |
| 12 | Accounting | ✅ | `@nabasolution/accounting` — journals, trial balance, tax posting |
| 13 | Payment Management | ✅ | `@nabasolution/payment` — intents, verify, refunds |
| 14 | Billing & Subscription | 📋 | `@nabasolution/billing-subscription` |
| 15 | Treasury | 📋 | `@nabasolution/treasury` |
| 16 | Tax | 📋 | `@nabasolution/tax` package exists as a tax engine, not a full tax domain |
| 17 | Procurement | ✅ | `@nabasolution/procurement` — suppliers, requisitions, RFQs, POs, receiving, invoices |
| 18 | Supplier Management | 📋 | `@nabasolution/supplier-management` |
| 19 | Inventory & Warehouse | ✅ | `@nabasolution/inventory` — stock, reservations |
| 20 | Supply Chain | 📋 | `@nabasolution/supply-chain` |
| 21 | Logistics | 📋 | `@nabasolution/logistics` + shipping adapters |
| 22 | Manufacturing | ✅ | `@nabasolution/manufacturing` — BOMs, routings, work orders, production, quality |
| 23 | PLM | 📋 | `@nabasolution/plm` |
| 24 | QMS | 📋 | `@nabasolution/qms` |
| 25 | Asset & Maintenance | 📋 | `@nabasolution/asset-maintenance` |
| 26 | Engineering Operations | 📋 | `@nabasolution/engineering-operations` |
| 27 | HRM | ✅ | `@nabasolution/hrm` — departments, employees, contracts, attendance, leave |
| 28 | Workforce | 📋 | `@nabasolution/workforce` |
| 29 | Payroll | ✅ | `@nabasolution/payroll` — salary structures, runs, payslips, tax |
| 30 | Talent & Performance | 📋 | `@nabasolution/talent-performance` |
| 31 | Learning & Development | 📋 | `@nabasolution/learning-development` |
| 32 | Support | 📋 | `@nabasolution/support` |
| 33 | Field Service | 📋 | `@nabasolution/field-service` |
| 34 | ITSM | 📋 | `@nabasolution/itsm` |
| 35 | Workflow & BPM | 📋 | `@nabasolution/workflow-bpm` |
| 36 | Records Management | 📋 | `@nabasolution/records-management` |
| 37 | Legal & Contracts | 📋 | `@nabasolution/legal-contracts` |
| 38 | GRC | 📋 | `@nabasolution/grc` |
| 39 | Privacy & Governance | 📋 | `@nabasolution/privacy-governance` |
| 40 | Enterprise Audit | 📋 | `@nabasolution/enterprise-audit` |
| 41 | Fraud & Risk | 📋 | `@nabasolution/fraud-risk` |
| 42 | Real Estate | 📋 | `@nabasolution/real-estate` |
| 43 | Construction | 📋 | `@nabasolution/construction` |
| 44 | Healthcare Admin | 📋 | `@nabasolution/healthcare-admin` |
| 45 | Education | 📋 | `@nabasolution/education` |
| 46 | Hospitality | 📋 | `@nabasolution/hospitality` |
| 47 | Restaurant | 📋 | `@nabasolution/restaurant` |
| 48 | Agriculture | 📋 | `@nabasolution/agriculture` |
| 49 | Automotive | 📋 | `@nabasolution/automotive` |
| 50 | Travel | 📋 | `@nabasolution/travel` |
| 51 | Insurance | 📋 | `@nabasolution/insurance` |
| 52 | Banking Operations | 📋 | `@nabasolution/banking-operations` |
| 53 | Fleet | 📋 | `@nabasolution/fleet` |
| 54 | Media | 📋 | `@nabasolution/media` |
| 55 | Events & Ticketing | 📋 | `@nabasolution/events-ticketing` |
| 56 | Nonprofit | 📋 | `@nabasolution/nonprofit` |
| 57 | Professional Services | 📋 | `@nabasolution/professional-services` |
| 58 | Telecom | 📋 | `@nabasolution/telecom` |
| 59 | Utilities | 📋 | `@nabasolution/utilities` |
| 60 | Freight | 📋 | `@nabasolution/freight` |
| 61 | Community | 📋 | `@nabasolution/community` |

</details>

## Appendix B — What is genuinely done

These are real, tested capabilities, not catalog entries:

- Deterministic country/preset/provider resolution (`packages/core/src/resolver.ts`)
- Conversational and flag-driven project creation (`packages/cli/src/commands/create.ts`)
- `naba ask` plan/approval flow and `naba ai generate` scaffold proposal
- HTTP runtime, router, event bus, rate limit, metrics, request IDs, security headers
- HMAC and OIDC authentication with RBAC guards
- PGlite/PostgreSQL persistence with restart survival
- SHA-256 chained audit log with head/anchor/retention
- Payment webhooks with local signature verification for five providers
- Commerce catalog/cart/checkout/order lifecycle with tax-aware quotes
- Inventory reservations/commit/release/restock
- Double-entry journals and trial balance
- CRM accounts, contacts, lead scoring/conversion, opportunity stages, activities and pipeline analytics
- Procurement suppliers, requisitions, RFQs/quotes, approval chains, POs, receiving, invoice matching and scorecards
- HRM departments, positions, employees, contracts, attendance, shifts, leave and lifecycle
- Payroll salary structures, payroll runs, payslips, deductions and flat-rate tax
- Manufacturing work centers, BOMs, routings, work orders, production reporting and quality inspections
- 8 country packs and 14 provider adapters
- React storefront
- Docker/Helm/CI/SBOM assets
- Unit, integration, acceptance and 3-browser E2E suites

## Appendix C — What is not done

The largest missing blocks, in dependency order:

1. **Publish the release** — npm token, version bump, gated publish (external).
2. **Relational scale-out** — per-module schemas, RLS, row-level stock locking,
   per-package migrations, Redis/NATS adapters.
3. **Next deep domains** — logistics, billing/subscription; finance
   AP/AR/treasury/assets (CRM, procurement, manufacturing, HRM and payroll now
   have deep slices).
4. **AI engine** — context index, multi-agent orchestration, sandboxed
   execution, code review, test generation, optimization.
5. **Runtime breadth** — cache, queue, storage, search, realtime, notification,
   workflow/BPM packages.
6. **Frontend/backend adapters** — Vue/Svelte, GraphQL/RPC/WebSocket,
   MySQL/SQLite.
7. **Registry/ecosystem** — hosted registry, signing, trust levels, SDK,
   community marketplace.
8. **Production certification** — merchant certification, 3DS, token
   decryption, PCI review, IdP provisioning, vulnerability gating.

## How to re-verify

```bash
pnpm test          # unit/integration; excludes browser E2E
pnpm acceptance    # BD 14 + US 15 end-to-end checks
pnpm verify        # build + tests + acceptance
pnpm release:check # 39 packages packable (does not publish)
```

Browser E2E requires Playwright browsers:

```bash
pnpm --filter @nabasolution/e2e install:browsers
pnpm --filter @nabasolution/e2e test:all
```

## Maintaining this matrix

Update this file when a requirement moves from 📋/❌ to 🟡/✅. For each change:

1. Point to the package, test and status doc that prove it.
2. Do not mark a domain implemented because it is catalogued — the registry
   standard in `docs/PACKAGE-STANDARD.md` requires data model, lifecycle,
   contracts, rules, permissions, migrations, tests and docs.
3. Keep `registry/catalog.json`, `README.md` and this matrix in sync.
