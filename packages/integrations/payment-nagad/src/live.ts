/**
 * LIVE Nagad adapter.
 *
 * Merchant-authenticated calls are signed with RSA-SHA256 using the merchant
 * private key; the signature never leaves the process and is never logged.
 * Merchant certification, challenge encryption and webhook wiring remain
 * external prerequisites.
 *
 * Required env: NAGAD_MERCHANT_ID, NAGAD_MERCHANT_PRIVATE_KEY, NAGAD_BASE_URL.
 * Optional env: NAGAD_TIMEOUT_MS.
 */

import { createHmac, createSign, timingSafeEqual } from "node:crypto";
import { NabaError, type PaymentProvider } from "@nabasolution/core";

const PROVIDER = "Nagad";
const DEFAULT_TIMEOUT_MS = 10_000;
const REDACTED = "[redacted]";

export type ProviderMode = "live" | "sandbox";

export interface NagadLiveOptions {
  merchantId?: string;
  privateKey?: string;
  baseUrl?: string;
  webhookSecret?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

interface ResolvedNagadConfig {
  merchantId: string;
  privateKey: string;
  baseUrl: string;
  webhookSecret?: string;
  timeoutMs: number;
  fetchImpl: typeof fetch;
}

export interface NagadEnv {
  NAGAD_MERCHANT_ID?: string | undefined;
  NAGAD_MERCHANT_PRIVATE_KEY?: string | undefined;
  NAGAD_BASE_URL?: string | undefined;
  NAGAD_WEBHOOK_SECRET?: string | undefined;
  NAGAD_TIMEOUT_MS?: string | undefined;
}

const REQUIRED_ENV: Array<keyof NagadEnv> = [
  "NAGAD_MERCHANT_ID",
  "NAGAD_MERCHANT_PRIVATE_KEY",
  "NAGAD_BASE_URL",
];

export function providerMode(env: NagadEnv = process.env): ProviderMode {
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

function resolveConfig(options: NagadLiveOptions, env: NagadEnv): ResolvedNagadConfig {
  const merchantId = options.merchantId ?? env.NAGAD_MERCHANT_ID;
  const privateKey = options.privateKey ?? env.NAGAD_MERCHANT_PRIVATE_KEY;
  const baseUrl = options.baseUrl ?? env.NAGAD_BASE_URL;
  const missing: string[] = [];
  if (!merchantId?.trim()) missing.push("NAGAD_MERCHANT_ID");
  if (!privateKey?.trim()) missing.push("NAGAD_MERCHANT_PRIVATE_KEY");
  if (!baseUrl?.trim()) missing.push("NAGAD_BASE_URL");
  if (missing.length > 0) throw configError(`Nagad live mode needs ${missing.join(", ")}.`);
  const timeout = options.timeoutMs ?? Number.parseInt(env.NAGAD_TIMEOUT_MS ?? "", 10);
  return {
    merchantId: merchantId!.trim(),
    privateKey: privateKey!.replace(/\\n/g, "\n"),
    baseUrl: baseUrl!.replace(/\/+$/, ""),
    webhookSecret: options.webhookSecret ?? env.NAGAD_WEBHOOK_SECRET,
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

function signBody(config: ResolvedNagadConfig, body: string): string {
  try {
    return createSign("RSA-SHA256").update(body).sign(config.privateKey, "base64");
  } catch {
    throw configError("NAGAD_MERCHANT_PRIVATE_KEY is not a usable RSA private key.");
  }
}

async function request<T>(
  config: ResolvedNagadConfig,
  method: "GET" | "POST",
  path: string,
  body?: Record<string, unknown>
): Promise<T> {
  const serialized = body ? JSON.stringify(body) : "";
  let response: Response;
  try {
    response = await config.fetchImpl(`${config.baseUrl}${path}`, {
      method,
      headers: {
        "content-type": "application/json",
        accept: "application/json",
        "x-km-merchant-id": config.merchantId,
        "x-km-timestamp": String(Date.now()),
        ...(serialized ? { "x-km-signature": signBody(config, serialized) } : {}),
      },
      body: serialized || undefined,
      signal: AbortSignal.timeout(config.timeoutMs),
    });
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new NabaError(
      "PROVIDER_HTTP_ERROR",
      redact(`${PROVIDER} request failed: ${detail}`, [config.privateKey]),
      { status: 502 }
    );
  }
  const text = await response.text();
  if (response.status === 401 || response.status === 403) {
    throw new NabaError("PROVIDER_AUTH_ERROR", `${PROVIDER} rejected the merchant credentials.`, {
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

function amountString(amount: { amount: number }): string {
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

export function createNagadLiveProvider(
  options: NagadLiveOptions = {},
  env: NagadEnv = process.env
): PaymentProvider {
  const config = resolveConfig(options, env);

  return {
    id: "nagad",
    label: "Nagad (live)",
    countries: ["BD"],

    async createPayment({ orderId, amount, customer }) {
      const payload = ensureObject(
        await request<unknown>(
          config,
          "POST",
          `/api/dfs/check-out/initialize/${encodeURIComponent(config.merchantId)}/${encodeURIComponent(orderId)}`,
          {
            merchantId: config.merchantId,
            orderId,
            amount: amountString(amount),
            currencyCode: amount.currency,
            challenge: customer?.phone ?? "",
            account: customer?.phone ?? "",
          }
        )
      );
      const reference = payload.paymentReferenceId ?? payload.issuerPaymentRefNo;
      const redirect = payload.callBackUrl ?? payload.redirectUrl;
      if (typeof reference !== "string" || reference.length === 0) {
        throw invalidResponse('missing "paymentReferenceId"');
      }
      if (typeof redirect !== "string" || redirect.length === 0) {
        throw invalidResponse('missing "callBackUrl"');
      }
      return {
        providerReference: reference,
        status: "requires_confirmation",
        redirectUrl: redirect,
        raw: { status: payload.status },
      };
    },

    async verifyPayment({ providerReference }) {
      const payload = ensureObject(
        await request<unknown>(
          config,
          "POST",
          `/api/dfs/verify/payment/${encodeURIComponent(providerReference)}`,
          { paymentReferenceId: providerReference }
        )
      );
      const status = String(payload.status ?? payload.paymentStatus ?? "");
      return {
        status: /success|completed|verified/i.test(status) ? "succeeded" : "failed",
        providerReference,
        raw: { status, issuerPaymentRefNo: payload.issuerPaymentRefNo },
      };
    },

    async refund({ providerReference, amount }) {
      const payload = ensureObject(
        await request<unknown>(
          config,
          "POST",
          `/api/dfs/refund/${encodeURIComponent(providerReference)}`,
          {
            paymentReferenceId: providerReference,
            amount: amountString(amount),
            currencyCode: amount.currency,
          }
        )
      );
      const status = String(payload.status ?? payload.refundStatus ?? "");
      if (!/success|completed|refunded/i.test(status)) {
        throw new NabaError(
          "PROVIDER_HTTP_ERROR",
          `${PROVIDER} refund was not accepted (status ${status || "unknown"}).`,
          { status: 502 }
        );
      }
      return { status: "refunded", providerReference, raw: { status } };
    },

    async verifyWebhook({ headers, body }) {
      if (!config.webhookSecret) {
        throw new NabaError(
          "PROVIDER_CONFIG_ERROR",
          "Nagad webhook verification needs NAGAD_WEBHOOK_SECRET.",
          { status: 500 }
        );
      }
      const signature = headerValue(headers, [
        "x-nagad-signature",
        "x-km-signature",
        "x-signature",
      ]);
      if (!signature || !verifyHmac(config.webhookSecret, body, signature)) {
        throw new NabaError("PROVIDER_WEBHOOK_INVALID", "Nagad webhook signature is invalid.", {
          status: 401,
        });
      }
      const payload = webhookBody(body);
      const reference = payload.paymentReferenceId ?? payload.issuerPaymentRefNo;
      if (typeof reference !== "string" || reference.length === 0) {
        throw new NabaError(
          "PROVIDER_RESPONSE_INVALID",
          "Nagad webhook is missing paymentReferenceId.",
          { status: 502 }
        );
      }
      const status = String(payload.status ?? payload.paymentStatus ?? "");
      const succeeded = /success|completed|verified/i.test(status);
      return { providerReference: reference, status: succeeded ? "succeeded" : "failed" };
    },
  };
}
