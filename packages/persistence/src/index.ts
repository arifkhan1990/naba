import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { dirname, join, resolve } from "node:path";
import { NabaError } from "@nabasolution/core";
import type { StateStore } from "@nabasolution/core";

/**
 * StateStore implementations for NABA.
 *
 * - `memory` keeps snapshots in-process only (useful for tests and demos).
 * - `file` writes one JSON file per key using a temp-file + rename so a crash
 *   never leaves a half-written snapshot.
 *
 * Snapshots on disk use a versioned envelope:
 *
 *   { "version": 1, "value": <snapshot> }
 *
 * A different envelope version is a hard error (`STORE_VERSION_UNSUPPORTED`),
 * never a silent reset. A malformed file is `STORE_CORRUPT`.
 */

export const STORE_SCHEMA_VERSION = 1;

const KEY_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

function assertKey(key: unknown): string {
  if (typeof key !== "string" || !KEY_PATTERN.test(key)) {
    throw new NabaError(
      "INVALID_STORE_KEY",
      "State keys must be 1-128 characters of letters, digits, dot, underscore or hyphen and cannot start with a separator",
      { status: 400 }
    );
  }
  if (key === "." || key === "..") {
    throw new NabaError("INVALID_STORE_KEY", "Path traversal keys are not allowed", { status: 400 });
  }
  return key;
}

function corrupt(key: string, reason: string, cause?: unknown): NabaError {
  return new NabaError("STORE_CORRUPT", `State snapshot "${key}" is corrupt: ${reason}`, {
    status: 500,
    details: cause === undefined ? { key } : { key, cause: cause instanceof Error ? cause.message : String(cause) }
  });
}

interface Envelope<T> {
  version: number;
  value: T;
}

function isEnvelope(value: unknown): value is Envelope<unknown> {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    typeof (value as { version?: unknown }).version === "number" &&
    Object.prototype.hasOwnProperty.call(value, "value")
  );
}

function clone<T>(value: T): T {
  if (value === undefined) {
    throw new NabaError("INVALID_STORE_VALUE", "Cannot persist undefined", { status: 400 });
  }
  try {
    return structuredClone(value);
  } catch (error) {
    throw new NabaError("INVALID_STORE_VALUE", "State value must be structured-cloneable plain data", {
      status: 400,
      details: { cause: error instanceof Error ? error.message : String(error) }
    });
  }
}

/* -------------------------------------------------------------------------- */
/* Memory                                                                     */
/* -------------------------------------------------------------------------- */

class MemoryStateStore implements StateStore {
  readonly provider = "memory";
  private readonly values = new Map<string, unknown>();
  private closed = false;

  async init(): Promise<void> {
    /* nothing to do */
  }

  async load<T>(key: string): Promise<T | undefined> {
    this.assertOpen();
    const value = this.values.get(assertKey(key));
    return value === undefined ? undefined : clone(value as T);
  }

  async save<T>(key: string, value: T): Promise<void> {
    this.assertOpen();
    this.values.set(assertKey(key), clone(value));
  }

  async delete(key: string): Promise<void> {
    this.assertOpen();
    this.values.delete(assertKey(key));
  }

  async flush(): Promise<void> {
    /* writes are synchronous */
  }

  async close(): Promise<void> {
    this.closed = true;
  }

  private assertOpen(): void {
    if (this.closed) {
      throw new NabaError("STORE_CLOSED", "State store has been closed", { status: 409 });
    }
  }
}

export function createMemoryStateStore(): StateStore {
  return new MemoryStateStore();
}

/* -------------------------------------------------------------------------- */
/* File                                                                       */
/* -------------------------------------------------------------------------- */

class FileStateStore implements StateStore {
  readonly provider = "file";
  private readonly directory: string;
  private queue: Promise<void> = Promise.resolve();
  private pending = 0;
  private initialized = false;
  private closed = false;

  constructor(directory: string) {
    if (typeof directory !== "string" || !directory.trim()) {
      throw new NabaError("INVALID_STORE_DIRECTORY", "A state directory is required", {
        status: 400
      });
    }
    this.directory = resolve(directory);
  }

