import type { StateStore } from "@nabasolution/core";

/**
 * Durable in-memory StateStore for module-level restart tests.
 *
 * Values are serialized to JSON on write and shared through one map, so a new
 * module instance (same store object) only sees persisted data. This mirrors the
 * real file store contract without adding a cross-package test dependency.
 */
export function createDurableStore(): StateStore {
  const values = new Map<string, string>();
  let queue: Promise<void> = Promise.resolve();

  const enqueue = (task: () => void): Promise<void> => {
    const run = queue.then(task, task);
    queue = run.then(
      () => undefined,
      () => undefined
    );
    return run;
  };

  return {
    provider: "test-durable",
    async init() {
      /* no-op */
    },
    async load<T>(key: string): Promise<T | undefined> {
      await queue;
      const raw = values.get(key);
      if (raw === undefined) return undefined;
      return (JSON.parse(raw) as { version: number; value: T }).value;
    },
    async save<T>(key: string, value: T): Promise<void> {
      const payload = JSON.stringify({ version: 1, value });
      if (payload === undefined) throw new Error("value is not JSON-serializable");
      return enqueue(() => {
        values.set(key, payload);
      });
    },
    async delete(key: string): Promise<void> {
      return enqueue(() => {
        values.delete(key);
      });
    },
    async flush(): Promise<void> {
      await queue;
    },
    async close(): Promise<void> {
      await queue;
    }
  };
}
