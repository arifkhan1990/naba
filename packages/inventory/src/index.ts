import {
  createId,
  DEFAULT_TENANT,
  isValidTenantId,
  NabaError,
  normalizeTenantId
} from "@nabasolution/core";
import type { NabaModule, StateStore } from "@nabasolution/core";
import { json } from "@nabasolution/runtime";

export interface StockItem {
  sku: string;
  productId: string;
  name: string;
  quantity: number;
  reserved: number;
}

export interface StockSeed {
  sku: string;
  productId: string;
  name: string;
  quantity: number;
}

export interface Reservation {
  id: string;
  reference: string;
  tenantId: string;
  items: Array<{ sku: string; quantity: number }>;
  status: "reserved" | "committed" | "released";
  createdAt: string;
}

/** Reservation shape persisted by snapshot version 1 (no tenantId). */
export interface ReservationV1 {
  id: string;
  reference: string;
  items: Array<{ sku: string; quantity: number }>;
  status: "reserved" | "committed" | "released";
  createdAt: string;
}

export interface InventoryTenantState {
  stock: StockItem[];
  reservations: Reservation[];
}

/** Durable snapshot (v2): state is partitioned by tenant. */
export interface InventorySnapshot {
  version: 2;
  tenants: Record<string, InventoryTenantState>;
}

/** Legacy v1 snapshot, migrated into the default tenant on load. */
export interface InventorySnapshotV1 {
  version: 1;
  stock: StockItem[];
  reservations: ReservationV1[];
}

export const INVENTORY_SNAPSHOT_VERSION = 2;
export const INVENTORY_STATE_KEY = "inventory";

export interface InventoryService {
  list(tenantId?: string): StockItem[];
  get(sku: string, tenantId?: string): StockItem | undefined;
  available(sku: string, tenantId?: string): number;
  reserve(
    items: Array<{ sku: string; quantity: number }>,
    reference: string,
    tenantId?: string
  ): Reservation;
  commit(reservationId: string, tenantId?: string): void;
  release(reservationId: string, tenantId?: string): void;
  restock(sku: string, quantity: number, tenantId?: string): void;
}

interface StockRecord extends StockItem {}

interface TenantInventory {
  stock: Map<string, StockRecord>;
  reservations: Map<string, Reservation>;
}

const DEFAULT_SEED: StockSeed[] = [
  { sku: "NX-TSHIRT", productId: "prod_tshirt", name: "NABA Signature T-Shirt", quantity: 25 },
  { sku: "NX-HOODIE", productId: "prod_hoodie", name: "NABA Build Hoodie", quantity: 15 },
  { sku: "NX-CAP", productId: "prod_cap", name: "NABA Founder Cap", quantity: 40 }
];

type EventSink = (type: string, data: Record<string, unknown>, tenantId: string) => void;
type PersistHook = (snapshot: InventorySnapshot) => void;

class InventoryServiceImpl implements InventoryService {
  private readonly seed: StockSeed[];
  private readonly tenants = new Map<string, TenantInventory>();
  private eventSink: EventSink | undefined;
  private persistHook: PersistHook | undefined;

  constructor(seed: StockSeed[]) {
    const seen = new Set<string>();
    this.seed = [];
    for (const item of seed) {
      if (!item.sku || item.quantity < 0) {
        throw new NabaError("INVALID_SEED", "Stock seed requires sku and non-negative quantity");
      }
      if (seen.has(item.sku)) {
        throw new NabaError("DUPLICATE_SKU", `Duplicate stock seed for ${item.sku}`);
      }
      seen.add(item.sku);
      this.seed.push({ ...item });
    }
    // The default tenant always exists so single-tenant behaviour is identical.
    this.tenants.set(DEFAULT_TENANT, this.createTenant());
  }

  list(tenantId?: string): StockItem[] {
    const state = this.tenant(tenantId);
    return [...state.stock.values()].map((item) => ({ ...item }));
  }

  get(sku: string, tenantId?: string): StockItem | undefined {
    const item = this.tenant(tenantId).stock.get(sku);
    return item ? { ...item } : undefined;
  }

  available(sku: string, tenantId?: string): number {
    const item = this.tenant(tenantId).stock.get(sku);
    if (!item) return 0;
    return item.quantity - item.reserved;
  }

