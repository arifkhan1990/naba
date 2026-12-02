/**
 * LIVE PayPal adapter.
 *
 * OAuth2 client-credentials token is cached; checkout uses the Orders v2 API
 * and verification captures the order once (idempotent per process). Refunds use
 * the captured payment id. Webhooks remain an external prerequisite.
 *
 * Required env: PAYPAL_CLIENT_ID, PAYPAL_CLIENT_SECRET, PAYPAL_BASE_URL.
 */

import { createHmac, timingSafeEqual } from "node:crypto";
import { NabaError, type PaymentProvider } from "@nabasolution/core";

const PROVIDER = "PayPal";
const DEFAULT_BASE_URL = "https://api-m.paypal.com";
const DEFAULT_TIMEOUT_MS = 10_000;
const REDACTED = "[redacted]";

export type ProviderMode = "live" | "sandbox";

export interface PaypalLiveOptions {
  clientId?: string;
  clientSecret?: string;
  baseUrl?: string;
  webhookSecret?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

interface ResolvedPaypalConfig {
  clientId: string;
  clientSecret: string;
  baseUrl: string;
  webhookSecret?: string;
  timeoutMs: number;
  fetchImpl: typeof fetch;
}

export interface PaypalEnv {
  PAYPAL_CLIENT_ID?: string | undefined;
  PAYPAL_CLIENT_SECRET?: string | undefined;
  PAYPAL_BASE_URL?: string | undefined;
  PAYPAL_WEBHOOK_SECRET?: string | undefined;
  PAYPAL_TIMEOUT_MS?: string | undefined;
}

const REQUIRED_ENV: Array<keyof PaypalEnv> = [
  "PAYPAL_CLIENT_ID",
  "PAYPAL_CLIENT_SECRET",
  "PAYPAL_BASE_URL",
];

export function providerMode(env: PaypalEnv = process.env): ProviderMode {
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

function resolveConfig(options: PaypalLiveOptions, env: PaypalEnv): ResolvedPaypalConfig {
  const clientId = options.clientId ?? env.PAYPAL_CLIENT_ID;
  const clientSecret = options.clientSecret ?? env.PAYPAL_CLIENT_SECRET;
  const baseUrl = options.baseUrl ?? env.PAYPAL_BASE_URL;
  const missing: string[] = [];
  if (!clientId?.trim()) missing.push("PAYPAL_CLIENT_ID");
  if (!clientSecret?.trim()) missing.push("PAYPAL_CLIENT_SECRET");
  if (!baseUrl?.trim()) missing.push("PAYPAL_BASE_URL");
  if (missing.length > 0) throw configError(`PayPal live mode needs ${missing.join(", ")}.`);
  const timeout = options.timeoutMs ?? Number.parseInt(env.PAYPAL_TIMEOUT_MS ?? "", 10);
  return {
    clientId: clientId!.trim(),
    clientSecret: clientSecret!.trim(),
    baseUrl: baseUrl!.replace(/\/+$/, ""),
    webhookSecret: options.webhookSecret ?? env.PAYPAL_WEBHOOK_SECRET,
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

function ensureObject(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw invalidResponse("expected a JSON object");
  }
  return value as Record<string, unknown>;
}

function amountValue(amount: { amount: number }): string {
  return (amount.amount / 100).toFixed(2);
}

function headerValue(headers: Record<string, string>, names: string[]): string | undefined {
  const wanted = new Set(names.map((name) => name.toLowerCase()));
  for (const [key, value] of Object.entries(headers)) {
    if (wanted.has(key.toLowerCase())) return value;
  }
  return undefined;
}

function verifyHmac(secret: string, body: string, signature: string): boolean {
  const candidate = signature.replace(/^sha256=/i, "").trim();
  const expectedHex = createHmac("sha256", secret).update(body).digest("hex");
  const expectedBase64 = createHmac("sha256", secret).update(body).digest("base64");
  const compare = (expected: string): boolean => {
    const a = Buffer.from(expected);
    const b = Buffer.from(candidate);
    return a.length === b.length && a.length > 0 && timingSafeEqual(a, b);
  };
  return compare(expectedHex) || compare(expectedBase64);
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

export function createPaypalLiveProvider(
  options: PaypalLiveOptions = {},
  env: PaypalEnv = process.env
): PaymentProvider {
  const config = resolveConfig(options, env);
  let token: { value: string; expiresAt: number } | undefined;
  const captures = new Map<string, string>();

  const basic = Buffer.from(`${config.clientId}:${config.clientSecret}`).toString("base64");

  async function getToken(): Promise<string> {
    const now = Date.now();
    if (token !== undefined && token.expiresAt > now) return token.value;
    let response: Response;
    try {
      response = await config.fetchImpl(`${config.baseUrl}/v1/oauth2/token`, {
        method: "POST",
        headers: {
          authorization: `Basic ${basic}`,
          "content-type": "application/x-www-form-urlencoded",
          accept: "application/json",
        },
        body: "grant_type=client_credentials",
        signal: AbortSignal.timeout(config.timeoutMs),
      });
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      throw new NabaError(
        "PROVIDER_HTTP_ERROR",
        redact(`${PROVIDER} token request failed: ${detail}`, [config.clientSecret]),
        { status: 502 }
      );
    }
    const text = await response.text();
    if (response.status === 401 || response.status === 403) {
      throw new NabaError("PROVIDER_AUTH_ERROR", `${PROVIDER} rejected the client credentials.`, {
        status: 502,
      });
    }
    if (!response.ok) {
      throw new NabaError("PROVIDER_HTTP_ERROR", `${PROVIDER} token endpoint returned HTTP ${response.status}.`, {
        status: 502,
      });
    }
    let payload: unknown;
    try {
      payload = JSON.parse(text);
    } catch {
      throw invalidResponse("token body was not JSON");
    }
    const record = ensureObject(payload);
    const accessToken = record.access_token;
    if (typeof accessToken !== "string" || accessToken.length === 0) {
      throw invalidResponse('token response is missing "access_token"');
    }
    const expiresIn = typeof record.expires_in === "number" ? record.expires_in : 3600;
    token = { value: accessToken, expiresAt: now + Math.max(60, expiresIn - 60) * 1000 };
    return accessToken;
  }

  async function call<T>(
    method: "GET" | "POST",
    path: string,
    body?: Record<string, unknown>
  ): Promise<T> {
    const accessToken = await getToken();
    let response: Response;
    try {
      response = await config.fetchImpl(`${config.baseUrl}${path}`, {
        method,
        headers: {
          authorization: `Bearer ${accessToken}`,
          "content-type": "application/json",
          accept: "application/json",
        },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(config.timeoutMs),
      });
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      throw new NabaError(
        "PROVIDER_HTTP_ERROR",
        redact(`${PROVIDER} request failed: ${detail}`, [config.clientSecret]),
        { status: 502 }
      );
    }
    const text = await response.text();
    if (response.status === 401 || response.status === 403) {
      throw new NabaError("PROVIDER_AUTH_ERROR", `${PROVIDER} rejected the access token.`, {
        status: 502,
      });
    }
    if (!response.ok) {
      throw new NabaError("PROVIDER_HTTP_ERROR", `${PROVIDER} returned HTTP ${response.status}.`, {
        status: 502,
      });
    }
    try {
      return JSON.parse(text) as T;
    } catch {
      throw invalidResponse("body was not JSON");
    }
  }

  return {
    id: "paypal",
    label: "PayPal (live)",
    countries: ["US", "GB", "CA", "AE", "SG", "SA"],

    async createPayment({ orderId, amount }) {
      const payload = ensureObject(
        await call<unknown>("POST", "/v2/checkout/orders", {
          intent: "CAPTURE",
          purchase_units: [
            {
              reference_id: orderId,
              amount: { currency_code: amount.currency, value: amountValue(amount) },
            },
          ],
        })
      );
      const id = payload.id;
      if (typeof id !== "string" || id.length === 0) throw invalidResponse('missing order "id"');
      const links = Array.isArray(payload.links) ? payload.links : [];
      let approve: string | undefined;
      for (const link of links) {
        if (typeof link !== "object" || link === null) continue;
        const record = link as Record<string, unknown>;
        if (record.rel === "approve" && typeof record.href === "string") approve = record.href;
      }
      if (approve === undefined) throw invalidResponse('missing "approve" link');
      return {
        providerReference: id,
        status: "requires_confirmation",
        redirectUrl: approve,
        raw: { status: payload.status },
      };
    },

    async verifyPayment({ providerReference }) {
      const captured = captures.get(providerReference);
      if (captured !== undefined) {
        return { status: "succeeded", providerReference, raw: { captureId: captured } };
      }
      const payload = ensureObject(
        await call<unknown>(
          "POST",
          `/v2/checkout/orders/${encodeURIComponent(providerReference)}/capture`,
          {}
        )
      );
      const units = Array.isArray(payload.purchase_units) ? payload.purchase_units : [];
      const first = units[0];
      const payments =
        typeof first === "object" && first !== null
          ? (first as Record<string, unknown>).payments
          : undefined;
      const captureList =
        typeof payments === "object" && payments !== null
          ? (payments as Record<string, unknown>).captures
          : undefined;
      const capture =
        Array.isArray(captureList) && captureList.length > 0 ? captureList[0] : undefined;
      const captureId =
        typeof capture === "object" && capture !== null
          ? (capture as Record<string, unknown>).id
          : undefined;
      if (typeof captureId !== "string" || captureId.length === 0) {
        throw invalidResponse('missing capture "id"');
      }
      captures.set(providerReference, captureId);
      const status = String(payload.status ?? "");
      return {
        status: status === "COMPLETED" ? "succeeded" : "failed",
        providerReference,
        raw: { status, captureId },
      };
    },

    async refund({ providerReference, amount }) {
      const captureId = captures.get(providerReference);
      if (captureId === undefined) {
        throw invalidResponse("refund requires a verified payment (missing capture id)");
      }
      const payload = ensureObject(
        await call<unknown>(
          "POST",
          `/v2/payments/captures/${encodeURIComponent(captureId)}/refund`,
          { amount: { value: amountValue(amount), currency_code: amount.currency } }
        )
      );
      const status = String(payload.status ?? "");
      if (status !== "COMPLETED" && status !== "PENDING") {
        throw new NabaError(
          "PROVIDER_HTTP_ERROR",
          `${PROVIDER} refund was not accepted (status ${status || "unknown"}).`,
          { status: 502 }
        );
      }
      return { status: "refunded", providerReference, raw: { status, captureId } };
    },

    async verifyWebhook({ headers, body }) {
      if (!config.webhookSecret) {
        throw new NabaError(
          "PROVIDER_CONFIG_ERROR",
          "PayPal webhook verification needs PAYPAL_WEBHOOK_SECRET (certificate verification is external).",
          { status: 500 }
        );
      }
      const signature = headerValue(headers, [
        "x-paypal-signature",
        "paypal-transmission-sig",
        "x-paypal-transmission-sig",
      ]);
      if (!signature || !verifyHmac(config.webhookSecret, body, signature)) {
        throw new NabaError("PROVIDER_WEBHOOK_INVALID", "PayPal webhook signature is invalid.", {
          status: 401,
        });
      }
      const event = webhookBody(body);
      const type = String(event.event_type ?? "").toUpperCase();
      const resource =
        typeof event.resource === "object" && event.resource !== null
          ? (event.resource as Record<string, unknown>)
          : undefined;
      const supplementary =
        resource && typeof resource.supplementary_data === "object" && resource.supplementary_data !== null
          ? (resource.supplementary_data as Record<string, unknown>)
          : undefined;
      const related =
        supplementary && typeof supplementary.related_ids === "object" && supplementary.related_ids !== null
          ? (supplementary.related_ids as Record<string, unknown>)
          : undefined;
      const reference = related?.order_id ?? resource?.id;
      if (typeof reference !== "string" || reference.length === 0) {
        throw new NabaError(
          "PROVIDER_RESPONSE_INVALID",
          "PayPal webhook is missing a payment reference.",
          { status: 502 }
        );
      }
      if (type === "PAYMENT.CAPTURE.COMPLETED" || type === "CHECKOUT.ORDER.COMPLETED") {
        return { providerReference: reference, status: "succeeded" };
      }
      if (type === "PAYMENT.CAPTURE.DENIED" || type === "PAYMENT.CAPTURE.FAILED") {
        return { providerReference: reference, status: "failed" };
      }
      throw new NabaError(
        "PROVIDER_RESPONSE_INVALID",
        `PayPal webhook event "${type || "unknown"}" is not supported.`,
        { status: 502 }
      );
    },
  };
}
