import { createHash, randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { hostname } from "node:os";
import { NabaError } from "@nabasolution/core";
import type { StateStore } from "@nabasolution/core";

/**
 * PostgreSQL-backed persistence and runtime services for NABA.
 *
 * Two engines are supported behind one driver:
 * - embedded PGlite (`@electric-sql/pglite`) by default, stored in `dataDir`;
 * - a real PostgreSQL server via `pg` when `connectionString` is provided.
 *
 * `createPostgresStateStore` exposes the versioned StateStore used by the
 * business modules. `createPostgresRuntime` additionally builds a shared
 * fixed-window rate limiter, an audit sink and a single-writer lease on the same
 * connection, so replicas coordinate through the database instead of process
 * memory.
 *
 * Schema (created by `init`, versioned by `naba_migrations`):
 *   v1 naba_state(key text primary key, value jsonb not null, updated_at timestamptz)
 *   v2 naba_rate_limits(key text primary key, window_start bigint, count int)
 *   v3 naba_audit(id bigserial, timestamp, request_id, method, path, status,
 *                  duration_ms, client_key, tenant_id, entry jsonb)
 *   v4 naba_writer_leases(name text primary key, owner_id text, expires_at timestamptz)
 *   v5 naba_audit.prev_hash/hash, naba_audit_archive, naba_audit_anchors
 *
 * Audit rows form a SHA-256 hash chain (`hash = sha256(canonical entry + prev_hash)`)
 * appended under a database advisory transaction lock, so replicas cannot fork
 * it. Retention archives an all-older prefix into `naba_audit_archive` and
 * advances `naba_audit_anchors.last_hash`, keeping the live chain verifiable.
 */

export interface PostgresStateStoreOptions {
  /** PGlite directory. Defaults to `.naba/data`. */
  dataDir?: string;
  /** When set, connect to a real server instead of PGlite. */
  connectionString?: string;
  /** Prepended to every key (e.g. `"tenant-a"` stores `tenant-a:inventory`). */
  keyPrefix?: string;
}

export const POSTGRES_SCHEMA_VERSION = 1;
export const POSTGRES_RUNTIME_SCHEMA_VERSION = 5;
export const NABA_WRITER_LEASE_NAME = "naba-writer";

const DEFAULT_DATA_DIR = ".naba/data";
const DEFAULT_LEASE_TTL_MS = 30_000;
const DEFAULT_AUDIT_RETENTION_DAYS = 90;
/** Stable advisory-lock key serializing audit-chain appends and purges. */
export const AUDIT_CHAIN_LOCK_KEY = 7_314_005_001;
const KEY_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,200}$/;

/* -------------------------------------------------------------------------- */
/* Runtime service contracts (structural, so @nabasolution/runtime need not be a dep) */
/* -------------------------------------------------------------------------- */

export interface RateLimitOptions {
  windowMs: number;
  max: number;
}

export interface RateLimitDecision {
  allowed: boolean;
  /** Seconds until the current window resets. Always >= 1 for a rejection. */
  retryAfter: number;
  remaining: number;
  limit: number;
}

export interface PostgresRateLimiter {
  consume(key: string, now?: number): Promise<RateLimitDecision>;
}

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

export interface PostgresAuditSink {
  record(entry: AuditEntry): void;
  flush(): Promise<void>;
  close(): Promise<void>;
}

export interface PostgresRuntimeOptions {
  dataDir?: string;
  connectionString?: string;
  rateLimit?: RateLimitOptions;
  /** Default true. false explicitly opts out of the single-writer guard. */
  singleWriter?: boolean;
  /** Lease duration in milliseconds. Default 30_000; heartbeat every ttl/3. */
  leaseTtlMs?: number;
  /** Default `hostname:pid:random`. */
  ownerId?: string;
  /** Audit retention in days. Default 90; 0 keeps rows forever. */
  auditRetentionDays?: number;
}

export interface AuditChainVerification {
  valid: boolean;
  checked: number;
  /** Database id of the first row whose prev_hash/hash does not match. */
  brokenAt?: number;
}

export interface AuditPurgeResult {
  archived: number;
  deleted: number;
  /** ISO cutoff used for the purge, or null when retention is disabled/no-op. */
  cutoff: string | null;
  /** Hash of the last archived row (the new chain anchor), or null. */
  lastHash: string | null;
}

export interface PostgresLeaseInfo {
  name: string;
  ownerId: string;
  /** Lease expiry as epoch milliseconds, or null when not held. */
  expiresAt(): Promise<number | null>;
  /** Manually extend the lease (the runtime also does this on a timer). */
  heartbeat(): Promise<void>;
}

export interface PostgresRuntime {
  store: StateStore;
  rateLimiter?: PostgresRateLimiter;
  auditSink: PostgresAuditSink;
  ownerId: string;
  /** Present only when `singleWriter` is enabled (the default). */
  lease?: PostgresLeaseInfo;
  /** Configured audit retention (0 = keep forever). */
  auditRetentionDays: number;
  /** Verify the live audit hash chain against the anchor. */
  verifyAuditChain(): Promise<AuditChainVerification>;
  /** Archive + delete rows older than the cutoff (0 disables retention). */
  purgeAudit(retentionDays?: number): Promise<AuditPurgeResult>;
  close(): Promise<void>;
}

/* -------------------------------------------------------------------------- */
/* SQL driver                                                                 */
/* -------------------------------------------------------------------------- */

interface Row {
  value?: unknown;
  [key: string]: unknown;
}

