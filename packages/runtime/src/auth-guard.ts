import { NabaError } from "@nabasolution/core";

export interface AuthRequirement {
  role?: string;
  permission?: string;
}

/**
 * Structural subset of `@nabasolution/auth`'s `AuthService`. Declared locally so the
 * runtime does not depend on the auth package (auth already depends on runtime).
 */
export interface AuthorizationService {
  authorize(
    token: string | undefined,
    requirement: AuthRequirement
  ): Record<string, unknown>;
}

export type AuthGuard = (
  authorization: string | null | undefined
) => Record<string, unknown>;

/** Parse `Authorization: Bearer <token>`; malformed headers are 401. */
export function bearerToken(authorization: string | null | undefined): string {
  const header = typeof authorization === "string" ? authorization.trim() : "";
  if (!header) {
    throw new NabaError("UNAUTHORIZED", "Authorization header is required", { status: 401 });
  }
  const match = /^Bearer\s+(.+)$/i.exec(header);
  const token = match?.[1]?.trim();
  if (!token) {
    throw new NabaError(
      "UNAUTHORIZED",
      "Authorization header must use the Bearer scheme",
      { status: 401 }
    );
  }
  return token;
}

/**
 * Route-level RBAC guard.
 *
 * ```ts
 * const guard = createAuthGuard(auth.service, { permission: "orders:read" });
 * const payload = guard(ctx.request.headers.get("authorization"));
 * ```
 *
 * Throws 401 for a missing/invalid token and 403 when the requirement is not
 * met. It is opt-in: no public storefront routes are protected by default.
 */
export function createAuthGuard(
  auth: AuthorizationService,
  requirement: AuthRequirement = {}
): AuthGuard {
  return (authorization) => auth.authorize(bearerToken(authorization), requirement);
}
