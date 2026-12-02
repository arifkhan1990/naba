import { defineConfig } from "@naba/core";

export const config = defineConfig({
  app: {
    name: "demo-store",
    version: "0.2.0",
    environment: (process.env.NABA_ENV ?? "development") as "development" | "production" | "test",
  },
  country: {
    primary: "BD",
    supported: ["BD"],
  },
  frontend: { framework: "react" },
  database: { provider: "postgresql" },
  architecture: "modular-monolith",
  modules: ["@naba/core","@naba/accounting","@naba/auth-oidc","@naba/auth","@naba/inventory","@naba/payment","@naba/tax","@naba/commerce","@naba/country-bd","@naba/persistence","@naba/database-postgres","@naba/payment-bkash","@naba/payment-nagad","@naba/payment-sslcommerz","@naba/runtime","@naba/shipping-pathao","@naba/shipping-steadfast","@naba/sms-bulksms"],
  integrations: {
    payments: ["bkash","nagad","sslcommerz"],
    shipping: ["pathao","steadfast"],
    sms: ["bulksms"],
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
