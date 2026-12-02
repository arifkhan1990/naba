import { createHmac, timingSafeEqual } from "node:crypto";
import { NabaError, normalizeTenantId } from "@nabasolution/core";
import type { NabaModule } from "@nabasolution/core";
import { json } from "@nabasolution/runtime";
import type { AuthRequirement } from "@nabasolution/runtime";

export type { AuthRequirement } from "@nabasolution/runtime";
export { createAuthGuard } from "@nabasolution/runtime";

export interface AuthService {
  sign(payload: Record<string, unknown>, ttlSeconds?: number): string;
  verify(token: string): Record<string, unknown>;
  /**
   * Verify a token and enforce a role/permission requirement.
   * Missing/invalid/expired token → 401 UNAUTHORIZED; insufficient claims → 403 FORBIDDEN.
   */
  authorize(token: string | undefined, requirement: AuthRequirement): Record<string, unknown>;
}

interface TokenPayload extends Record<string, unknown> {
  sub?: string;
  iat: number;
  exp: number;
}

class AuthServiceImpl implements AuthService {
  private readonly secret: string;

  constructor(secret: string) {
    if (!secret || secret.length < 8) {
      throw new NabaError("INVALID_SECRET", "Auth secret must be at least 8 characters");
    }
    this.secret = secret;
  }

  sign(payload: Record<string, unknown>, ttlSeconds = 3600): string {
    if (!Number.isInteger(ttlSeconds) || ttlSeconds <= 0) {
      throw new NabaError("VALIDATION_ERROR", "ttlSeconds must be a positive integer", {
        status: 400
      });
    }
    const now = Math.floor(Date.now() / 1000);
    const body: TokenPayload = {
      ...payload,
      iat: now,
      exp: now + ttlSeconds
    };
    const encoded = Buffer.from(JSON.stringify(body)).toString("base64url");
    const signature = this.signPart(encoded);
    return `${encoded}.${signature}`;
  }

  verify(token: string): Record<string, unknown> {
    if (typeof token !== "string" || !token.includes(".")) {
      throw new NabaError("UNAUTHORIZED", "Malformed token", { status: 401 });
    }
    const [encoded, signature] = token.split(".");
    if (!encoded || !signature) {
      throw new NabaError("UNAUTHORIZED", "Malformed token", { status: 401 });
    }
    const expected = this.signPart(encoded);
    const actualBuffer = Buffer.from(signature);
    const expectedBuffer = Buffer.from(expected);
    if (
      actualBuffer.length !== expectedBuffer.length ||
      !timingSafeEqual(actualBuffer, expectedBuffer)
    ) {
      throw new NabaError("UNAUTHORIZED", "Invalid token signature", { status: 401 });
    }
    let payload: TokenPayload;
    try {
      payload = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8")) as TokenPayload;
    } catch {
      throw new NabaError("UNAUTHORIZED", "Invalid token payload", { status: 401 });
    }
    if (!payload || typeof payload.exp !== "number" || payload.exp < Math.floor(Date.now() / 1000)) {
      throw new NabaError("UNAUTHORIZED", "Token has expired", { status: 401 });
    }
    return payload;
  }

  authorize(
    token: string | undefined,
    requirement: AuthRequirement
  ): Record<string, unknown> {
    if (typeof token !== "string" || token.trim() === "") {
      throw new NabaError("UNAUTHORIZED", "Authentication required", { status: 401 });
    }
    // verify() enforces signature and expiry; any failure is a 401.
    const payload = this.verify(token);
    const needed = requirement ?? {};

    if (needed.role && !hasClaim(payload, "roles", "role", needed.role)) {
      throw new NabaError("FORBIDDEN", "Insufficient role", { status: 403 });
    }
    if (
      needed.permission &&
      !hasClaim(payload, "permissions", "permission", needed.permission)
    ) {
      throw new NabaError("FORBIDDEN", "Insufficient permission", { status: 403 });
    }
    return payload;
  }

  private signPart(value: string): string {
    return createHmac("sha256", this.secret).update(value).digest("base64url");
  }
}

