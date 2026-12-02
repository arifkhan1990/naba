import {
  createRemoteJWKSet,
  customFetch,
  errors as joseErrors,
  jwtVerify
} from "jose";
import type { JWTPayload } from "jose";
import { isValidTenantId, NabaError } from "@nabasolution/core";

/**
 * OIDC / JWKS SSO for NABA.
 *
 * The verifier only trusts asymmetric signatures (RS256/ES256) resolved from a
 * remote JWKS, and enforces issuer, audience and expiry. It never logs or puts a
 * token in an error message. `createOidcAuthorize` turns a verifier into the
 * runtime `authorize` hook shape (Request -> payload, 401/403 on failure).
 */

export const OIDC_ALLOWED_ALGORITHMS = ["RS256", "ES256"] as const;
export type OidcAlgorithm = (typeof OIDC_ALLOWED_ALGORITHMS)[number];

export interface OidcClaimPaths {
  /** Claim paths for the tenant id. Defaults to tenantId, tenant_id, org_id. */
  tenant?: string | string[];
  /** Claim paths for roles. Defaults to roles, role. */
  roles?: string | string[];
  /** Claim paths for permissions. Defaults to permissions, permission. */
  permissions?: string | string[];
  /** Claim paths for email. Defaults to email. */
  email?: string | string[];
}

export interface OidcVerifierOptions {
  issuer: string;
  audience: string;
  jwksUri: string;
  /** Leeway in seconds for exp/nbf/iat checks. Default 0. */
  clockToleranceSeconds?: number;
  /** Injected fetch for tests (and custom agents). Defaults to global fetch. */
  fetchImpl?: typeof fetch;
  /** JWKS cache lifetime in seconds. Default 600. */
  cacheMaxAgeSeconds?: number;
  /** JWKS request timeout in milliseconds. Default 5000. */
  timeoutMs?: number;
  /** Override claim mapping (multi-tenant IdPs, Keycloak, etc.). */
  claimPaths?: OidcClaimPaths;
}

export interface OidcIdentity {
  sub: string;
  email?: string;
  roles: string[];
  permissions: string[];
  tenantId?: string;
  claims: Record<string, unknown>;
}

export interface OidcVerifier {
  verify(token: string): Promise<OidcIdentity>;
}

export interface OidcRequirement {
  role?: string;
  permission?: string;
}

export type OidcAuthorize = (request: Request) => Promise<Record<string, unknown>>;

const DEFAULT_PATHS = {
  tenant: ["tenantId", "tenant_id", "org_id"],
  roles: ["roles", "role"],
  permissions: ["permissions", "permission"],
  email: ["email"]
} as const;

const DEFAULT_TIMEOUT_MS = 5_000;
const DEFAULT_CACHE_SECONDS = 600;
const MAX_KEY_LENGTH = 1024 * 1024;

function unauthorized(message: string): NabaError {
  return new NabaError("UNAUTHORIZED", message, { status: 401 });
}

function forbidden(message: string): NabaError {
  return new NabaError("FORBIDDEN", message, { status: 403 });
}

function jwksUnavailable(): NabaError {
  return new NabaError("JWKS_UNAVAILABLE", "The OIDC signing keys are unavailable", {
    status: 503
  });
}

function invalidOptions(message: string): NabaError {
  return new NabaError("INVALID_OIDC_OPTIONS", message, { status: 400 });
}

