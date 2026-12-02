/**
 * LIVE FedEx adapter.
 *
 * OAuth2 client-credentials token (cached) powers rates, shipments and tracking.
 * Account number and origin/destination ZIP codes are required for rating and
 * labels; set FEDEX_ACCOUNT_NUMBER and FEDEX_ORIGIN_ZIP/FEDEX_DESTINATION_ZIP.
 * Label certification remains external.
 *
 * Required env: FEDEX_CLIENT_ID, FEDEX_CLIENT_SECRET, FEDEX_BASE_URL.
 */

import { NabaError, money, type ShippingProvider } from "@nabasolution/core";

const PROVIDER = "FedEx";
const DEFAULT_BASE_URL = "https://apis.fedex.com";
const DEFAULT_TIMEOUT_MS = 10_000;
const REDACTED = "[redacted]";

export type ProviderMode = "live" | "sandbox";

export interface FedexLiveOptions {
  clientId?: string;
  clientSecret?: string;
  baseUrl?: string;
  accountNumber?: string;
  originZip?: string;
  destinationZip?: string;
  serviceType?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

interface ResolvedFedexConfig {
  clientId: string;
  clientSecret: string;
  baseUrl: string;
  accountNumber?: string;
  originZip?: string;
  destinationZip?: string;
  serviceType: string;
  timeoutMs: number;
  fetchImpl: typeof fetch;
}

export interface FedexEnv {
  FEDEX_CLIENT_ID?: string | undefined;
  FEDEX_CLIENT_SECRET?: string | undefined;
  FEDEX_BASE_URL?: string | undefined;
  FEDEX_ACCOUNT_NUMBER?: string | undefined;
  FEDEX_ORIGIN_ZIP?: string | undefined;
  FEDEX_DESTINATION_ZIP?: string | undefined;
  FEDEX_TIMEOUT_MS?: string | undefined;
}

const REQUIRED_ENV: Array<keyof FedexEnv> = [
  "FEDEX_CLIENT_ID",
  "FEDEX_CLIENT_SECRET",
  "FEDEX_BASE_URL",
];

export function providerMode(env: FedexEnv = process.env): ProviderMode {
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

function resolveConfig(options: FedexLiveOptions, env: FedexEnv): ResolvedFedexConfig {
  const clientId = options.clientId ?? env.FEDEX_CLIENT_ID;
  const clientSecret = options.clientSecret ?? env.FEDEX_CLIENT_SECRET;
  const baseUrl = options.baseUrl ?? env.FEDEX_BASE_URL;
  const missing: string[] = [];
  if (!clientId?.trim()) missing.push("FEDEX_CLIENT_ID");
  if (!clientSecret?.trim()) missing.push("FEDEX_CLIENT_SECRET");
  if (!baseUrl?.trim()) missing.push("FEDEX_BASE_URL");
  if (missing.length > 0) throw configError(`FedEx live mode needs ${missing.join(", ")}.`);
  const timeout = options.timeoutMs ?? Number.parseInt(env.FEDEX_TIMEOUT_MS ?? "", 10);
  return {
    clientId: clientId!.trim(),
    clientSecret: clientSecret!.trim(),
    baseUrl: baseUrl!.replace(/\/+$/, ""),
    accountNumber: options.accountNumber ?? env.FEDEX_ACCOUNT_NUMBER,
    originZip: options.originZip ?? env.FEDEX_ORIGIN_ZIP,
    destinationZip: options.destinationZip ?? env.FEDEX_DESTINATION_ZIP,
    serviceType: options.serviceType ?? "FEDEX_GROUND",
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

export function createFedexLiveProvider(
  options: FedexLiveOptions = {},
  env: FedexEnv = process.env
): ShippingProvider {
  const config = resolveConfig(options, env);
  let token: { value: string; expiresAt: number } | undefined;

  async function getToken(): Promise<string> {
    const now = Date.now();
    if (token !== undefined && token.expiresAt > now) return token.value;
    let response: Response;
    try {
      response = await config.fetchImpl(`${config.baseUrl}/oauth2/token`, {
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
          "x-locale": "en_US",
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

  function requireLabelConfig(): { account: string; origin: string; destination: string } {
    if (!config.accountNumber?.trim()) throw configError("FedEx needs FEDEX_ACCOUNT_NUMBER.");
    if (!config.originZip?.trim()) throw configError("FedEx needs FEDEX_ORIGIN_ZIP.");
    if (!config.destinationZip?.trim()) throw configError("FedEx needs FEDEX_DESTINATION_ZIP.");
    return {
      account: config.accountNumber,
      origin: config.originZip,
      destination: config.destinationZip,
    };
  }

  return {
    id: "fedex",
    label: "FedEx (live)",
    countries: ["US", "GB", "CA", "AE", "IN", "SG", "SA"],

    async quote({ subtotal, weightGrams }) {
      const { account, origin, destination } = requireLabelConfig();
      const pounds = Math.max(0.1, (weightGrams ?? 500) / 453.592);
      const payload = ensureObject(
        await call<unknown>("POST", "/rate/v1/rates/quotes", {
          accountNumber: { value: account },
          requestedShipment: {
            shipper: { address: { postalCode: origin, countryCode: "US" } },
            recipient: { address: { postalCode: destination, countryCode: "US" } },
            pickupType: "DROPOFF_AT_FEDEX_LOCATION",
            serviceType: config.serviceType,
            packagingType: "YOUR_PACKAGING",
            requestedPackageLineItems: [
              { weight: { units: "LB", value: Number(pounds.toFixed(2)) } },
            ],
          },
        })
      );
      const output = ensureObject(payload.output ?? payload);
      const details = Array.isArray(output.rateReplyDetails) ? output.rateReplyDetails : [];
      const detail = ensureObject(details[0] ?? {});
      const rated = Array.isArray(detail.ratedShipmentDetails) ? detail.ratedShipmentDetails : [];
      const shipment = ensureObject(rated[0] ?? {});
      const charge = ensureObject(shipment.totalNetCharge ?? {});
      const value = toNumber(charge.amount);
      if (value === undefined) throw invalidResponse('missing "totalNetCharge.amount"');
      return {
        amount: money(Math.round(value * 100), subtotal.currency),
        etaDays: 2,
        service: "FedEx Express",
      };
    },

    async createShipment({ orderId, address, phone }) {
      const { account, origin, destination } = requireLabelConfig();
      const payload = ensureObject(
        await call<unknown>("POST", "/ship/v1/shipments", {
          labelResponseOptions: "LABEL",
          requestedShipment: {
            shipper: {
              contact: { personName: "NABA", phoneNumber: phone },
              address: {
                streetLines: ["Origin"],
                city: "Origin",
                stateOrProvinceCode: "DC",
                postalCode: origin,
                countryCode: "US",
              },
            },
            recipients: [
              {
                contact: { personName: "Customer", phoneNumber: phone },
                address: {
                  streetLines: [address],
                  city: "Destination",
                  stateOrProvinceCode: "DC",
                  postalCode: destination,
                  countryCode: "US",
                },
              },
            ],
            pickupType: "DROPOFF_AT_FEDEX_LOCATION",
            serviceType: config.serviceType,
            packagingType: "YOUR_PACKAGING",
            shippingChargesPayment: {
              paymentType: "SENDER",
              payor: {
                responsibleParty: {
                  accountNumber: { value: account },
                  address: { countryCode: "US" },
                },
              },
            },
            labelSpecification: { imageType: "PDF", labelStockType: "PAPER_4X6" },
            requestedPackageLineItems: [{ weight: { units: "LB", value: 1 } }],
            accountNumber: { value: account },
            customerReferences: [{ customerReferenceType: "CUSTOMER_REFERENCE", value: orderId }],
          },
        })
      );
      const output = ensureObject(payload.output ?? payload);
      const shipments = Array.isArray(output.transactionShipments)
        ? output.transactionShipments
        : [];
      const shipment = ensureObject(shipments[0] ?? {});
      const pieces = Array.isArray(shipment.pieceResponses) ? shipment.pieceResponses : [];
      const piece = ensureObject(pieces[0] ?? {});
      const tracking = piece.trackingNumber ?? shipment.masterTrackingNumber;
      if (typeof tracking !== "string" || tracking.length === 0) {
        throw invalidResponse('missing "trackingNumber"');
      }
      return { trackingId: tracking, status: "created" };
    },

    async track(trackingId) {
      const payload = ensureObject(
        await call<unknown>("POST", "/track/v1/trackingnumbers", {
          includeDetailedScans: true,
          trackingInfo: [{ trackingNumberInfo: { trackingNumber: trackingId } }],
        })
      );
      const output = ensureObject(payload.output ?? payload);
      const complete = Array.isArray(output.completeTrackResults)
        ? output.completeTrackResults
        : [];
      const result = ensureObject(complete[0] ?? {});
      const trackResults = Array.isArray(result.trackResults) ? result.trackResults : [];
      const track = ensureObject(trackResults[0] ?? {});
      const latest = ensureObject(track.latestStatusDetail ?? {});
      const code = String(latest.code ?? "");
      const description = String(latest.description ?? latest.statusByLocale ?? "");
      return {
        trackingId,
        status: code === "DL" || /delivered/i.test(description) ? "delivered" : "in_transit",
      };
    },
  };
}