  async init(): Promise<void> {
    this.assertOpen();
    if (this.initialized) return;
    try {
      await mkdir(this.directory, { recursive: true });
      this.initialized = true;
    } catch (error) {
      throw new NabaError("STORE_UNAVAILABLE", "Could not create the state directory", {
        status: 503,
        details: { cause: error instanceof Error ? error.message : String(error) }
      });
    }
  }

  async load<T>(key: string): Promise<T | undefined> {
    this.assertOpen();
    const name = assertKey(key);
    await this.init();
    // Reads observe writes queued before them, so a load immediately after a
    // save (without awaiting it) still sees the queued value.
    await this.queue;
    const file = this.fileFor(name);
    let raw: string;
    try {
      raw = await readFile(file, "utf8");
    } catch (error) {
      if (isMissingFile(error)) return undefined;
      throw new NabaError("STORE_UNAVAILABLE", `Could not read state "${name}"`, {
        status: 503,
        details: { key: name }
      });
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch (error) {
      throw corrupt(name, "invalid JSON", error);
    }
    if (!isEnvelope(parsed)) {
      throw corrupt(name, "expected a {version, value} envelope");
    }
    if (parsed.version !== STORE_SCHEMA_VERSION) {
      throw new NabaError(
        "STORE_VERSION_UNSUPPORTED",
        `State snapshot "${name}" uses version ${parsed.version}; this build supports ${STORE_SCHEMA_VERSION}`,
        { status: 500, details: { key: name, found: parsed.version, supported: STORE_SCHEMA_VERSION } }
      );
    }
    return parsed.value as T;
  }

  async save<T>(key: string, value: T): Promise<void> {
    this.assertOpen();
    const name = assertKey(key);
    const envelope: Envelope<T> = { version: STORE_SCHEMA_VERSION, value: clone(value) };
    const payload = `${JSON.stringify(envelope)}\n`;
    return this.enqueue(async () => {
      await this.init();
      const file = this.fileFor(name);
      const temp = join(
        dirname(file),
        `.${name}.${process.pid}.${randomUUID().slice(0, 8)}.tmp`
      );
      try {
        await writeFile(temp, payload, "utf8");
        await rename(temp, file);
      } catch (error) {
        await unlink(temp).catch(() => undefined);
        throw new NabaError("STORE_UNAVAILABLE", `Could not persist state "${name}"`, {
          status: 503,
          details: { key: name, cause: error instanceof Error ? error.message : String(error) }
        });
      }
    });
  }

  async delete(key: string): Promise<void> {
    this.assertOpen();
    const name = assertKey(key);
    return this.enqueue(async () => {
      await this.init();
      try {
        await unlink(this.fileFor(name));
      } catch (error) {
        if (!isMissingFile(error)) {
          throw new NabaError("STORE_UNAVAILABLE", `Could not delete state "${name}"`, {
            status: 503,
            details: { key: name }
          });
        }
      }
    });
  }

  async flush(): Promise<void> {
    await this.queue;
  }

  async close(): Promise<void> {
    if (this.closed) return;
    await this.queue;
    this.closed = true;
  }

  /** Number of writes queued but not yet durable (diagnostics/tests). */
  get pendingWrites(): number {
    return this.pending;
  }

  private enqueue(task: () => Promise<void>): Promise<void> {
    this.pending += 1;
    const run = this.queue.then(task, task);
    // Keep the chain alive even when a write rejects; callers still observe the
    // rejection through the returned promise.
    this.queue = run.then(
      () => undefined,
      () => undefined
    );
    return run.finally(() => {
      this.pending -= 1;
    });
  }

  private fileFor(key: string): string {
    const file = join(this.directory, `${key}.json`);
    if (resolve(dirname(file)) !== this.directory) {
      throw new NabaError("INVALID_STORE_KEY", "State key escapes the store directory", {
        status: 400
      });
    }
    return file;
  }

  private assertOpen(): void {
    if (this.closed) {
      throw new NabaError("STORE_CLOSED", "State store has been closed", { status: 409 });
    }
  }
}

function isMissingFile(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    (error as { code?: unknown }).code === "ENOENT"
  );
}

export function createFileStateStore(options: { directory: string }): StateStore {
  if (!options || typeof options !== "object") {
    throw new NabaError("INVALID_STORE_DIRECTORY", "File state store requires { directory }", {
      status: 400
    });
  }
  return new FileStateStore(options.directory);
}
