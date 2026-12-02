/**
 * Static description of the provider packages that ship a live factory.
 *
 * The CLI deliberately does not import the adapter packages: it only needs to
 * know which environment variables enable live mode. Credential values are
 * never read here, only presence.
 */

export type ProviderMode = "live" | "sandbox" | "unsupported";

export interface LiveProviderSpec {
  id: string;
  kind: "payment" | "shipping" | "sms" | "email";
  package: string;
  factory: string;
  env: string[];
}

export const LIVE_PROVIDERS: LiveProviderSpec[] = [
  {
    id: "stripe",
    kind: "payment",
    package: "@nabasolution/payment-stripe",
    factory: "createStripeLiveProvider",
    env: ["STRIPE_SECRET_KEY", "STRIPE_SUCCESS_URL", "STRIPE_CANCEL_URL"],
  },
  {
    id: "bkash",
    kind: "payment",
    package: "@nabasolution/payment-bkash",
    factory: "createBkashLiveProvider",
    env: [
      "BKASH_APP_KEY",
      "BKASH_APP_SECRET",
      "BKASH_USERNAME",
      "BKASH_PASSWORD",
      "BKASH_BASE_URL",
    ],
  },
  {
    id: "sslcommerz",
    kind: "payment",
    package: "@nabasolution/payment-sslcommerz",
    factory: "createSslcommerzLiveProvider",
    env: ["SSLCZ_STORE_ID", "SSLCZ_STORE_PASSWORD", "SSLCZ_BASE_URL"],
  },
  {
    id: "pathao",
    kind: "shipping",
    package: "@nabasolution/shipping-pathao",
    factory: "createPathaoLiveProvider",
    env: ["PATHAO_CLIENT_ID", "PATHAO_CLIENT_SECRET", "PATHAO_BASE_URL"],
  },
  {
    id: "steadfast",
    kind: "shipping",
    package: "@nabasolution/shipping-steadfast",
    factory: "createSteadfastLiveProvider",
    env: ["STEADFAST_API_KEY", "STEADFAST_SECRET_KEY", "STEADFAST_BASE_URL"],
  },
  {
    id: "twilio",
    kind: "sms",
    package: "@nabasolution/sms-twilio",
    factory: "createTwilioLiveProvider",
    env: ["TWILIO_ACCOUNT_SID", "TWILIO_AUTH_TOKEN", "TWILIO_FROM"],
  },
  {
    id: "nagad",
    kind: "payment",
    package: "@nabasolution/payment-nagad",
    factory: "createNagadLiveProvider",
    env: ["NAGAD_MERCHANT_ID", "NAGAD_MERCHANT_PRIVATE_KEY", "NAGAD_BASE_URL"],
  },
  {
    id: "paypal",
    kind: "payment",
    package: "@nabasolution/payment-paypal",
    factory: "createPaypalLiveProvider",
    env: ["PAYPAL_CLIENT_ID", "PAYPAL_CLIENT_SECRET", "PAYPAL_BASE_URL"],
  },
  {
    // Google Pay delegates to a gateway (Stripe by default).
    id: "googlepay",
    kind: "payment",
    package: "@nabasolution/payment-googlepay",
    factory: "createGooglePayLiveProvider",
    env: ["GOOGLE_PAY_MERCHANT_ID", "GOOGLE_PAY_GATEWAY", "STRIPE_SECRET_KEY"],
  },
  {
    id: "usps",
    kind: "shipping",
    package: "@nabasolution/shipping-usps",
    factory: "createUspsLiveProvider",
    env: ["USPS_CLIENT_ID", "USPS_CLIENT_SECRET", "USPS_BASE_URL"],
  },
  {
    id: "ups",
    kind: "shipping",
    package: "@nabasolution/shipping-ups",
    factory: "createUpsLiveProvider",
    env: ["UPS_CLIENT_ID", "UPS_CLIENT_SECRET", "UPS_BASE_URL"],
  },
  {
    id: "fedex",
    kind: "shipping",
    package: "@nabasolution/shipping-fedex",
    factory: "createFedexLiveProvider",
    env: ["FEDEX_CLIENT_ID", "FEDEX_CLIENT_SECRET", "FEDEX_BASE_URL"],
  },
  {
    id: "bulksms",
    kind: "sms",
    package: "@nabasolution/sms-bulksms",
    factory: "createBulksmsLiveProvider",
    env: ["BULKSMS_USERNAME", "BULKSMS_PASSWORD", "BULKSMS_BASE_URL"],
  },
  {
    id: "resend",
    kind: "email",
    package: "@nabasolution/email-resend",
    factory: "createResendLiveProvider",
    env: ["RESEND_API_KEY", "RESEND_BASE_URL"],
  },
];

export function liveProvider(id: string): LiveProviderSpec | undefined {
  return LIVE_PROVIDERS.find((provider) => provider.id === id);
}

export function missingEnvFor(id: string, env: NodeJS.ProcessEnv): string[] {
  const spec = liveProvider(id);
  if (!spec) return [];
  return spec.env.filter((key) => {
    const value = env[key];
    return typeof value !== "string" || value.trim().length === 0;
  });
}

export function providerMode(id: string, env: NodeJS.ProcessEnv): ProviderMode {
  const spec = liveProvider(id);
  if (!spec) return "unsupported";
  return missingEnvFor(id, env).length === 0 ? "live" : "sandbox";
}

/** Labels for the providers that have live factories. */
export const LIVE_PROVIDER_IDS = LIVE_PROVIDERS.map((provider) => provider.id);