export function createAuthModule(options?: {
  secret?: string;
  /** Disable the HMAC dev token endpoint (e.g. OIDC-only deployments). */
  tokenEndpoint?: boolean;
}): NabaModule & { service: AuthService } {
  const secret =
    options?.secret ?? process.env.NABA_AUTH_SECRET ?? "naba-development-secret-change-me";
  const service = new AuthServiceImpl(secret);

  return {
    name: "auth",
    version: "0.1.0",
    service,
    register(context) {
      const oidcConfigured = Boolean(
        process.env.NABA_OIDC_ISSUER &&
          process.env.NABA_OIDC_AUDIENCE &&
          process.env.NABA_OIDC_JWKS_URI
      );
      if (
        process.env.NABA_REQUIRE_ADMIN_AUTH === "1" &&
        !process.env.NABA_AUTH_ISSUER_KEY &&
        !oidcConfigured
      ) {
        throw new NabaError(
          "AUTH_ISSUER_REQUIRED",
          "NABA_AUTH_ISSUER_KEY is required when NABA_REQUIRE_ADMIN_AUTH=1",
          { status: 500 }
        );
      }
      if (!process.env.NABA_AUTH_SECRET && !options?.secret) {
        if (
          context.config.app.environment === "production" ||
          process.env.NODE_ENV === "production"
        ) {
          throw new NabaError(
            "AUTH_SECRET_REQUIRED",
            "NABA_AUTH_SECRET is required in production",
            { status: 500 }
          );
        }
        if (context.config.app.environment !== "test") {
          context.logger.warn("using development auth secret; set NABA_AUTH_SECRET in production");
        }
      }
      const privileged =
        process.env.NABA_REQUIRE_ADMIN_AUTH === "1" ||
        context.config.app.environment === "production" ||
        process.env.NODE_ENV === "production";
      if (privileged && isWeakAuthSecret(secret)) {
        throw new NabaError(
          "AUTH_SECRET_WEAK",
          "A strong NABA_AUTH_SECRET (32+ random chars, not a placeholder) is required",
          { status: 500 }
        );
      }
      context.services.set("auth", service);
      if (options?.tokenEndpoint !== false && !oidcConfigured) {
      context.addRoute({
        method: "POST",
        path: "/api/auth/token",
        handler: async (ctx) => {
          const issuerKey = process.env.NABA_AUTH_ISSUER_KEY;
          const production =
            context.config.app.environment === "production" ||
            process.env.NODE_ENV === "production";
          if (!issuerKey && production) {
            throw new NabaError(
              "AUTH_ISSUER_REQUIRED",
              "Token issuance is disabled in production until NABA_AUTH_ISSUER_KEY is set",
              { status: 503 }
            );
          }
          if (issuerKey) {
            const supplied = ctx.request.headers.get("x-naba-issuer-key") ?? "";
            const a = Buffer.from(supplied);
            const b = Buffer.from(issuerKey);
            if (a.length !== b.length || !timingSafeEqual(a, b)) {
              throw new NabaError("UNAUTHORIZED", "A valid issuer key is required", {
                status: 401
              });
            }
          }
          const body = await ctx.json<{
            subject?: string;
            ttlSeconds?: number;
            roles?: string[];
            permissions?: string[];
            tenantId?: string;
          }>();
          if (!body || typeof body !== "object" || Array.isArray(body)) {
            throw new NabaError("VALIDATION_ERROR", "Request body must be a JSON object", {
              status: 400
            });
          }
          if (!body.subject || body.subject.trim().length < 2) {
            throw new NabaError("VALIDATION_ERROR", "subject is required", { status: 400 });
          }
          const stringList = (value: unknown, field: string): string[] => {
            if (value === undefined) return [];
            if (!Array.isArray(value) || value.length > 32) {
              throw new NabaError("VALIDATION_ERROR", `${field} must be an array of strings`, {
                status: 400
              });
            }
            return value.map((entry) => {
              if (typeof entry !== "string" || !/^[a-zA-Z0-9:._-]{1,64}$/.test(entry)) {
                throw new NabaError("VALIDATION_ERROR", `${field} contains an invalid value`, {
                  status: 400
                });
              }
              return entry;
            });
          };
          const roles = stringList(body.roles, "roles");
          const permissions = stringList(body.permissions, "permissions");
          if (!issuerKey && (roles.length > 0 || permissions.length > 0 || body.tenantId)) {
            throw new NabaError(
              "FORBIDDEN",
              "Privileged token claims require NABA_AUTH_ISSUER_KEY",
              { status: 403 }
            );
          }
          const ttlSeconds =
            typeof body.ttlSeconds === "number" && Number.isInteger(body.ttlSeconds)
              ? body.ttlSeconds
              : 3600;
          if (ttlSeconds <= 0 || ttlSeconds > 86_400) {
            throw new NabaError("VALIDATION_ERROR", "ttlSeconds must be 1..86400", {
              status: 400
            });
          }
          const claims: Record<string, unknown> = { sub: body.subject.trim() };
          if (roles.length > 0) claims["roles"] = roles;
          if (permissions.length > 0) claims["permissions"] = permissions;
          if (body.tenantId) claims["tenantId"] = normalizeTenantId(body.tenantId);
          return json({
            token: service.sign(claims, ttlSeconds),
            expiresIn: ttlSeconds,
            tokenType: "Bearer"
          });
        }
      });
      }
      context.addRoute({
        method: "POST",
        path: "/api/auth/verify",
        handler: async (ctx) => {
          const body = await ctx.json<{ token?: string }>();
          if (!body || typeof body !== "object" || Array.isArray(body)) {
            throw new NabaError("VALIDATION_ERROR", "Request body must be a JSON object", {
              status: 400
            });
          }
          return json({ valid: true, payload: service.verify(body.token ?? "") });
        }
      });
    }
  };
}

/**
 * Accept both the contract's plural array claims (`roles`/`permissions`) and the
 * older singular claims (`role`/`permission`) so pre-v0.2 tokens keep working.
 */
function hasClaim(
  payload: Record<string, unknown>,
  pluralKey: string,
  singularKey: string,
  expected: string
): boolean {
  const plural = payload[pluralKey];
  if (Array.isArray(plural) && plural.some((value) => value === expected)) {
    return true;
  }
  if (typeof plural === "string" && plural === expected) {
    return true;
  }
  return payload[singularKey] === expected;
}

const PLACEHOLDER_SECRETS = new Set([
  "naba-development-secret-change-me",
  "replace-me-with-a-long-random-string",
  "dev-only-change-me",
  "change-me",
  "changeme",
  "secret"
]);

function isWeakAuthSecret(secret: string): boolean {
  const normalized = secret.trim();
  return (
    normalized.length < 32 ||
    PLACEHOLDER_SECRETS.has(normalized) ||
    /^(replace|change|dev|test|example|placeholder)/i.test(normalized)
  );
}

