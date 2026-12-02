/**
 * LIVE SSLCommerz adapter.
 *
 * createPayment hits the hosted checkout (gwprocess v4). verifyPayment queries
 * the transaction by `tran_id`, so the stored provider reference remains useful
 * after the browser redirect. Webhooks/IPN handling is still an external
 * prerequisite in NABA.
 *
 * Required env: SSLCZ_STORE_ID, SSLCZ_STORE_PASSWORD, SSLCZ_BASE_URL.
 * Optional env: SSLCZ_SUCCESS_URL, SSLCZ_FAIL_URL, SSLCZ_CANCEL_URL.
 */

import { createHmac, timingSafeEqual } from "node:crypto";
import { NabaError, type PaymentProvider } from "@nabasolution/core";

const PROVIDER = "SSLCommerz";
const DEFAULT_TIMEOUT_MS = 10_000;
const REDACTED = "[redacted]";

export type ProviderMode = "live" | "sandbox";

export interface SslcommerzLiveOptions {
  storeId?: string;
  storePassword?: string;
  baseUrl?: string;
  successUrl?: string;
  failUrl?: string;
  cancelUrl?: string;
  webhookSecret?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

interface ResolvedSslConfig {
  storeId: string;
  storePassword: string;
  baseUrl: string;
  successUrl: string;
  failUrl: string;
  cancelUrl: string;
  webhookSecret?: string;
  timeoutMs: number;
  fetchImpl: typeof fetch;
}

export interface SslcommerzEnv {
  SSLCZ_STORE_ID?: string | undefined;
  SSLCZ_STORE_PASSWORD?: string | undefined;
  SSLCZ_BASE_URL?: string | undefined;
  SSLCZ_SUCCESS_URL?: string | undefined;
  SSLCZ_FAIL_URL?: string | undefined;
  SSLCZ_CANCEL_URL?: string | undefined;
  SSLCZ_WEBHOOK_SECRET?: string | undefined;
}

const REQUIRED_ENV: Array<keyof SslcommerzEnv> = [
  "SSLCZ_STORE_ID",
  "SSLCZ_STORE_PASSWORD",
  "SSLCZ_BASE_URL",
];

export function providerMode(env: SslcommerzEnv = process.env): ProviderMode {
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

function resolveConfig(options: SslcommerzLiveOptions, env: SslcommerzEnv): ResolvedSslConfig {
  const storeId = options.storeId ?? env.SSLCZ_STORE_ID;
  const storePassword = options.storePassword ?? env.SSLCZ_STORE_PASSWORD;
  const baseUrl = options.baseUrl ?? env.SSLCZ_BASE_URL;
  const missing: string[] = [];
  if (!storeId?.trim()) missing.push("SSLCZ_STORE_ID");
  if (!storePassword?.trim()) missing.push("SSLCZ_STORE_PASSWORD");
  if (!baseUrl?.trim()) missing.push("SSLCZ_BASE_URL");
  if (missing.length > 0) throw configError(`SSLCommerz live mode needs ${missing.join(", ")}.`);
  const timeout = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  return {
    storeId: storeId!.trim(),
    storePassword: storePassword!.trim(),
    baseUrl: baseUrl!.replace(/\/+$/, ""),
    successUrl:
      options.successUrl ??
      env.SSLCZ_SUCCESS_URL ??
      "https://example.invalid/naba/sslcommerz/success",
    failUrl:
      options.failUrl ?? env.SSLCZ_FAIL_URL ?? "https://example.invalid/naba/sslcommerz/fail",
    cancelUrl:
      options.cancelUrl ??
      env.SSLCZ_CANCEL_URL ??
      "https://example.invalid/naba/sslcommerz/cancel",
    webhookSecret: options.webhookSecret ?? env.SSLCZ_WEBHOOK_SECRET,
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

async function requestJson<T>(
  config: ResolvedSslConfig,
  url: string,
  init: RequestInit
): Promise<T> {
  let response: Response;
  try {
    response = await config.fetchImpl(url, {
      ...init,
      signal: AbortSignal.timeout(config.timeoutMs),
    });
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new NabaError(
      "PROVIDER_HTTP_ERROR",
      redact(`${PROVIDER} request failed: ${detail}`, [config.storePassword]),
      { status: 502 }
    );
  }
  const text = await response.text();
  if (response.status === 401 || response.status === 403) {
    throw new NabaError("PROVIDER_AUTH_ERROR", `${PROVIDER} rejected the store credentials.`, {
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

function firstElement(payload: Record<string, unknown>): Record<string, unknown> {
  const element = payload.element;
  if (Array.isArray(element) && element.length > 0) {
    return ensureObject(element[0]);
  }
  return payload;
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

export function createSslcommerzLiveProvider(
  options: SslcommerzLiveOptions = {},
  env: SslcommerzEnv = process.env
): PaymentProvider {
  const config = resolveConfig(options, env);
  const bankTransactions = new Map<string, string>();

  async function queryTransaction(reference: string): Promise<Record<string, unknown>> {
    const params = new URLSearchParams({
      tran_id: reference,
      store_id: config.storeId,
      store_passwd: config.storePassword,
      format: "json",
    });
    const payload = ensureObject(
      await requestJson<unknown>(
        config,
        `${config.baseUrl}/validator/api/merchantTransIDvalidationAPI.php?${params.toString()}`,
        { method: "GET" }
      )
    );
    return firstElement(payload);
  }

  return {
    id: "sslcommerz",
    label: "SSLCommerz (live)",
    countries: ["BD"],

    async createPayment({ orderId, amount, customer }) {
      const form = new URLSearchParams({
        store_id: config.storeId,
        store_passwd: config.storePassword,
        total_amount: (amount.amount / 100).toFixed(2),
        currency: amount.currency,
        tran_id: orderId,
        success_url: config.successUrl,
        fail_url: config.failUrl,
        cancel_url: config.cancelUrl,
        cus_name: customer?.name ?? "Customer",
        cus_phone: customer?.phone ?? "",
        cus_email: customer?.email ?? "customer@example.com",
        product_name: `Order ${orderId}`,
        product_category: "general",
        product_profile: "general",
        shipping_method: "NO",
      });
      const payload = ensureObject(
        await requestJson<unknown>(config, `${config.baseUrl}/gwprocess/v4/api.php`, {
          method: "POST",
          headers: { "content-type": "application/x-www-form-urlencoded" },
          body: form.toString(),
        })
      );
      const status = typeof payload.status === "string" ? payload.status.toUpperCase() : "";
      if (status !== "SUCCESS") {
        const reason = typeof payload.failedreason === "string" ? payload.failedreason : "no reason";
        throw new NabaError(
          "PROVIDER_HTTP_ERROR",
          redact(`${PROVIDER} create failed: ${reason.slice(0, 200)}`, [config.storePassword]),
          { status: 502 }
        );
      }
      const gatewayUrl = payload.GatewayPageURL;
      if (typeof gatewayUrl !== "string" || gatewayUrl.length === 0) {
        throw invalidResponse('missing "GatewayPageURL"');
      }
      const reference =
        typeof payload.tran_id === "string" && payload.tran_id.length > 0
          ? payload.tran_id
          : orderId;
      return {
        providerReference: reference,
        status: "requires_confirmation",
        redirectUrl: gatewayUrl,
        raw: { sessionkey: payload.sessionkey },
      };
    },

    async verifyPayment({ providerReference }) {
      const record = await queryTransaction(providerReference);
      const status = String(record.status ?? "").toUpperCase();
      const bankTranId = record.bank_tran_id;
      if (typeof bankTranId === "string" && bankTranId.length > 0) {
        bankTransactions.set(providerReference, bankTranId);
      }
      return {
        status: status === "VALID" || status === "VALIDATED" ? "succeeded" : "failed",
        providerReference,
        raw: { status, valId: record.val_id },
      };
    },

    async refund({ providerReference, amount }) {
      let bankTranId = bankTransactions.get(providerReference);
      if (bankTranId === undefined) {
        const record = await queryTransaction(providerReference);
        const found = record.bank_tran_id;
        if (typeof found === "string" && found.length > 0) {
          bankTranId = found;
          bankTransactions.set(providerReference, found);
        }
      }
      if (bankTranId === undefined) {
        throw invalidResponse("refund requires a bank_tran_id from a validated transaction");
      }
      const form = new URLSearchParams({
        store_id: config.storeId,
        store_passwd: config.storePassword,
        bank_tran_id: bankTranId,
        refund_amount: (amount.amount / 100).toFixed(2),
        refund_remarks: "requested_by_merchant",
        format: "json",
      });
      const payload = ensureObject(
        await requestJson<unknown>(
          config,
          `${config.baseUrl}/validator/api/merchantTransIDvalidationAPI.php`,
          {
            method: "POST",
            headers: { "content-type": "application/x-www-form-urlencoded" },
            body: form.toString(),
          }
        )
      );
      const status = String(payload.status ?? payload.APIConnect ?? "").toUpperCase();
      if (status !== "SUCCESS" && status !== "DONE") {
        throw new NabaError(
          "PROVIDER_HTTP_ERROR",
          redact(`${PROVIDER} refund failed: ${status || "unknown status"}`, [config.storePassword]),
          { status: 502 }
        );
      }
      return { status: "refunded", providerReference, raw: { bankTranId } };
    },

    async verifyWebhook({ headers, body }) {
      const secret = config.webhookSecret ?? config.storePassword;
      if (!secret) {
        throw new NabaError(
          "PROVIDER_CONFIG_ERROR",
          "SSLCommerz webhook verification needs SSLCZ_WEBHOOK_SECRET or the store password.",
          { status: 500 }
        );
      }
      const header = headerValue(headers, [
        "x-sslcommerz-signature",
        "x-sslcz-signature",
        "x-signature",
      ]);
      const payload = webhookBody(body);
      const bodyHash =
        typeof payload.hash_verify === "string"
          ? payload.hash_verify
          : typeof payload.verify_sign === "string"
            ? payload.verify_sign
            : undefined;
      const signature = header ?? bodyHash;
      if (!signature || !verifyHmac(secret, body, signature)) {
        throw new NabaError(
          "PROVIDER_WEBHOOK_INVALID",
          "SSLCommerz webhook signature is invalid.",
          { status: 401 }
        );
      }
      const reference = payload.tran_id ?? payload.val_id;
      if (typeof reference !== "string" || reference.length === 0) {
        throw new NabaError(
          "PROVIDER_RESPONSE_INVALID",
          "SSLCommerz webhook is missing tran_id.",
          { status: 502 }
        );
      }
      const status = String(payload.status ?? "").toUpperCase();
      const succeeded = ["VALID", "VALIDATED", "SUCCESS", "COMPLETED"].includes(status);
      return {
        providerReference: reference,
        status: succeeded ? "succeeded" : "failed",
      };
    },
  };
}
