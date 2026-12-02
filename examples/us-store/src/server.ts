import { pathToFileURL } from "node:url";
import { defineConfig } from "@naba/core";
import { createApp } from "@naba/runtime";
import { createPostgresRuntime } from "@naba/database-postgres";
import { createTaxEngine } from "@naba/tax";
import { createInventoryModule } from "@naba/inventory";
import { createPaymentModule } from "@naba/payment";
import { createAccountingModule } from "@naba/accounting";
import { createCommerceModule } from "@naba/commerce";
import { createAuthGuard, createAuthModule } from "@naba/auth";
import { createOidcAuthorize, createOidcVerifier } from "@naba/auth-oidc";
import { seedProducts, seedStock } from "./seed.js";
import { countryDefinition } from "@naba/country-us";
import { stripeProvider } from "@naba/payment-stripe";
import { paypalProvider } from "@naba/payment-paypal";
import { googlePayProvider } from "@naba/payment-googlepay";
import { uspsProvider } from "@naba/shipping-usps";
import { upsProvider } from "@naba/shipping-ups";
import { fedexProvider } from "@naba/shipping-fedex";
import { twilioProvider } from "@naba/sms-twilio";

const config = defineConfig({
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


// Shared PostgreSQL services: state store, rate limiter, audit sink, writer lease.
// PGlite is the default; set DATABASE_URL for a server PostgreSQL.
const runtime = config.database?.provider === "postgresql"
  ? await createPostgresRuntime({
      dataDir: process.env.NABA_DATA_DIR ?? ".naba/data",
      connectionString: process.env.DATABASE_URL || undefined,
      rateLimit: { windowMs: 60_000, max: Number(process.env.NABA_RATE_LIMIT_MAX ?? 600) },
      singleWriter: process.env.NABA_ALLOW_MULTI_WRITER !== "1",
    })
  : undefined;
const store = runtime?.store;

const taxEngine = createTaxEngine({ country: countryDefinition });

const inventory = createInventoryModule({ seed: seedStock, store });
const payments = createPaymentModule({ providers: [stripeProvider, paypalProvider, googlePayProvider], store });
const accounting = createAccountingModule({ currency: "USD", store });
const commerce = createCommerceModule({ country: countryDefinition, seedProducts, shippingProviders: [uspsProvider, upsProvider, fedexProvider], store, taxEngine });
const auth = createAuthModule();
const adminGuards = {
  accounting: createAuthGuard(auth.service, { permission: "accounting.read" }),
  orders: createAuthGuard(auth.service, { permission: "orders.read" }),
  cancel: createAuthGuard(auth.service, { permission: "orders.cancel" }),
  payments: createAuthGuard(auth.service, { permission: "payments.read" }),
  paymentVerify: createAuthGuard(auth.service, { permission: "payments.verify" }),
  inventory: createAuthGuard(auth.service, { permission: "inventory.read" }),
  system: createAuthGuard(auth.service, { permission: "system.read" }),
};
const oidcConfigured = Boolean(
  process.env.NABA_OIDC_ISSUER &&
  process.env.NABA_OIDC_AUDIENCE &&
  process.env.NABA_OIDC_JWKS_URI
);
const oidcVerifier = oidcConfigured
  ? createOidcVerifier({
      issuer: process.env.NABA_OIDC_ISSUER!,
      audience: process.env.NABA_OIDC_AUDIENCE!,
      jwksUri: process.env.NABA_OIDC_JWKS_URI!,
      claimPaths: process.env.NABA_OIDC_TENANT_CLAIM
        ? { tenant: process.env.NABA_OIDC_TENANT_CLAIM }
        : undefined,
    })
  : undefined;
const oidcGuards = oidcVerifier
  ? {
      accounting: createOidcAuthorize(oidcVerifier, { permission: "accounting.read" }),
      orders: createOidcAuthorize(oidcVerifier, { permission: "orders.read" }),
      cancel: createOidcAuthorize(oidcVerifier, { permission: "orders.cancel" }),
      payments: createOidcAuthorize(oidcVerifier, { permission: "payments.read" }),
      paymentVerify: createOidcAuthorize(oidcVerifier, { permission: "payments.verify" }),
      inventory: createOidcAuthorize(oidcVerifier, { permission: "inventory.read" }),
      system: createOidcAuthorize(oidcVerifier, { permission: "system.read" }),
    }
  : undefined;
const requireAdminAuth = process.env.NABA_REQUIRE_ADMIN_AUTH === "1";
function adminGuardKey(request: Request): string | undefined {
  const url = new URL(request.url);
  if (url.pathname.startsWith("/api/accounting")) return "accounting";
  if (url.pathname.startsWith("/api/orders") && request.method === "GET") return "orders";
  if (url.pathname.startsWith("/api/orders/") && url.pathname.endsWith("/cancel")) return "cancel";
  if (url.pathname.startsWith("/api/payments/") && url.pathname.endsWith("/verify")) return "paymentVerify";
  if (url.pathname.startsWith("/api/payments") && request.method === "GET") return "payments";
  if (url.pathname === "/api/inventory" && request.method === "GET") return "inventory";
  if (url.pathname === "/api/routes") return "system";
  return undefined;
}
const authorize = requireAdminAuth
  ? async (request: Request) => {
      const key = adminGuardKey(request);
      if (!key) return undefined;
      if (oidcGuards) {
        const oidcGuard = (oidcGuards as Record<string, (request: Request) => Promise<Record<string, unknown>>>)[key];
        if (oidcGuard) return oidcGuard(request);
      }
      const hmacGuard = (adminGuards as Record<string, (authorization: string | null) => Record<string, unknown>>)[key];
      return hmacGuard ? hmacGuard(request.headers.get("authorization")) : undefined;
    }
  : undefined;
const oidcEnvCount = [
  process.env.NABA_OIDC_ISSUER,
  process.env.NABA_OIDC_AUDIENCE,
  process.env.NABA_OIDC_JWKS_URI,
].filter(Boolean).length;
if (oidcEnvCount > 0 && oidcEnvCount < 3) {
  throw new Error("OIDC is partially configured: set NABA_OIDC_ISSUER, NABA_OIDC_AUDIENCE and NABA_OIDC_JWKS_URI together, or none.");
}
export const app = createApp({
  config,
  modules: [inventory, payments, accounting, commerce, auth],
  authorize,
  rateLimiter: runtime?.rateLimiter,
  auditSink: runtime?.auditSink,
});
export const modules = app;
export async function shutdown(): Promise<void> {
  try {
    await app.close();
  } finally {
    await runtime?.close();
  }
}

// Provider handles exported for scripts and integration tests.
export const integrationProviders = {
  sms: [twilioProvider],
};

const isMain = process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  const port = Number(process.env.PORT ?? config.runtime?.port ?? 3000);
  const server = await app.listen(port, config.runtime?.host);
  console.log(`NABA app listening on ${server.url}`);
  const stop = (): void => { void shutdown().finally(() => process.exit(0)); };
  process.once("SIGTERM", stop);
  process.once("SIGINT", stop);
}
