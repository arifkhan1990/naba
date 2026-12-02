/**
 * LIVE Twilio SMS adapter.
 *
 * Uses HTTP Basic auth with the account SID and auth token. The auth token is
 * never included in errors or logs.
 *
 * Required env: TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_FROM.
 * Optional env: TWILIO_BASE_URL (default https://api.twilio.com).
 */

import { NabaError, type SmsProvider } from "@nabasolution/core";

const PROVIDER = "Twilio";
const DEFAULT_BASE_URL = "https://api.twilio.com";
const DEFAULT_TIMEOUT_MS = 10_000;
const REDACTED = "[redacted]";

export type ProviderMode = "live" | "sandbox";

export interface TwilioLiveOptions {
  accountSid?: string;
  authToken?: string;
  from?: string;
  baseUrl?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

interface ResolvedTwilioConfig {
  accountSid: string;
  authToken: string;
  from: string;
  baseUrl: string;
  timeoutMs: number;
  fetchImpl: typeof fetch;
}

export interface TwilioEnv {
  TWILIO_ACCOUNT_SID?: string | undefined;
  TWILIO_AUTH_TOKEN?: string | undefined;
  TWILIO_FROM?: string | undefined;
  TWILIO_BASE_URL?: string | undefined;
}

const REQUIRED_ENV: Array<keyof TwilioEnv> = [
  "TWILIO_ACCOUNT_SID",
  "TWILIO_AUTH_TOKEN",
  "TWILIO_FROM",
];

export function providerMode(env: TwilioEnv = process.env): ProviderMode {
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

function resolveConfig(options: TwilioLiveOptions, env: TwilioEnv): ResolvedTwilioConfig {
  const accountSid = options.accountSid ?? env.TWILIO_ACCOUNT_SID;
  const authToken = options.authToken ?? env.TWILIO_AUTH_TOKEN;
  const from = options.from ?? env.TWILIO_FROM;
  const missing: string[] = [];
  if (!accountSid?.trim()) missing.push("TWILIO_ACCOUNT_SID");
  if (!authToken?.trim()) missing.push("TWILIO_AUTH_TOKEN");
  if (!from?.trim()) missing.push("TWILIO_FROM");
  if (missing.length > 0) throw configError(`Twilio live mode needs ${missing.join(", ")}.`);
  const timeout = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  return {
    accountSid: accountSid!.trim(),
    authToken: authToken!.trim(),
    from: from!.trim(),
    baseUrl: (options.baseUrl ?? env.TWILIO_BASE_URL ?? DEFAULT_BASE_URL).replace(/\/+$/, ""),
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

export function createTwilioLiveProvider(
  options: TwilioLiveOptions = {},
  env: TwilioEnv = process.env
): SmsProvider {
  const config = resolveConfig(options, env);
  const authorization = `Basic ${Buffer.from(`${config.accountSid}:${config.authToken}`).toString("base64")}`;

  return {
    id: "twilio",
    label: "Twilio (live)",
    countries: ["US", "GB", "CA", "AE", "IN", "SG", "SA", "AU"],

    async send({ to, message }) {
      const form = new URLSearchParams({ To: to, From: config.from, Body: message });
      let response: Response;
      try {
        response = await config.fetchImpl(
          `${config.baseUrl}/2010-04-01/Accounts/${encodeURIComponent(config.accountSid)}/Messages.json`,
          {
            method: "POST",
            headers: {
              authorization,
              "content-type": "application/x-www-form-urlencoded",
              accept: "application/json",
            },
            body: form.toString(),
            signal: AbortSignal.timeout(config.timeoutMs),
          }
        );
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        throw new NabaError(
          "PROVIDER_HTTP_ERROR",
          redact(`${PROVIDER} request failed: ${detail}`, [config.authToken]),
          { status: 502 }
        );
      }

      const text = await response.text();
      if (response.status === 401 || response.status === 403) {
        throw new NabaError("PROVIDER_AUTH_ERROR", `${PROVIDER} rejected the account credentials.`, {
          status: 502,
        });
      }
      if (!response.ok) {
        throw new NabaError("PROVIDER_HTTP_ERROR", `${PROVIDER} returned HTTP ${response.status}.`, {
          status: 502,
        });
      }

      let payload: unknown;
      try {
        payload = JSON.parse(text);
      } catch {
        throw invalidResponse("body was not JSON");
      }
      if (typeof payload !== "object" || payload === null || Array.isArray(payload)) {
        throw invalidResponse("expected a JSON object");
      }
      const record = payload as Record<string, unknown>;
      const sid = record.sid;
      if (typeof sid !== "string" || sid.length === 0) {
        throw invalidResponse('missing "sid"');
      }
      return { messageId: sid, status: "queued" };
    },
  };
}
