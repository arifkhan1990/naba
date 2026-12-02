/**
 * LIVE UPS adapter.
 *
 * OAuth2 client-credentials token (cached) is used for rating, shipping and
 * tracking. Account number and origin/destination ZIP codes are required for
 * rating/labels; set UPS_ACCOUNT_NUMBER and UPS_ORIGIN_ZIP/UPS_DESTINATION_ZIP.
 * Label certification remains external.
 *
 * Required env: UPS_CLIENT_ID, UPS_CLIENT_SECRET, UPS_BASE_URL.
 */

import { NabaError, money, type ShippingProvider } from "@nabasolution/core";

const PROVIDER = "UPS";
const DEFAULT_BASE_URL = "https://onlinetools.ups.com";
const DEFAULT_TIMEOUT_MS = 10_000;
const REDACTED = "[redacted]";

export type ProviderMode = "live" | "sandbox";

export interface UpsLiveOptions {
  clientId?: string;
  clientSecret?: string;
  baseUrl?: string;
  accountNumber?: string;
  originZip?: string;
  destinationZip?: string;
  serviceCode?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

interface ResolvedUpsConfig {
  clientId: string;
  clientSecret: string;
  baseUrl: string;
  accountNumber?: string;
  originZip?: string;
  destinationZip?: string;
  serviceCode: string;
  timeoutMs: number;
  fetchImpl: typeof fetch;
}

export interface UpsEnv {
  UPS_CLIENT_ID?: string | undefined;
  UPS_CLIENT_SECRET?: string | undefined;
  UPS_BASE_URL?: string | undefined;
  UPS_ACCOUNT_NUMBER?: string | undefined;
  UPS_ORIGIN_ZIP?: string | undefined;
  UPS_DESTINATION_ZIP?: string | undefined;
  UPS_TIMEOUT_MS?: string | undefined;
}

const REQUIRED_ENV: Array<keyof UpsEnv> = ["UPS_CLIENT_ID", "UPS_CLIENT_SECRET", "UPS_BASE_URL"];

export function providerMode(env: UpsEnv = process.env): ProviderMode {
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

function resolveConfig(options: UpsLiveOptions, env: UpsEnv): ResolvedUpsConfig {
  const clientId = options.clientId ?? env.UPS_CLIENT_ID;
  const clientSecret = options.clientSecret ?? env.UPS_CLIENT_SECRET;
  const baseUrl = options.baseUrl ?? env.UPS_BASE_URL;
  const missing: string[] = [];
  if (!clientId?.trim()) missing.push("UPS_CLIENT_ID");
  if (!clientSecret?.trim()) missing.push("UPS_CLIENT_SECRET");
  if (!baseUrl?.trim()) missing.push("UPS_BASE_URL");
  if (missing.length > 0) throw configError(`UPS live mode needs ${missing.join(", ")}.`);
  const timeout = options.timeoutMs ?? Number.parseInt(env.UPS_TIMEOUT_MS ?? "", 10);
  return {
    clientId: clientId!.trim(),
    clientSecret: clientSecret!.trim(),
    baseUrl: baseUrl!.replace(/\/+$/, ""),
    accountNumber: options.accountNumber ?? env.UPS_ACCOUNT_NUMBER,
    originZip: options.originZip ?? env.UPS_ORIGIN_ZIP,
    destinationZip: options.destinationZip ?? env.UPS_DESTINATION_ZIP,
    serviceCode: options.serviceCode ?? "03",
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

function rateAddress(zip: string | undefined): Record<string, unknown> | undefined {
  return zip?.trim() ? { PostalCode: zip, CountryCode: "US" } : undefined;
}

export function createUpsLiveProvider(
  options: UpsLiveOptions = {},
  env: UpsEnv = process.env
): ShippingProvider {
  const config = resolveConfig(options, env);
  let token: { value: string; expiresAt: number } | undefined;

  async function getToken(): Promise<string> {
    const now = Date.now();
    if (token !== undefined && token.expiresAt > now) return token.value;
    let response: Response;
    try {
      response = await config.fetchImpl(`${config.baseUrl}/security/v1/oauth/token`, {
        method: "POST",
        headers: {
          authorization: `Basic ${Buffer.from(`${config.clientId}:${config.clientSecret}`).toString("base64")}`,
          "content-type": "application/x-www-form-urlencoded",
          accept: "application/json",
          ...(config.accountNumber ? { "x-merchant-id": config.accountNumber } : {}),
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
          "transId": `naba-${Date.now()}`,
          transactionSrc: "naba",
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

  function requireRatingConfig(): { account: string; origin: string; destination: string } {
    if (!config.accountNumber?.trim()) throw configError("UPS rating needs UPS_ACCOUNT_NUMBER.");
    if (!config.originZip?.trim()) throw configError("UPS rating needs UPS_ORIGIN_ZIP.");
    if (!config.destinationZip?.trim()) throw configError("UPS rating needs UPS_DESTINATION_ZIP.");
    return {
      account: config.accountNumber,
      origin: config.originZip,
      destination: config.destinationZip,
    };
  }

  return {
    id: "ups",
    label: "UPS (live)",
    countries: ["US", "GB", "CA", "AE", "IN", "SG", "SA"],

    async quote({ subtotal, weightGrams }) {
      const { account, origin, destination } = requireRatingConfig();
      const pounds = Math.max(0.1, (weightGrams ?? 500) / 453.592);
      const payload = ensureObject(
        await call<unknown>("POST", "/api/rating/v2403/Shop", {
          RateRequest: {
            Request: { TransactionReference: { CustomerContext: "NABA rate" } },
            Shipment: {
              Shipper: { ShipperNumber: account, Address: rateAddress(origin) },
              ShipFrom: { Address: rateAddress(origin) },
              ShipTo: { Address: rateAddress(destination) },
              Service: { Code: config.serviceCode },
              Package: {
                PackagingType: { Code: "02" },
                PackageWeight: {
                  UnitOfMeasurement: { Code: "LBS" },
                  Weight: pounds.toFixed(2),
                },
              },
            },
          },
        })
      );
      const response = ensureObject(payload.RateResponse ?? payload);
      const rated = Array.isArray(response.RatedShipment)
        ? response.RatedShipment[0]
        : response.RatedShipment;
      const shipment = ensureObject(rated);
      const charges = ensureObject(shipment.TotalCharges ?? shipment.TransportationCharges);
      const value = toNumber(charges.MonetaryValue);
      if (value === undefined) throw invalidResponse('missing "TotalCharges.MonetaryValue"');
      return {
        amount: money(Math.round(value * 100), subtotal.currency),
        etaDays: 3,
        service: "UPS Ground",
      };
    },

    async createShipment({ orderId, address, phone }) {
      const { account, origin, destination } = requireRatingConfig();
      const payload = ensureObject(
        await call<unknown>("POST", "/api/shipments/v2403/ship", {
          ShipmentRequest: {
            Request: { TransactionReference: { CustomerContext: orderId } },
            Shipment: {
              Description: "NABA order",
              Shipper: {
                Name: "NABA",
                ShipperNumber: account,
                Phone: { Number: phone },
                Address: rateAddress(origin),
              },
              ShipFrom: { Name: "NABA", Address: rateAddress(origin) },
              ShipTo: { Name: "Customer", Phone: { Number: phone }, Address: { ...rateAddress(destination), AddressLine: [address] } },
              Service: { Code: config.serviceCode },
              Package: {
                PackagingType: { Code: "02" },
                PackageWeight: { UnitOfMeasurement: { Code: "LBS" }, Weight: "1.00" },
                Description: "Merchandise",
              },
            },
          },
        })
      );
      const results = ensureObject(payload.ShipmentResults ?? payload);
      const packages = Array.isArray(results.PackageResults) ? results.PackageResults : [];
      const first = packages[0];
      const tracking =
        (typeof first === "object" && first !== null
          ? (first as Record<string, unknown>).TrackingNumber
          : undefined) ?? results.ShipmentIdentificationNumber;
      if (typeof tracking !== "string" || tracking.length === 0) {
        throw invalidResponse('missing "TrackingNumber"');
      }
      return { trackingId: tracking, status: "created" };
    },

    async track(trackingId) {
      const payload = ensureObject(
        await call<unknown>(
          "GET",
          `/api/track/v1/details/${encodeURIComponent(trackingId)}`
        )
      );
      const trackResponse = ensureObject(payload.trackResponse ?? payload);
      const shipments = Array.isArray(trackResponse.shipment) ? trackResponse.shipment : [];
      const shipment = ensureObject(shipments[0] ?? {});
      const packages = Array.isArray(shipment.package) ? shipment.package : [];
      const pkg = ensureObject(packages[0] ?? {});
      const activities = Array.isArray(pkg.activity) ? pkg.activity : [];
      const activity = ensureObject(activities[0] ?? {});
      const status = ensureObject(activity.status ?? {});
      const type = String(status.type ?? "");
      const description = String(status.description ?? "");
      return {
        trackingId,
        status: type === "D" || /delivered/i.test(description) ? "delivered" : "in_transit",
      };
    },
  };
}
