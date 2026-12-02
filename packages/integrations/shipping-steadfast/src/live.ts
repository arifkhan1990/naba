/**
 * LIVE Steadfast courier adapter.
 *
 * Credentials are sent as `Api-Key` / `Secret-Key` headers (the vendor's
 * documented scheme). Quote uses the price endpoint; merchant certification is
 * still an external prerequisite for production shipments.
 *
 * Required env: STEADFAST_API_KEY, STEADFAST_SECRET_KEY, STEADFAST_BASE_URL.
 */

import { NabaError, money, type ShippingProvider } from "@nabasolution/core";

const PROVIDER = "Steadfast";
const DEFAULT_BASE_URL = "https://portal.packzy.com/api/v1";
const DEFAULT_TIMEOUT_MS = 10_000;
const REDACTED = "[redacted]";

export type ProviderMode = "live" | "sandbox";

export interface SteadfastLiveOptions {
  apiKey?: string;
  secretKey?: string;
  baseUrl?: string;
  recipientName?: string;
  itemWeightKg?: number;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

interface ResolvedSteadfastConfig {
  apiKey: string;
  secretKey: string;
  baseUrl: string;
  recipientName: string;
  itemWeightKg: number;
  timeoutMs: number;
  fetchImpl: typeof fetch;
}

export interface SteadfastEnv {
  STEADFAST_API_KEY?: string | undefined;
  STEADFAST_SECRET_KEY?: string | undefined;
  STEADFAST_BASE_URL?: string | undefined;
}

const REQUIRED_ENV: Array<keyof SteadfastEnv> = [
  "STEADFAST_API_KEY",
  "STEADFAST_SECRET_KEY",
  "STEADFAST_BASE_URL",
];

export function providerMode(env: SteadfastEnv = process.env): ProviderMode {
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

function resolveConfig(
  options: SteadfastLiveOptions,
  env: SteadfastEnv
): ResolvedSteadfastConfig {
  const apiKey = options.apiKey ?? env.STEADFAST_API_KEY;
  const secretKey = options.secretKey ?? env.STEADFAST_SECRET_KEY;
  const baseUrl = options.baseUrl ?? env.STEADFAST_BASE_URL ?? DEFAULT_BASE_URL;
  const missing: string[] = [];
  if (!apiKey?.trim()) missing.push("STEADFAST_API_KEY");
  if (!secretKey?.trim()) missing.push("STEADFAST_SECRET_KEY");
  if (!baseUrl?.trim()) missing.push("STEADFAST_BASE_URL");
  if (missing.length > 0) throw configError(`Steadfast live mode needs ${missing.join(", ")}.`);
  const timeout = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  return {
    apiKey: apiKey!.trim(),
    secretKey: secretKey!.trim(),
    baseUrl: baseUrl!.replace(/\/+$/, ""),
    recipientName: options.recipientName ?? "Customer",
    itemWeightKg: options.itemWeightKg ?? 0.5,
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

function toNumber(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim().length > 0) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return undefined;
}

async function call<T>(
  config: ResolvedSteadfastConfig,
  method: "GET" | "POST",
  path: string,
  body?: Record<string, unknown>
): Promise<T> {
  let response: Response;
  try {
    response = await config.fetchImpl(`${config.baseUrl}${path}`, {
      method,
      headers: {
        "api-key": config.apiKey,
        "secret-key": config.secretKey,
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
      redact(`${PROVIDER} request failed: ${detail}`, [config.secretKey]),
      { status: 502 }
    );
  }
  const text = await response.text();
  if (response.status === 401 || response.status === 403) {
    throw new NabaError("PROVIDER_AUTH_ERROR", `${PROVIDER} rejected the API credentials.`, {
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

export function createSteadfastLiveProvider(
  options: SteadfastLiveOptions = {},
  env: SteadfastEnv = process.env
): ShippingProvider {
  const config = resolveConfig(options, env);

  return {
    id: "steadfast",
    label: "Steadfast (live)",
    countries: ["BD"],

    async quote({ subtotal, weightGrams }) {
      const weight = Math.max(0.5, (weightGrams ?? config.itemWeightKg * 1000) / 1000);
      const payload = ensureObject(
        await call<unknown>(config, "POST", "/get_price", { weight, cod_amount: 0 })
      );
      const data =
        typeof payload.data === "object" && payload.data !== null
          ? (payload.data as Record<string, unknown>)
          : undefined;
      const charge = toNumber(
        payload.delivery_charge ?? payload.price ?? data?.delivery_charge ?? data?.price
      );
      if (charge === undefined) {
        throw invalidResponse('missing "delivery_charge"');
      }
      return {
        amount: money(Math.round(charge * 100), subtotal.currency),
        etaDays: 2,
        service: "Steadfast Delivery",
      };
    },

    async createShipment({ orderId, address, phone }) {
      const payload = ensureObject(
        await call<unknown>(config, "POST", "/create_order", {
          invoice: orderId,
          recipient_name: config.recipientName,
          recipient_phone: phone,
          recipient_address: address,
          cod_amount: 0,
          note: "Created by NABA",
        })
      );
      const consignment =
        typeof payload.consignment === "object" && payload.consignment !== null
          ? ensureObject(payload.consignment)
          : payload;
      const trackingCode = consignment.tracking_code ?? payload.tracking_code;
      const consignmentId = consignment.consignment_id ?? payload.consignment_id;
      if (trackingCode === undefined && consignmentId === undefined) {
        throw invalidResponse('missing "tracking_code"');
      }
      return {
        trackingId: String(trackingCode ?? consignmentId),
        status: "created",
      };
    },

    async track(trackingId) {
      const payload = ensureObject(
        await call<unknown>(
          config,
          "GET",
          `/status_by_trackingcode/${encodeURIComponent(trackingId)}`
        )
      );
      const status = String(payload.delivery_status ?? payload.status ?? "");
      return {
        trackingId,
        status: /delivered/i.test(status) ? "delivered" : "in_transit",
      };
    },
  };
}
