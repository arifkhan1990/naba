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
} from "@naba/core";
import { createRegistry } from "@naba/core";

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
  pkg("@naba/core", "core", "Core contracts"),
  pkg("@naba/runtime", "runtime", "Runtime", { dependencies: { "@naba/core": "^0.1.0" } }),
  pkg("@naba/cli", "devtool", "CLI", { dependencies: { "@naba/core": "^0.1.0" } }),
  pkg("@naba/inventory", "business-domain", "Inventory", {
    dependencies: { "@naba/core": "^0.1.0" },
    provides: ["inventory.stock"],
  }),
  pkg("@naba/payment", "business-domain", "Payments", {
    dependencies: { "@naba/core": "^0.1.0" },
    provides: ["payment.intents"],
  }),
  pkg("@naba/commerce", "business-domain", "Commerce", {
    dependencies: { "@naba/core": "^0.1.0", "@naba/inventory": "^0.1.0", "@naba/payment": "^0.1.0" },
    provides: ["commerce.orders"],
  }),
  pkg("@naba/accounting", "business-domain", "Accounting", {
    dependencies: { "@naba/core": "^0.1.0" },
    provides: ["accounting.ledger"],
  }),
  pkg("@naba/auth", "security", "Auth", {
    dependencies: { "@naba/core": "^0.1.0" },
    provides: ["auth.tokens"],
  }),
  pkg("@naba/auth-oidc", "security", "OIDC verifier", {
    dependencies: { "@naba/core": "^0.1.0" },
    provides: ["auth.oidc"],
  }),
  pkg("@naba/subscriptions", "business-domain", "Subscriptions (planned)", {
    maturity: "planned",
    implemented: false,
    provides: ["billing.recurring"],
  }),
  pkg("@naba/payroll", "business-domain", "Payroll (planned)", {
    maturity: "planned",
    implemented: false,
    provides: ["hr.payroll"],
  }),
  pkg("@naba/database-sqlite", "backend", "SQLite", { dependencies: { "@naba/core": "^0.1.0" } }),
  pkg("@naba/database-postgres", "backend", "PostgreSQL state store", {
    dependencies: { "@naba/core": "^0.1.0", "@naba/persistence": "^0.1.0" },
  }),
  pkg("@naba/persistence", "backend", "State store primitives", {
    dependencies: { "@naba/core": "^0.1.0" },
  }),
  pkg("@naba/tax", "backend", "Tax engine", { dependencies: { "@naba/core": "^0.1.0" } }),
  pkg("@naba/country-bd", "country", "Bangladesh pack", {
    countries: ["BD"],
    dependencies: { "@naba/core": "^0.1.0" },
  }),
  pkg("@naba/country-us", "country", "US pack", {
    countries: ["US"],
    dependencies: { "@naba/core": "^0.1.0" },
  }),
  pkg("@naba/payment-bkash", "integration", "bKash", { countries: ["BD"] }),
  pkg("@naba/payment-nagad", "integration", "Nagad", { countries: ["BD"] }),
  pkg("@naba/payment-sslcommerz", "integration", "SSLCommerz", { countries: ["BD"] }),
  pkg("@naba/payment-stripe", "integration", "Stripe", { countries: ["US", "GB"] }),
  pkg("@naba/payment-paypal", "integration", "PayPal", { countries: ["US", "GB"] }),
  pkg("@naba/payment-googlepay", "integration", "Google Pay", { countries: ["US", "GB"] }),
  pkg("@naba/shipping-pathao", "integration", "Pathao", { countries: ["BD"] }),
  pkg("@naba/shipping-steadfast", "integration", "Steadfast", { countries: ["BD"] }),
  pkg("@naba/shipping-usps", "integration", "USPS", { countries: ["US"] }),
  pkg("@naba/shipping-ups", "integration", "UPS", { countries: ["US"] }),
  pkg("@naba/shipping-fedex", "integration", "FedEx", { countries: ["US"] }),
  pkg("@naba/sms-bulksms", "integration", "BulkSMS BD", { countries: ["BD"] }),
  pkg("@naba/sms-twilio", "integration", "Twilio", { countries: ["US"] }),
  pkg("@naba/email-resend", "integration", "Resend", { countries: ["*"] }),
];

