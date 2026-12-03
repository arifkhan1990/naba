import { COUNTRY_DEFINITIONS } from "./countries.js";
import type {
  DomainCatalogEntry,
  NabaPackageMeta,
  PackageManifest,
  ProviderCatalogEntry,
  Registry,
  SolutionPreset
} from "./types.js";

/**
 * Built-in registry data for NABA v0.1.
 *
 * This file is the source of truth for package metadata. `registry/catalog.json`
 * is generated from `getRegistry().data`; tests assert that every manifest name
 * here exists on disk and that package names/provided capabilities are unique.
 */

export const REGISTRY_GENERATED_AT = "2026-12-02T00:00:00.000Z";
export const NABA_VERSION = "0.1.0";

const CORE_DEP: Record<string, string> = { "@nabasolution/core": "^0.1.0" };

function manifest(
  name: string,
  description: string,
  naba: Omit<NabaPackageMeta, "apiVersion">
): PackageManifest {
  return {
    name,
    version: NABA_VERSION,
    description,
    naba: { apiVersion: "1", ...naba }
  };
}

/* -------------------------------------------------------------------------- */
/* Package manifests                                                          */
/* -------------------------------------------------------------------------- */

export const PACKAGE_MANIFESTS: PackageManifest[] = [
  manifest(
    "@nabasolution/core",
    "Registry, configuration, money, events, logging and country primitives.",
    {
      type: "core",
      maturity: "stable",
      implemented: true,
      countries: ["*"],
      provides: ["core.registry", "core.money", "core.events", "core.config", "core.countries"]
    }
  ),
  manifest("@nabasolution/runtime", "HTTP router, service container, module lifecycle and app host.", {
    type: "runtime",
    maturity: "beta",
    implemented: true,
    countries: ["*"],
    dependencies: { ...CORE_DEP },
    provides: ["runtime.http", "runtime.services", "runtime.modules"]
  }),
  manifest("@nabasolution/cli", "Conversational scaffold CLI: create, add, remove, inspect, doctor.", {
    type: "devtool",
    maturity: "beta",
    implemented: true,
    countries: ["*"],
    dependencies: { ...CORE_DEP },
    provides: ["cli.create", "cli.inspect", "cli.business"],
    permissions: ["cli:registry:read"]
  }),
  manifest("@nabasolution/auth", "HMAC token authentication module for generated applications.", {
    type: "business-domain",
    domain: "security",
    maturity: "beta",
    implemented: true,
    countries: ["*"],
    dependencies: { ...CORE_DEP, "@nabasolution/auth-oidc": "^0.1.0" },
    provides: ["auth.token", "auth.verify"],
    permissions: ["auth:token", "auth:verify"],
    events: { publishes: ["auth.token.issued"], subscribes: [] }
  }),
  manifest("@nabasolution/auth-oidc", "OIDC/JWKS SSO verifier and runtime authorizer for NABA.", {
    type: "security",
    domain: "security",
    maturity: "beta",
    implemented: true,
    countries: ["*"],
    dependencies: { ...CORE_DEP },
    provides: ["auth.oidc", "auth.oidc.verify", "auth.oidc.authorize"],
    permissions: ["auth:oidc"]
  }),
  manifest("@nabasolution/commerce", "Catalog, cart, checkout, orders and storefront API routes.", {
    type: "business-domain",
    domain: "commerce",
    maturity: "beta",
    implemented: true,
    countries: ["*"],
    dependencies: {
      ...CORE_DEP,
      "@nabasolution/inventory": "^0.1.0",
      "@nabasolution/payment": "^0.1.0",
      "@nabasolution/tax": "^0.1.0"
    },
    provides: ["commerce.catalog", "commerce.cart", "commerce.checkout", "commerce.orders"],
    consumes: ["inventory.stock", "payment.intents"],
    permissions: ["commerce:read", "commerce:write", "commerce:checkout"],
    events: {
      publishes: ["order.created", "order.confirmed", "order.cancelled"],
      subscribes: ["inventory.reserved", "payment.succeeded"]
    }
  }),
  manifest("@nabasolution/inventory", "Atomic in-process stock, reservations and release/commit lifecycle.", {
    type: "business-domain",
    domain: "inventory-warehouse",
    maturity: "beta",
    implemented: true,
    countries: ["*"],
    dependencies: { ...CORE_DEP },
    provides: ["inventory.stock", "inventory.reservations"],
    permissions: ["inventory:read", "inventory:reserve", "inventory:commit"],
    events: {
      publishes: ["inventory.reserved", "inventory.released", "inventory.committed"],
      subscribes: ["order.confirmed", "order.cancelled"]
    }
  }),
  manifest("@nabasolution/payment", "Payment intents, verification and refunds over provider adapters.", {
    type: "business-domain",
    domain: "payment-management",
    maturity: "beta",
    implemented: true,
    countries: ["*"],
    dependencies: { ...CORE_DEP },
    provides: ["payment.intents", "payment.verify", "payment.refunds"],
    permissions: ["payment:read", "payment:create", "payment:refund"],
    events: {
      publishes: ["payment.initiated", "payment.succeeded", "payment.refunded"],
      subscribes: ["order.created"]
    }
  }),
  manifest("@nabasolution/accounting", "Immutable journals, double-entry posting and trial balance.", {
    type: "business-domain",
    domain: "accounting",
    maturity: "beta",
    implemented: true,
    countries: ["*"],
    dependencies: { ...CORE_DEP },
    provides: ["accounting.journals", "accounting.trial-balance"],
    permissions: ["accounting:read", "accounting:post"],
    events: {
      publishes: ["accounting.journal_posted"],
      subscribes: ["order.confirmed"]
    }
  }),
  manifest(
    "@nabasolution/crm",
    "Tenant-scoped accounts, contacts, leads, opportunities, activities and pipeline analytics.",
    {
      type: "business-domain",
      domain: "crm",
      maturity: "beta",
      implemented: true,
      countries: ["*"],
      dependencies: { ...CORE_DEP, "@nabasolution/runtime": "^0.1.0" },
      provides: [
        "crm.accounts",
        "crm.contacts",
        "crm.leads",
        "crm.opportunities",
        "crm.activities",
        "crm.pipeline"
      ],
      permissions: ["crm.read", "crm.write", "crm.leads.manage", "crm.opportunities.manage"],
      events: {
        publishes: [
          "crm.account.created",
          "crm.account.updated",
          "crm.account.archived",
          "crm.contact.created",
          "crm.contact.updated",
          "crm.lead.created",
          "crm.lead.qualified",
          "crm.lead.converted",
          "crm.lead.disqualified",
          "crm.opportunity.created",
          "crm.opportunity.stage_changed",
          "crm.opportunity.won",
          "crm.opportunity.lost",
          "crm.activity.logged",
          "crm.activity.completed"
        ],
        subscribes: []
      }
    }
  ),
  manifest(
    "@nabasolution/procurement",
    "Suppliers, requisitions, RFQs, quotes, purchase orders, receiving and invoice matching.",
    {
      type: "business-domain",
      domain: "procurement",
      maturity: "beta",
      implemented: true,
      countries: ["*"],
      dependencies: { ...CORE_DEP, "@nabasolution/runtime": "^0.1.0" },
      provides: [
        "procurement.suppliers",
        "procurement.requisitions",
        "procurement.rfqs",
        "procurement.quotes",
        "procurement.purchase-orders",
        "procurement.receiving",
        "procurement.invoice-matching",
        "procurement.scorecards"
      ],
      permissions: [
        "procurement.read",
        "procurement.write",
        "procurement.approve",
        "procurement.receive",
        "procurement.match"
      ],
      events: {
        publishes: [
          "procurement.supplier.created",
          "procurement.supplier.updated",
          "procurement.supplier.archived",
          "procurement.requisition.created",
          "procurement.requisition.submitted",
          "procurement.requisition.approved",
          "procurement.requisition.rejected",
          "procurement.requisition.converted",
          "procurement.rfq.created",
          "procurement.rfq.issued",
          "procurement.rfq.awarded",
          "procurement.quote.received",
          "procurement.quote.selected",
          "procurement.purchase_order.created",
          "procurement.purchase_order.submitted",
          "procurement.purchase_order.approved",
          "procurement.purchase_order.ordered",
          "procurement.purchase_order.cancelled",
          "procurement.goods_receipt.completed",
          "procurement.invoice.matched",
          "procurement.invoice.exception",
          "procurement.invoice.approved"
        ],
        subscribes: []
      }
    }
  ),
  manifest(
    "@nabasolution/hrm",
    "Departments, positions, employees, contracts, attendance, shifts and leave.",
    {
      type: "business-domain",
      domain: "hrm",
      maturity: "beta",
      implemented: true,
      countries: ["*"],
      dependencies: { ...CORE_DEP, "@nabasolution/runtime": "^0.1.0" },
      provides: [
        "hrm.departments",
        "hrm.positions",
        "hrm.employees",
        "hrm.contracts",
        "hrm.attendance",
        "hrm.shifts",
        "hrm.leave"
      ],
      permissions: ["hrm.read", "hrm.write", "hrm.approve"],
      events: {
        publishes: [
          "hrm.department.created",
          "hrm.position.created",
          "hrm.shift.created",
          "hrm.employee.created",
          "hrm.employee.updated",
          "hrm.employee.activated",
          "hrm.employee.terminated",
          "hrm.contract.created",
          "hrm.contract.ended",
          "hrm.attendance.recorded",
          "hrm.leave.requested",
          "hrm.leave.approved",
          "hrm.leave.rejected",
          "hrm.leave.cancelled"
        ],
        subscribes: []
      }
    }
  ),
  manifest(
    "@nabasolution/payroll",
    "Salary structures, payroll runs, payslips, deductions and flat-rate tax.",
    {
      type: "business-domain",
      domain: "payroll",
      maturity: "beta",
      implemented: true,
      countries: ["*"],
      dependencies: {
        ...CORE_DEP,
        "@nabasolution/hrm": "^0.1.0",
        "@nabasolution/runtime": "^0.1.0"
      },
      provides: [
        "payroll.salary-structures",
        "payroll.payroll-runs",
        "payroll.payslips",
        "payroll.calculation",
        "payroll.tax"
      ],
      permissions: ["payroll.read", "payroll.write", "payroll.approve"],
      events: {
        publishes: [
          "payroll.salary_structure.created",
          "payroll.salary_structure.revised",
          "payroll.run.created",
          "payroll.run.completed",
          "payroll.run.cancelled",
          "payroll.payslip.issued"
        ],
        subscribes: []
      }
    }
  ),
  manifest(
    "@nabasolution/manufacturing",
    "Work centers, BOMs, routings, work orders, production reporting and quality inspections.",
    {
      type: "business-domain",
      domain: "manufacturing",
      maturity: "beta",
      implemented: true,
      countries: ["*"],
      dependencies: { ...CORE_DEP, "@nabasolution/runtime": "^0.1.0" },
      optionalDependencies: { "@nabasolution/inventory": "^0.1.0" },
      provides: [
        "manufacturing.work-centers",
        "manufacturing.boms",
        "manufacturing.routings",
        "manufacturing.work-orders",
        "manufacturing.production",
        "manufacturing.quality"
      ],
      permissions: [
        "manufacturing.read",
        "manufacturing.write",
        "manufacturing.execute",
        "manufacturing.quality"
      ],
      events: {
        publishes: [
          "manufacturing.work_center.created",
          "manufacturing.bom.created",
          "manufacturing.bom.activated",
          "manufacturing.bom.archived",
          "manufacturing.routing.created",
          "manufacturing.work_order.created",
          "manufacturing.work_order.released",
          "manufacturing.work_order.started",
          "manufacturing.production.reported",
          "manufacturing.work_order.completed",
          "manufacturing.work_order.cancelled",
          "manufacturing.quality_inspection.completed"
        ],
        subscribes: []
      }
    }
  ),
  manifest("@nabasolution/tax", "Country and region tax engine with inclusive/exclusive rates.", {
    type: "business-capability",
    domain: "tax",
    maturity: "beta",
    implemented: true,
    countries: ["*"],
    dependencies: { ...CORE_DEP },
    provides: ["tax.rates", "tax.calculate", "tax.jurisdiction"]
  }),
  manifest("@nabasolution/persistence", "StateStore implementations: in-memory and atomic JSON files.", {
    type: "backend",
    maturity: "stable",
    implemented: true,
    countries: ["*"],
    dependencies: { ...CORE_DEP },
    provides: ["persistence.state-store", "persistence.memory", "persistence.file"]
  }),
  manifest("@nabasolution/database-postgres", "Embedded PGlite and server PostgreSQL StateStore with migrations.", {
    type: "backend",
    maturity: "beta",
    implemented: true,
    countries: ["*"],
    dependencies: {
      ...CORE_DEP,
      "@nabasolution/persistence": "^0.1.0"
    },
    provides: ["database.postgres", "database.pglite", "database.migrations"]
  }),

  /* Country packs ---------------------------------------------------------- */
  manifest("@nabasolution/country-bd", "Bangladesh country pack: BDT, bn-BD, VAT 15%, local providers.", {
    type: "country",
    domain: "localization",
    countries: ["BD"],
    maturity: "stable",
    implemented: true,
    dependencies: { ...CORE_DEP },
    provides: ["country.BD", "tax.vat.BD", "locale.bn-BD"]
  }),
  manifest("@nabasolution/country-us", "United States country pack: USD, en-US, state sales tax, US carriers.", {
    type: "country",
    domain: "localization",
    countries: ["US"],
    maturity: "stable",
    implemented: true,
    dependencies: { ...CORE_DEP },
    provides: ["country.US", "tax.sales-tax.US", "locale.en-US"]
  }),
  manifest("@nabasolution/country-gb", "United Kingdom country pack: GBP, en-GB, VAT 20%.", {
    type: "country",
    domain: "localization",
    countries: ["GB"],
    maturity: "stable",
    implemented: true,
    dependencies: { ...CORE_DEP },
    provides: ["country.GB", "tax.vat.GB", "locale.en-GB"]
  }),
  manifest("@nabasolution/country-ae", "United Arab Emirates country pack: AED, ar-AE, VAT 5%.", {
    type: "country",
    domain: "localization",
    countries: ["AE"],
    maturity: "stable",
    implemented: true,
    dependencies: { ...CORE_DEP },
    provides: ["country.AE", "tax.vat.AE", "locale.ar-AE"]
  }),
  manifest("@nabasolution/country-in", "India country pack: INR, en-IN, GST 18%.", {
    type: "country",
    domain: "localization",
    countries: ["IN"],
    maturity: "stable",
    implemented: true,
    dependencies: { ...CORE_DEP },
    provides: ["country.IN", "tax.gst.IN", "locale.en-IN"]
  }),
  manifest("@nabasolution/country-sg", "Singapore country pack: SGD, en-SG, GST 9%.", {
    type: "country",
    domain: "localization",
    countries: ["SG"],
    maturity: "stable",
    implemented: true,
    dependencies: { ...CORE_DEP },
    provides: ["country.SG", "tax.gst.SG", "locale.en-SG"]
  }),
  manifest("@nabasolution/country-ca", "Canada country pack: CAD, en-CA, GST 5%.", {
    type: "country",
    domain: "localization",
    countries: ["CA"],
    maturity: "stable",
    implemented: true,
    dependencies: { ...CORE_DEP },
    provides: ["country.CA", "tax.gst.CA", "locale.en-CA"]
  }),
  manifest("@nabasolution/country-sa", "Saudi Arabia country pack: SAR, ar-SA, VAT 15%.", {
    type: "country",
    domain: "localization",
    countries: ["SA"],
    maturity: "stable",
    implemented: true,
    dependencies: { ...CORE_DEP },
    provides: ["country.SA", "tax.vat.SA", "locale.ar-SA"]
  }),

  /* Payment adapters ------------------------------------------------------- */
  manifest("@nabasolution/payment-bkash", "bKash sandbox payment adapter for Bangladesh.", {
    type: "integration",
    domain: "payment-management",
    capability: "payment",
    countries: ["BD"],
    maturity: "beta",
    implemented: true,
    dependencies: { ...CORE_DEP },
    provides: ["payment.bkash"]
  }),
  manifest("@nabasolution/payment-nagad", "Nagad sandbox payment adapter for Bangladesh.", {
    type: "integration",
    domain: "payment-management",
    capability: "payment",
    countries: ["BD"],
    maturity: "beta",
    implemented: true,
    dependencies: { ...CORE_DEP },
    provides: ["payment.nagad"]
  }),
  manifest("@nabasolution/payment-sslcommerz", "SSLCommerz sandbox payment adapter for Bangladesh.", {
    type: "integration",
    domain: "payment-management",
    capability: "payment",
    countries: ["BD"],
    maturity: "beta",
    implemented: true,
    dependencies: { ...CORE_DEP },
    provides: ["payment.sslcommerz"]
  }),
  manifest("@nabasolution/payment-stripe", "Stripe sandbox payment adapter.", {
    type: "integration",
    domain: "payment-management",
    capability: "payment",
    countries: ["US", "GB", "CA", "AE", "SG", "IN"],
    maturity: "beta",
    implemented: true,
    dependencies: { ...CORE_DEP },
    provides: ["payment.stripe"]
  }),
  manifest("@nabasolution/payment-paypal", "PayPal sandbox payment adapter.", {
    type: "integration",
    domain: "payment-management",
    capability: "payment",
    countries: ["US", "GB", "CA", "AE", "SG"],
    maturity: "beta",
    implemented: true,
    dependencies: { ...CORE_DEP },
    provides: ["payment.paypal"]
  }),
  manifest("@nabasolution/payment-googlepay", "Google Pay sandbox payment adapter.", {
    type: "integration",
    domain: "payment-management",
    capability: "payment",
    countries: ["US", "GB", "CA", "IN", "SG"],
    maturity: "beta",
    implemented: true,
    dependencies: { ...CORE_DEP },
    provides: ["payment.googlepay"]
  }),

  /* Shipping adapters ------------------------------------------------------ */
  manifest("@nabasolution/shipping-pathao", "Pathao sandbox shipping adapter for Bangladesh.", {
    type: "integration",
    domain: "logistics",
    capability: "shipping",
    countries: ["BD"],
    maturity: "beta",
    implemented: true,
    dependencies: { ...CORE_DEP },
    provides: ["shipping.pathao"]
  }),
  manifest("@nabasolution/shipping-steadfast", "Steadfast sandbox shipping adapter for Bangladesh.", {
    type: "integration",
    domain: "logistics",
    capability: "shipping",
    countries: ["BD"],
    maturity: "beta",
    implemented: true,
    dependencies: { ...CORE_DEP },
    provides: ["shipping.steadfast"]
  }),
  manifest("@nabasolution/shipping-usps", "USPS sandbox shipping adapter.", {
    type: "integration",
    domain: "logistics",
    capability: "shipping",
    countries: ["US"],
    maturity: "beta",
    implemented: true,
    dependencies: { ...CORE_DEP },
    provides: ["shipping.usps"]
  }),
  manifest("@nabasolution/shipping-ups", "UPS sandbox shipping adapter.", {
    type: "integration",
    domain: "logistics",
    capability: "shipping",
    countries: ["US", "GB", "CA", "AE"],
    maturity: "beta",
    implemented: true,
    dependencies: { ...CORE_DEP },
    provides: ["shipping.ups"]
  }),
  manifest("@nabasolution/shipping-fedex", "FedEx sandbox shipping adapter.", {
    type: "integration",
    domain: "logistics",
    capability: "shipping",
    countries: ["US", "GB", "CA", "AE"],
    maturity: "beta",
    implemented: true,
    dependencies: { ...CORE_DEP },
    provides: ["shipping.fedex"]
  }),

  /* Messaging adapters ----------------------------------------------------- */
  manifest("@nabasolution/sms-bulksms", "BulkSMS sandbox adapter for Bangladesh.", {
    type: "integration",
    domain: "customer-experience",
    capability: "sms",
    countries: ["BD"],
    maturity: "beta",
    implemented: true,
    dependencies: { ...CORE_DEP },
    provides: ["sms.bulksms"]
  }),
  manifest("@nabasolution/sms-twilio", "Twilio sandbox SMS adapter.", {
    type: "integration",
    domain: "customer-experience",
    capability: "sms",
    countries: ["US", "GB", "CA", "AU", "SG"],
    maturity: "beta",
    implemented: true,
    dependencies: { ...CORE_DEP },
    provides: ["sms.twilio"]
  }),
  manifest("@nabasolution/email-resend", "Resend sandbox transactional email adapter.", {
    type: "integration",
    domain: "customer-experience",
    capability: "email",
    countries: ["*"],
    maturity: "beta",
    implemented: true,
    dependencies: { ...CORE_DEP },
    provides: ["email.resend"]
  })
];

