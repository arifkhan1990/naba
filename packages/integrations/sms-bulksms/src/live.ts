/**
 * LIVE BulkSMS adapter.
 *
 * Uses the BulkSMS HTTP EAPI with Basic auth. The gateway returns a pipe-
 * delimited status line (`0|batch-id|...`); non-zero status is a provider error.
 * Delivery receipts/webhooks remain external.
 *
 * Required env: BULKSMS_USERNAME, BULKSMS_PASSWORD, BULKSMS_BASE_URL.
 */

import { NabaError, type SmsProvider } from "@nabasolution/core";

const PROVIDER = "BulkSMS";
const DEFAULT_BASE_URL = "https://api.bulksms.com";
const DEFAULT_TIMEOUT_MS = 10_000;
const REDACTED = "[redacted]";

export type ProviderMode = "live" | "sandbox";

export interface BulksmsLiveOptions {
  username?: string;
  password?: string;
  baseUrl?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

interface ResolvedBulksmsConfig {
  username: string;
  password: string;
  baseUrl: string;
  timeoutMs: number;
  fetchImpl: typeof fetch;
}

export interface BulksmsEnv {
  BULKSMS_USERNAME?: string | undefined;
  BULKSMS_PASSWORD?: string | undefined;
  BULKSMS_BASE_URL?: string | undefined;
  BULKSMS_TIMEOUT_MS?: string | undefined;
}

const REQUIRED_ENV: Array<keyof BulksmsEnv> = [
  "BULKSMS_USERNAME",
  "BULKSMS_PASSWORD",
  "BULKSMS_BASE_URL",
];

export function providerMode(env: BulksmsEnv = process.env): ProviderMode {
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

function resolveConfig(options: BulksmsLiveOptions, env: BulksmsEnv): ResolvedBulksmsConfig {
  const username = options.username ?? env.BULKSMS_USERNAME;
  const password = options.password ?? env.BULKSMS_PASSWORD;
  const baseUrl = options.baseUrl ?? env.BULKSMS_BASE_URL;
  const missing: string[] = [];
  if (!username?.trim()) missing.push("BULKSMS_USERNAME");
  if (!password?.trim()) missing.push("BULKSMS_PASSWORD");
  if (!baseUrl?.trim()) missing.push("BULKSMS_BASE_URL");
  if (missing.length > 0) throw configError(`BulkSMS live mode needs ${missing.join(", ")}.`);
  const timeout = options.timeoutMs ?? Number.parseInt(env.BULKSMS_TIMEOUT_MS ?? "", 10);
  return {
    username: username!.trim(),
    password: password!.trim(),
    baseUrl: baseUrl!.replace(/\/+$/, ""),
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

function parseMessageId(text: string): string | undefined {
  const trimmed = text.trim();
  if (trimmed.length === 0) return undefined;
  if (trimmed.startsWith("{")) {
    try {
      const parsed = JSON.parse(trimmed) as Record<string, unknown>;
      for (const key of ["id", "message_id", "batch_id", "messageId"]) {
        if (typeof parsed[key] === "string" || typeof parsed[key] === "number") {
          return String(parsed[key]);
        }
      }
    } catch {
      return undefined;
    }
    return undefined;
  }
  const parts = trimmed.split("|");
  const code = parts[0]?.trim() ?? "";
  if (code !== "0") {
    throw new NabaError(
      "PROVIDER_HTTP_ERROR",
      `${PROVIDER} rejected the message (status ${code || "unknown"}).`,
      { status: 502 }
    );
  }
  const id = parts[1]?.trim();
  return id && id.length > 0 ? id : undefined;
}

export function createBulksmsLiveProvider(
  options: BulksmsLiveOptions = {},
  env: BulksmsEnv = process.env
): SmsProvider {
  const config = resolveConfig(options, env);
  const authorization = `Basic ${Buffer.from(`${config.username}:${config.password}`).toString("base64")}`;

  return {
    id: "bulksms",
    label: "BulkSMS (live)",
    countries: ["BD"],

    async send({ to, message }) {
      const form = new URLSearchParams({ msisdn: to, message });
      let response: Response;
      try {
        response = await config.fetchImpl(`${config.baseUrl}/eapi/submission/send_sms/2/2.0`, {
          method: "POST",
          headers: {
            authorization,
            "content-type": "application/x-www-form-urlencoded",
            accept: "text/plain, application/json",
          },
          body: form.toString(),
          signal: AbortSignal.timeout(config.timeoutMs),
        });
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        throw new NabaError(
          "PROVIDER_HTTP_ERROR",
          redact(`${PROVIDER} request failed: ${detail}`, [config.password]),
          { status: 502 }
        );
      }
      const text = await response.text();
      if (response.status === 401 || response.status === 403) {
        throw new NabaError("PROVIDER_AUTH_ERROR", `${PROVIDER} rejected the credentials.`, {
          status: 502,
        });
      }
      if (!response.ok) {
        throw new NabaError("PROVIDER_HTTP_ERROR", `${PROVIDER} returned HTTP ${response.status}.`, {
          status: 502,
        });
      }
      const messageId = parseMessageId(text);
      if (messageId === undefined) {
        throw invalidResponse("gateway did not return a message id");
      }
      return { messageId, status: "queued" };
    },
  };
}
