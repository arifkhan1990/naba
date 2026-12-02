/**
 * LIVE Stripe adapter.
 *
 * Uses only `fetch`, explicit timeouts and stable NabaError codes. Secrets are
 * resolved from explicit options first, then from the environment, and are
 * never echoed in messages or thrown errors.
 *
 * Required env: STRIPE_SECRET_KEY, STRIPE_SUCCESS_URL, STRIPE_CANCEL_URL.
 * Optional env: STRIPE_BASE_URL, STRIPE_API_VERSION, STRIPE_TIMEOUT_MS.
 */

import { createHmac, timingSafeEqual } from "node:crypto";
import { NabaError, type PaymentProvider } from "@nabasolution/core";

const PROVIDER = "Stripe";
const DEFAULT_BASE_URL = "https://api.stripe.com";
const DEFAULT_TIMEOUT_MS = 10_000;
const REDACTED = "[redacted]";

export type ProviderMode = "live" | "sandbox";

export interface StripeLiveOptions {
  secretKey?: string;
  successUrl?: string;
  cancelUrl?: string;
  webhookSecret?: string;
  baseUrl?: string;
  apiVersion?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

interface ResolvedStripeConfig {
  secretKey: string;
  successUrl: string;
  cancelUrl: string;
  webhookSecret?: string;
  baseUrl: string;
  apiVersion: string;
  timeoutMs: number;
  fetchImpl: typeof fetch;
}

export interface StripeEnv {
  STRIPE_SECRET_KEY?: string | undefined;
  STRIPE_SUCCESS_URL?: string | undefined;
  STRIPE_CANCEL_URL?: string | undefined;
  STRIPE_WEBHOOK_SECRET?: string | undefined;
  STRIPE_BASE_URL?: string | undefined;
  STRIPE_API_VERSION?: string | undefined;
  STRIPE_TIMEOUT_MS?: string | undefined;
}

const REQUIRED_ENV: Array<keyof StripeEnv> = [
  "STRIPE_SECRET_KEY",
  "STRIPE_SUCCESS_URL",
  "STRIPE_CANCEL_URL",
];

export function providerMode(env: StripeEnv = process.env): ProviderMode {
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

function resolveConfig(options: StripeLiveOptions, env: StripeEnv): ResolvedStripeConfig {
  const secretKey = options.secretKey ?? env.STRIPE_SECRET_KEY;
  const successUrl = options.successUrl ?? env.STRIPE_SUCCESS_URL;
  const cancelUrl = options.cancelUrl ?? env.STRIPE_CANCEL_URL;
  const missing: string[] = [];
  if (!secretKey?.trim()) missing.push("STRIPE_SECRET_KEY");
  if (!successUrl?.trim()) missing.push("STRIPE_SUCCESS_URL");
  if (!cancelUrl?.trim()) missing.push("STRIPE_CANCEL_URL");
  if (missing.length > 0) {
    throw configError(`Stripe live mode needs ${missing.join(", ")}.`);
  }
  const timeout = options.timeoutMs ?? Number.parseInt(env.STRIPE_TIMEOUT_MS ?? "", 10);
  return {
    secretKey: secretKey!.trim(),
    successUrl: successUrl!,
    cancelUrl: cancelUrl!,
    webhookSecret: options.webhookSecret ?? env.STRIPE_WEBHOOK_SECRET,
    baseUrl: (options.baseUrl ?? env.STRIPE_BASE_URL ?? DEFAULT_BASE_URL).replace(/\/+$/, ""),
    apiVersion: options.apiVersion ?? env.STRIPE_API_VERSION ?? "2024-06-20",
    timeoutMs: Number.isFinite(timeout) && timeout > 0 ? timeout : DEFAULT_TIMEOUT_MS,
    fetchImpl: options.fetchImpl ?? fetch,
  };
}

function invalidResponse(detail: string): NabaError {
  return new NabaError(
    "PROVIDER_RESPONSE_INVALID",
    `${PROVIDER} returned an invalid response: ${detail}`,
    { status: 502 }
  );
}

async function stripeRequest<T>(
  config: ResolvedStripeConfig,
  method: "GET" | "POST",
  path: string,
  form?: Record<string, string>
): Promise<T> {
  const url = `${config.baseUrl}${path}`;
  let response: Response;
  try {
    response = await config.fetchImpl(url, {
      method,
      headers: {
        authorization: `Bearer ${config.secretKey}`,
        "content-type": "application/x-www-form-urlencoded",
        "stripe-version": config.apiVersion,
      },
      body: form ? new URLSearchParams(form).toString() : undefined,
      signal: AbortSignal.timeout(config.timeoutMs),
    });
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new NabaError("PROVIDER_HTTP_ERROR", redact(`${PROVIDER} request failed: ${detail}`, [config.secretKey]), {
      status: 502,
    });
  }

  const text = await response.text();
  if (response.status === 401 || response.status === 403) {
    throw new NabaError("PROVIDER_AUTH_ERROR", `${PROVIDER} rejected the API key (HTTP ${response.status}).`, {
      status: 502,
    });
  }
  if (!response.ok) {
    let detail = "";
    try {
      const parsed = JSON.parse(text) as { error?: { message?: unknown } };
      if (typeof parsed.error?.message === "string") detail = `: ${parsed.error.message.slice(0, 200)}`;
    } catch {
      // Ignore unparsable error bodies: never echo raw provider text.
    }
    throw new NabaError(
      "PROVIDER_HTTP_ERROR",
      redact(`${PROVIDER} returned HTTP ${response.status}${detail}`, [config.secretKey]),
      { status: 502 }
    );
  }

  try {
    return JSON.parse(text) as T;
  } catch {
    throw invalidResponse("body was not JSON");
  }
}

function ensureObject(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw invalidResponse("expected a JSON object");
  }
  return value as Record<string, unknown>;
}

function ensureString(value: unknown, field: string): string {
  if (typeof value !== "string" || value.length === 0) {
    throw invalidResponse(`missing "${field}"`);
  }
  return value;
}

function headerValue(headers: Record<string, string>, name: string): string | undefined {
  const wanted = name.toLowerCase();
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === wanted) return value;
  }
  return undefined;
}