/* -------------------------------------------------------------------------- */
/* Domain catalog — 61 roadmap entries                                        */
/* -------------------------------------------------------------------------- */

const GROUPS = {
  commerce: "commerce-retail",
  marketing: "sales-marketing",
  finance: "finance-accounting",
  supply: "supply-chain-operations",
  people: "people-hr",
  service: "service-experience",
  governance: "governance-risk",
  industry: "industry-verticals"
} as const;

interface DomainSeed {
  id: string;
  name: string;
  group: string;
  status: "implemented" | "planned";
  packages: string[];
  capabilities: string[];
  dependencies?: string[];
  description: string;
}

const DOMAIN_SEEDS: DomainSeed[] = [
  {
    id: "commerce",
    name: "Commerce",
    group: GROUPS.commerce,
    status: "implemented",
    packages: ["@nabasolution/commerce"],
    capabilities: ["catalog", "cart", "checkout", "orders"],
    dependencies: ["inventory-warehouse", "payment-management"],
    description: "Product catalog, cart, checkout and order lifecycle APIs."
  },
  {
    id: "retail-pos",
    name: "Retail & POS",
    group: GROUPS.commerce,
    status: "planned",
    packages: ["@nabasolution/retail-pos", "@nabasolution/retail-pos-offline"],
    capabilities: ["pos", "barcode", "cash-drawer", "returns", "offline-sales"],
    dependencies: ["commerce", "inventory-warehouse", "payment-management"],
    description: "In-store point of sale, barcode scanning, returns and offline sales."
  },
  {
    id: "marketplace",
    name: "Marketplace",
    group: GROUPS.commerce,
    status: "planned",
    packages: ["@nabasolution/marketplace", "@nabasolution/marketplace-payouts"],
    capabilities: ["vendors", "commissions", "listings", "payouts"],
    dependencies: ["commerce", "payment-management", "logistics"],
    description: "Multi-vendor listings, commissions, seller payouts and settlements."
  },
  {
    id: "wholesale",
    name: "Wholesale",
    group: GROUPS.commerce,
    status: "planned",
    packages: ["@nabasolution/wholesale"],
    capabilities: ["b2b-pricing", "tier-pricing", "quotes", "min-order"],
    dependencies: ["commerce", "inventory-warehouse"],
    description: "B2B price tiers, quotes, minimum order quantities and account pricing."
  },
  {
    id: "franchise",
    name: "Franchise",
    group: GROUPS.commerce,
    status: "planned",
    packages: ["@nabasolution/franchise"],
    capabilities: ["franchisees", "royalties", "territories", "store-profiles"],
    dependencies: ["commerce", "financial-management"],
    description: "Franchisee onboarding, territories, royalties and store-level reporting."
  },
  {
    id: "crm",
    name: "CRM",
    group: GROUPS.marketing,
    status: "implemented",
    packages: ["@nabasolution/crm"],
    capabilities: [
      "accounts",
      "contacts",
      "leads",
      "opportunities",
      "pipeline",
      "activities",
      "conversion",
      "forecasting"
    ],
    dependencies: [],
    description: "Accounts, contacts, lead conversion, deal pipelines and activity tracking."
  },
  {
    id: "sales-automation",
    name: "Sales Automation",
    group: GROUPS.marketing,
    status: "planned",
    packages: ["@nabasolution/sales-automation"],
    capabilities: ["lead-scoring", "sequences", "forecasting", "territories"],
    dependencies: ["crm"],
    description: "Lead scoring, outreach sequences, forecasting and territory rules."
  },
  {
    id: "marketing-automation",
    name: "Marketing Automation",
    group: GROUPS.marketing,
    status: "planned",
    packages: ["@nabasolution/marketing-automation"],
    capabilities: ["campaigns", "segments", "journeys", "email-campaigns"],
    dependencies: ["crm"],
    description: "Campaigns, audience segments and multi-step customer journeys."
  },
  {
    id: "advertising-affiliate",
    name: "Advertising & Affiliate",
    group: GROUPS.marketing,
    status: "planned",
    packages: ["@nabasolution/advertising-affiliate"],
    capabilities: ["ad-campaigns", "affiliates", "attribution", "conversions"],
    dependencies: ["marketing-automation"],
    description: "Paid campaigns, affiliate programs, attribution and conversion tracking."
  },
  {
    id: "customer-experience",
    name: "Customer Experience",
    group: GROUPS.marketing,
    status: "planned",
    packages: ["@nabasolution/customer-experience"],
    capabilities: ["feedback", "nps", "journeys", "health-score"],
    dependencies: ["crm", "support"],
    description: "Feedback, NPS, customer journeys and account health scoring."
  },
  {
    id: "financial-management",
    name: "Financial Management",
    group: GROUPS.finance,
    status: "planned",
    packages: ["@nabasolution/financial-management"],
    capabilities: ["gl", "budgets", "reports", "close"],
    dependencies: ["accounting"],
    description: "General ledger planning, budgets, financial reports and period close."
  },
  {
    id: "accounting",
    name: "Accounting",
    group: GROUPS.finance,
    status: "implemented",
    packages: ["@nabasolution/accounting"],
    capabilities: ["journals", "ledger", "trial-balance", "tax-posting"],
    dependencies: [],
    description: "Immutable double-entry journals, trial balance and revenue posting."
  },
  {
    id: "payment-management",
    name: "Payment Management",
    group: GROUPS.finance,
    status: "implemented",
    packages: ["@nabasolution/payment"],
    capabilities: ["intents", "verify", "refunds", "provider-selection"],
    dependencies: ["accounting"],
    description: "Payment intents, provider verification and refunds. Reconciliation is roadmap."
  },
  {
    id: "billing-subscription",
    name: "Billing & Subscription",
    group: GROUPS.finance,
    status: "planned",
    packages: ["@nabasolution/billing-subscription"],
    capabilities: ["plans", "subscriptions", "invoices", "dunning"],
    dependencies: ["payment-management", "accounting"],
    description: "Plans, recurring subscriptions, invoicing and dunning workflows."
  },
  {
    id: "treasury",
    name: "Treasury",
    group: GROUPS.finance,
    status: "planned",
    packages: ["@nabasolution/treasury"],
    capabilities: ["cash-position", "bank-accounts", "forecasts", "reconciliation"],
    dependencies: ["financial-management"],
    description: "Cash positions, bank accounts, liquidity forecasts and reconciliation."
  },
  {
    id: "tax",
    name: "Tax",
    group: GROUPS.finance,
    status: "planned",
    packages: ["@nabasolution/tax"],
    capabilities: ["tax-rates", "tax-returns", "withholding", "exemptions"],
    dependencies: ["accounting"],
    description: "Country tax rates, returns, withholding and exemption handling."
  },
  {
    id: "procurement",
    name: "Procurement",
    group: GROUPS.supply,
    status: "implemented",
    packages: ["@nabasolution/procurement"],
    capabilities: [
      "suppliers",
      "requisitions",
      "rfqs",
      "quotes",
      "purchase-orders",
      "receiving",
      "invoice-matching",
      "scorecards"
    ],
    dependencies: [],
    description: "Supplier sourcing, approvals, purchase orders, receiving and invoice matching."
  },
  {
    id: "supplier-management",
    name: "Supplier Management",
    group: GROUPS.supply,
    status: "planned",
    packages: ["@nabasolution/supplier-management"],
    capabilities: ["suppliers", "scorecards", "contracts", "onboarding"],
    dependencies: [],
    description: "Supplier records, onboarding, scorecards and commercial contracts."
  },
  {
    id: "inventory-warehouse",
    name: "Inventory & Warehouse",
    group: GROUPS.supply,
    status: "implemented",
    packages: ["@nabasolution/inventory"],
    capabilities: ["stock", "reservations", "commit", "release", "restock"],
    dependencies: [],
    description: "In-process stock levels with atomic reservations, commits and releases. Warehouse transfers are roadmap."
  },
  {
    id: "supply-chain",
    name: "Supply Chain",
    group: GROUPS.supply,
    status: "planned",
    packages: ["@nabasolution/supply-chain"],
    capabilities: ["demand-planning", "replenishment", "allocation", "visibility"],
    dependencies: ["inventory-warehouse", "logistics", "procurement"],
    description: "Demand planning, replenishment, allocation and chain visibility."
  },
  {
    id: "logistics",
    name: "Logistics",
    group: GROUPS.supply,
    status: "planned",
    packages: ["@nabasolution/logistics"],
    capabilities: ["shipments", "carriers", "routes", "tracking"],
    dependencies: ["inventory-warehouse"],
    description: "Shipments, carrier selection, route planning and tracking."
  },
  {
    id: "manufacturing",
    name: "Manufacturing",
    group: GROUPS.supply,
    status: "implemented",
    packages: ["@nabasolution/manufacturing"],
    capabilities: [
      "work-centers",
      "boms",
      "routings",
      "work-orders",
      "production",
      "quality",
      "material-requirements",
      "scrap"
    ],
    dependencies: ["inventory-warehouse"],
    description: "BOMs, routings, work orders, production reporting and quality inspections."
  },
  {
    id: "plm",
    name: "Product Lifecycle (PLM)",
    group: GROUPS.supply,
    status: "planned",
    packages: ["@nabasolution/plm"],
    capabilities: ["items", "revisions", "bom-lifecycle", "change-control"],
    dependencies: ["engineering-operations"],
    description: "Item masters, revisions, BOM lifecycle and engineering change control."
  },
  {
    id: "qms",
    name: "Quality (QMS)",
    group: GROUPS.supply,
    status: "planned",
    packages: ["@nabasolution/qms"],
    capabilities: ["inspections", "nonconformance", "capa", "audits"],
    dependencies: ["manufacturing"],
    description: "Inspections, non-conformance, CAPA and quality audits."
  },
  {
    id: "asset-maintenance",
    name: "Asset & Maintenance",
    group: GROUPS.supply,
    status: "planned",
    packages: ["@nabasolution/asset-maintenance"],
    capabilities: ["assets", "work-orders", "schedules", "downtime"],
    dependencies: ["inventory-warehouse"],
    description: "Asset registers, maintenance work orders, schedules and downtime."
  },
  {
    id: "engineering-operations",
    name: "Engineering Operations",
    group: GROUPS.supply,
    status: "planned",
    packages: ["@nabasolution/engineering-operations"],
    capabilities: ["documents", "cad-links", "requirements", "releases"],
    dependencies: [],
    description: "Engineering documents, CAD links, requirements and release records."
  },
  {
    id: "hrm",
    name: "HRM",
    group: GROUPS.people,
    status: "implemented",
    packages: ["@nabasolution/hrm"],
    capabilities: [
      "departments",
      "positions",
      "employees",
      "contracts",
      "attendance",
      "shifts",
      "leave",
      "lifecycle"
    ],
    dependencies: [],
    description: "Employee records, org structure, contracts, attendance, shifts and leave."
  },
  {
    id: "workforce",
    name: "Workforce",
    group: GROUPS.people,
    status: "planned",
    packages: ["@nabasolution/workforce"],
    capabilities: ["shifts", "attendance", "timesheets", "scheduling"],
    dependencies: ["hrm"],
    description: "Shift planning, attendance, timesheets and workforce scheduling."
  },
  {
    id: "payroll",
    name: "Payroll",
    group: GROUPS.people,
    status: "implemented",
    packages: ["@nabasolution/payroll"],
    capabilities: [
      "salary-structures",
      "pay-runs",
      "deductions",
      "tax",
      "payslips",
      "revisions"
    ],
    dependencies: ["hrm"],
    description: "Salary structures, pay runs, deductions, flat-rate tax and payslips."
  },
  {
    id: "talent-performance",
    name: "Talent & Performance",
    group: GROUPS.people,
    status: "planned",
    packages: ["@nabasolution/talent-performance"],
    capabilities: ["goals", "reviews", "succession", "competencies"],
    dependencies: ["hrm"],
    description: "Goals, performance reviews, succession planning and competencies."
  },
  {
    id: "learning-development",
    name: "Learning & Development",
    group: GROUPS.people,
    status: "planned",
    packages: ["@nabasolution/learning-development"],
    capabilities: ["courses", "enrollments", "certifications", "paths"],
    dependencies: ["talent-performance"],
    description: "Courses, enrollments, certifications and learning paths."
  },
  {
    id: "support",
    name: "Support",
    group: GROUPS.service,
    status: "planned",
    packages: ["@nabasolution/support"],
    capabilities: ["tickets", "sla", "queues", "knowledge-base"],
    dependencies: ["customer-experience"],
    description: "Tickets, SLAs, queues and a customer knowledge base."
  },
  {
    id: "field-service",
    name: "Field Service",
    group: GROUPS.service,
    status: "planned",
    packages: ["@nabasolution/field-service"],
    capabilities: ["dispatch", "jobs", "technicians", "routes"],
    dependencies: ["support", "inventory-warehouse"],
    description: "Job dispatch, technician scheduling and field service routing."
  },
  {
    id: "itsm",
    name: "IT Service Management",
    group: GROUPS.service,
    status: "planned",
    packages: ["@nabasolution/itsm"],
    capabilities: ["incidents", "changes", "problems", "service-catalog"],
    dependencies: ["asset-maintenance", "support"],
    description: "Incidents, changes, problems and an internal service catalog."
  },
  {
    id: "workflow-bpm",
    name: "Workflow & BPM",
    group: GROUPS.service,
    status: "planned",
    packages: ["@nabasolution/workflow-bpm"],
    capabilities: ["workflows", "approvals", "tasks", "rules"],
    dependencies: [],
    description: "Configurable workflows, approvals, human tasks and business rules."
  },
  {
    id: "records-management",
    name: "Records Management",
    group: GROUPS.governance,
    status: "planned",
    packages: ["@nabasolution/records-management"],
    capabilities: ["retention", "archives", "classifications", "disposition"],
    dependencies: ["workflow-bpm"],
    description: "Retention schedules, archives, classifications and disposition."
  },
  {
    id: "legal-contracts",
    name: "Legal & Contracts",
    group: GROUPS.governance,
    status: "planned",
    packages: ["@nabasolution/legal-contracts"],
    capabilities: ["contracts", "clauses", "renewals", "obligations"],
    dependencies: ["records-management"],
    description: "Contract lifecycle, clause libraries, renewals and obligations."
  },
  {
    id: "grc",
    name: "GRC",
    group: GROUPS.governance,
    status: "planned",
    packages: ["@nabasolution/grc"],
    capabilities: ["controls", "risks", "policies", "assessments"],
    dependencies: ["legal-contracts", "enterprise-audit"],
    description: "Governance controls, risk registers, policies and assessments."
  },
  {
    id: "privacy-governance",
    name: "Privacy & Governance",
    group: GROUPS.governance,
    status: "planned",
    packages: ["@nabasolution/privacy-governance"],
    capabilities: ["consent", "dsar", "data-map", "retention"],
    dependencies: ["grc"],
    description: "Consent, data-subject requests, data maps and retention rules."
  },
  {
    id: "enterprise-audit",
    name: "Enterprise Audit",
    group: GROUPS.governance,
    status: "planned",
    packages: ["@nabasolution/enterprise-audit"],
    capabilities: ["audit-plans", "findings", "evidence", "remediation"],
    dependencies: ["records-management"],
    description: "Audit plans, findings, evidence collection and remediation tracking."
  },
  {
    id: "fraud-risk",
    name: "Fraud & Risk",
    group: GROUPS.governance,
    status: "planned",
    packages: ["@nabasolution/fraud-risk"],
    capabilities: ["scoring", "rules", "alerts", "cases"],
    dependencies: ["payment-management", "enterprise-audit"],
    description: "Fraud scoring, rules, alerts and investigation cases."
  },
  {
    id: "real-estate",
    name: "Real Estate",
    group: GROUPS.industry,
    status: "planned",
    packages: ["@nabasolution/real-estate"],
    capabilities: ["properties", "leases", "tenants", "maintenance"],
    dependencies: ["financial-management", "crm"],
    description: "Properties, leases, tenants and property maintenance."
  },
  {
    id: "construction",
    name: "Construction",
    group: GROUPS.industry,
    status: "planned",
    packages: ["@nabasolution/construction"],
    capabilities: ["projects", "boq", "subcontractors", "progress"],
    dependencies: ["procurement", "asset-maintenance"],
    description: "Project deliveries, bills of quantities, subcontractors and progress."
  },
  {
    id: "healthcare-admin",
    name: "Healthcare Admin",
    group: GROUPS.industry,
    status: "planned",
    packages: ["@nabasolution/healthcare-admin"],
    capabilities: ["patients", "appointments", "billing", "records"],
    dependencies: ["crm", "billing-subscription"],
    description: "Patient administration, appointments, billing and health records."
  },
  {
    id: "education",
    name: "Education",
    group: GROUPS.industry,
    status: "planned",
    packages: ["@nabasolution/education"],
    capabilities: ["students", "courses", "grades", "enrollment"],
    dependencies: ["learning-development", "billing-subscription"],
    description: "Students, courses, grading and enrollment administration."
  },
  {
    id: "hospitality",
    name: "Hospitality",
    group: GROUPS.industry,
    status: "planned",
    packages: ["@nabasolution/hospitality"],
    capabilities: ["rooms", "reservations", "housekeeping", "rates"],
    dependencies: ["commerce", "billing-subscription"],
    description: "Rooms, reservations, housekeeping and dynamic rates."
  },
  {
    id: "restaurant",
    name: "Restaurant",
    group: GROUPS.industry,
    status: "planned",
    packages: ["@nabasolution/restaurant"],
    capabilities: ["menus", "orders", "tables", "kitchen"],
    dependencies: ["retail-pos", "inventory-warehouse"],
    description: "Menus, table orders, kitchen flow and ingredient inventory."
  },
  {
    id: "agriculture",
    name: "Agriculture",
    group: GROUPS.industry,
    status: "planned",
    packages: ["@nabasolution/agriculture"],
    capabilities: ["farms", "crops", "harvests", "inputs"],
    dependencies: ["inventory-warehouse", "supply-chain"],
    description: "Farm records, crop cycles, harvests and input tracking."
  },
  {
    id: "automotive",
    name: "Automotive",
    group: GROUPS.industry,
    status: "planned",
    packages: ["@nabasolution/automotive"],
    capabilities: ["vehicles", "parts", "service-jobs", "warranty"],
    dependencies: ["manufacturing", "inventory-warehouse"],
    description: "Vehicle records, parts catalogs, service jobs and warranties."
  },
  {
    id: "travel",
    name: "Travel",
    group: GROUPS.industry,
    status: "planned",
    packages: ["@nabasolution/travel"],
    capabilities: ["itineraries", "bookings", "suppliers", "ticketing"],
    dependencies: ["billing-subscription", "crm"],
    description: "Itineraries, bookings, supplier inventory and ticketing."
  },
  {
    id: "insurance",
    name: "Insurance",
    group: GROUPS.industry,
    status: "planned",
    packages: ["@nabasolution/insurance"],
    capabilities: ["policies", "claims", "underwriting", "premiums"],
    dependencies: ["crm", "financial-management", "fraud-risk"],
    description: "Policies, claims, underwriting and premium accounting."
  },
  {
    id: "banking-operations",
    name: "Banking Operations",
    group: GROUPS.industry,
    status: "planned",
    packages: ["@nabasolution/banking-operations"],
    capabilities: ["accounts", "transactions", "kyc", "statements"],
    dependencies: ["financial-management", "fraud-risk"],
    description: "Account operations, transactions, KYC and statements."
  },
  {
    id: "fleet",
    name: "Fleet",
    group: GROUPS.industry,
    status: "planned",
    packages: ["@nabasolution/fleet"],
    capabilities: ["vehicles", "drivers", "telematics", "fuel"],
    dependencies: ["logistics", "asset-maintenance"],
    description: "Fleet vehicles, drivers, telematics and fuel management."
  },
  {
    id: "media",
    name: "Media",
    group: GROUPS.industry,
    status: "planned",
    packages: ["@nabasolution/media"],
    capabilities: ["assets", "rights", "distribution", "campaigns"],
    dependencies: ["advertising-affiliate", "billing-subscription"],
    description: "Media assets, rights, distribution and campaign delivery."
  },
  {
    id: "events-ticketing",
    name: "Events & Ticketing",
    group: GROUPS.industry,
    status: "planned",
    packages: ["@nabasolution/events-ticketing"],
    capabilities: ["events", "venues", "tickets", "check-in"],
    dependencies: ["commerce", "payment-management"],
    description: "Events, venues, ticket sales and check-in."
  },
  {
    id: "nonprofit",
    name: "Nonprofit",
    group: GROUPS.industry,
    status: "planned",
    packages: ["@nabasolution/nonprofit"],
    capabilities: ["donors", "donations", "grants", "programs"],
    dependencies: ["crm", "financial-management"],
    description: "Donors, donations, grants and program reporting."
  },
  {
    id: "professional-services",
    name: "Professional Services",
    group: GROUPS.industry,
    status: "planned",
    packages: ["@nabasolution/professional-services"],
    capabilities: ["engagements", "time", "billing", "utilization"],
    dependencies: ["crm", "workflow-bpm"],
    description: "Client engagements, time capture, billing and utilization."
  },
  {
    id: "telecom",
    name: "Telecom",
    group: GROUPS.industry,
    status: "planned",
    packages: ["@nabasolution/telecom"],
    capabilities: ["subscribers", "plans", "usage", "provisioning"],
    dependencies: ["billing-subscription", "support"],
    description: "Subscribers, plans, usage rating and service provisioning."
  },
  {
    id: "utilities",
    name: "Utilities",
    group: GROUPS.industry,
    status: "planned",
    packages: ["@nabasolution/utilities"],
    capabilities: ["meters", "readings", "billing", "outages"],
    dependencies: ["billing-subscription", "field-service"],
    description: "Meters, readings, utility billing and outage management."
  },
  {
    id: "freight",
    name: "Freight",
    group: GROUPS.industry,
    status: "planned",
    packages: ["@nabasolution/freight"],
    capabilities: ["loads", "carriers", "rates", "dispatch"],
    dependencies: ["logistics", "fleet"],
    description: "Loads, carrier rates, dispatch and freight settlement."
  },
  {
    id: "community",
    name: "Community",
    group: GROUPS.industry,
    status: "planned",
    packages: ["@nabasolution/community"],
    capabilities: ["members", "forums", "moderation", "events"],
    dependencies: ["crm", "support"],
    description: "Members, forums, moderation and community events."
  }
];

