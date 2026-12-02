import {
  createId,
  DEFAULT_TENANT,
  isValidTenantId,
  NabaError,
  normalizeTenantId
} from "@nabasolution/core";
import type { NabaModule, StateStore } from "@nabasolution/core";
import { json } from "@nabasolution/runtime";

export interface JournalLine {
  account: string;
  debit: number;
  credit: number;
}

export interface JournalEntry {
  id: string;
  reference: string;
  tenantId: string;
  lines: JournalLine[];
  createdAt: string;
}

export interface TrialBalanceRow {
  account: string;
  debit: number;
  credit: number;
  balance: number;
}

export interface AccountingService {
  list(tenantId?: string): JournalEntry[];
  trialBalance(tenantId?: string): TrialBalanceRow[];
  post(reference: string, lines: JournalLine[], tenantId?: string): JournalEntry;
}

/** Durable snapshot (v2): journals are partitioned by tenant. */
export interface AccountingSnapshot {
  version: 2;
  tenants: Record<string, JournalEntry[]>;
}

/** Legacy v1 snapshot; migrated into the default tenant on load. */
export interface AccountingSnapshotV1 {
  version: 1;
  journals: Array<Omit<JournalEntry, "tenantId"> & { tenantId?: string }>;
}

export const ACCOUNTING_SNAPSHOT_VERSION = 2;
export const ACCOUNTING_STATE_KEY = "accounting";

type PersistHook = (snapshot: AccountingSnapshot) => void;

class AccountingServiceImpl implements AccountingService {
  private readonly journals = new Map<string, JournalEntry[]>();
  private persistHook: PersistHook | undefined;

  list(tenantId?: string): JournalEntry[] {
    return this.entries(tenantId).map(cloneEntry);
  }

  post(reference: string, lines: JournalLine[], tenantId?: string): JournalEntry {
    const tenant = normalizeTenantId(tenantId);
    if (!reference) {
      throw new NabaError("VALIDATION_ERROR", "Journal reference is required", { status: 400 });
    }
    if (!Array.isArray(lines) || lines.length < 2) {
      throw new NabaError("VALIDATION_ERROR", "A journal requires at least two lines", {
        status: 400
      });
    }

    let totalDebit = 0;
    let totalCredit = 0;
    const normalized: JournalLine[] = [];
    for (const line of lines) {
      if (!line.account) {
        throw new NabaError("VALIDATION_ERROR", "Every journal line needs an account");
      }
      if (!Number.isInteger(line.debit) || !Number.isInteger(line.credit)) {
        throw new NabaError("VALIDATION_ERROR", "Debit and credit must be integer minor units");
      }
      if (line.debit < 0 || line.credit < 0) {
        throw new NabaError("VALIDATION_ERROR", "Debit and credit cannot be negative");
      }
      if (line.debit > 0 && line.credit > 0) {
        throw new NabaError("VALIDATION_ERROR", `Line ${line.account} has both debit and credit`);
      }
      if (line.debit === 0 && line.credit === 0) {
        throw new NabaError("VALIDATION_ERROR", `Line ${line.account} has no amount`);
      }
      totalDebit += line.debit;
      totalCredit += line.credit;
      normalized.push({ account: line.account, debit: line.debit, credit: line.credit });
    }

    if (totalDebit !== totalCredit) {
      throw new NabaError("UNBALANCED_JOURNAL", "Journal debits and credits must balance", {
        status: 422,
        details: { totalDebit, totalCredit, difference: totalDebit - totalCredit }
      });
    }
    if (totalDebit === 0) {
      throw new NabaError("VALIDATION_ERROR", "Journal amount must be greater than zero");
    }

    const entry: JournalEntry = {
      id: createId("jrn"),
      reference,
      tenantId: tenant,
      lines: normalized,
      createdAt: new Date().toISOString()
    };
    this.entriesFor(tenant).push(entry);
    this.persistHook?.(this.snapshot());
    return cloneEntry(entry);
  }