  reserve(
    items: Array<{ sku: string; quantity: number }>,
    reference: string,
    tenantId?: string
  ): Reservation {
    const tenant = normalizeTenantId(tenantId);
    const state = this.tenant(tenant);
    if (items.length === 0) {
      throw new NabaError("EMPTY_RESERVATION", "At least one stock item is required", { status: 400 });
    }
    if (!reference) {
      throw new NabaError("MISSING_REFERENCE", "Reservation reference is required", { status: 400 });
    }

    const wanted = new Map<string, number>();
    for (const item of items) {
      if (!Number.isInteger(item.quantity) || item.quantity <= 0) {
        throw new NabaError("INVALID_QUANTITY", `Invalid quantity for ${item.sku}`, { status: 400 });
      }
      wanted.set(item.sku, (wanted.get(item.sku) ?? 0) + item.quantity);
    }

    // Check every line before mutating anything. This makes the in-process
    // reservation atomic: no partial allocation is possible.
    for (const [sku, quantity] of wanted) {
      const record = state.stock.get(sku);
      if (!record) {
        throw new NabaError("SKU_NOT_FOUND", `Unknown SKU ${sku}`, { status: 404 });
      }
      if (record.quantity - record.reserved < quantity) {
        throw new NabaError(
          "INSUFFICIENT_STOCK",
          `Insufficient stock for ${sku}: requested ${quantity}, available ${record.quantity - record.reserved}`,
          { status: 409, details: { sku, requested: quantity, available: record.quantity - record.reserved } }
        );
      }
    }

    for (const [sku, quantity] of wanted) {
      const record = state.stock.get(sku);
      if (record) record.reserved += quantity;
    }

    const reservation: Reservation = {
      id: createId("rsv"),
      reference,
      tenantId: tenant,
      items: [...wanted].map(([sku, quantity]) => ({ sku, quantity })),
      status: "reserved",
      createdAt: new Date().toISOString()
    };
    state.reservations.set(reservation.id, reservation);
    this.emit(
      "inventory.reserved",
      {
        reservationId: reservation.id,
        reference,
        items: reservation.items
      },
      tenant
    );
    this.persist();
    return { ...reservation, items: reservation.items.map((item) => ({ ...item })) };
  }

  commit(reservationId: string, tenantId?: string): void {
    const tenant = normalizeTenantId(tenantId);
    const state = this.tenant(tenant);
    const reservation = this.requireReservation(state, reservationId);
    if (reservation.status !== "reserved") {
      throw new NabaError(
        "INVALID_RESERVATION_STATE",
        `Reservation ${reservationId} is ${reservation.status}`,
        { status: 409 }
      );
    }
    for (const item of reservation.items) {
      const record = state.stock.get(item.sku);
      if (!record) {
        throw new NabaError("SKU_NOT_FOUND", `Unknown SKU ${item.sku}`, { status: 404 });
      }
      if (record.reserved < item.quantity || record.quantity < item.quantity) {
        throw new NabaError("STOCK_INTEGRITY", `Stock mismatch while committing ${item.sku}`, {
          status: 500
        });
      }
      record.quantity -= item.quantity;
      record.reserved -= item.quantity;
    }
    reservation.status = "committed";
    this.emit(
      "inventory.committed",
      {
        reservationId: reservation.id,
        reference: reservation.reference,
        items: reservation.items
      },
      tenant
    );
    this.persist();
  }

  release(reservationId: string, tenantId?: string): void {
    const tenant = normalizeTenantId(tenantId);
    const state = this.tenant(tenant);
    const reservation = this.requireReservation(state, reservationId);
    if (reservation.status === "released") return;
    if (reservation.status === "committed") {
      throw new NabaError(
        "INVALID_RESERVATION_STATE",
        `Reservation ${reservationId} is already committed; restock instead`,
        { status: 409 }
      );
    }
    for (const item of reservation.items) {
      const record = state.stock.get(item.sku);
      if (!record) continue;
      record.reserved = Math.max(0, record.reserved - item.quantity);
    }
    reservation.status = "released";
    this.emit(
      "inventory.released",
      {
        reservationId: reservation.id,
        reference: reservation.reference,
        items: reservation.items
      },
      tenant
    );
    this.persist();
  }