export const DOMAIN_CATALOG: DomainCatalogEntry[] = DOMAIN_SEEDS.map((seed) => ({
  id: seed.id,
  name: seed.name,
  group: seed.group,
  description: seed.description,
  status: seed.status,
  packages: [...seed.packages],
  capabilities: [...seed.capabilities],
  dependencies: [...(seed.dependencies ?? [])],
  countries: ["*"]
}));

/* -------------------------------------------------------------------------- */
/* Presets                                                                    */
/* -------------------------------------------------------------------------- */

const STORE_MODULES = [
  "@nabasolution/commerce",
  "@nabasolution/inventory",
  "@nabasolution/payment",
  "@nabasolution/accounting"
];

export const SOLUTION_PRESETS: SolutionPreset[] = [
  {
    id: "ecommerce",
    name: "E-commerce",
    description: "Country-aware storefront: catalog, cart, checkout, payments and accounting.",
    modules: ["@nabasolution/auth", ...STORE_MODULES],
    optional: ["@nabasolution/email-resend"]
  },
  {
    id: "marketplace",
    name: "Marketplace",
    description: "Multi-seller commerce foundation with payments, inventory and auth.",
    modules: ["@nabasolution/auth", ...STORE_MODULES],
    optional: ["@nabasolution/email-resend"]
  },
  {
    id: "saas",
    name: "SaaS",
    description: "Authenticated application shell with optional billing and accounting.",
    modules: ["@nabasolution/auth"],
    optional: ["@nabasolution/payment", "@nabasolution/accounting", "@nabasolution/email-resend"]
  },
  {
    id: "crm",
    name: "CRM",
    description: "Accounts, contacts, lead conversion, deal pipelines and activity tracking.",
    modules: ["@nabasolution/auth", "@nabasolution/crm"],
    optional: ["@nabasolution/email-resend"]
  },
  {
    id: "erp",
    name: "ERP",
    description:
      "Integrated commerce, CRM, procurement, manufacturing, HR, payroll, stock, payment and accounting operations.",
    modules: [
      "@nabasolution/auth",
      "@nabasolution/crm",
      "@nabasolution/procurement",
      "@nabasolution/manufacturing",
      "@nabasolution/hrm",
      "@nabasolution/payroll",
      ...STORE_MODULES
    ],
    optional: ["@nabasolution/email-resend"]
  },
  {
    id: "procurement",
    name: "Procurement",
    description: "Suppliers, requisitions, RFQs, purchase orders, receiving and invoice matching.",
    modules: ["@nabasolution/auth", "@nabasolution/procurement"],
    optional: ["@nabasolution/email-resend"]
  },
  {
    id: "manufacturing",
    name: "Manufacturing",
    description: "Work centers, BOMs, routings, work orders, production reporting and quality.",
    modules: [
      "@nabasolution/auth",
      "@nabasolution/inventory",
      "@nabasolution/manufacturing"
    ],
    optional: ["@nabasolution/email-resend"]
  },
  {
    id: "hrm",
    name: "HR & Payroll",
    description: "Employees, departments, contracts, attendance, leave, salary structures and payslips.",
    modules: ["@nabasolution/auth", "@nabasolution/hrm", "@nabasolution/payroll"],
    optional: ["@nabasolution/email-resend"]
  },
  {
    id: "lms",
    name: "LMS",
    description: "Authenticated learning platform foundation.",
    modules: ["@nabasolution/auth"],
    optional: ["@nabasolution/email-resend"]
  },
  {
    id: "booking",
    name: "Booking",
    description: "Reservable inventory with checkout, payments and accounting.",
    modules: [...STORE_MODULES],
    optional: ["@nabasolution/email-resend"]
  },
  {
    id: "logistics",
    name: "Logistics",
    description: "Stock and fulfillment foundation with optional payments and accounting.",
    modules: ["@nabasolution/inventory"],
    optional: ["@nabasolution/payment", "@nabasolution/accounting", "@nabasolution/email-resend"]
  }
];