function safeEqualHex(expectedHex: string, actualHex: string): boolean {
  const expected = Buffer.from(expectedHex, "hex");
  const actual = Buffer.from(actualHex, "hex");
  if (expected.length !== actual.length || expected.length === 0) return false;
  return timingSafeEqual(expected, actual);
}

function webhookConfigError(provider: string): NabaError {
  return new NabaError(
    "PROVIDER_CONFIG_ERROR",
    `${provider} webhook verification needs a webhook secret.`,
    { status: 500 }
  );
}

function webhookInvalid(provider: string): NabaError {
  return new NabaError("PROVIDER_WEBHOOK_INVALID", `${provider} webhook signature is invalid.`, {
    status: 401,
  });
}

function webhookBody(body: string): Record<string, unknown> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    throw new NabaError("PROVIDER_RESPONSE_INVALID", "Webhook body is not valid JSON.", {
      status: 502,
    });
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new NabaError("PROVIDER_RESPONSE_INVALID", "Webhook body must be a JSON object.", {
      status: 502,
    });
  }
  return parsed as Record<string, unknown>;
}

export function createStripeLiveProvider(
  options: StripeLiveOptions = {},
  env: StripeEnv = process.env
): PaymentProvider {
  const config = resolveConfig(options, env);

  return {
    id: "stripe",
    label: "Stripe (live)",
    countries: ["US", "GB", "CA", "AE", "SG", "IN"],

    async createPayment({ orderId, amount, customer }) {
      const payload = await stripeRequest<Record<string, unknown>>(config, "POST", "/v1/checkout/sessions", {
        mode: "payment",
        success_url: config.successUrl,
        cancel_url: config.cancelUrl,
        client_reference_id: orderId,
        "line_items[0][quantity]": "1",
        "line_items[0][price_data][currency]": amount.currency.toLowerCase(),
        "line_items[0][price_data][unit_amount]": String(amount.amount),
        "line_items[0][price_data][product_data][name]": `Order ${orderId}`,
        ...(customer?.email ? { customer_email: customer.email } : {}),
      });
      const id = ensureString(payload.id, "id");
      const url = ensureString(payload.url, "url");
      return {
        providerReference: id,
        status: "requires_confirmation",
        redirectUrl: url,
        raw: { id, livemode: payload.livemode === true },
      };
    },

    async verifyPayment({ providerReference }) {
      const payload = await stripeRequest<Record<string, unknown>>(
        config,
        "GET",
        `/v1/checkout/sessions/${encodeURIComponent(providerReference)}`
      );
      const paymentStatus = payload.payment_status;
      if (typeof paymentStatus !== "string") throw invalidResponse('missing "payment_status"');
      return {
        status: paymentStatus === "paid" ? "succeeded" : "failed",
        providerReference,
        raw: { status: payload.status, paymentStatus },
      };
    },

    async refund({ providerReference, amount }) {
      const session = await stripeRequest<Record<string, unknown>>(
        config,
        "GET",
        `/v1/checkout/sessions/${encodeURIComponent(providerReference)}`
      );
      const paymentIntent = session.payment_intent;
      if (typeof paymentIntent !== "string" || paymentIntent.length === 0) {
        throw invalidResponse("checkout session has no payment_intent to refund");
      }
      const payload = await stripeRequest<Record<string, unknown>>(config, "POST", "/v1/refunds", {
        payment_intent: paymentIntent,
        amount: String(amount.amount),
      });
      const refundId = typeof payload.id === "string" ? payload.id : undefined;
      return {
        status: "refunded",
        providerReference,
        raw: refundId ? { refundId } : {},
      };
    },

    async verifyWebhook({ headers, body }) {
      if (!config.webhookSecret) throw webhookConfigError(PROVIDER);
      const signature = headerValue(headers, "stripe-signature");
      if (!signature) throw webhookInvalid(PROVIDER);
      let timestamp: string | undefined;
      const signatures: string[] = [];
      for (const part of signature.split(",")) {
        const [key, ...rest] = part.trim().split("=");
        const value = rest.join("=");
        if (key === "t") timestamp = value;
        if (key === "v1" && value) signatures.push(value);
      }
      if (!timestamp || signatures.length === 0) throw webhookInvalid(PROVIDER);
      const timestampSeconds = Number(timestamp);
      const tolerance = Number(process.env.STRIPE_WEBHOOK_TOLERANCE_SECONDS ?? 300);
      if (
        !Number.isInteger(timestampSeconds) ||
        !Number.isFinite(tolerance) ||
        tolerance < 0 ||
        Math.abs(Date.now() / 1000 - timestampSeconds) > tolerance
      ) {
        throw webhookInvalid(PROVIDER);
      }
      const expected = createHmac("sha256", config.webhookSecret)
        .update(`${timestamp}.${body}`)
        .digest("hex");
      if (!signatures.some((candidate) => safeEqualHex(expected, candidate))) {
        throw webhookInvalid(PROVIDER);
      }

      const event = webhookBody(body);
      const type = typeof event.type === "string" ? event.type : "";
      const data =
        typeof event.data === "object" && event.data !== null
          ? (event.data as Record<string, unknown>)
          : undefined;
      const object =
        data && typeof data.object === "object" && data.object !== null
          ? (data.object as Record<string, unknown>)
          : undefined;
      const reference = object?.id;
      if (typeof reference !== "string" || reference.length === 0) {
        throw new NabaError(
          "PROVIDER_RESPONSE_INVALID",
          `${PROVIDER} webhook is missing the checkout session id.`,
          { status: 502 }
        );
      }

      if (type === "checkout.session.completed") {
        const paid = object?.payment_status === "paid" || object?.payment_status === undefined;
        return { providerReference: reference, status: paid ? "succeeded" : "failed" };
      }
      if (type === "checkout.session.async_payment_succeeded") {
        return { providerReference: reference, status: "succeeded" };
      }
      if (type === "checkout.session.async_payment_failed") {
        return { providerReference: reference, status: "failed" };
      }
      throw new NabaError(
        "PROVIDER_RESPONSE_INVALID",
        `${PROVIDER} webhook event "${type || "unknown"}" is not supported.`,
        { status: 502 }
      );
    },
  };
}