  restock(sku: string, quantity: number, tenantId?: string): void {
    const tenant = normalizeTenantId(tenantId);
    const record = this.tenant(tenant).stock.get(sku);
    if (!record) {
      throw new NabaError("SKU_NOT_FOUND", `Unknown SKU ${sku}`, { status: 404 });
    }
    if (!Number.isInteger(quantity) || quantity <= 0) {
      throw new NabaError("INVALID_QUANTITY", "Quantity must be a positive integer", { status: 400 });
    }
    record.quantity += quantity;
    this.persist();
  }

  setEventSink(sink: EventSink): void {
    this.eventSink = sink;
  }

  setPersistence(hook: PersistHook | undefined): void {
    this.persistHook = hook;
  }

  /** Capture the durable state. Plain data only — no functions/providers. */
  snapshot(): InventorySnapshot {
    const tenants: Record<string, InventoryTenantState> = {};
    for (const [tenant, state] of this.tenants) {
      tenants[tenant] = {
        stock: [...state.stock.values()].map((item) => ({ ...item })),
        reservations: [...state.reservations.values()].map((reservation) => ({
          ...reservation,
          items: reservation.items.map((item) => ({ ...item }))
        }))
      };
    }
    return { version: INVENTORY_SNAPSHOT_VERSION, tenants };
  }

  /** Replace in-memory state from a snapshot loaded in `register()`. */
  restore(snapshot: unknown): void {
    if (!snapshot || typeof snapshot !== "object" || Array.isArray(snapshot)) {
      throw corruptSnapshot("expected an object");
    }
    const version = (snapshot as { version?: unknown }).version;
    if (version === 1) {
      this.restoreV1(snapshot as InventorySnapshotV1);
      return;
    }
    if (version !== INVENTORY_SNAPSHOT_VERSION) {
      throw new NabaError(
        "STORE_VERSION_UNSUPPORTED",
        `Inventory snapshot version ${String(version)} is not supported`,
        {
          status: 500,
          details: { found: version, supported: INVENTORY_SNAPSHOT_VERSION }
        }
      );
    }

    const data = snapshot as InventorySnapshot;
    if (!isPlainObject(data.tenants)) {
      throw corruptSnapshot("tenants must be an object");
    }
    const tenants = new Map<string, TenantInventory>();
    for (const [tenant, raw] of Object.entries(data.tenants)) {
      if (!isValidTenantId(tenant)) throw corruptSnapshot(`invalid tenant key "${tenant}"`);
      if (!raw || typeof raw !== "object" || !Array.isArray(raw.stock) || !Array.isArray(raw.reservations)) {
        throw corruptSnapshot(`invalid state for tenant "${tenant}"`);
      }
      tenants.set(tenant, this.parseTenant(tenant, raw.stock, raw.reservations));
    }
    this.tenants.clear();
    for (const [tenant, state] of tenants) this.tenants.set(tenant, state);
  }

  private restoreV1(snapshot: InventorySnapshotV1): void {
    if (!Array.isArray(snapshot.stock) || !Array.isArray(snapshot.reservations)) {
      throw corruptSnapshot("stock and reservations must be arrays");
    }
    const state = this.parseTenant(
      DEFAULT_TENANT,
      snapshot.stock,
      snapshot.reservations.map((reservation) => ({
        ...reservation,
        tenantId: DEFAULT_TENANT
      }))
    );
    this.tenants.clear();
    this.tenants.set(DEFAULT_TENANT, state);
  }

