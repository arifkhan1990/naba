/**
 * LIVE Pathao merchant adapter.
 *
 * OAuth token issuance is cached. Quote/shipment calls need the merchant store,
 * city and zone ids: pass them as options or set PATHAO_STORE_ID,
 * PATHAO_CITY_ID and PATHAO_ZONE_ID.
 *
 * Required env: PATHAO_CLIENT_ID, PATHAO_CLIENT_SECRET, PATHAO_BASE_URL.
 */

import { NabaError, money, type ShippingProvider } from "@nabasolution/core";

const PROVIDER = "Pathao";
const DEFAULT_TIMEOUT_MS = 10_000;
const REDACTED = "[redacted]";

export type ProviderMode = "live" | "sandbox";

export interface PathaoLiveOptions {
  clientId?: string;
  clientSecret?: string;
  baseUrl?: string;
  username?: string;
  password?: string;
  storeId?: string;
  cityId?: string;
  zoneId?: string;
  recipientName?: string;
  itemWeightKg?: number;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

interface ResolvedPathaoConfig {
  clientId: string;
  clientSecret: string;
  baseUrl: string;
  username?: string;
  password?: string;
  storeId?: string;
  cityId?: string;
  zoneId?: string;
  recipientName: string;
  itemWeightKg: number;
  timeoutMs: number;
  fetchImpl: typeof fetch;
}

export interface PathaoEnv {
  PATHAO_CLIENT_ID?: string | undefined;
  PATHAO_CLIENT_SECRET?: string | undefined;
  PATHAO_BASE_URL?: string | undefined;
  PATHAO_USERNAME?: string | undefined;
  PATHAO_PASSWORD?: string | undefined;
  PATHAO_STORE_ID?: string | undefined;
  PATHAO_CITY_ID?: string | undefined;
  PATHAO_ZONE_ID?: string | undefined;
}

const REQUIRED_ENV: Array<keyof PathaoEnv> = [
  "PATHAO_CLIENT_ID",
  "PATHAO_CLIENT_SECRET",
  "PATHAO_BASE_URL",
];

export function providerMode(env: PathaoEnv = process.env): ProviderMode {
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

function resolveConfig(options: PathaoLiveOptions, env: PathaoEnv): ResolvedPathaoConfig {
  const clientId = options.clientId ?? env.PATHAO_CLIENT_ID;
  const clientSecret = options.clientSecret ?? env.PATHAO_CLIENT_SECRET;
  const baseUrl = options.baseUrl ?? env.PATHAO_BASE_URL;
  const missing: string[] = [];
  if (!clientId?.trim()) missing.push("PATHAO_CLIENT_ID");
  if (!clientSecret?.trim()) missing.push("PATHAO_CLIENT_SECRET");
  if (!baseUrl?.trim()) missing.push("PATHAO_BASE_URL");
  if (missing.length > 0) throw configError(`Pathao live mode needs ${missing.join(", ")}.`);
  const timeout = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  return {
    clientId: clientId!.trim(),
    clientSecret: clientSecret!.trim(),
    baseUrl: baseUrl!.replace(/\/+$/, ""),
    username: options.username ?? env.PATHAO_USERNAME,
    password: options.password ?? env.PATHAO_PASSWORD,
    storeId: options.storeId ?? env.PATHAO_STORE_ID,
    cityId: options.cityId ?? env.PATHAO_CITY_ID,
    zoneId: options.zoneId ?? env.PATHAO_ZONE_ID,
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

function dataOf(payload: Record<string, unknown>): Record<string, unknown> {
  return typeof payload.data === "object" && payload.data !== null
    ? ensureObject(payload.data)
    : payload;
}

function toNumber(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim().length > 0) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return undefined;
}

async function exchange<T>(
  config: ResolvedPathaoConfig,
  method: "GET" | "POST",
  path: string,
  options?: { body?: Record<string, unknown>; token?: string }
): Promise<T> {
  let response: Response;
  try {
    response = await config.fetchImpl(`${config.baseUrl}${path}`, {
      method,
      headers: {
        "content-type": "application/json",
        accept: "application/json",
        ...(options?.token ? { authorization: `Bearer ${options.token}` } : {}),
      },
      body: options?.body ? JSON.stringify(options.body) : undefined,
      signal: AbortSignal.timeout(config.timeoutMs),
    });
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new NabaError(
      "PROVIDER_HTTP_ERROR",
      redact(`${PROVIDER} request failed: ${detail}`, [config.clientSecret, config.password]),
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

function requireMerchantConfig(config: ResolvedPathaoConfig): {
  storeId: string;
  cityId: string;
  zoneId: string;
} {
  const missing: string[] = [];
  if (!config.storeId?.trim()) missing.push("PATHAO_STORE_ID");
  if (!config.cityId?.trim()) missing.push("PATHAO_CITY_ID");
  if (!config.zoneId?.trim()) missing.push("PATHAO_ZONE_ID");
  if (missing.length > 0) {
    throw configError(`Pathao live shipping needs ${missing.join(", ")}.`);
  }
  return { storeId: config.storeId!, cityId: config.cityId!, zoneId: config.zoneId! };
}

export function createPathaoLiveProvider(
  options: PathaoLiveOptions = {},
  env: PathaoEnv = process.env
): ShippingProvider {
  const config = resolveConfig(options, env);
  let token: { value: string; expiresAt: number } | undefined;
  const consignments = new Map<string, string>();

  async function getToken(): Promise<string> {
    const now = Date.now();
    if (token !== undefined && token.expiresAt > now) return token.value;
    const body: Record<string, unknown> = {
      client_id: config.clientId,
      client_secret: config.clientSecret,
    };
    if (config.username && config.password) {
      body.username = config.username;
      body.password = config.password;
      body.grant_type = "password";
    } else {
      body.grant_type = "client_credentials";
    }
    const payload = ensureObject(await exchange<unknown>(config, "POST", "/aladdin/api/v1/issue-token", { body }));
    const accessToken = payload.access_token;
    if (typeof accessToken !== "string" || accessToken.length === 0) {
      throw invalidResponse('missing "access_token"');
    }
    const expiresIn = typeof payload.expires_in === "number" ? payload.expires_in : 3600;
    token = { value: accessToken, expiresAt: now + Math.max(60, expiresIn - 60) * 1000 };
    return accessToken;
  }

  async function authed<T>(
    method: "GET" | "POST",
    path: string,
    body?: Record<string, unknown>
  ): Promise<T> {
    const authToken = await getToken();
    return exchange<T>(config, method, path, { body, token: authToken });
  }

  return {
    id: "pathao",
    label: "Pathao (live)",
    countries: ["BD"],

    async quote({ subtotal, weightGrams }) {
      const merchant = requireMerchantConfig(config);
      const weight = Math.max(0.5, (weightGrams ?? config.itemWeightKg * 1000) / 1000);
      const payload = dataOf(
        ensureObject(
          await authed<unknown>("POST", "/aladdin/api/v1/merchant/price-plan", {
            store_id: merchant.storeId,
            item_type: 2,
            delivery_type: 48,
            item_weight: weight,
            recipient_city: merchant.cityId,
            recipient_zone: merchant.zoneId,
          })
        )
      );
      const rawPrice = toNumber(payload.final_price ?? payload.price ?? payload.delivery_fee);
      if (rawPrice === undefined) {
        throw invalidResponse('missing "price"');
      }
      return {
        amount: money(Math.round(rawPrice * 100), subtotal.currency),
        etaDays: 3,
        service: "Pathao Express",
      };
    },

    async createShipment({ orderId, address, phone }) {
      const merchant = requireMerchantConfig(config);
      const payload = dataOf(
        ensureObject(
          await authed<unknown>("POST", "/aladdin/api/v1/orders", {
            store_id: merchant.storeId,
            merchant_order_id: orderId,
            recipient_name: config.recipientName,
            recipient_phone: phone,
            recipient_address: address,
            delivery_type: 48,
            item_type: 2,
            item_quantity: 1,
            item_weight: config.itemWeightKg,
            recipient_city: merchant.cityId,
            recipient_zone: merchant.zoneId,
            amount_to_collect: 0,
          })
        )
      );
      const trackingCode = payload.tracking_code;
      const consignmentId = payload.consignment_id;
      if (
        (typeof trackingCode !== "string" || trackingCode.length === 0) &&
        consignmentId === undefined
      ) {
        throw invalidResponse('missing "consignment_id"');
      }
      const trackingId =
        typeof trackingCode === "string" && trackingCode.length > 0
          ? trackingCode
          : String(consignmentId);
      if (consignmentId !== undefined) consignments.set(trackingId, String(consignmentId));
      return { trackingId, status: "created" };
    },

    async track(trackingId) {
      const consignmentId = consignments.get(trackingId) ?? trackingId;
      const payload = dataOf(
        ensureObject(
          await authed<unknown>(
            "GET",
            `/aladdin/api/v1/orders/${encodeURIComponent(consignmentId)}/info`
          )
        )
      );
      const status = typeof payload.order_status === "string" ? payload.order_status : "";
      return {
        trackingId,
        status: /delivered/i.test(status) ? "delivered" : "in_transit",
      };
    },
  };
}
