import { createId } from "@nabasolution/core";

export const REQUEST_ID_HEADER = "x-request-id";
export const REQUEST_ID_MIN_LENGTH = 8;
export const REQUEST_ID_MAX_LENGTH = 128;

const CORS_METHODS = "GET,POST,PUT,PATCH,DELETE,OPTIONS";
const CORS_HEADERS = "content-type,authorization,x-request-id,x-naba-tenant,x-naba-issuer-key";
const CORS_EXPOSE_HEADERS = "x-request-id,retry-after";

/**
 * Security headers required on every response, including 413/429/500 paths.
 * Kept in one place so the node-level and in-process paths cannot drift.
 */
export const SECURITY_HEADERS: Readonly<Record<string, string>> = Object.freeze({
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
  "referrer-policy": "no-referrer",
  "permissions-policy": "camera=(), microphone=(), geolocation=()"
});

/**
 * Honour a caller-supplied request id only when it is a plausible id. Anything
 * else is replaced so logs/metrics always have a single, bounded identifier.
 */
export function resolveRequestId(header: string | null | undefined): string {
  const candidate = typeof header === "string" ? header.trim() : "";
  if (
    candidate.length >= REQUEST_ID_MIN_LENGTH &&
    candidate.length <= REQUEST_ID_MAX_LENGTH
  ) {
    return candidate;
  }
  return createId("req");
}

/**
 * Client key for rate limiting.
 *
 * `x-forwarded-for` is only trusted when `trustProxy` is enabled: taking the
 * first hop (the original client) and ignoring the rest avoids letting a caller
 * choose a bucket by appending hops. Without a proxy, `x-real-ip` is used, which
 * is set by nginx/ingress; otherwise all in-process callers share "local".
 */
export function clientKeyFromHeaders(headers: Headers, trustProxy: boolean): string {
  if (trustProxy) {
    const forwarded = headers.get("x-forwarded-for");
    if (forwarded) {
      const first = forwarded.split(",")[0]?.trim().slice(0, 64);
      if (first) return first;
    }
    const realIp = headers.get("x-real-ip")?.trim().slice(0, 64);
    if (realIp) return realIp;
  }
  // This header is injected by the Node adapter from the socket and overwritten
  // on every request, so a client cannot choose its rate-limit bucket.
  const remoteAddress = headers.get("x-naba-remote-address")?.trim().slice(0, 64);
  return remoteAddress || "local";
}

/** Normalize a pathname for exempt-path comparison (drop one trailing slash). */
export function normalizePath(pathname: string): string {
  if (pathname.length > 1 && pathname.endsWith("/")) {
    return pathname.slice(0, -1);
  }
  return pathname || "/";
}

/**
 * Default exempt paths cover health probes, metrics scrapes and the landing
 * page. Configured entries may be exact paths or prefixes written as `/x/*`.
 */
export function isExemptPath(pathname: string, configured: readonly string[] = []): boolean {
  const normalized = normalizePath(pathname);
  for (const entry of configured) {
    const candidate = entry.trim();
    if (!candidate) continue;
    if (candidate.endsWith("/*")) {
      const prefix = normalizePath(candidate.slice(0, -2));
      if (prefix === "/" || normalized === prefix || normalized.startsWith(`${prefix}/`)) {
        return true;
      }
      continue;
    }
    if (normalizePath(candidate) === normalized) return true;
  }
  return false;
}

/**
 * Add CORS, security and request-id headers to an existing response without
 * consuming its body. Safe to call on every response, including errors.
 */
export function finalizeResponse(response: Response, requestId: string): Response {
  const headers = new Headers(response.headers);
  if (!headers.has("access-control-allow-origin")) {
    headers.set("access-control-allow-origin", "*");
  }
  headers.set("access-control-allow-methods", CORS_METHODS);
  headers.set("access-control-allow-headers", CORS_HEADERS);
  headers.set("access-control-expose-headers", CORS_EXPOSE_HEADERS);
  for (const [key, value] of Object.entries(SECURITY_HEADERS)) {
    headers.set(key, value);
  }
  headers.set(REQUEST_ID_HEADER, requestId);
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers
  });
}
