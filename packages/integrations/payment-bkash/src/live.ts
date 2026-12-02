/**
 * LIVE bKash adapter (tokenized checkout v1.2).
 *
 * Token grant is cached in memory until shortly before expiry. Callback URLs are
 * part of the live contract; set BKASH_CALLBACK_URL or pass `callbackUrl`.
 *
 * Required env: BKASH_APP_KEY, BKASH_APP_SECRET, BKASH_USERNAME,
 * BKASH_PASSWORD, BKASH_BASE_URL.
 */

import { createHmac, timingSafeEqual } from "node:crypto";
import { NabaError, type PaymentProvider } from "@nabasolution/core";

const PROVIDER = "bKash";
const DEFAULT_TIMEOUT_MS = 10_000;
const REDACTED = "[redacted]";

export type ProviderMode = "live" | "sandbox";

export interface BkashLiveOptions {
  appKey?: string;
  appSecret?: string;
  username?: string;
  password?: string;
  baseUrl?: string;
  callbackUrl?: string;
  webhookSecret?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

interface ResolvedBkashConfig {
  appKey: string;
  appSecret: string;
  username: string;
  password: string;
  baseUrl: string;
  callbackUrl: string;
  webhookSecret?: string;
  timeoutMs: number;
  fetchImpl: typeof fetch;
}

export interface BkashEnv {
  BKASH_APP_KEY?: string | undefined;
  BKASH_APP_SECRET?: string | undefined;
  BKASH_USERNAME?: string | undefined;
  BKASH_PASSWORD?: string | undefined;
  BKASH_BASE_URL?: string | undefined;
  BKASH_CALLBACK_URL?: string | undefined;
  BKASH_WEBHOOK_SECRET?: string | undefined;
}

const REQUIRED_ENV: Array<keyof BkashEnv> = [
  "BKASH_APP_KEY",
  "BKASH_APP_SECRET",
  "BKASH_USERNAME",
  "BKASH_PASSWORD",
  "BKASH_BASE_URL",
];

export function providerMode(env: BkashEnv = process.env): ProviderMode {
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

function resolveConfig(options: BkashLiveOptions, env: BkashEnv): ResolvedBkashConfig {
  const appKey = options.appKey ?? env.BKASH_APP_KEY;
  const appSecret = options.appSecret ?? env.BKASH_APP_SECRET;
  const username = options.username ?? env.BKASH_USERNAME;
  const password = options.password ?? env.BKASH_PASSWORD;
  const baseUrl = options.baseUrl ?? env.BKASH_BASE_URL;
  const missing: string[] = [];
  if (!appKey?.trim()) missing.push("BKASH_APP_KEY");
  if (!appSecret?.trim()) missing.push("BKASH_APP_SECRET");
  if (!username?.trim()) missing.push("BKASH_USERNAME");
  if (!password?.trim()) missing.push("BKASH_PASSWORD");
  if (!baseUrl?.trim()) missing.push("BKASH_BASE_URL");
  if (missing.length > 0) throw configError(`bKash live mode needs ${missing.join(", ")}.`);
  const timeout = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  return {
    appKey: appKey!.trim(),
    appSecret: appSecret!.trim(),
    username: username!.trim(),
    password: password!.trim(),
    baseUrl: baseUrl!.replace(/\/+$/, ""),
    callbackUrl:
      options.callbackUrl ??
      env.BKASH_CALLBACK_URL ??
      "https://example.invalid/naba/bkash/callback",
    webhookSecret: options.webhookSecret ?? env.BKASH_WEBHOOK_SECRET,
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

function statusMessageOf(payload: Record<string, unknown>): string {
  const message = payload.statusMessage;
  return typeof message === "string" ? message.slice(0, 200) : "unspecified provider error";
}

/** bKash expects a local 11-digit payer reference (e.g. 01712345678). */
function payerReference(phone: string | undefined): string {
  const digits = (phone ?? "").replace(/\D/g, "");
  const local = digits.startsWith("880") ? digits.slice(3) : digits;
  return /^01\d{9}$/.test(local) ? local : "01700000000";
}

async function post<T>(
  config: ResolvedBkashConfig,
  path: string,
  body: Record<string, unknown>,
  headers: Record<string, string>
): Promise<T> {
  let response: Response;
  try {
    response = await config.fetchImpl(`${config.baseUrl}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json", ...headers },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(config.timeoutMs),
    });
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new NabaError(
      "PROVIDER_HTTP_ERROR",
      redact(`${PROVIDER} request failed: ${detail}`, [config.appSecret, config.password]),
      { status: 502 }
    );
  }

  const text = await response.text();
  if (response.status === 401 || response.status === 403) {
    throw new NabaError("PROVIDER_AUTH_ERROR", `${PROVIDER} rejected the credentials (HTTP ${response.status}).`, {
      status: 502,
    });
  }
  if (!response.ok) {
    throw new NabaError("PROVIDER_HTTP_ERROR", `${PROVIDER} returned HTTP ${response.status}.`, { status: 502 });
  }
  try {
    return JSON.parse(text) as T;
  } catch {
    throw invalidResponse("body was not JSON");
  }
}

function headerValue(headers: Record<string, string>, names: string[]): string | undefined {
  const wanted = new Set(names.map((name) => name.toLowerCase()));
  for (const [key, value] of Object.entries(headers)) {
    if (wanted.has(key.toLowerCase())) return value;
  }
  return undefined;
}

function safeEqual(secret: string, body: string, signature: string): boolean {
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

export function createBkashLiveProvider(
  options: BkashLiveOptions = {},
  env: BkashEnv = process.env
): PaymentProvider {
  const config = resolveConfig(options, env);
  let token: { value: string; expiresAt: number } | undefined;
  const transactionIds = new Map<string, string>();

  async function getToken(): Promise<string> {
    const now = Date.now();
    if (token !== undefined && token.expiresAt > now) return token.value;
    const payload = ensureObject(
      await post<unknown>(
        config,
        "/tokenized/checkout/token/grant",
        { app_key: config.appKey, app_secret: config.appSecret },
        { username: config.username, password: config.password }
      )
    );
    const idToken = payload.id_token;
    if (typeof idToken !== "string" || idToken.length === 0) {
      throw invalidResponse('missing "id_token"');
    }
    const expiresIn = typeof payload.expires_in === "number" ? payload.expires_in : 3600;
    token = { value: idToken, expiresAt: now + Math.max(60, expiresIn - 60) * 1000 };
    return idToken;
  }

  async function call<T>(path: string, body: Record<string, unknown>): Promise<T> {
    const authToken = await getToken();
    return post<T>(config, path, body, {
      authorization: authToken,
      "x-app-key": config.appKey,
    });
  }

  return {
    id: "bkash",
    label: "bKash (live)",
    countries: ["BD"],

    async createPayment({ orderId, amount, customer }) {
      const payload = ensureObject(
        await call<unknown>("/tokenized/checkout/create", {
          mode: "0011",
          payerReference: payerReference(customer?.phone),
          callbackURL: config.callbackUrl,
          amount: (amount.amount / 100).toFixed(2),
          currency: amount.currency,
          intent: "sale",
          merchantInvoiceNumber: orderId,
        })
      );
      if (payload.statusCode !== "0000") {
        throw new NabaError(
          "PROVIDER_HTTP_ERROR",
          redact(`${PROVIDER} create failed: ${statusMessageOf(payload)}`, [config.appSecret, config.password, config.appKey]),
          { status: 502 }
        );
      }
      const paymentId = payload.paymentID;
      const redirectUrl = payload.bkashURL;
      if (typeof paymentId !== "string" || paymentId.length === 0) {
        throw invalidResponse('missing "paymentID"');
      }
      if (typeof redirectUrl !== "string" || redirectUrl.length === 0) {
        throw invalidResponse('missing "bkashURL"');
      }
      return {
        providerReference: paymentId,
        status: "requires_confirmation",
        redirectUrl,
        raw: { statusCode: payload.statusCode },
      };
    },

    async verifyPayment({ providerReference }) {
      const payload = ensureObject(
        await call<unknown>("/tokenized/checkout/execute", { paymentID: providerReference })
      );
      if (payload.statusCode !== "0000") {
        return {
          status: "failed",
          providerReference,
          raw: { statusCode: payload.statusCode, statusMessage: statusMessageOf(payload) },
        };
      }
      const trxId = typeof payload.trxID === "string" ? payload.trxID : undefined;
      if (trxId === undefined) throw invalidResponse('missing "trxID"');
      transactionIds.set(providerReference, trxId);
      return {
        status: payload.transactionStatus === "Completed" ? "succeeded" : "failed",
        providerReference,
        raw: { trxID: trxId, transactionStatus: payload.transactionStatus },
      };
    },

    async refund({ providerReference, amount }) {
      const trxId = transactionIds.get(providerReference);
      if (trxId === undefined) {
        throw invalidResponse("refund requires a verified payment (missing trxID)");
      }
      const payload = ensureObject(
        await call<unknown>("/tokenized/checkout/payment/refund", {
          paymentID: providerReference,
          trxID: trxId,
          amount: (amount.amount / 100).toFixed(2),
          currency: amount.currency,
          reason: "requested_by_merchant",
        })
      );
      if (payload.statusCode !== "0000") {
        throw new NabaError(
          "PROVIDER_HTTP_ERROR",
          redact(`${PROVIDER} refund failed: ${statusMessageOf(payload)}`, [config.appSecret, config.password, config.appKey]),
          { status: 502 }
        );
      }
      return {
        status: "refunded",
        providerReference,
        raw: { trxID: trxId, refundTrxID: payload.refundTrxID },
      };
    },

    async verifyWebhook({ headers, body }) {
      if (!config.webhookSecret) {
        throw new NabaError(
          "PROVIDER_CONFIG_ERROR",
          "bKash webhook verification needs BKASH_WEBHOOK_SECRET.",
          { status: 500 }
        );
      }
      const signature = headerValue(headers, [
        "x-bkash-signature",
        "x-bkash-signature-sha256",
        "x-bkash-hmac-sha256",
        "x-signature",
      ]);
      if (!signature || !safeEqual(config.webhookSecret, body, signature)) {
        throw new NabaError("PROVIDER_WEBHOOK_INVALID", "bKash webhook signature is invalid.", {
          status: 401,
        });
      }
      const payload = webhookBody(body);
      const reference = payload.paymentID ?? payload.paymentId;
      if (typeof reference !== "string" || reference.length === 0) {
        throw new NabaError(
          "PROVIDER_RESPONSE_INVALID",
          "bKash webhook is missing paymentID.",
          { status: 502 }
        );
      }
      const transactionStatus = String(payload.transactionStatus ?? "");
      const statusCode = String(payload.statusCode ?? "");
      const succeeded =
        /^completed$/i.test(transactionStatus) ||
        (statusCode === "0000" && !/failed|cancelled|declined/i.test(transactionStatus));
      return {
        providerReference: reference,
        status: succeeded ? "succeeded" : "failed",
      };
    },
  };
}
