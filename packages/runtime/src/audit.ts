import { appendFile, mkdir } from "node:fs/promises";
import { dirname } from "node:path";

export interface AuditEntry {
  timestamp: string;
  requestId: string;
  method: string;
  path: string;
  status: number;
  durationMs: number;
  clientKey: string;
  tenantId: string;
}

/**
 * Pluggable audit destination. The runtime owns the lifecycle: it records
 * metadata-only entries and calls flush()/close() on shutdown. Implementations
 * may queue internally; file and Postgres sinks both do.
 */
export interface AuditSink {
  record(entry: AuditEntry): void;
  flush(): Promise<void>;
  close(): Promise<void>;
}

/**
 * Append-only JSONL audit sink for state-changing requests.
 *
 * Writes are serialized through a promise chain so concurrent requests cannot
 * interleave partial lines. The runtime only records metadata (never bodies or
 * headers), so tokens and customer data cannot leak into the audit file. The
 * file is created with owner-only permissions where the platform supports it.
 */
export class AuditLogger implements AuditSink {
  private queue: Promise<void> = Promise.resolve();
  private closed = false;

  private constructor(private readonly path: string) {}

  static async create(path: string): Promise<AuditLogger> {
    await mkdir(dirname(path), { recursive: true, mode: 0o700 });
    // Touch the file eagerly so permission/disk errors surface at startup.
    await appendFile(path, "", { encoding: "utf8", mode: 0o600 });
    return new AuditLogger(path);
  }

  record(entry: AuditEntry): void {
    if (this.closed) return;
    const line = `${JSON.stringify(entry)}\n`;
    this.queue = this.queue
      .then(() => appendFile(this.path, line, { encoding: "utf8", mode: 0o600 }))
      .catch(() => {
        // Audit failures must never take down request handling. The error is
        // surfaced by flush()/close() so operators can see a broken sink.
        this.writeError = this.writeError ?? new Error(`audit log write failed: ${this.path}`);
      });
  }

  private writeError: Error | undefined;

  /** Wait for every queued append to hit the OS. */
  async flush(): Promise<void> {
    await this.queue;
    if (this.writeError) throw this.writeError;
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    await this.flush();
  }

  get filePath(): string {
    return this.path;
  }
}
