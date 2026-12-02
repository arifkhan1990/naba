/**
 * LIVE Google Pay wallet adapter.
 *
 * Google Pay has no server-side charge API: the browser returns an encrypted
 * payment token and a PSP/gateway captures it. This adapter therefore delegates
 * to a configured gateway `PaymentProvider` (defaults to the Stripe live factory
 * when STRIPE_SECRET_KEY is present). Token decryption, gateway merchant
 * certification and 3-D Secure handling remain external prerequisites.
 *
 * Required env: GOOGLE_PAY_MERCHANT_ID, GOOGLE_PAY_GATEWAY.
 */

import { NabaError, type PaymentProvider } from "@nabasolution/core";

const PROVIDER = "Google Pay";
const REDACTED = "[redacted]";

export type ProviderMode = "live" | "sandbox";

export interface GooglePayLiveOptions {
  /** Gateway that performs the actual charge. Required unless Stripe env is set. */
  gateway?: PaymentProvider;
  merchantId?: string;
  gatewayName?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

export interface GooglePayEnv {
  GOOGLE_PAY_MERCHANT_ID?: string | undefined;
  GOOGLE_PAY_GATEWAY?: string | undefined;
  STRIPE_SECRET_KEY?: string | undefined;
  STRIPE_SUCCESS_URL?: string | undefined;
  STRIPE_CANCEL_URL?: string | undefined;
}

const REQUIRED_ENV: Array<keyof GooglePayEnv> = ["GOOGLE_PAY_MERCHANT_ID", "GOOGLE_PAY_GATEWAY"];

export function providerMode(env: GooglePayEnv = process.env): ProviderMode {
  return REQUIRED_ENV.every((key) => typeof env[key] === "string" && env[key]!.trim().length > 0)
    ? "live"
    : "sandbox";
}

function redact(text: string, secrets: Array<string | undefined>): string {
  let result = text;
  for (const secret of secrets) {
    if (secret !== undefined && secret.length >= 4) result = result.split(secret).join(REDACTED);
  }
  return result;
}

function configError(message: string): NabaError {
  return new NabaError("PROVIDER_CONFIG_ERROR", message, { status: 500 });
}

type PaymentProviderModule = {
  createStripeLiveProvider?: (options: {
    fetchImpl?: typeof fetch;
    secretKey?: string;
    successUrl?: string;
    cancelUrl?: string;
  }) => PaymentProvider;
};

export function createGooglePayLiveProvider(
  options: GooglePayLiveOptions = {},
  env: GooglePayEnv = process.env
): PaymentProvider {
  const merchantId = (options.merchantId ?? env.GOOGLE_PAY_MERCHANT_ID)?.trim();
  if (!merchantId) {
    throw configError("Google Pay live mode needs GOOGLE_PAY_MERCHANT_ID.");
  }
  const gatewayName = (options.gatewayName ?? env.GOOGLE_PAY_GATEWAY ?? "stripe").trim().toLowerCase();

  let gatewayPromise: Promise<PaymentProvider> | undefined;

  async function resolveGateway(): Promise<PaymentProvider> {
    if (options.gateway) return options.gateway;
    if (gatewayPromise) return gatewayPromise;
    gatewayPromise = (async () => {
      if (gatewayName !== "stripe") {
        throw configError(
          `Google Pay gateway "${gatewayName}" is not bundled; pass a gateway PaymentProvider explicitly.`
        );
      }
      if (!env.STRIPE_SECRET_KEY?.trim()) {
        throw configError(
          "Google Pay defaults to Stripe; set STRIPE_SECRET_KEY or pass { gateway }."
        );
      }
      let module: PaymentProviderModule;
      try {
        // Indirect specifier keeps the adapter optional: only a Stripe deployment
        // needs @nabasolution/payment-stripe installed.
        const specifier = "@nabasolution/payment-stripe";
        module = (await import(specifier)) as PaymentProviderModule;
      } catch {
        throw configError(
          "Google Pay defaults to Stripe but @nabasolution/payment-stripe is not installed."
        );
      }
      if (typeof module.createStripeLiveProvider !== "function") {
        throw configError("@nabasolution/payment-stripe does not export createStripeLiveProvider.");
      }
      return module.createStripeLiveProvider({
        fetchImpl: options.fetchImpl,
        secretKey: env.STRIPE_SECRET_KEY,
        successUrl: env.STRIPE_SUCCESS_URL,
        cancelUrl: env.STRIPE_CANCEL_URL,
      });
    })();
    return gatewayPromise;
  }

  function withGateway<T extends { raw?: unknown }>(result: T, gateway: string): T {
    const raw =
      typeof result.raw === "object" && result.raw !== null
        ? { ...(result.raw as Record<string, unknown>), gateway }
        : { gateway };
    return { ...result, raw };
  }

  async function invoke<T>(run: (gateway: PaymentProvider) => Promise<T>): Promise<T> {
    try {
      const gateway = await resolveGateway();
      return await run(gateway);
    } catch (error) {
      if (error instanceof NabaError) {
        if (error.code === "PROVIDER_CONFIG_ERROR") throw error;
        throw new NabaError(
          error.code,
          redact(`${PROVIDER} gateway failure: ${error.message}`, [env.STRIPE_SECRET_KEY]),
          { status: error.status, details: { gateway: gatewayName } }
        );
      }
      const detail = error instanceof Error ? error.message : String(error);
      throw new NabaError(
        "PROVIDER_HTTP_ERROR",
        redact(`${PROVIDER} gateway failure: ${detail}`, [env.STRIPE_SECRET_KEY]),
        { status: 502, details: { gateway: gatewayName } }
      );
    }
  }

  return {
    id: "googlepay",
    label: "Google Pay (live)",
    countries: ["US", "GB", "CA", "IN", "SG"],

    async createPayment(input) {
      return invoke(async (gateway) =>
        withGateway(await gateway.createPayment(input), gatewayName)
      );
    },

    async verifyPayment(input) {
      return invoke(async (gateway) =>
        withGateway(await gateway.verifyPayment(input), gatewayName)
      );
    },

    async refund(input) {
      return invoke(async (gateway) => withGateway(await gateway.refund(input), gatewayName));
    },

    async verifyWebhook(input) {
      return invoke(async (gateway) => {
        if (typeof gateway.verifyWebhook !== "function") {
          throw new NabaError(
            "PROVIDER_CONFIG_ERROR",
            `Google Pay gateway "${gatewayName}" does not support webhook verification.`,
            { status: 500 }
          );
        }
        const result = await gateway.verifyWebhook(input);
        return { providerReference: result.providerReference, status: result.status };
      });
    },
  };
}
