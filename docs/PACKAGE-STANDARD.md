# NABA Package Standard

Every package published to the NABA ecosystem must satisfy this standard.
A package that only exposes CRUD endpoints is not a NABA capability package.

## 1. Package levels

| Level | Example | Meaning |
| --- | --- | --- |
| Domain | `@nabasolution/commerce` | Owns a business domain and its public contracts |
| Capability | `@nabasolution/commerce-orders` (roadmap) | Owns one lifecycle inside a domain |
| Feature | `@nabasolution/commerce-order-splitting` (roadmap) | One independently useful behavior |
| Country | `@nabasolution/country-bd` | Regional data, rules and provider defaults |
| Integration | `@nabasolution/payment-bkash` | One external provider adapter |
| Preset | `@nabasolution/solution-ecommerce` (roadmap) | Curated bundle, never a monolith |

A package boundary is justified only by independent lifecycle, data ownership,
public contract or reuse. Do not split for optics.

## 2. Required manifest

```json
{
  "name": "@nabasolution/commerce-orders",
  "version": "0.1.0",
  "naba": {
    "apiVersion": "1",
    "type": "business-capability",
    "domain": "commerce",
    "capability": "orders",
    "countries": ["*"],
    "maturity": "stable",
    "implemented": true,
    "dependencies": { "@nabasolution/core": "^0.1.0" },
    "optionalDependencies": { "@nabasolution/payment": "^0.1.0" },
    "provides": ["commerce.orders", "commerce.order-lifecycle"],
    "consumes": ["inventory.reservation", "payment.status"],
    "permissions": ["orders.read", "orders.create", "orders.cancel"],
    "events": {
      "publishes": ["order.created", "order.confirmed", "order.cancelled"],
      "subscribes": ["payment.succeeded", "inventory.reserved"]
    }
  }
}
```

Machine-readable metadata is not documentation; the registry and AI planner
consume it. Capabilities and permissions must be unique across the ecosystem.

## 3. Definition of Done

A package may be marked `stable` only when all of these are true:

1. **Data model** — entities, constraints, indexes, ownership and migration
   rollback are defined.
2. **Lifecycle** — every state and transition is explicit and tested; illegal
   transitions are rejected with stable error codes.
3. **Public contract** — typed service API and HTTP routes, versioned, with
   validation at the boundary.
4. **Business rules** — calculations, rounding, tax/currency handling and policy
   checks are tested, including failure cases.
5. **Money** — integer minor units and currency-aware arithmetic; no floats.
6. **Events** — published/consumed events documented, idempotent consumers,
   correlation IDs, retry/dead-letter behavior defined.
7. **Permissions** — resource and action permissions declared; tenant isolation
   enforced at the service and data layers.
8. **Database ownership** — a package only writes its own schema; cross-domain
   reads use public APIs or read models.
9. **Security** — input validation, no secret leakage, no unrestricted file or
   network access, dependency scan clean.
10. **Performance** — query counts and hot paths documented; no unbounded lists;
    concurrency behavior tested where relevant.
11. **Observability** — structured logs, health signal, and audit trail for
    sensitive actions.
12. **Tests** — unit, integration, contract and tenant-isolation tests pass in CI.
13. **Documentation** — install, configure, operate and upgrade notes plus a
    runnable example.
14. **Compatibility** — declared `apiVersion`, NABA runtime range and
    dependency ranges; no circular dependencies.

Sandbox integrations additionally need: deterministic fixtures, documented
production prerequisites (credentials, approval, webhooks), and a clear
"not production-ready" marker.

## 4. Country pack checklist

- currency, locale, timezone, phone prefix, postal pattern and example
- tax label, rate, inclusive/exclusive behavior, effective dates
- default payment, shipping and SMS provider ids (all must exist)
- address format and invoice requirements
- provider compatibility matrix and sandbox credentials story
- versioned rules with tests; changing a tax rate is a package release

## 5. Anti-patterns

- A "universal" package that imports another domain's database tables.
- Reading secrets from config files.
- Optional dependencies becoming de facto required at import time.
- Silent failure of payment, inventory or accounting operations.
- Overselling stock through non-atomic check-then-write logic.
- Publishing `stable` with only happy-path tests.
- Marking a package `implemented` in the registry when it is a plan.
