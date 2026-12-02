import { defineConfig } from "@naba/core";

export const config = defineConfig({
  app: {
    name: "us-store",
    version: "0.2.0",
    environment: (process.env.NABA_ENV ?? "development") as "development" | "production" | "test",
  },
  country: {
    primary: "US",
    supported: ["US"],
  },
  frontend: { framework: "react" },
  database: { provider: "postgresql" },
  architecture: "modular-monolith",
  modules: ["@naba/core","@naba/accounting","@naba/auth-oidc","@naba/auth","@naba/inventory","@naba/payment","@naba/tax","@naba/commerce","@naba/country-us","@naba/persistence","@naba/database-postgres","@naba/payment-googlepay","@naba/payment-paypal","@naba/payment-stripe","@naba/runtime","@naba/shipping-fedex","@naba/shipping-ups","@naba/shipping-usps","@naba/sms-twilio"],
  integrations: {
    payments: ["stripe","paypal","googlepay"],
    shipping: ["usps","ups","fedex"],
    sms: ["twilio"],
  },
  runtime: {
    port: 3000,
    host: "0.0.0.0",
    metrics: true,
    auditLog: process.env.NABA_AUDIT_LOG ?? ".naba/audit.log",
    rateLimit: {
      windowMs: 60_000,
      max: Number(process.env.NABA_RATE_LIMIT_MAX ?? 600),
      trustProxy: false,
    },
  },
});

export default config;
