/**
 * LIVE Resend email adapter.
 *
 * Bearer API key. The `from` address defaults to Resend's onboarding sender and
 * should be replaced with a verified domain in production. Bounces/complaints
 * and webhook handling remain external.
 *
 * Required env: RESEND_API_KEY, RESEND_BASE_URL.
 * Optional env: RESEND_FROM.
 */

import { NabaError, type EmailProvider } from "@nabasolution/core";

const PROVIDER = "Resend";
const DEFAULT_BASE_URL = "https://api.resend.com";
const DEFAULT_FROM = "onboarding@resend.dev";
const DEFAULT_TIMEOUT_MS = 10_000;
const REDACTED = "[redacted]";

export type ProviderMode = "live" | "sandbox";

export interface ResendLiveOptions {
  apiKey?: string;
  baseUrl?: string;
  from?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

interface ResolvedResendConfig {
  apiKey: string;
  baseUrl: string;
  from: string;
  timeoutMs: number;
  fetchImpl: typeof fetch;
}

export interface ResendEnv {
  RESEND_API_KEY?: string | undefined;
  RESEND_BASE_URL?: string | undefined;
  RESEND_FROM?: string | undefined;
  RESEND_TIMEOUT_MS?: string | undefined;
}

const REQUIRED_ENV: Array<keyof ResendEnv> = ["RESEND_API_KEY", "RESEND_BASE_URL"];

export function providerMode(env: ResendEnv = process.env): ProviderMode {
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

function resolveConfig(options: ResendLiveOptions, env: ResendEnv): ResolvedResendConfig {
  const apiKey = options.apiKey ?? env.RESEND_API_KEY;
  const baseUrl = options.baseUrl ?? env.RESEND_BASE_URL;
  const missing: string[] = [];
  if (!apiKey?.trim()) missing.push("RESEND_API_KEY");
  if (!baseUrl?.trim()) missing.push("RESEND_BASE_URL");
  if (missing.length > 0) throw configError(`Resend live mode needs ${missing.join(", ")}.`);
  const timeout = options.timeoutMs ?? Number.parseInt(env.RESEND_TIMEOUT_MS ?? "", 10);
  return {
    apiKey: apiKey!.trim(),
    baseUrl: baseUrl!.replace(/\/+$/, ""),
    from: options.from ?? env.RESEND_FROM ?? DEFAULT_FROM,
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

export function createResendLiveProvider(
  options: ResendLiveOptions = {},
  env: ResendEnv = process.env
): EmailProvider {
  const config = resolveConfig(options, env);

  return {
    id: "resend",
    label: "Resend (live)",
    countries: ["*"],

    async send({ to, subject, html }) {
      let response: Response;
      try {
        response = await config.fetchImpl(`${config.baseUrl}/emails`, {
          method: "POST",
          headers: {
            authorization: `Bearer ${config.apiKey}`,
            "content-type": "application/json",
            accept: "application/json",
          },
          body: JSON.stringify({ from: config.from, to: [to], subject, html }),
          signal: AbortSignal.timeout(config.timeoutMs),
        });
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        throw new NabaError(
          "PROVIDER_HTTP_ERROR",
          redact(`${PROVIDER} request failed: ${detail}`, [config.apiKey]),
          { status: 502 }
        );
      }
      const text = await response.text();
      if (response.status === 401 || response.status === 403) {
        throw new NabaError("PROVIDER_AUTH_ERROR", `${PROVIDER} rejected the API key.`, {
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
      const id = (payload as Record<string, unknown>).id;
      if (typeof id !== "string" || id.length === 0) throw invalidResponse('missing "id"');
      return { messageId: id, status: "queued" };
    },
  };
}