const providers: ProviderCatalogEntry[] = [
  { id: "bkash", kind: "payment", label: "bKash", package: "@naba/payment-bkash", exportName: "bkashProvider", countries: ["BD"], sandbox: true },
  { id: "nagad", kind: "payment", label: "Nagad", package: "@naba/payment-nagad", exportName: "nagadProvider", countries: ["BD"], sandbox: true },
  { id: "sslcommerz", kind: "payment", label: "SSLCommerz", package: "@naba/payment-sslcommerz", exportName: "sslcommerzProvider", countries: ["BD"], sandbox: true },
  { id: "stripe", kind: "payment", label: "Stripe", package: "@naba/payment-stripe", exportName: "stripeProvider", countries: ["US", "GB"], sandbox: true },
  { id: "paypal", kind: "payment", label: "PayPal", package: "@naba/payment-paypal", exportName: "paypalProvider", countries: ["US", "GB"], sandbox: true },
  { id: "googlepay", kind: "payment", label: "Google Pay", package: "@naba/payment-googlepay", exportName: "googlePayProvider", countries: ["US", "GB"], sandbox: true },
  { id: "pathao", kind: "shipping", label: "Pathao", package: "@naba/shipping-pathao", exportName: "pathaoProvider", countries: ["BD"], sandbox: true },
  { id: "steadfast", kind: "shipping", label: "Steadfast", package: "@naba/shipping-steadfast", exportName: "steadfastProvider", countries: ["BD"], sandbox: true },
  { id: "usps", kind: "shipping", label: "USPS", package: "@naba/shipping-usps", exportName: "uspsProvider", countries: ["US"], sandbox: true },
  { id: "ups", kind: "shipping", label: "UPS", package: "@naba/shipping-ups", exportName: "upsProvider", countries: ["US"], sandbox: true },
  { id: "fedex", kind: "shipping", label: "FedEx", package: "@naba/shipping-fedex", exportName: "fedexProvider", countries: ["US"], sandbox: true },
  { id: "bulksms", kind: "sms", label: "BulkSMS BD", package: "@naba/sms-bulksms", exportName: "bulksmsProvider", countries: ["BD"], sandbox: true },
  { id: "twilio", kind: "sms", label: "Twilio", package: "@naba/sms-twilio", exportName: "twilioProvider", countries: ["US"], sandbox: true },
  { id: "resend", kind: "email", label: "Resend", package: "@naba/email-resend", exportName: "resendProvider", countries: ["*"], sandbox: true },
];

const ecommerce: SolutionPreset = {
  id: "ecommerce",
  name: "E-commerce",
  description: "Storefront, catalog, stock, payments and ledger",
  modules: ["@naba/inventory", "@naba/payment", "@naba/commerce", "@naba/accounting"],
  optional: ["subscriptions"],
};

const domains: DomainCatalogEntry[] = [
  {
    id: "commerce",
    name: "Commerce",
    group: "Sales",
    description: "Catalog, carts, checkout and orders",
    status: "implemented",
    packages: ["@naba/commerce"],
    capabilities: ["commerce.orders", "commerce.catalog"],
    dependencies: ["@naba/inventory", "@naba/payment"],
    countries: ["*"],
  },
  {
    id: "inventory",
    name: "Inventory",
    group: "Operations",
    description: "Stock levels, reservations and restocking",
    status: "implemented",
    packages: ["@naba/inventory"],
    capabilities: ["inventory.stock"],
    dependencies: ["@naba/core"],
    countries: ["*"],
  },
  {
    id: "payments",
    name: "Payments",
    group: "Finance",
    description: "Payment intents, verification and refunds",
    status: "implemented",
    packages: ["@naba/payment"],
    capabilities: ["payment.intents"],
    dependencies: ["@naba/core"],
    countries: ["*"],
  },
  {
    id: "accounting",
    name: "Accounting",
    group: "Finance",
    description: "Journals and trial balance",
    status: "implemented",
    packages: ["@naba/accounting"],
    capabilities: ["accounting.ledger"],
    dependencies: ["@naba/core"],
    countries: ["*"],
  },
  {
    id: "auth",
    name: "Authentication",
    group: "Security",
    description: "Signed tokens and API auth",
    status: "implemented",
    packages: ["@naba/auth"],
    capabilities: ["auth.tokens"],
    dependencies: ["@naba/core"],
    countries: ["*"],
  },
  {
    id: "subscriptions",
    name: "Subscriptions",
    group: "Finance",
    description: "Recurring billing and subscription plans",
    status: "planned",
    packages: ["@naba/subscriptions"],
    capabilities: ["billing.recurring"],
    dependencies: ["@naba/payment"],
    countries: ["*"],
  },
  {
    id: "payroll",
    name: "Payroll",
    group: "People",
    description: "Salaries, payslips and payroll runs",
    status: "planned",
    packages: ["@naba/payroll"],
    capabilities: ["hr.payroll"],
    dependencies: ["@naba/core"],
    countries: ["*"],
  },
  {
    id: "crm",
    name: "CRM",
    group: "Sales",
    description: "Contacts, pipelines and customer activity",
    status: "planned",
    packages: ["@naba/crm"],
    capabilities: ["crm.pipeline"],
    dependencies: ["@naba/core"],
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
  const countryPackage = country.code === "BD" ? "@naba/country-bd" : "@naba/country-us";
  const providerPackages = [...payments, ...shipping, ...sms].map(
    (id) => registry.getProvider(id)?.package ?? id
  );
  const names = [
    "@naba/core",
    "@naba/runtime",
    countryPackage,
    "@naba/inventory",
    "@naba/payment",
    ...payments.map((id) => registry.getProvider(id)?.package).filter((value): value is string => Boolean(value)),
    "@naba/accounting",
    "@naba/commerce",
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
  const names = ["@naba/database-postgres", "@naba/tax"];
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
