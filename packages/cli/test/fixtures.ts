/** Deterministic registry fixture for CLI unit tests (no network, no core runtime). */

import type {
  CountryDefinition,
  DomainCatalogEntry,
  InstallPlan,
  NabaRegistry,
  NabaPackageMeta,
  PackageManifest,
  ProviderCatalogEntry,
  Registry,
  ResolvedPackage,
  SolutionPreset,
} from "@nabasolution/core";
import { createRegistry } from "@nabasolution/core";

export const BD: CountryDefinition = {
  code: "BD",
  name: "Bangladesh",
  flag: "🇧🇩",
  currency: "BDT",
  locale: "bn-BD",
  timezone: "Asia/Dhaka",
  phonePrefix: "+880",
  postalCode: { pattern: "^\\d{4}$", example: "1205" },
  tax: { label: "VAT", rate: 0.15, inclusive: false },
  addressFormat: ["address", "postalCode"],
  payments: ["bkash", "nagad"],
  shipping: ["pathao", "steadfast"],
  sms: ["bulksms"],
  fiscalYearStart: "07-01",
};

export const US: CountryDefinition = {
  code: "US",
  name: "United States",
  flag: "🇺🇸",
  currency: "USD",
  locale: "en-US",
  timezone: "America/New_York",
  phonePrefix: "+1",
  postalCode: { pattern: "^\\d{5}$", example: "10001" },
  tax: { label: "Sales Tax", rate: 0, inclusive: false },
  addressFormat: ["address", "postalCode"],
  payments: ["stripe", "paypal"],
  shipping: ["usps", "ups"],
  sms: ["twilio"],
};

function meta(type: NabaPackageMeta["type"], extra?: Partial<NabaPackageMeta>): NabaPackageMeta {
  return {
    apiVersion: "1",
    type,
    maturity: "stable",
    implemented: true,
    ...extra,
  };
}

function pkg(
  name: string,
  type: NabaPackageMeta["type"],
  description: string,
  extra?: Partial<NabaPackageMeta>
): PackageManifest {
  return {
    name,
    version: "0.1.0",
    description,
    naba: meta(type, extra),
  };
}