  private parseTenant(
    tenant: string,
    stock: unknown[],
    reservations: Array<Reservation | ReservationV1>
  ): TenantInventory {
    const records = new Map<string, StockRecord>();
    for (const raw of stock) {
      const item = raw as StockItem;
      if (
        !item ||
        typeof item.sku !== "string" ||
        typeof item.productId !== "string" ||
        typeof item.name !== "string" ||
        !Number.isInteger(item.quantity) ||
        !Number.isInteger(item.reserved) ||
        item.quantity < 0 ||
        item.reserved < 0
      ) {
        throw corruptSnapshot("invalid stock record");
      }
      if (records.has(item.sku)) throw corruptSnapshot(`duplicate stock SKU ${item.sku}`);
      records.set(item.sku, {
        sku: item.sku,
        productId: item.productId,
        name: item.name,
        quantity: item.quantity,
        reserved: item.reserved
      });
    }

    const entries = new Map<string, Reservation>();
    for (const raw of reservations) {
      const reservation = raw as Reservation;
      if (
        !reservation ||
        typeof reservation.id !== "string" ||
        typeof reservation.reference !== "string" ||
        typeof reservation.createdAt !== "string" ||
        !Array.isArray(reservation.items) ||
        !["reserved", "committed", "released"].includes(reservation.status)
      ) {
        throw corruptSnapshot("invalid reservation record");
      }
      if (reservation.tenantId !== undefined && reservation.tenantId !== tenant) {
        throw corruptSnapshot("reservation tenant does not match its partition");
      }
      for (const item of reservation.items) {
        if (typeof item?.sku !== "string" || !Number.isInteger(item.quantity) || item.quantity <= 0) {
          throw corruptSnapshot("invalid reservation line");
        }
      }
      entries.set(reservation.id, {
        ...reservation,
        tenantId: tenant,
        items: reservation.items.map((item) => ({ ...item }))
      });
    }
    return { stock: records, reservations: entries };
  }

  private tenant(tenantId?: string): TenantInventory {
    const id = normalizeTenantId(tenantId);
    let state = this.tenants.get(id);
    if (!state) {
      // A tenant that has never been seen starts from the configured seed, so
      // new tenants are usable without a provisioning step; snapshots replace it.
      state = this.createTenant();
      this.tenants.set(id, state);
    }
    return state;
  }

  private createTenant(): TenantInventory {
    const stock = new Map<string, StockRecord>();
    for (const item of this.seed) stock.set(item.sku, { ...item, reserved: 0 });
    return { stock, reservations: new Map() };
  }

  private emit(type: string, data: Record<string, unknown>, tenantId: string): void {
    this.eventSink?.(type, data, tenantId);
  }

  private persist(): void {
    this.persistHook?.(this.snapshot());
  }

  private requireReservation(state: TenantInventory, id: string): Reservation {
    const reservation = state.reservations.get(id);
    if (!reservation) {
      throw new NabaError("RESERVATION_NOT_FOUND", `Reservation ${id} not found`, { status: 404 });
    }
    return reservation;
  }
}

export interface InventoryModuleOptions {
  seed?: StockSeed[];
  store?: StateStore;
}

export function createInventoryModule(options?: InventoryModuleOptions): NabaModule & {
  service: InventoryService;
} {
  const service = new InventoryServiceImpl(options?.seed ?? DEFAULT_SEED);
  const store = options?.store;

  return {
    name: "inventory",
    version: "0.1.0",
    service,
    async register(context) {
      if (store) {
        await store.init();
        const snapshot = await store.load<unknown>(INVENTORY_STATE_KEY);
        if (snapshot !== undefined) service.restore(snapshot);
        service.setPersistence((next) => {
          void store.save(INVENTORY_STATE_KEY, next).catch((error: unknown) => {
            context.logger.error("inventory persistence failed", {
              error: error instanceof Error ? error.message : String(error),
              code: (error as { code?: unknown })?.code
            });
          });
        });
      }
      service.setEventSink((type, data, tenantId) => {
        context.events.publish({
          id: createId("evt"),
          type,
          version: 1,
          tenantId: normalizeTenantId(tenantId),
          occurredAt: new Date().toISOString(),
          source: "inventory",
          correlationId: String(data.reference ?? data.reservationId ?? "inventory"),
          data
        });
      });
      context.services.set("inventory", service);
      context.addRoute({
        method: "GET",
        path: "/api/inventory",
        handler: (ctx) => json({ items: service.list(ctx.tenantId ?? DEFAULT_TENANT) })
      });
    },
    async stop() {
      if (store) await store.flush();
    }
  };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function corruptSnapshot(reason: string): NabaError {
  return new NabaError("STORE_CORRUPT", `Inventory snapshot is corrupt: ${reason}`, {
    status: 500
  });
}