  trialBalance(tenantId?: string): TrialBalanceRow[] {
    const totals = new Map<string, { debit: number; credit: number }>();
    for (const entry of this.entries(tenantId)) {
      for (const line of entry.lines) {
        const current = totals.get(line.account) ?? { debit: 0, credit: 0 };
        current.debit += line.debit;
        current.credit += line.credit;
        totals.set(line.account, current);
      }
    }
    return [...totals]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([account, value]) => ({
        account,
        debit: value.debit,
        credit: value.credit,
        balance: value.debit - value.credit
      }));
  }

  setPersistence(hook: PersistHook | undefined): void {
    this.persistHook = hook;
  }

  snapshot(): AccountingSnapshot {
    const tenants: Record<string, JournalEntry[]> = {};
    for (const [tenant, entries] of this.journals) {
      tenants[tenant] = entries.map(cloneEntry);
    }
    return { version: ACCOUNTING_SNAPSHOT_VERSION, tenants };
  }

  restore(snapshot: unknown): void {
    if (!snapshot || typeof snapshot !== "object" || Array.isArray(snapshot)) {
      throw corruptSnapshot("expected an object");
    }
    const version = (snapshot as { version?: unknown }).version;
    if (version === 1) {
      const legacy = snapshot as AccountingSnapshotV1;
      if (!Array.isArray(legacy.journals)) {
        throw corruptSnapshot("journals must be an array");
      }
      this.replace(
        new Map([
          [
            DEFAULT_TENANT,
            legacy.journals.map((entry) => this.parseEntry(entry, DEFAULT_TENANT))
          ]
        ])
      );
      return;
    }
    if (version !== ACCOUNTING_SNAPSHOT_VERSION) {
      throw new NabaError(
        "STORE_VERSION_UNSUPPORTED",
        `Accounting snapshot version ${String(version)} is not supported`,
        {
          status: 500,
          details: { found: version, supported: ACCOUNTING_SNAPSHOT_VERSION }
        }
      );
    }

    const data = snapshot as AccountingSnapshot;
    if (!isPlainObject(data.tenants)) {
      throw corruptSnapshot("tenants must be an object");
    }
    const tenants = new Map<string, JournalEntry[]>();
    for (const [tenant, raw] of Object.entries(data.tenants)) {
      if (!isValidTenantId(tenant)) throw corruptSnapshot(`invalid tenant key "${tenant}"`);
      if (!Array.isArray(raw)) throw corruptSnapshot(`journals for "${tenant}" must be an array`);
      tenants.set(tenant, raw.map((entry) => this.parseEntry(entry, tenant)));
    }
    this.replace(tenants);
  }

  private parseEntry(raw: unknown, tenant: string): JournalEntry {
    const entry = raw as JournalEntry;
    if (
      !entry ||
      typeof entry.id !== "string" ||
      typeof entry.reference !== "string" ||
      typeof entry.createdAt !== "string" ||
      (entry.tenantId !== undefined && entry.tenantId !== tenant) ||
      !Array.isArray(entry.lines) ||
      entry.lines.length < 2
    ) {
      throw corruptSnapshot("invalid journal entry");
    }
    for (const line of entry.lines) {
      if (
        typeof line.account !== "string" ||
        !Number.isInteger(line.debit) ||
        !Number.isInteger(line.credit) ||
        line.debit < 0 ||
        line.credit < 0
      ) {
        throw corruptSnapshot("invalid journal line");
      }
    }
    return {
      ...entry,
      tenantId: tenant,
      lines: entry.lines.map((line) => ({ ...line }))
    };
  }

  private replace(tenants: Map<string, JournalEntry[]>): void {
    this.journals.clear();
    for (const [tenant, entries] of tenants) {
      for (const entry of entries) {
        if (entry.tenantId !== tenant) throw corruptSnapshot("journal tenant mismatch");
      }
      this.journals.set(tenant, entries);
    }
  }

  private entries(tenantId?: string): JournalEntry[] {
    return this.entriesFor(normalizeTenantId(tenantId));
  }

  private entriesFor(tenant: string): JournalEntry[] {
    const entries = this.journals.get(tenant);
    if (entries) return entries;
    const created: JournalEntry[] = [];
    this.journals.set(tenant, created);
    return created;
  }
}

export interface AccountingModuleOptions {
  currency?: string;
  store?: StateStore;
}