const packages: PackageManifest[] = [
  pkg("@nabasolution/core", "core", "Core contracts"),
  pkg("@nabasolution/runtime", "runtime", "Runtime", { dependencies: { "@nabasolution/core": "^0.1.0" } }),
  pkg("@nabasolution/cli", "devtool", "CLI", { dependencies: { "@nabasolution/core": "^0.1.0" } }),
  pkg("@nabasolution/inventory", "business-domain", "Inventory", {
    dependencies: { "@nabasolution/core": "^0.1.0" },
    provides: ["inventory.stock"],
  }),
  pkg("@nabasolution/payment", "business-domain", "Payments", {
    dependencies: { "@nabasolution/core": "^0.1.0" },
    provides: ["payment.intents"],
  }),
  pkg("@nabasolution/commerce", "business-domain", "Commerce", {
    dependencies: { "@nabasolution/core": "^0.1.0", "@nabasolution/inventory": "^0.1.0", "@nabasolution/payment": "^0.1.0" },
    provides: ["commerce.orders"],
  }),
  pkg("@nabasolution/accounting", "business-domain", "Accounting", {
    dependencies: { "@nabasolution/core": "^0.1.0" },
    provides: ["accounting.ledger"],
  }),
  pkg("@nabasolution/auth", "security", "Auth", {
    dependencies: { "@nabasolution/core": "^0.1.0" },
    provides: ["auth.tokens"],
  }),
  pkg("@nabasolution/auth-oidc", "security", "OIDC verifier", {
    dependencies: { "@nabasolution/core": "^0.1.0" },
    provides: ["auth.oidc"],
  }),
  pkg("@nabasolution/subscriptions", "business-domain", "Subscriptions (planned)", {
    maturity: "planned",
    implemented: false,
    provides: ["billing.recurring"],
  }),
  pkg("@nabasolution/payroll", "business-domain", "Payroll (planned)", {
    maturity: "planned",
    implemented: false,
    provides: ["hr.payroll"],
  }),
  pkg("@nabasolution/database-sqlite", "backend", "SQLite", { dependencies: { "@nabasolution/core": "^0.1.0" } }),
  pkg("@nabasolution/database-postgres", "backend", "PostgreSQL state store", {
    dependencies: { "@nabasolution/core": "^0.1.0", "@nabasolution/persistence": "^0.1.0" },
  }),
  pkg("@nabasolution/persistence", "backend", "State store primitives", {
    dependencies: { "@nabasolution/core": "^0.1.0" },
  }),
  pkg("@nabasolution/tax", "backend", "Tax engine", { dependencies: { "@nabasolution/core": "^0.1.0" } }),
  pkg("@nabasolution/country-bd", "country", "Bangladesh pack", {
    countries: ["BD"],
    dependencies: { "@nabasolution/core": "^0.1.0" },
  }),
  pkg("@nabasolution/country-us", "country", "US pack", {
    countries: ["US"],
    dependencies: { "@nabasolution/core": "^0.1.0" },
  }),
  pkg("@nabasolution/payment-bkash", "integration", "bKash", { countries: ["BD"] }),
  pkg("@nabasolution/payment-nagad", "integration", "Nagad", { countries: ["BD"] }),
  pkg("@nabasolution/payment-sslcommerz", "integration", "SSLCommerz", { countries: ["BD"] }),
  pkg("@nabasolution/payment-stripe", "integration", "Stripe", { countries: ["US", "GB"] }),
  pkg("@nabasolution/payment-paypal", "integration", "PayPal", { countries: ["US", "GB"] }),
  pkg("@nabasolution/payment-googlepay", "integration", "Google Pay", { countries: ["US", "GB"] }),
  pkg("@nabasolution/shipping-pathao", "integration", "Pathao", { countries: ["BD"] }),
  pkg("@nabasolution/shipping-steadfast", "integration", "Steadfast", { countries: ["BD"] }),
  pkg("@nabasolution/shipping-usps", "integration", "USPS", { countries: ["US"] }),
  pkg("@nabasolution/shipping-ups", "integration", "UPS", { countries: ["US"] }),
  pkg("@nabasolution/shipping-fedex", "integration", "FedEx", { countries: ["US"] }),
  pkg("@nabasolution/sms-bulksms", "integration", "BulkSMS BD", { countries: ["BD"] }),
  pkg("@nabasolution/sms-twilio", "integration", "Twilio", { countries: ["US"] }),
  pkg("@nabasolution/email-resend", "integration", "Resend", { countries: ["*"] }),
];

