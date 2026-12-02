import { defineConfig } from "@nabasolution/core";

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
  modules: ["@nabasolution/core","@nabasolution/accounting","@nabasolution/auth-oidc","@nabasolution/auth","@nabasolution/inventory","@nabasolution/payment","@nabasolution/tax","@nabasolution/commerce","@nabasolution/country-us","@nabasolution/persistence","@nabasolution/database-postgres","@nabasolution/payment-googlepay","@nabasolution/payment-paypal","@nabasolution/payment-stripe","@nabasolution/runtime","@nabasolution/shipping-fedex","@nabasolution/shipping-ups","@nabasolution/shipping-usps","@nabasolution/sms-twilio"],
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
