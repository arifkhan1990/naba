import type { NabaConfig } from "./types.js";

const ENVIRONMENTS = ["development", "production", "test"] as const;
const FRONTENDS = ["react", "vue", "svelte", "none"] as const;
const DATABASES = ["postgresql", "mysql", "sqlite", "memory"] as const;
const ARCHITECTURES = ["modular-monolith", "microservices", "serverless", "hybrid"] as const;

/** Identity helper that gives config objects editor completion and type checks. */
export function defineConfig(config: NabaConfig): NabaConfig {
  return config;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string" && item.length > 0);
}

/**
 * Validate untrusted config input (CLI JSON, env-derived objects) without
 * throwing. Returns every problem found so callers can print one coherent list.
 */
export function validateConfig(value: unknown): { valid: boolean; errors: string[] } {
  const errors: string[] = [];
  if (!isRecord(value)) {
    return { valid: false, errors: ["config must be an object"] };
  }

  const app = value["app"];
  if (!isRecord(app)) {
    errors.push("app must be an object");
  } else {
    if (typeof app["name"] !== "string" || !app["name"].trim()) {
      errors.push("app.name must be a non-empty string");
    }
    if (app["version"] !== undefined && typeof app["version"] !== "string") {
      errors.push("app.version must be a string");
    }
    if (app["environment"] !== undefined && !ENVIRONMENTS.includes(app["environment"] as never)) {
      errors.push(`app.environment must be one of ${ENVIRONMENTS.join(", ")}`);
    }
  }

  const country = value["country"];
  if (!isRecord(country)) {
    errors.push("country must be an object");
  } else {
    const primary = country["primary"];
    if (typeof primary !== "string" || !/^[A-Za-z]{2}$/.test(primary.trim())) {
      errors.push("country.primary must be a two-letter country code");
    }
    const supported = country["supported"];
    if (supported !== undefined) {
      if (!Array.isArray(supported) || supported.some((code) => typeof code !== "string" || !/^[A-Za-z]{2}$/.test(code))) {
        errors.push("country.supported must be an array of two-letter country codes");
      }
    }
  }

  const frontend = value["frontend"];
  if (frontend !== undefined) {
    if (!isRecord(frontend) || !FRONTENDS.includes(frontend["framework"] as never)) {
      errors.push(`frontend.framework must be one of ${FRONTENDS.join(", ")}`);
    }
  }

  const database = value["database"];
  if (database !== undefined) {
    if (!isRecord(database) || !DATABASES.includes(database["provider"] as never)) {
      errors.push(`database.provider must be one of ${DATABASES.join(", ")}`);
    }
  }

  if (value["architecture"] !== undefined && !ARCHITECTURES.includes(value["architecture"] as never)) {
    errors.push(`architecture must be one of ${ARCHITECTURES.join(", ")}`);
  }

  const modules = value["modules"];
  if (!Array.isArray(modules) || !modules.every((item) => typeof item === "string" && item.length > 0)) {
    errors.push("modules must be an array of package names");
  }

  const integrations = value["integrations"];
  if (!isRecord(integrations)) {
    errors.push("integrations must be an object");
  } else {
    for (const key of ["payments", "shipping"]) {
      if (!isStringArray(integrations[key])) {
        errors.push(`integrations.${key} must be an array of provider ids`);
      }
    }
    for (const key of ["sms", "email"]) {
      if (integrations[key] !== undefined && !isStringArray(integrations[key])) {
        errors.push(`integrations.${key} must be an array of provider ids`);
      }
    }
  }

  const runtime = value["runtime"];
  if (runtime !== undefined) {
    if (!isRecord(runtime)) {
      errors.push("runtime must be an object");
    } else {
      const port = runtime["port"];
      if (
        port !== undefined &&
        (typeof port !== "number" || !Number.isInteger(port) || port < 1 || port > 65535)
      ) {
        errors.push("runtime.port must be an integer between 1 and 65535");
      }
      if (runtime["host"] !== undefined && typeof runtime["host"] !== "string") {
        errors.push("runtime.host must be a string");
      }
      if (runtime["metrics"] !== undefined && typeof runtime["metrics"] !== "boolean") {
        errors.push("runtime.metrics must be a boolean");
      }
      if (
        runtime["auditLog"] !== undefined &&
        runtime["auditLog"] !== false &&
        typeof runtime["auditLog"] !== "string"
      ) {
        errors.push("runtime.auditLog must be a file path or false");
      }
      const rateLimit = runtime["rateLimit"];
      if (rateLimit !== undefined) {
        if (!isRecord(rateLimit)) {
          errors.push("runtime.rateLimit must be an object");
        } else {
          if (
            typeof rateLimit["windowMs"] !== "number" ||
            !Number.isInteger(rateLimit["windowMs"]) ||
            rateLimit["windowMs"] < 1000
          ) {
            errors.push("runtime.rateLimit.windowMs must be an integer >= 1000");
          }
          if (
            typeof rateLimit["max"] !== "number" ||
            !Number.isInteger(rateLimit["max"]) ||
            rateLimit["max"] < 1
          ) {
            errors.push("runtime.rateLimit.max must be an integer >= 1");
          }
          if (
            rateLimit["exemptPaths"] !== undefined &&
            !isStringArray(rateLimit["exemptPaths"])
          ) {
            errors.push("runtime.rateLimit.exemptPaths must be an array of paths");
          }
          if (
            rateLimit["trustProxy"] !== undefined &&
            typeof rateLimit["trustProxy"] !== "boolean"
          ) {
            errors.push("runtime.rateLimit.trustProxy must be a boolean");
          }
        }
      }
    }
  }

  return { valid: errors.length === 0, errors };
}