const providers: ProviderCatalogEntry[] = [
  { id: "bkash", kind: "payment", label: "bKash", package: "@nabasolution/payment-bkash", exportName: "bkashProvider", countries: ["BD"], sandbox: true },
  { id: "nagad", kind: "payment", label: "Nagad", package: "@nabasolution/payment-nagad", exportName: "nagadProvider", countries: ["BD"], sandbox: true },
  { id: "sslcommerz", kind: "payment", label: "SSLCommerz", package: "@nabasolution/payment-sslcommerz", exportName: "sslcommerzProvider", countries: ["BD"], sandbox: true },
  { id: "stripe", kind: "payment", label: "Stripe", package: "@nabasolution/payment-stripe", exportName: "stripeProvider", countries: ["US", "GB"], sandbox: true },
  { id: "paypal", kind: "payment", label: "PayPal", package: "@nabasolution/payment-paypal", exportName: "paypalProvider", countries: ["US", "GB"], sandbox: true },
  { id: "googlepay", kind: "payment", label: "Google Pay", package: "@nabasolution/payment-googlepay", exportName: "googlePayProvider", countries: ["US", "GB"], sandbox: true },
  { id: "pathao", kind: "shipping", label: "Pathao", package: "@nabasolution/shipping-pathao", exportName: "pathaoProvider", countries: ["BD"], sandbox: true },
  { id: "steadfast", kind: "shipping", label: "Steadfast", package: "@nabasolution/shipping-steadfast", exportName: "steadfastProvider", countries: ["BD"], sandbox: true },
  { id: "usps", kind: "shipping", label: "USPS", package: "@nabasolution/shipping-usps", exportName: "uspsProvider", countries: ["US"], sandbox: true },
  { id: "ups", kind: "shipping", label: "UPS", package: "@nabasolution/shipping-ups", exportName: "upsProvider", countries: ["US"], sandbox: true },
  { id: "fedex", kind: "shipping", label: "FedEx", package: "@nabasolution/shipping-fedex", exportName: "fedexProvider", countries: ["US"], sandbox: true },
  { id: "bulksms", kind: "sms", label: "BulkSMS BD", package: "@nabasolution/sms-bulksms", exportName: "bulksmsProvider", countries: ["BD"], sandbox: true },
  { id: "twilio", kind: "sms", label: "Twilio", package: "@nabasolution/sms-twilio", exportName: "twilioProvider", countries: ["US"], sandbox: true },
  { id: "resend", kind: "email", label: "Resend", package: "@nabasolution/email-resend", exportName: "resendProvider", countries: ["*"], sandbox: true },
];

const ecommerce: SolutionPreset = {
  id: "ecommerce",
  name: "E-commerce",
  description: "Storefront, catalog, stock, payments and ledger",
  modules: ["@nabasolution/inventory", "@nabasolution/payment", "@nabasolution/commerce", "@nabasolution/accounting"],
  optional: ["subscriptions"],
};

const domains: DomainCatalogEntry[] = [
  {
    id: "commerce",
    name: "Commerce",
    group: "Sales",
    description: "Catalog, carts, checkout and orders",
    status: "implemented",
    packages: ["@nabasolution/commerce"],
    capabilities: ["commerce.orders", "commerce.catalog"],
    dependencies: ["@nabasolution/inventory", "@nabasolution/payment"],
    countries: ["*"],
  },
  {
    id: "inventory",
    name: "Inventory",
    group: "Operations",
    description: "Stock levels, reservations and restocking",
    status: "implemented",
    packages: ["@nabasolution/inventory"],
    capabilities: ["inventory.stock"],
    dependencies: ["@nabasolution/core"],
    countries: ["*"],
  },
  {
    id: "payments",
    name: "Payments",
    group: "Finance",
    description: "Payment intents, verification and refunds",
    status: "implemented",
    packages: ["@nabasolution/payment"],
    capabilities: ["payment.intents"],
    dependencies: ["@nabasolution/core"],
    countries: ["*"],
  },
  {
    id: "accounting",
    name: "Accounting",
    group: "Finance",
    description: "Journals and trial balance",
    status: "implemented",
    packages: ["@nabasolution/accounting"],
    capabilities: ["accounting.ledger"],
    dependencies: ["@nabasolution/core"],
    countries: ["*"],
  },
  {
    id: "auth",
    name: "Authentication",
    group: "Security",
    description: "Signed tokens and API auth",
    status: "implemented",
    packages: ["@nabasolution/auth"],
    capabilities: ["auth.tokens"],
    dependencies: ["@nabasolution/core"],
    countries: ["*"],
  },
  {
    id: "subscriptions",
    name: "Subscriptions",
    group: "Finance",
    description: "Recurring billing and subscription plans",
    status: "planned",
    packages: ["@nabasolution/subscriptions"],
    capabilities: ["billing.recurring"],
    dependencies: ["@nabasolution/payment"],
    countries: ["*"],
  },
  {
    id: "payroll",
    name: "Payroll",
    group: "People",
    description: "Salaries, payslips and payroll runs",
    status: "planned",
    packages: ["@nabasolution/payroll"],
    capabilities: ["hr.payroll"],
    dependencies: ["@nabasolution/core"],
    countries: ["*"],
  },
  {
    id: "crm",
    name: "CRM",
    group: "Sales",
    description: "Contacts, pipelines and customer activity",
    status: "planned",
    packages: ["@nabasolution/crm"],
    capabilities: ["crm.pipeline"],
    dependencies: ["@nabasolution/core"],
    countries: ["*"],
  },
];