function normalizePaths(value: string | string[] | undefined, fallback: readonly string[]): string[] {
  if (value === undefined) return [...fallback];
  const list = Array.isArray(value) ? value : [value];
  const cleaned = list
    .filter((entry): entry is string => typeof entry === "string")
    .map((entry) => entry.trim())
    .filter(Boolean);
  return cleaned.length > 0 ? cleaned : [...fallback];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Read a claim by exact name first, then by dotted path (e.g. realm_access.roles). */
function readClaim(claims: Record<string, unknown>, path: string): unknown {
  if (Object.prototype.hasOwnProperty.call(claims, path)) return claims[path];
  if (!path.includes(".")) return undefined;
  let current: unknown = claims;
  for (const part of path.split(".")) {
    if (!part || !isRecord(current)) return undefined;
    current = current[part];
  }
  return current;
}

/**
 * Coerce a claim to a string list: arrays of strings, or space/comma-delimited
 * strings (common for OAuth scopes and some IdPs). Order is preserved.
 */
function toStringList(value: unknown): string[] {
  const values: string[] = [];
  const visit = (input: unknown): void => {
    if (typeof input === "string") {
      for (const part of input.split(/[\s,]+/)) {
        const trimmed = part.trim();
        if (trimmed) values.push(trimmed);
      }
      return;
    }
    if (Array.isArray(input)) {
      for (const item of input) {
        if (typeof item === "string") {
          const trimmed = item.trim();
          if (trimmed) values.push(trimmed);
        }
      }
    }
  };
  visit(value);
  return [...new Set(values)];
}

function firstString(claims: Record<string, unknown>, paths: string[]): string | undefined {
  for (const path of paths) {
    const value = readClaim(claims, path);
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return undefined;
}

/** Map a verified JWT payload to the NABA identity shape. */
export function mapOidcClaims(
  payload: Record<string, unknown>,
  paths?: OidcClaimPaths
): OidcIdentity {
  const sub = typeof payload.sub === "string" ? payload.sub.trim() : "";
  if (!sub) throw unauthorized("Token is missing a subject");

  const rolePaths = normalizePaths(paths?.roles, DEFAULT_PATHS.roles);
  const permissionPaths = normalizePaths(paths?.permissions, DEFAULT_PATHS.permissions);
  const tenantPaths = normalizePaths(paths?.tenant, DEFAULT_PATHS.tenant);
  const emailPaths = normalizePaths(paths?.email, DEFAULT_PATHS.email);

  const roles = [...new Set(rolePaths.flatMap((path) => toStringList(readClaim(payload, path))))];
  const permissions = [
    ...new Set(permissionPaths.flatMap((path) => toStringList(readClaim(payload, path))))
  ];

  const rawEmail = firstString(payload, emailPaths);
  const rawTenant = firstString(payload, tenantPaths);
  let tenantId: string | undefined;
  if (rawTenant !== undefined) {
    const normalized = rawTenant.trim().toLowerCase();
    if (!isValidTenantId(normalized)) {
      // Never silently fall back to the default tenant on a malformed claim.
      throw unauthorized("Token tenant claim is invalid");
    }
    tenantId = normalized;
  }

  return {
    sub,
    ...(rawEmail ? { email: rawEmail } : {}),
    roles,
    permissions,
    ...(tenantId ? { tenantId } : {}),
    claims: { ...payload }
  };
}

function toJoseFetch(fetchImpl: typeof fetch) {
  return async (
    url: string,
    init: {
      headers: Headers;
      method: "GET";
      redirect: "manual";
      signal: AbortSignal;
    }
  ): Promise<Response> =>
    fetchImpl(url, {
      method: init.method,
      headers: init.headers,
      redirect: init.redirect,
      signal: init.signal
    });
}

/** Map jose failures to stable NABA errors without echoing token contents. */
export function mapJoseError(error: unknown): NabaError {
  if (error instanceof NabaError) return error;

  if (error instanceof joseErrors.JWTExpired) {
    return unauthorized("Token has expired");
  }
  if (error instanceof joseErrors.JWTClaimValidationFailed) {
    const claim = (error as { claim?: string }).claim;
    if (claim === "aud") return unauthorized("Token audience is invalid");
    if (claim === "iss") return unauthorized("Token issuer is invalid");
    return unauthorized("Token claims are invalid");
  }
  if (error instanceof joseErrors.JOSEAlgNotAllowed) {
    return unauthorized("Token algorithm is not allowed");
  }
  if (
    error instanceof joseErrors.JWKSNoMatchingKey ||
    error instanceof joseErrors.JWKSMultipleMatchingKeys
  ) {
    return unauthorized("Token signing key is not recognized");
  }
  if (error instanceof joseErrors.JWKSTimeout) {
    return jwksUnavailable();
  }
  if (error instanceof joseErrors.JWKSInvalid) {
    return jwksUnavailable();
  }
  if (
    error instanceof joseErrors.JWSSignatureVerificationFailed ||
    error instanceof joseErrors.JWSInvalid ||
    error instanceof joseErrors.JWTInvalid ||
    error instanceof joseErrors.JWKInvalid ||
    error instanceof joseErrors.JWEInvalid ||
    error instanceof joseErrors.JWEDecryptionFailed ||
    error instanceof joseErrors.JOSENotSupported
  ) {
    return unauthorized("Invalid token");
  }
  if (error instanceof joseErrors.JOSEError) {
    // jose wraps JWKS HTTP/JSON failures in a generic error; anything else is a
    // token problem that must not be reported as an infrastructure outage.
    return (error as { code?: string }).code === "ERR_JOSE_GENERIC"
      ? jwksUnavailable()
      : unauthorized("Invalid token");
  }
  // Network failures surface as TypeError from fetch.
  return jwksUnavailable();
}

export function createOidcVerifier(options: OidcVerifierOptions): OidcVerifier {
  if (!options || typeof options !== "object") {
    throw invalidOptions("OIDC verifier options are required");
  }
  const issuer = typeof options.issuer === "string" ? options.issuer.trim() : "";
  const audience = typeof options.audience === "string" ? options.audience.trim() : "";
  if (!issuer) throw invalidOptions("issuer is required");
  if (!audience) throw invalidOptions("audience is required");

  let jwksUrl: URL;
  try {
    jwksUrl = new URL(options.jwksUri);
  } catch {
    throw invalidOptions("jwksUri must be a valid URL");
  }
  if (jwksUrl.protocol !== "https:" && jwksUrl.protocol !== "http:") {
    throw invalidOptions("jwksUri must use http or https");
  }
  const insecureAllowed = process.env.NABA_ALLOW_INSECURE_OIDC === "1";
  const loopback = ["localhost", "127.0.0.1", "[::1]", "::1"].includes(jwksUrl.hostname);
  if (jwksUrl.protocol === "http:" && !loopback && !insecureAllowed) {
    throw new NabaError(
      "OIDC_INSECURE_JWKS",
      "jwksUri must use https (http is allowed only for loopback or NABA_ALLOW_INSECURE_OIDC=1)",
      { status: 500 }
    );
  }

  const clockTolerance = options.clockToleranceSeconds ?? 0;
  if (
    typeof clockTolerance !== "number" ||
    !Number.isFinite(clockTolerance) ||
    clockTolerance < 0
  ) {
    throw invalidOptions("clockToleranceSeconds must be a non-negative number");
  }

  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  if (!Number.isInteger(timeoutMs) || timeoutMs <= 0) {
    throw invalidOptions("timeoutMs must be a positive integer");
  }

  const cacheSeconds = options.cacheMaxAgeSeconds ?? DEFAULT_CACHE_SECONDS;
  if (typeof cacheSeconds !== "number" || !Number.isFinite(cacheSeconds) || cacheSeconds < 0) {
    throw invalidOptions("cacheMaxAgeSeconds must be a non-negative number");
  }

  const claimPaths = normalizeClaimPaths(options.claimPaths);

  const jwks = createRemoteJWKSet(jwksUrl, {
    timeoutDuration: timeoutMs,
    cooldownDuration: Math.min(30_000, cacheSeconds * 1000),
    cacheMaxAge: cacheSeconds * 1000,
    ...(options.fetchImpl ? { [customFetch]: toJoseFetch(options.fetchImpl) } : {})
  });

  return {
    async verify(token: string): Promise<OidcIdentity> {
      if (typeof token !== "string" || token.trim() === "") {
        throw unauthorized("Authentication required");
      }
      const compact = token.trim();
      if (compact.length > MAX_KEY_LENGTH) throw unauthorized("Invalid token");
      const parts = compact.split(".");
      if (parts.length !== 3 || parts.some((part) => part.length === 0)) {
        throw unauthorized("Invalid token");
      }

      let payload: JWTPayload;
      try {
        const result = await jwtVerify(compact, jwks, {
          issuer,
          audience,
          algorithms: [...OIDC_ALLOWED_ALGORITHMS],
          clockTolerance,
          requiredClaims: ["sub", "exp"]
        });
        payload = result.payload;
      } catch (error) {
        throw mapJoseError(error);
      }

      return mapOidcClaims(payload as Record<string, unknown>, claimPaths);
    }
  };
}

function normalizeClaimPaths(paths: OidcClaimPaths | undefined): OidcClaimPaths | undefined {
  if (paths === undefined) return undefined;
  if (!isRecord(paths)) throw invalidOptions("claimPaths must be an object");
  const out: OidcClaimPaths = {};
  for (const key of ["tenant", "roles", "permissions", "email"] as const) {
    const value = paths[key];
    if (value !== undefined && typeof value !== "string" && !Array.isArray(value)) {
      throw invalidOptions(`claimPaths.${key} must be a string or string array`);
    }
    if (value !== undefined) out[key] = value;
  }
  return out;
}

/** Extract a bearer token from an Authorization header. */
export function bearerToken(header: string | null | undefined): string {
  if (typeof header !== "string" || header.trim() === "") {
    throw unauthorized("Authentication required");
  }
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  if (!match) throw unauthorized("A Bearer token is required");
  const token = (match[1] ?? "").trim();
  if (!token || /\s/.test(token)) throw unauthorized("Invalid Bearer token");
  return token;
}

/**
 * Build a runtime `authorize` hook from an OIDC verifier.
 *
 * Returns the mapped payload (including `tenantId` when the token carries one)
 * so the runtime can attach it to the request context.
 */
export function createOidcAuthorize(
  verifier: OidcVerifier,
  requirement: OidcRequirement = {}
): OidcAuthorize {
  if (!verifier || typeof verifier.verify !== "function") {
    throw invalidOptions("An OIDC verifier is required");
  }
  const needed = requirement ?? {};
  return async (request: Request): Promise<Record<string, unknown>> => {
    const token = bearerToken(request?.headers?.get?.("authorization") ?? null);
    const identity = await verifier.verify(token);

    if (needed.role && !identity.roles.includes(needed.role)) {
      throw forbidden("Insufficient role");
    }
    if (needed.permission && !identity.permissions.includes(needed.permission)) {
      throw forbidden("Insufficient permission");
    }

    const payload: Record<string, unknown> = {
      ...identity.claims,
      sub: identity.sub,
      roles: [...identity.roles],
      permissions: [...identity.permissions]
    };
    // Never let a raw tenant claim bypass the mapped/validated tenant.
    delete payload.tenantId;
    if (identity.email) payload.email = identity.email;
    if (identity.tenantId) payload.tenantId = identity.tenantId;
    return payload;
  };
}
