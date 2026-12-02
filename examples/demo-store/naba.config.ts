import { defineConfig } from "@nabasolution/core";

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
  modules: ["@nabasolution/core","@nabasolution/accounting","@nabasolution/auth-oidc","@nabasolution/auth","@nabasolution/inventory","@nabasolution/payment","@nabasolution/tax","@nabasolution/commerce","@nabasolution/country-bd","@nabasolution/persistence","@nabasolution/database-postgres","@nabasolution/payment-bkash","@nabasolution/payment-nagad","@nabasolution/payment-sslcommerz","@nabasolution/runtime","@nabasolution/shipping-pathao","@nabasolution/shipping-steadfast","@nabasolution/sms-bulksms"],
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