export function createAccountingModule(options?: AccountingModuleOptions): NabaModule & {
  service: AccountingService;
} {
  const currency = options?.currency ?? "BDT";
  const service = new AccountingServiceImpl();
  const store = options?.store;

  return {
    name: "accounting",
    version: "0.1.0",
    service,
    async register(context) {
      if (store) {
        await store.init();
        const snapshot = await store.load<unknown>(ACCOUNTING_STATE_KEY);
        if (snapshot !== undefined) service.restore(snapshot);
        service.setPersistence((next) => {
          void store.save(ACCOUNTING_STATE_KEY, next).catch((error: unknown) => {
            context.logger.error("accounting persistence failed", {
              error: error instanceof Error ? error.message : String(error),
              code: (error as { code?: unknown })?.code
            });
          });
        });
      }
      context.services.set("accounting", service);
      const unsubscribe = context.events.subscribe("order.confirmed", (event) => {
        const tenantId = normalizeTenantId(event.tenantId);
        const data = event.data as {
          orderId?: string;
          totals?: {
            subtotal?: { amount?: number; currency?: string };
            tax?: { amount?: number };
            shipping?: { amount?: number };
            total?: { amount?: number; currency?: string };
          };
        };
        if (!data.orderId || !data.totals?.total?.amount) {
          context.logger.warn("accounting ignored incomplete order.confirmed event", {
            orderId: data.orderId
          });
          return;
        }
        try {
          const lines = [
            { account: "accounts_receivable", debit: data.totals.total.amount, credit: 0 },
            { account: "sales_revenue", debit: 0, credit: data.totals.subtotal?.amount ?? 0 },
            { account: "tax_payable", debit: 0, credit: data.totals.tax?.amount ?? 0 },
            { account: "shipping_income", debit: 0, credit: data.totals.shipping?.amount ?? 0 }
          ].filter((line) => line.debit > 0 || line.credit > 0);
          service.post(data.orderId, lines, tenantId);
          context.logger.info("order journal posted", { orderId: data.orderId, tenantId });
        } catch (error) {
          context.logger.error("order journal failed", {
            orderId: data.orderId,
            error: error instanceof Error ? error.message : String(error)
          });
        }
      });

      context.events.subscribe("order.cancelled", (event) => {
        const tenantId = normalizeTenantId(event.tenantId);
        const data = event.data as {
          orderId?: string;
          totals?: {
            subtotal?: { amount?: number };
            tax?: { amount?: number };
            shipping?: { amount?: number };
            total?: { amount?: number };
          };
        };
        if (!data.orderId || !data.totals?.total?.amount) return;
        const reference = `${data.orderId}:reversal`;
        const existing = service.list(tenantId);
        if (existing.some((entry) => entry.reference === reference)) return;
        if (!existing.some((entry) => entry.reference === data.orderId)) return;
        try {
          const lines = [
            { account: "accounts_receivable", debit: 0, credit: data.totals.total.amount },
            { account: "sales_revenue", debit: data.totals.subtotal?.amount ?? 0, credit: 0 },
            { account: "tax_payable", debit: data.totals.tax?.amount ?? 0, credit: 0 },
            { account: "shipping_income", debit: data.totals.shipping?.amount ?? 0, credit: 0 }
          ].filter((line) => line.debit > 0 || line.credit > 0);
          service.post(reference, lines, tenantId);
          context.logger.info("order reversal posted", { orderId: data.orderId, tenantId });
        } catch (error) {
          context.logger.error("order reversal failed", {
            orderId: data.orderId,
            error: error instanceof Error ? error.message : String(error)
          });
        }
      });
      context.addRoute({
        method: "GET",
        path: "/api/accounting/trial-balance",
        handler: (ctx) => {
          const rows = service.trialBalance(ctx.tenantId ?? DEFAULT_TENANT);
          const totalDebit = rows.reduce((sum, row) => sum + row.debit, 0);
          const totalCredit = rows.reduce((sum, row) => sum + row.credit, 0);
          return json({
            rows,
            balanced: totalDebit === totalCredit,
            totalDebit,
            totalCredit,
            currency
          });
        }
      });
      context.addRoute({
        method: "GET",
        path: "/api/accounting/journals",
        handler: (ctx) => json({ journals: service.list(ctx.tenantId ?? DEFAULT_TENANT) })
      });
      context.addRoute({
        method: "GET",
        path: "/api/accounting/health",
        handler: (ctx) =>
          json({
            status: "ok",
            journals: service.list(ctx.tenantId ?? DEFAULT_TENANT).length
          })
      });
      // Keep the unsubscribe function available for future hot-reload support.
      void unsubscribe;
    },
    async stop() {
      if (store) await store.flush();
    }
  };
}

function cloneEntry(entry: JournalEntry): JournalEntry {
  return { ...entry, lines: entry.lines.map((line) => ({ ...line })) };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function corruptSnapshot(reason: string): NabaError {
  return new NabaError("STORE_CORRUPT", `Accounting snapshot is corrupt: ${reason}`, {
    status: 500
  });
}
