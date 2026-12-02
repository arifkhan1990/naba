/**
 * LIVE USPS adapter.
 *
 * OAuth2 client-credentials token (cached) powers the v3 prices, labels and
 * tracking APIs. Origin/destination ZIP codes are required for rating; set
 * USPS_ORIGIN_ZIP / USPS_DESTINATION_ZIP or pass options. Label printing and
 * account certification remain external prerequisites.
 *
 * Required env: USPS_CLIENT_ID, USPS_CLIENT_SECRET, USPS_BASE_URL.
 */

import { NabaError, money, type ShippingProvider } from "@nabasolution/core";

const PROVIDER = "USPS";
const DEFAULT_BASE_URL = "https://apis.usps.com";
const DEFAULT_TIMEOUT_MS = 10_000;
const REDACTED = "[redacted]";

export type ProviderMode = "live" | "sandbox";

export interface UspsLiveOptions {
  clientId?: string;
  clientSecret?: string;
  baseUrl?: string;
  originZip?: string;
  destinationZip?: string;
  mailClass?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

interface ResolvedUspsConfig {
  clientId: string;
  clientSecret: string;
  baseUrl: string;
  originZip?: string;
  destinationZip?: string;
  mailClass: string;
  timeoutMs: number;
  fetchImpl: typeof fetch;
}

export interface UspsEnv {
  USPS_CLIENT_ID?: string | undefined;
  USPS_CLIENT_SECRET?: string | undefined;
  USPS_BASE_URL?: string | undefined;
  USPS_ORIGIN_ZIP?: string | undefined;
  USPS_DESTINATION_ZIP?: string | undefined;
  USPS_TIMEOUT_MS?: string | undefined;
}

const REQUIRED_ENV: Array<keyof UspsEnv> = ["USPS_CLIENT_ID", "USPS_CLIENT_SECRET", "USPS_BASE_URL"];

export function providerMode(env: UspsEnv = process.env): ProviderMode {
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

function resolveConfig(options: UspsLiveOptions, env: UspsEnv): ResolvedUspsConfig {
  const clientId = options.clientId ?? env.USPS_CLIENT_ID;
  const clientSecret = options.clientSecret ?? env.USPS_CLIENT_SECRET;
  const baseUrl = options.baseUrl ?? env.USPS_BASE_URL;
  const missing: string[] = [];
  if (!clientId?.trim()) missing.push("USPS_CLIENT_ID");
  if (!clientSecret?.trim()) missing.push("USPS_CLIENT_SECRET");
  if (!baseUrl?.trim()) missing.push("USPS_BASE_URL");
  if (missing.length > 0) throw configError(`USPS live mode needs ${missing.join(", ")}.`);
  const timeout = options.timeoutMs ?? Number.parseInt(env.USPS_TIMEOUT_MS ?? "", 10);
  return {
    clientId: clientId!.trim(),
    clientSecret: clientSecret!.trim(),
    baseUrl: baseUrl!.replace(/\/+$/, ""),
    originZip: options.originZip ?? env.USPS_ORIGIN_ZIP,
    destinationZip: options.destinationZip ?? env.USPS_DESTINATION_ZIP,
    mailClass: options.mailClass ?? "USPS_GROUND_ADVANTAGE",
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

function findStatus(value: unknown): string {
  if (typeof value !== "object" || value === null) return "";
  const record = value as Record<string, unknown>;
  for (const key of ["statusCategory", "status", "description", "eventCode"]) {
    const candidate = record[key];
    if (typeof candidate === "string" && candidate.length > 0) return candidate;
  }
  for (const nested of Object.values(record)) {
    const found = findStatus(nested);
    if (found) return found;
  }
  return "";
}

export function createUspsLiveProvider(
  options: UspsLiveOptions = {},
  env: UspsEnv = process.env
): ShippingProvider {
  const config = resolveConfig(options, env);
  let token: { value: string; expiresAt: number } | undefined;
  const trackingNumbers = new Map<string, string>();

  async function getToken(): Promise<string> {
    const now = Date.now();
    if (token !== undefined && token.expiresAt > now) return token.value;
    let response: Response;
    try {
      response = await config.fetchImpl(`${config.baseUrl}/oauth2/v3/token`, {
        method: "POST",
        headers: {
          authorization: `Basic ${Buffer.from(`${config.clientId}:${config.clientSecret}`).toString("base64")}`,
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
    id: "usps",
    label: "USPS (live)",
    countries: ["US"],

    async quote({ subtotal, weightGrams }) {
      const origin = config.originZip;
      const destination = config.destinationZip;
      if (!origin?.trim() || !destination?.trim()) {
        throw configError("USPS rating needs USPS_ORIGIN_ZIP and USPS_DESTINATION_ZIP.");
      }
      const pounds = Math.max(0.1, (weightGrams ?? 500) / 453.592);
      const payload = ensureObject(
        await call<unknown>("POST", "/prices/v3/base-rates/search", {
          originZIPCode: origin,
          destinationZIPCode: destination,
          weight: Number(pounds.toFixed(2)),
          mailClass: config.mailClass,
          processingDays: 2,
        })
      );
      const rates = Array.isArray(payload.rates) ? payload.rates : [];
      let price: number | undefined;
      for (const rate of rates) {
        if (typeof rate !== "object" || rate === null) continue;
        const record = rate as Record<string, unknown>;
        price = toNumber(record.price ?? record.totalBasePrice ?? record.totalPrice);
        if (price !== undefined) break;
      }
      if (price === undefined) throw invalidResponse('missing rate "price"');
      return {
        amount: money(Math.round(price * 100), subtotal.currency),
        etaDays: 4,
        service: "USPS Ground Advantage",
      };
    },

    async createShipment({ orderId, address, phone }) {
      if (!config.originZip?.trim()) {
        throw configError("USPS labels need USPS_ORIGIN_ZIP.");
      }
      if (!config.destinationZip?.trim()) {
        throw configError("USPS labels need USPS_DESTINATION_ZIP.");
      }
      const payload = ensureObject(
        await call<unknown>("POST", "/labels/v3/label", {
          imageInfo: { imageType: "PDF", labelType: "4X6LABEL" },
          fromAddress: { streetAddress: "Origin", city: "Origin", state: "DC", ZIPCode: config.originZip },
          toAddress: { streetAddress: address, city: "Destination", state: "DC", ZIPCode: config.destinationZip },
          parcel: { weight: 1, length: 10, width: 8, height: 4 },
          mailClass: config.mailClass,
          customerReference: orderId,
          phone,
        })
      );
      const tracking = payload.trackingNumber;
      if (typeof tracking !== "string" || tracking.length === 0) {
        throw invalidResponse('missing "trackingNumber"');
      }
      trackingNumbers.set(String(orderId), tracking);
      return { trackingId: tracking, status: "created" };
    },

    async track(trackingId) {
      const payload = await call<unknown>(
        "GET",
        `/tracking/v3/tracking/${encodeURIComponent(trackingId)}?expand=DETAIL`
      );
      const status = findStatus(payload);
      return {
        trackingId,
        status: /delivered/i.test(status) ? "delivered" : "in_transit",
      };
    },
  };
}
