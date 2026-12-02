import type { Logger } from "./types.js";

type LevelName = "debug" | "info" | "warn" | "error";

const LEVELS: Record<LevelName, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40
};

/**
 * Structured, JSON-line logger.
 *
 * - Filters by threshold (debug < info < warn < error).
 * - `child()` returns a logger whose bindings are merged into every record.
 * - Writes warn/error to stderr and debug/info to stdout so log collectors can
 *   separate levels without parsing.
 * - Never throws, even for circular metadata: serialization degrades to a safe
 *   record instead of taking down the request path.
 */
export function createLogger(level: LevelName = "info"): Logger {
  return makeLogger(LEVELS[level] ?? LEVELS.info, {});
}

function makeLogger(threshold: number, bindings: Record<string, unknown>): Logger {
  const log = (level: LevelName, message: string, meta?: Record<string, unknown>): void => {
    if (LEVELS[level] < threshold) return;
    const record: Record<string, unknown> = {
      ...bindings,
      ...(meta ?? {}),
      level,
      time: new Date().toISOString(),
      message
    };
    const line = serialize(record);
    if (level === "warn" || level === "error") {
      console.error(line);
    } else {
      console.log(line);
    }
  };

  return {
    debug: (message, meta) => log("debug", message, meta),
    info: (message, meta) => log("info", message, meta),
    warn: (message, meta) => log("warn", message, meta),
    error: (message, meta) => log("error", message, meta),
    child: (extra) => makeLogger(threshold, { ...bindings, ...extra })
  };
}

function serialize(record: Record<string, unknown>): string {
  const seen = new WeakSet<object>();
  try {
    return JSON.stringify(record, (_key, value: unknown) => {
      if (typeof value === "bigint") return value.toString();
      if (value instanceof Error) {
        return { name: value.name, message: value.message, code: (value as { code?: unknown }).code };
      }
      if (typeof value === "object" && value !== null) {
        if (seen.has(value)) return "[Circular]";
        seen.add(value);
      }
      return value;
    });
  } catch {
    return JSON.stringify({
      level: record["level"] ?? "error",
      time: new Date().toISOString(),
      message: "logger serialization failed",
      originalMessage: String(record["message"] ?? "")
    });
  }
}