/* -------------------------------------------------------------------------- */
/* Provider catalog                                                           */
/* -------------------------------------------------------------------------- */

export const PROVIDER_CATALOG: ProviderCatalogEntry[] = [
  {
    id: "bkash",
    kind: "payment",
    label: "bKash",
    package: "@nabasolution/payment-bkash",
    exportName: "bkashProvider",
    countries: ["BD"],
    sandbox: true
  },
  {
    id: "nagad",
    kind: "payment",
    label: "Nagad",
    package: "@nabasolution/payment-nagad",
    exportName: "nagadProvider",
    countries: ["BD"],
    sandbox: true
  },
  {
    id: "sslcommerz",
    kind: "payment",
    label: "SSLCommerz",
    package: "@nabasolution/payment-sslcommerz",
    exportName: "sslcommerzProvider",
    countries: ["BD"],
    sandbox: true
  },
  {
    id: "stripe",
    kind: "payment",
    label: "Stripe",
    package: "@nabasolution/payment-stripe",
    exportName: "stripeProvider",
    countries: ["US", "GB", "CA", "AE", "SG", "IN"],
    sandbox: true
  },
  {
    id: "paypal",
    kind: "payment",
    label: "PayPal",
    package: "@nabasolution/payment-paypal",
    exportName: "paypalProvider",
    countries: ["US", "GB", "CA", "AE", "SG", "SA"],
    sandbox: true
  },
  {
    id: "googlepay",
    kind: "payment",
    label: "Google Pay",
    package: "@nabasolution/payment-googlepay",
    exportName: "googlePayProvider",
    countries: ["US", "GB", "CA", "IN", "SG"],
    sandbox: true
  },
  {
    id: "pathao",
    kind: "shipping",
    label: "Pathao",
    package: "@nabasolution/shipping-pathao",
    exportName: "pathaoProvider",
    countries: ["BD"],
    sandbox: true
  },
  {
    id: "steadfast",
    kind: "shipping",
    label: "Steadfast",
    package: "@nabasolution/shipping-steadfast",
    exportName: "steadfastProvider",
    countries: ["BD"],
    sandbox: true
  },
  {
    id: "usps",
    kind: "shipping",
    label: "USPS",
    package: "@nabasolution/shipping-usps",
    exportName: "uspsProvider",
    countries: ["US"],
    sandbox: true
  },
  {
    id: "ups",
    kind: "shipping",
    label: "UPS",
    package: "@nabasolution/shipping-ups",
    exportName: "upsProvider",
    countries: ["US", "GB", "CA", "AE", "IN", "SG", "SA"],
    sandbox: true
  },
  {
    id: "fedex",
    kind: "shipping",
    label: "FedEx",
    package: "@nabasolution/shipping-fedex",
    exportName: "fedexProvider",
    countries: ["US", "GB", "CA", "AE", "IN", "SG", "SA"],
    sandbox: true
  },
  {
    id: "bulksms",
    kind: "sms",
    label: "BulkSMS",
    package: "@nabasolution/sms-bulksms",
    exportName: "bulksmsProvider",
    countries: ["BD"],
    sandbox: true
  },
  {
    id: "twilio",
    kind: "sms",
    label: "Twilio",
    package: "@nabasolution/sms-twilio",
    exportName: "twilioProvider",
    countries: ["US", "GB", "CA", "AE", "IN", "SG", "SA", "AU"],
    sandbox: true
  },
  {
    id: "resend",
    kind: "email",
    label: "Resend",
    package: "@nabasolution/email-resend",
    exportName: "resendProvider",
    countries: ["*"],
    sandbox: true
  }
];

/* -------------------------------------------------------------------------- */
/* Assembled registry                                                         */
/* -------------------------------------------------------------------------- */

export const builtinRegistryData: Registry = {
  schemaVersion: 1,
  generatedAt: REGISTRY_GENERATED_AT,
  packages: PACKAGE_MANIFESTS,
  domains: DOMAIN_CATALOG,
  presets: SOLUTION_PRESETS,
  providers: PROVIDER_CATALOG,
  countries: COUNTRY_DEFINITIONS
};