export const fixtureRegistryData: Registry = {
  schemaVersion: 1,
  generatedAt: "2026-01-01T00:00:00.000Z",
  packages,
  domains,
  presets: [ecommerce],
  providers,
  countries: [BD, US],
};

export function fixtureRegistry(): NabaRegistry {
  return createRegistry(fixtureRegistryData);
}

function resolved(names: string[], reason: string, registry: NabaRegistry): ResolvedPackage[] {
  return names.map((name) => ({
    name,
    version: registry.getPackage(name)?.version ?? "0.1.0",
    reason: registry.getPackage(name) ? `${reason}: ${name}` : reason,
    kind: "required",
  }));
}

function planFor(
  country: CountryDefinition,
  payments: string[],
  shipping: string[],
  sms: string[],
  registry: NabaRegistry
): InstallPlan {
  const countryPackage = country.code === "BD" ? "@nabasolution/country-bd" : "@nabasolution/country-us";
  const providerPackages = [...payments, ...shipping, ...sms].map(
    (id) => registry.getProvider(id)?.package ?? id
  );
  const names = [
    "@nabasolution/core",
    "@nabasolution/runtime",
    countryPackage,
    "@nabasolution/inventory",
    "@nabasolution/payment",
    ...payments.map((id) => registry.getProvider(id)?.package).filter((value): value is string => Boolean(value)),
    "@nabasolution/accounting",
    "@nabasolution/commerce",
    ...shipping.map((id) => registry.getProvider(id)?.package).filter((value): value is string => Boolean(value)),
    ...sms.map((id) => registry.getProvider(id)?.package).filter((value): value is string => Boolean(value)),
  ];
  void providerPackages;
  return {
    ok: true,
    request: {
      country: country.code,
      preset: "ecommerce",
      frontend: "react",
      database: "sqlite",
      architecture: "modular-monolith",
      payments,
      shipping,
      sms,
    },
    country,
    preset: ecommerce,
    frontend: "react",
    database: "sqlite",
    architecture: "modular-monolith",
    required: resolved(names, "ecommerce preset", registry),
    optional: [],
    capabilities: ["commerce.orders", "inventory.stock", "payment.intents", "accounting.ledger"],
    warnings: [],
    errors: [],
  };
}

export function bdPlan(registry: NabaRegistry = fixtureRegistry()): InstallPlan {
  return planFor(BD, ["bkash"], ["pathao"], ["bulksms"], registry);
}

export function usPlan(registry: NabaRegistry = fixtureRegistry()): InstallPlan {
  return planFor(US, ["stripe", "paypal"], ["usps", "ups"], [], registry);
}

/** The same plan plus the v0.2 persistence and tax packages. */
export function withPersistence(plan: InstallPlan, registry: NabaRegistry): InstallPlan {
  const names = ["@nabasolution/database-postgres", "@nabasolution/tax"];
  const extra = names
    .filter((name) => !plan.required.some((pkg) => pkg.name === name))
    .map((name) => ({
      name,
      version: registry.getPackage(name)?.version ?? "0.1.0",
      reason: "v0.2 persistence",
      kind: "required" as const,
    }));
  return {
    ...plan,
    request: { ...plan.request, database: "postgresql" },
    database: "postgresql",
    required: [...plan.required, ...extra],
  };
}