interface Queryable {
  query<T extends Row = Row>(sql: string, params?: unknown[]): Promise<T[]>;
}

interface SqlDriver extends Queryable {
  readonly kind: "pglite" | "pg";
  /** Run `fn` inside a transaction on one connection (advisory-lock safe). */
  transaction<T>(fn: (tx: Queryable) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

function invalidKey(key: unknown): NabaError {
  return new NabaError(
    "INVALID_STORE_KEY",
    "State keys must be 1-200 characters of letters, digits, dot, underscore or hyphen",
    { status: 400 }
  );
}

function assertKey(key: unknown): string {
  if (typeof key !== "string" || !KEY_PATTERN.test(key) || key === "." || key === "..") {
    throw invalidKey(key);
  }
  return key;
}

function unavailable(cause?: unknown): NabaError {
  // Never include the connection string (or any credential) in the error.
  const code = sanitizeCauseCode(cause);
  return new NabaError("STORE_UNAVAILABLE", "PostgreSQL state store is unavailable", {
    status: 503,
    ...(code ? { details: { code } } : {})
  });
}

function sanitizeCauseCode(cause: unknown): string | undefined {
  if (typeof cause !== "object" || cause === null) return undefined;
  const code = (cause as { code?: unknown }).code;
  if (typeof code === "string" && /^[A-Z0-9_]{2,32}$/.test(code)) return code;
  return undefined;
}

function corrupt(key: string): NabaError {
  return new NabaError("STORE_CORRUPT", `Stored value for "${key}" is not valid JSON`, {
    status: 500,
    details: { key }
  });
}

function serialize<T>(value: T): string {
  if (value === undefined) {
    throw new NabaError("INVALID_STORE_VALUE", "Cannot persist undefined", { status: 400 });
  }
  try {
    const json = JSON.stringify(value);
    if (json === undefined) {
      throw new Error("JSON.stringify returned undefined");
    }
    return json;
  } catch (error) {
    throw new NabaError("INVALID_STORE_VALUE", "State value must be JSON-serializable data", {
      status: 400,
      details: { cause: error instanceof Error ? error.message : String(error) }
    });
  }
}

async function createPgliteDriver(dataDir: string): Promise<SqlDriver> {
  const { PGlite } = await import("@electric-sql/pglite");
  let database: InstanceType<typeof PGlite>;
  try {
    // PGlite creates the leaf directory but not missing parents. A fresh
    // checkout has no `.naba/`, so create the whole path first.
    await mkdir(dataDir, { recursive: true });
    database = new PGlite(dataDir);
    await database.waitReady;
  } catch (error) {
    throw unavailable(error);
  }
  return {
    kind: "pglite",
    async query<T extends Row = Row>(sql: string, params?: unknown[]): Promise<T[]> {
      const result = await database.query<T>(sql, params as unknown[] | undefined);
      return result.rows as T[];
    },
    async transaction<T>(fn: (tx: Queryable) => Promise<T>): Promise<T> {
      return database.transaction(async (transaction) => {
        const query = async <TRow extends Row = Row>(
          sql: string,
          params?: unknown[]
        ): Promise<TRow[]> => {
          const result = await transaction.query<TRow>(sql, params as unknown[] | undefined);
          return result.rows as TRow[];
        };
        return fn({ query });
      });
    },
    async close(): Promise<void> {
      await database.close();
    }
  };
}

async function createPgDriver(connectionString: string): Promise<SqlDriver> {
  type PgPool = import("pg").Pool;
  const module = (await import("pg")) as unknown as {
    default?: { Pool: new (config: { connectionString: string }) => PgPool };
    Pool?: new (config: { connectionString: string }) => PgPool;
  };
  const PoolCtor = module.default?.Pool ?? module.Pool;
  if (!PoolCtor) throw unavailable(new Error("pg Pool constructor unavailable"));
  const pool = new PoolCtor({ connectionString });
  return {
    kind: "pg",
    async query<T extends Row = Row>(sql: string, params?: unknown[]): Promise<T[]> {
      const result = await pool.query(sql, params as unknown[] | undefined);
      return result.rows as T[];
    },
    async transaction<T>(fn: (tx: Queryable) => Promise<T>): Promise<T> {
      const client = await pool.connect();
      try {
        await client.query("begin");
        const query = async <TRow extends Row = Row>(
          sql: string,
          params?: unknown[]
        ): Promise<TRow[]> => {
          const result = await client.query(sql, params as unknown[] | undefined);
          return result.rows as TRow[];
        };
        const result = await fn({ query });
        await client.query("commit");
        return result;
      } catch (error) {
        await client.query("rollback").catch(() => undefined);
        throw error;
      } finally {
        client.release();
      }
    },
    async close(): Promise<void> {
      await pool.end();
    }
  };
}

async function openDriver(options: PostgresStateStoreOptions): Promise<SqlDriver> {
  const connectionString =
    typeof options.connectionString === "string" && options.connectionString.trim()
      ? options.connectionString.trim()
      : undefined;
  const dataDir =
    typeof options.dataDir === "string" && options.dataDir.trim()
      ? options.dataDir.trim()
      : DEFAULT_DATA_DIR;
  try {
    return connectionString
      ? await createPgDriver(connectionString)
      : await createPgliteDriver(dataDir);
  } catch (error) {
    throw error instanceof NabaError ? error : unavailable(error);
  }
}

/* -------------------------------------------------------------------------- */
/* State store                                                                */
/* -------------------------------------------------------------------------- */

class PostgresStateStore implements StateStore {
  readonly provider = "postgres";
  private readonly driver: SqlDriver;
  private readonly keyPrefix: string;
  private queue: Promise<void> = Promise.resolve();
  private pending = 0;
  private initializing: Promise<void> | undefined;
  private closed = false;
  private writeGuard: (() => Promise<void>) | undefined;

  constructor(driver: SqlDriver, keyPrefix: string) {
    this.driver = driver;
    this.keyPrefix = keyPrefix;
  }

  /** Runtime-only gate: called before each mutation while a writer lease is held. */
  setWriteGuard(guard: (() => Promise<void>) | undefined): void {
    this.writeGuard = guard;
  }

  async init(): Promise<void> {
    this.assertOpen();
    if (!this.initializing) {
      this.initializing = this.runInit().catch((error) => {
        this.initializing = undefined;
        throw error instanceof NabaError ? error : unavailable(error);
      });
    }
    return this.initializing;
  }

  async load<T>(key: string): Promise<T | undefined> {
    this.assertOpen();
    const fullKey = this.fullKey(assertKey(key));
    await this.init();
    await this.queue;
    let rows: Row[];
    try {
      rows = await this.driver.query("select value from naba_state where key = $1 limit 1", [
        fullKey
      ]);
    } catch (error) {
      throw error instanceof NabaError ? error : unavailable(error);
    }
    const row = rows[0];
    if (!row) return undefined;
    if (typeof row.value === "string") {
      try {
        return JSON.parse(row.value) as T;
      } catch {
        throw corrupt(key);
      }
    }
    return row.value as T;
  }

  async save<T>(key: string, value: T): Promise<void> {
    this.assertOpen();
    const fullKey = this.fullKey(assertKey(key));
    const payload = serialize(value);
    return this.enqueue(async () => {
      await this.init();
      try {
        await this.writeGuard?.();
        await this.driver.query(
          `insert into naba_state (key, value, updated_at)
           values ($1, $2::jsonb, now())
           on conflict (key) do update set value = excluded.value, updated_at = now()`,
          [fullKey, payload]
        );
      } catch (error) {
        throw error instanceof NabaError ? error : unavailable(error);
      }
    });
  }

  async delete(key: string): Promise<void> {
    this.assertOpen();
    const fullKey = this.fullKey(assertKey(key));
    return this.enqueue(async () => {
      await this.init();
      try {
        await this.writeGuard?.();
        await this.driver.query("delete from naba_state where key = $1", [fullKey]);
      } catch (error) {
        throw error instanceof NabaError ? error : unavailable(error);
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
    try {
      await this.driver.close();
    } catch (error) {
      throw error instanceof NabaError ? error : unavailable(error);
    }
  }

  /** Number of writes queued but not yet committed (diagnostics/tests). */
  get pendingWrites(): number {
    return this.pending;
  }

  private async runInit(): Promise<void> {
    try {
      await this.driver.query(
        `create table if not exists naba_migrations (
           version integer primary key,
           name text not null,
           applied_at timestamptz not null default now()
         )`
      );
      await this.driver.query(
        `create table if not exists naba_state (
           key text primary key,
           value jsonb not null,
           updated_at timestamptz not null default now()
         )`
      );
      await this.driver.query(
        `insert into naba_migrations (version, name)
         values ($1, $2)
         on conflict (version) do nothing`,
        [POSTGRES_SCHEMA_VERSION, "initial_state"]
      );
    } catch (error) {
      throw error instanceof NabaError ? error : unavailable(error);
    }
  }

  private enqueue(task: () => Promise<void>): Promise<void> {
    this.pending += 1;
    const run = this.queue.then(task, task);
    this.queue = run.then(
      () => undefined,
      () => undefined
    );
    return run.finally(() => {
      this.pending -= 1;
    });
  }

  private fullKey(key: string): string {
    return this.keyPrefix ? `${this.keyPrefix}${key}` : key;
  }

  private assertOpen(): void {
    if (this.closed) {
      throw new NabaError("STORE_CLOSED", "State store has been closed", { status: 409 });
    }
  }
}

/* -------------------------------------------------------------------------- */
/* Runtime schema                                                             */
/* -------------------------------------------------------------------------- */

const RUNTIME_MIGRATIONS: Array<{ version: number; name: string; statements: string[] }> = [
  {
    version: 2,
    name: "rate_limits",
    statements: [
      `create table if not exists naba_rate_limits (
         key text primary key,
         window_start bigint not null,
         count integer not null
       )`
    ]
  },
  {
    version: 3,
    name: "audit_log",
    statements: [
      `create table if not exists naba_audit (
         id bigserial primary key,
         timestamp timestamptz not null,
         request_id text not null,
         method text not null,
         path text not null,
         status integer not null,
         duration_ms double precision not null,
         client_key text not null,
         tenant_id text not null,
         entry jsonb not null
       )`
    ]
  },
  {
    version: 4,
    name: "writer_lease",
    statements: [
      `create table if not exists naba_writer_leases (
         name text primary key,
         owner_id text not null,
         expires_at timestamptz not null
       )`
    ]
  },
  {
    version: 5,
    name: "audit_chain",
    statements: [
      `alter table naba_audit add column if not exists prev_hash text not null default ''`,
      `alter table naba_audit add column if not exists hash text not null default ''`,
      `create table if not exists naba_audit_archive (
         id bigint primary key,
         timestamp timestamptz not null,
         request_id text not null,
         method text not null,
         path text not null,
         status integer not null,
         duration_ms double precision not null,
         client_key text not null,
         tenant_id text not null,
         entry jsonb not null,
         prev_hash text not null default '',
         hash text not null default ''
       )`,
      `create table if not exists naba_audit_anchors (
         id integer primary key check (id = 1),
         last_hash text not null default '',
         cutoff timestamptz,
         updated_at timestamptz not null default now()
       )`,
      `insert into naba_audit_anchors (id, last_hash) values (1, '')
       on conflict (id) do nothing`,
      `create table if not exists naba_audit_heads (
         id integer primary key check (id = 1),
         head_hash text not null default '',
         updated_at timestamptz not null default now()
       )`,
      `insert into naba_audit_heads (id, head_hash)
       select 1, coalesce(
         (select hash from naba_audit order by id desc limit 1),
         (select last_hash from naba_audit_anchors where id = 1),
         ''
       )
       on conflict (id) do update
         set head_hash = excluded.head_hash, updated_at = now()
         where naba_audit_heads.head_hash = ''`
    ]
  }
];

async function ensureRuntimeSchema(driver: SqlDriver): Promise<void> {
  try {
    for (const migration of RUNTIME_MIGRATIONS) {
      for (const statement of migration.statements) {
        await driver.query(statement);
      }
      await driver.query(
        `insert into naba_migrations (version, name)
         values ($1, $2)
         on conflict (version) do nothing`,
        [migration.version, migration.name]
      );
    }
  } catch (error) {
    throw error instanceof NabaError ? error : unavailable(error);
  }
  await backfillAuditChain(driver);
}

interface AuditRow extends Row {
  id: unknown;
  entry: unknown;
  prev_hash?: unknown;
  hash?: unknown;
}

/**
 * v3 databases already have audit rows without hashes. Chain them once, starting
 * from the anchor (or the last hashed predecessor), so verification does not
 * reject a legitimate upgrade.
 */
async function backfillAuditChain(driver: SqlDriver): Promise<void> {
  try {
    await driver.transaction(async (tx) => {
      await tx.query("select pg_advisory_xact_lock($1)", [AUDIT_CHAIN_LOCK_KEY]);
      const firstRows = await tx.query<{ id: unknown }>(
        "select min(id) as id from naba_audit where hash = ''"
      );
      const first = firstRows[0]?.id;
      if (first === null || first === undefined) return;
      const firstId = Number(first);
      if (!Number.isFinite(firstId)) return;

      const priorRows = await tx.query<{ hash: unknown }>(
        "select hash from naba_audit where id < $1 order by id desc limit 1",
        [firstId]
      );
      const anchorRows = await tx.query<{ last_hash: unknown }>(
        "select last_hash from naba_audit_anchors where id = 1"
      );
      let head =
        priorRows[0]?.hash !== undefined
          ? String(priorRows[0].hash)
          : String(anchorRows[0]?.last_hash ?? "");

      const rows = await tx.query<AuditRow>(
        "select id, entry, prev_hash, hash from naba_audit where id >= $1 order by id asc",
        [firstId]
      );
      for (const row of rows) {
        const entry = entryFromStored(row.entry);
        if (!entry) {
          throw new NabaError("STORE_CORRUPT", "Audit row is not a valid entry", {
            status: 500,
            details: { id: Number(row.id) }
          });
        }
        const hash = hashAuditEntry(entry, head);
        await tx.query(
          "update naba_audit set prev_hash = $2, hash = $3 where id = $1",
          [row.id, head, hash]
        );
        head = hash;
      }
      await tx.query(
        `update naba_audit_heads
         set head_hash = coalesce(
           (select hash from naba_audit order by id desc limit 1),
           (select last_hash from naba_audit_anchors where id = 1),
           ''
         ), updated_at = now()
         where id = 1`
      );
    });
  } catch (error) {
    throw error instanceof NabaError ? error : unavailable(error);
  }
}

/* -------------------------------------------------------------------------- */
/* Rate limiter                                                               */
/* -------------------------------------------------------------------------- */

class PostgresRateLimiterImpl implements PostgresRateLimiter {
  private lastPrune = 0;

  constructor(
    private readonly driver: SqlDriver,
    private readonly options: RateLimitOptions
  ) {}

  async consume(key: string, now: number = Date.now()): Promise<RateLimitDecision> {
    if (typeof key !== "string" || key.trim() === "" || key.length > 256) {
      throw new NabaError("INVALID_RATE_LIMIT_KEY", "A rate-limit key is required", {
        status: 400
      });
    }
    if (typeof now !== "number" || !Number.isFinite(now) || now < 0) {
      throw new NabaError("INVALID_RATE_LIMIT_TIME", "now must be a non-negative timestamp", {
        status: 400
      });
    }

    const { windowMs, max } = this.options;
    const windowStart = Math.floor(now / windowMs) * windowMs;
    let rows: Array<{ window_start?: unknown; count?: unknown }>;
    try {
      rows = await this.driver.query(
        `insert into naba_rate_limits (key, window_start, count)
         values ($1, $2, 1)
         on conflict (key) do update
           set count = case
                 when naba_rate_limits.window_start = excluded.window_start
                 then naba_rate_limits.count + 1
                 else 1
               end,
               window_start = case
                 when naba_rate_limits.window_start = excluded.window_start
                 then naba_rate_limits.window_start
                 else excluded.window_start
               end
         returning window_start, count`,
        [key.trim(), windowStart]
      );
    } catch (error) {
      throw error instanceof NabaError ? error : unavailable(error);
    }

    if (now - this.lastPrune >= 60_000) {
      this.lastPrune = now;
      try {
        // Opportunistic retention: rate-limit rows only need to survive the
        // current window. Keep an hour for diagnostics.
        await this.driver.query(
          "delete from naba_rate_limits where window_start < $1",
          [now - 60 * 60 * 1000]
        );
      } catch {
        // Cleanup failure must not reject legitimate traffic.
      }
    }

    const row = rows[0];
    if (!row) throw unavailable();
    const count = Number(row.count ?? 0);
    const start = Number(row.window_start ?? windowStart);
    const allowed = count <= max;
    return {
      allowed,
      retryAfter: Math.max(1, Math.ceil((start + windowMs - now) / 1000)),
      remaining: Math.max(0, max - count),
      limit: max
    };
  }
}

/* -------------------------------------------------------------------------- */
/* Audit sink + hash chain                                                    */
/* -------------------------------------------------------------------------- */

const AUDIT_TEXT_LIMITS = {
  requestId: 128,
  method: 16,
  path: 2048,
  clientKey: 128,
  tenantId: 64
} as const;

function auditText(value: unknown, limit: number): string {
  const text = typeof value === "string" ? value : String(value ?? "");
  return text.length > limit ? text.slice(0, limit) : text;
}

/** Whitelist the audit shape so bodies/headers/tokens can never be persisted. */
function sanitizeAuditEntry(entry: AuditEntry): AuditEntry {
  const parsed = typeof entry?.timestamp === "string" ? Date.parse(entry.timestamp) : Number.NaN;
  return {
    timestamp: Number.isFinite(parsed) ? new Date(parsed).toISOString() : new Date().toISOString(),
    requestId: auditText(entry?.requestId, AUDIT_TEXT_LIMITS.requestId),
    method: auditText(entry?.method, AUDIT_TEXT_LIMITS.method).toUpperCase(),
    path: auditText(entry?.path, AUDIT_TEXT_LIMITS.path),
    status: Number.isFinite(entry?.status) ? Math.trunc(Number(entry.status)) : 0,
    durationMs: Number.isFinite(entry?.durationMs) ? Number(entry.durationMs) : 0,
    clientKey: auditText(entry?.clientKey, AUDIT_TEXT_LIMITS.clientKey),
    tenantId: auditText(entry?.tenantId, AUDIT_TEXT_LIMITS.tenantId)
  };
}

/**
 * Canonical SHA-256 link: hash = sha256(JSON({prevHash, entry})). Field order is
 * explicit, so JSONB key ordering and property insertion order cannot change
 * the digest. Input must be a sanitized entry.
 */
export function hashAuditEntry(entry: AuditEntry, prevHash: string): string {
  const canonical = JSON.stringify({
    prevHash,
    entry: {
      timestamp: entry.timestamp,
      requestId: entry.requestId,
      method: entry.method,
      path: entry.path,
      status: entry.status,
      durationMs: entry.durationMs,
      clientKey: entry.clientKey,
      tenantId: entry.tenantId
    }
  });
  return createHash("sha256").update(canonical, "utf8").digest("hex");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Reconstruct a stored entry without normalizing it (tamper detection). */
function entryFromStored(value: unknown): AuditEntry | null {
  let raw = value;
  if (typeof raw === "string") {
    try {
      raw = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  if (!isRecord(raw)) return null;
  const timestamp = raw.timestamp;
  const requestId = raw.requestId;
  const method = raw.method;
  const path = raw.path;
  const status = raw.status;
  const durationMs = raw.durationMs;
  const clientKey = raw.clientKey;
  const tenantId = raw.tenantId;
  if (
    typeof timestamp !== "string" ||
    typeof requestId !== "string" ||
    typeof method !== "string" ||
    typeof path !== "string" ||
    typeof status !== "number" ||
    typeof durationMs !== "number" ||
    typeof clientKey !== "string" ||
    typeof tenantId !== "string" ||
    !Number.isFinite(status) ||
    !Number.isFinite(durationMs)
  ) {
    return null;
  }
  return { timestamp, requestId, method, path, status, durationMs, clientKey, tenantId };
}

/** Current chain head: last live row hash, else the anchor (genesis ""). */
async function readAuditHead(queryable: Queryable): Promise<string> {
  const rows = await queryable.query<{ head: unknown }>(
    `select coalesce(
       (select hash from naba_audit order by id desc limit 1),
       (select last_hash from naba_audit_anchors where id = 1),
       ''
     ) as head`
  );
  return String(rows[0]?.head ?? "");
}

class PostgresAuditSinkImpl implements PostgresAuditSink {
  private queue: Promise<void> = Promise.resolve();
  private writeError: Error | undefined;
  private closed = false;
  private lastHash = "";
  private initialized = false;

  constructor(private readonly driver: SqlDriver) {}

  /** Read the current head so the first append chains onto existing history. */
  async init(): Promise<void> {
    if (this.initialized) return;
    try {
      this.lastHash = await readAuditHead(this.driver);
      this.initialized = true;
    } catch (error) {
      throw error instanceof NabaError ? error : unavailable(error);
    }
  }

  record(entry: AuditEntry): void {
    if (this.closed) return;
    const sanitized = sanitizeAuditEntry(entry);
    const payload = JSON.stringify(sanitized);
    this.queue = this.queue.then(async () => {
      try {
        await this.driver.transaction(async (tx) => {
          // Serializes appends across replicas so the chain cannot fork.
          await tx.query("select pg_advisory_xact_lock($1)", [AUDIT_CHAIN_LOCK_KEY]);
          const prevHash = await readAuditHead(tx);
          const hash = hashAuditEntry(sanitized, prevHash);
          await tx.query(
            `insert into naba_audit
               (timestamp, request_id, method, path, status, duration_ms, client_key, tenant_id,
                entry, prev_hash, hash)
             values ($1::timestamptz, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10, $11)`,
            [
              sanitized.timestamp,
              sanitized.requestId,
              sanitized.method,
              sanitized.path,
              sanitized.status,
              sanitized.durationMs,
              sanitized.clientKey,
              sanitized.tenantId,
              payload,
              prevHash,
              hash
            ]
          );
          await tx.query(
            "update naba_audit_heads set head_hash = $1, updated_at = now() where id = 1",
            [hash]
          );
          this.lastHash = hash;
        });
      } catch (error) {
        this.writeError ??= error instanceof Error ? error : new Error("audit insert failed");
      }
    });
  }

  async flush(): Promise<void> {
    await this.queue;
    if (this.writeError) {
      throw new NabaError("STORE_UNAVAILABLE", "PostgreSQL audit sink write failed", {
        status: 503
      });
    }
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    await this.flush();
  }

  /** Last hash written by this sink (diagnostics; the DB head is authoritative). */
  get head(): string {
    return this.lastHash;
  }
}

/** Verify live rows in id order, starting from the anchor. */
async function verifyChain(queryable: Queryable): Promise<AuditChainVerification> {
  const anchorRows = await queryable.query<{ last_hash: unknown }>(
    "select last_hash from naba_audit_anchors where id = 1"
  );
  let expected = String(anchorRows[0]?.last_hash ?? "");
  const rows = await queryable.query<AuditRow>(
    "select id, entry, prev_hash, hash from naba_audit order by id asc"
  );
  let checked = 0;
  for (const row of rows) {
    checked += 1;
    const id = Number(row.id);
    if (String(row.prev_hash ?? "") !== expected) {
      return { valid: false, checked, brokenAt: id };
    }
    const entry = entryFromStored(row.entry);
    if (!entry) {
      return { valid: false, checked, brokenAt: id };
    }
    const expectedHash = hashAuditEntry(entry, expected);
    if (String(row.hash ?? "") !== expectedHash) {
      return { valid: false, checked, brokenAt: id };
    }
    expected = expectedHash;
  }
  const headRows = await queryable.query<{ head_hash: unknown; guaranteed: unknown }>(
    `select h.head_hash,
            (select count(*) from naba_audit_heads where id = 1) as guaranteed
     from (select 1) as one
     left join naba_audit_heads h on h.id = 1`
  );
  const guaranteed = Number(headRows[0]?.guaranteed ?? 0) > 0;
  if (guaranteed) {
    const head = String(headRows[0]?.head_hash ?? "");
    if (head !== expected) {
      const last = rows.at(-1);
      return {
        valid: false,
        checked: checked + 1,
        brokenAt: last ? Number(last.id) + 1 : 0
      };
    }
  }
  return { valid: true, checked };
}

/** Archive and delete the longest all-older prefix, then advance the anchor. */
async function purgeAuditRows(
  driver: SqlDriver,
  retentionDays: number,
  now: number = Date.now()
): Promise<AuditPurgeResult> {
  if (retentionDays === 0) {
    return { archived: 0, deleted: 0, cutoff: null, lastHash: null };
  }
  const cutoff = new Date(now - retentionDays * 86_400_000).toISOString();
  try {
    return await driver.transaction(async (tx) => {
      await tx.query("select pg_advisory_xact_lock($1)", [AUDIT_CHAIN_LOCK_KEY]);

      // Longest id-prefix whose rows are all older than the cutoff. This keeps
      // the remaining live chain contiguous even with clock skew.
      const boundaryRows = await tx.query<{ boundary: unknown }>(
        `select coalesce(
           (select min(id) - 1 from naba_audit where timestamp >= $1::timestamptz),
           (select max(id) from naba_audit)
         ) as boundary`,
        [cutoff]
      );
      const rawBoundary = boundaryRows[0]?.boundary;
      const boundary =
        rawBoundary === null || rawBoundary === undefined ? Number.NaN : Number(rawBoundary);
      if (!Number.isFinite(boundary) || boundary <= 0) {
        return { archived: 0, deleted: 0, cutoff, lastHash: null };
      }

      const lastRows = await tx.query<{ hash: unknown }>(
        "select hash from naba_audit where id = $1",
        [boundary]
      );
      if (lastRows.length === 0) {
        return { archived: 0, deleted: 0, cutoff, lastHash: null };
      }
      const lastHash = String(lastRows[0]?.hash ?? "");

      await tx.query(
        `insert into naba_audit_archive
           (id, timestamp, request_id, method, path, status, duration_ms, client_key, tenant_id,
            entry, prev_hash, hash)
         select id, timestamp, request_id, method, path, status, duration_ms, client_key, tenant_id,
                entry, prev_hash, hash
         from naba_audit
         where id <= $1
         on conflict (id) do nothing`,
        [boundary]
      );
      const deleted = await tx.query<{ id: unknown }>(
        "delete from naba_audit where id <= $1 returning id",
        [boundary]
      );
      if (deleted.length === 0) {
        return { archived: 0, deleted: 0, cutoff, lastHash: null };
      }

      await tx.query(
        `update naba_audit_anchors
         set last_hash = $1, cutoff = $2::timestamptz, updated_at = now()
         where id = 1`,
        [lastHash, cutoff]
      );
      await tx.query(
        `update naba_audit_heads
         set head_hash = coalesce(
           (select hash from naba_audit order by id desc limit 1),
           $1
         ), updated_at = now()
         where id = 1`,
        [lastHash]
      );
      return {
        archived: deleted.length,
        deleted: deleted.length,
        cutoff,
        lastHash
      };
    });
  } catch (error) {
    throw error instanceof NabaError ? error : unavailable(error);
  }
}

/* -------------------------------------------------------------------------- */
/* Writer lease                                                               */
/* -------------------------------------------------------------------------- */

function leaseHeld(): NabaError {
  return new NabaError("STORE_WRITER_LEASE_HELD", "Another NABA writer owns this database", {
    status: 409
  });
}

class WriterLease {
  private timer: NodeJS.Timeout | undefined;
  private acquired = false;

  constructor(
    private readonly driver: SqlDriver,
    readonly name: string,
    readonly ownerId: string,
    private readonly ttlMs: number
  ) {}

  async acquire(): Promise<void> {
    let rows: Row[];
    try {
      rows = await this.driver.query(
        `insert into naba_writer_leases (name, owner_id, expires_at)
         values ($1, $2, now() + ($3::bigint * interval '1 millisecond'))
         on conflict (name) do update
           set owner_id = excluded.owner_id, expires_at = excluded.expires_at
           where naba_writer_leases.owner_id = excluded.owner_id
              or naba_writer_leases.expires_at < now()
         returning owner_id`,
        [this.name, this.ownerId, this.ttlMs]
      );
    } catch (error) {
      throw error instanceof NabaError ? error : unavailable(error);
    }
    if (rows.length === 0) throw leaseHeld();
    this.acquired = true;
  }

  async heartbeat(): Promise<boolean> {
    try {
      const rows = await this.driver.query(
        `update naba_writer_leases
         set expires_at = now() + ($3::bigint * interval '1 millisecond')
         where name = $1 and owner_id = $2
         returning owner_id`,
        [this.name, this.ownerId, this.ttlMs]
      );
      return rows.length > 0;
    } catch (error) {
      throw error instanceof NabaError ? error : unavailable(error);
    }
  }

  async assertActive(): Promise<void> {
    let rows: Row[];
    try {
      rows = await this.driver.query(
        `select 1 as ok from naba_writer_leases
         where name = $1 and owner_id = $2 and expires_at > now()
         limit 1`,
        [this.name, this.ownerId]
      );
    } catch (error) {
      throw error instanceof NabaError ? error : unavailable(error);
    }
    if (rows.length === 0) {
      throw new NabaError(
        "STORE_WRITER_LEASE_LOST",
        "The NABA writer lease is no longer held; refusing to write",
        { status: 409 }
      );
    }
  }

  startHeartbeat(): void {
    if (this.timer) return;
    const interval = Math.max(200, Math.floor(this.ttlMs / 3));
    this.timer = setInterval(() => {
      void this.heartbeat().catch(() => {
        // A missed heartbeat is retried on the next tick. The lease expiring is
        // the safety mechanism; never take the process down for it.
      });
    }, interval);
    this.timer.unref?.();
  }

  stopHeartbeat(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = undefined;
    }
  }

  async release(): Promise<void> {
    if (!this.acquired) return;
    this.acquired = false;
    try {
      await this.driver.query(
        "delete from naba_writer_leases where name = $1 and owner_id = $2",
        [this.name, this.ownerId]
      );
    } catch (error) {
      throw error instanceof NabaError ? error : unavailable(error);
    }
  }

  async expiresAt(): Promise<number | null> {
    try {
      const rows = await this.driver.query(
        `select (extract(epoch from expires_at) * 1000)::bigint as expires_ms
         from naba_writer_leases
         where name = $1 and owner_id = $2`,
        [this.name, this.ownerId]
      );
      const value = rows[0]?.expires_ms;
      if (value === undefined || value === null) return null;
      const parsed = Number(value);
      return Number.isFinite(parsed) ? parsed : null;
    } catch (error) {
      throw error instanceof NabaError ? error : unavailable(error);
    }
  }
}

/* -------------------------------------------------------------------------- */
/* Public factories                                                           */
/* -------------------------------------------------------------------------- */

function normalizePrefix(keyPrefix: string | undefined): string {
  if (keyPrefix === undefined || keyPrefix === null) return "";
  if (typeof keyPrefix !== "string") {
    throw new NabaError("INVALID_KEY_PREFIX", "keyPrefix must be a string", { status: 400 });
  }
  const trimmed = keyPrefix.trim();
  if (!trimmed) return "";
  return trimmed.endsWith(":") ? trimmed : `${trimmed}:`;
}

export async function createPostgresStateStore(
  options: PostgresStateStoreOptions = {}
): Promise<StateStore> {
  if (options === null || typeof options !== "object" || Array.isArray(options)) {
    throw new NabaError("INVALID_STORE_OPTIONS", "Postgres state store options must be an object", {
      status: 400
    });
  }
  const keyPrefix = normalizePrefix(options.keyPrefix);
  const driver = await openDriver(options);
  return new PostgresStateStore(driver, keyPrefix);
}

function defaultOwnerId(): string {
  let host = "host";
  try {
    host = hostname() || host;
  } catch {
    /* hostname is best-effort only */
  }
  return `${host}:${process.pid}:${randomUUID().slice(0, 8)}`;
}

function validateRateLimit(rateLimit: RateLimitOptions): void {
  if (
    !rateLimit ||
    typeof rateLimit !== "object" ||
    typeof rateLimit.windowMs !== "number" ||
    !Number.isFinite(rateLimit.windowMs) ||
    rateLimit.windowMs <= 0 ||
    !Number.isInteger(rateLimit.max) ||
    rateLimit.max < 1
  ) {
    throw new NabaError(
      "INVALID_RATE_LIMIT",
      "rateLimit requires a positive windowMs and a positive integer max",
      { status: 400 }
    );
  }
}

/** Offline verification against a database/data directory (opens its own driver). */
export async function verifyAuditChain(
  options: PostgresStateStoreOptions = {}
): Promise<AuditChainVerification> {
  if (options === null || typeof options !== "object" || Array.isArray(options)) {
    throw new NabaError("INVALID_STORE_OPTIONS", "Verification options must be an object", {
      status: 400
    });
  }
  const driver = await openDriver(options);
  try {
    return await verifyChain(driver);
  } catch (error) {
    throw error instanceof NabaError ? error : unavailable(error);
  } finally {
    await driver.close().catch(() => undefined);
  }
}

export async function createPostgresRuntime(
  options: PostgresRuntimeOptions = {}
): Promise<PostgresRuntime> {
  if (options === null || typeof options !== "object" || Array.isArray(options)) {
    throw new NabaError("INVALID_RUNTIME_OPTIONS", "Postgres runtime options must be an object", {
      status: 400
    });
  }
  const rateLimit = options.rateLimit;
  if (rateLimit !== undefined) validateRateLimit(rateLimit);

  const ttlMs = options.leaseTtlMs ?? DEFAULT_LEASE_TTL_MS;
  if (!Number.isInteger(ttlMs) || ttlMs < 300 || ttlMs > 86_400_000) {
    throw new NabaError(
      "INVALID_LEASE_TTL",
      "leaseTtlMs must be an integer between 300 and 86400000",
      { status: 400 }
    );
  }
  const ownerId =
    typeof options.ownerId === "string" && options.ownerId.trim()
      ? options.ownerId.trim()
      : defaultOwnerId();
  if (ownerId.length > 200) {
    throw new NabaError("INVALID_OWNER_ID", "ownerId must be at most 200 characters", {
      status: 400
    });
  }

  const auditRetentionDays = options.auditRetentionDays ?? DEFAULT_AUDIT_RETENTION_DAYS;
  if (!Number.isInteger(auditRetentionDays) || auditRetentionDays < 0) {
    throw new NabaError(
      "INVALID_AUDIT_RETENTION",
      "auditRetentionDays must be a non-negative integer (0 keeps rows forever)",
      { status: 400 }
    );
  }

  const singleWriter = options.singleWriter !== false;
  const driver = await openDriver(options);
  const store = new PostgresStateStore(driver, "");
  try {
    await store.init();
    await ensureRuntimeSchema(driver);
  } catch (error) {
    await driver.close().catch(() => undefined);
    throw error instanceof NabaError ? error : unavailable(error);
  }

  const auditSink = new PostgresAuditSinkImpl(driver);
  try {
    await auditSink.init();
  } catch (error) {
    await driver.close().catch(() => undefined);
    throw error instanceof NabaError ? error : unavailable(error);
  }
  const rateLimiter = rateLimit
    ? new PostgresRateLimiterImpl(driver, { windowMs: rateLimit.windowMs, max: rateLimit.max })
    : undefined;

  let lease: WriterLease | undefined;
  if (singleWriter) {
    lease = new WriterLease(driver, NABA_WRITER_LEASE_NAME, ownerId, ttlMs);
    try {
      await lease.acquire();
    } catch (error) {
      lease.stopHeartbeat();
      await auditSink.close().catch(() => undefined);
      await store.close().catch(() => undefined);
      throw error instanceof NabaError ? error : unavailable(error);
    }
    lease.startHeartbeat();
    store.setWriteGuard(() => lease!.assertActive());
  }

  let closed = false;
  return {
    store,
    rateLimiter,
    auditSink,
    ownerId,
    auditRetentionDays,
    verifyAuditChain: async () => {
      try {
        return await verifyChain(driver);
      } catch (error) {
        throw error instanceof NabaError ? error : unavailable(error);
      }
    },
    purgeAudit: async (retentionDays?: number) => {
      const retention = retentionDays ?? auditRetentionDays;
      if (!Number.isInteger(retention) || retention < 0) {
        throw new NabaError(
          "INVALID_AUDIT_RETENTION",
          "auditRetentionDays must be a non-negative integer (0 keeps rows forever)",
          { status: 400 }
        );
      }
      return purgeAuditRows(driver, retention);
    },
    ...(lease
      ? {
          lease: {
            name: NABA_WRITER_LEASE_NAME,
            ownerId,
            expiresAt: () => lease!.expiresAt(),
            heartbeat: async () => {
              const held = await lease!.heartbeat();
              if (!held) {
                throw new NabaError(
                  "STORE_WRITER_LEASE_LOST",
                  "The NABA writer lease is no longer held",
                  { status: 409 }
                );
              }
            }
          }
        }
      : {}),
    async close(): Promise<void> {
      if (closed) return;
      closed = true;
      lease?.stopHeartbeat();
      try {
        await auditSink.close();
      } finally {
        try {
          await lease?.release();
        } finally {
          await store.close();
        }
      }
    }
  };
}
