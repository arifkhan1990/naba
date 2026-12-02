import {
  createId,
  DEFAULT_TENANT,
  isValidTenantId,
  NabaError,
  normalizeTenantId,
  roundHalfUp,
  validatePhone,
  validatePostalCode
} from "@nabasolution/core";
import type {
  CountryDefinition,
  Money,
  NabaModule,
  ShippingProvider,
  StateStore,
  TaxEngine,
  TaxResult
} from "@nabasolution/core";
import { json } from "@nabasolution/runtime";

export interface ProductSeed {
  id: string;
  sku: string;
  name: string;
  description?: string;
  price: Money;
  image?: string;
  /** Optional tax category passed to the tax engine (v0.3). */
  taxCategory?: string;
}

export interface Product {
  id: string;
  sku: string;
  name: string;
  description: string;
  price: Money;
  image?: string;
  taxCategory?: string;
}

export interface CartLineInput {
  productId: string;
  quantity: number;
}

export interface QuoteLine {
  productId: string;
  sku: string;
  name: string;
  quantity: number;
  unitPrice: Money;
  lineTotal: Money;
  taxCategory?: string;
}

export interface Quote {
  items: QuoteLine[];
  subtotal: Money;
  tax: Money;
  shipping: Money;
  total: Money;
  currency: string;
  /** Effective tax rate used for this quote (additive, v0.2). */
  taxRate?: number;
  /** Jurisdiction label, e.g. `BD` or `US-CA` (additive, v0.2). */
  taxJurisdiction?: string;
}

export interface CustomerInput {
  name: string;
  phone: string;
  address: string;
  postalCode: string;
  email?: string;
  /** Optional state/region, forwarded to the tax engine (v0.2). */
  region?: string;
}

export interface Order {
  id: string;
  tenantId: string;
  status: "pending_payment" | "confirmed" | "cancelled";
  customer: CustomerInput;
  items: QuoteLine[];
  totals: Quote;
  paymentId?: string;
  reservationId?: string;
  createdAt: string;
  updatedAt: string;
}

interface InventoryLike {
  available(sku: string, tenantId?: string): number;
  reserve(
    items: Array<{ sku: string; quantity: number }>,
    reference: string,
    tenantId?: string
  ): { id: string };
  commit(id: string, tenantId?: string): void;
  release(id: string, tenantId?: string): void;
  restock(sku: string, quantity: number, tenantId?: string): void;
}

interface PaymentLike {
  id: string;
  orderId: string;
  provider: string;
  status: string;
  amount: Money;
  redirectUrl?: string;
  reference?: string;
  createdAt?: string;
}

interface PaymentsLike {
  list(tenantId?: string): unknown[];
  get(id: string, tenantId?: string): PaymentLike | undefined;
  create(input: {
    orderId: string;
    amount: Money;
    provider: string;
    customer?: { name?: string; phone?: string; email?: string };
    tenantId?: string;
  }): Promise<PaymentLike>;
  verify(id: string, tenantId?: string): Promise<PaymentLike>;
  refund(id: string, amount?: Money, tenantId?: string): Promise<PaymentLike>;
}

interface EventSink {
  publish(type: string, data: Record<string, unknown>, tenantId: string): void;
  drain(): Promise<void>;
}

interface AccountingLike {
  list(tenantId?: string): Array<{ id: string; reference: string }>;
}

const DEFAULT_PRODUCTS: ProductSeed[] = [
  {
    id: "prod_tshirt",
    sku: "NX-TSHIRT",
    name: "NABA Signature T-Shirt",
    description: "Heavyweight organic cotton tee with the NABA mark.",
    price: { amount: 129900, currency: "BDT" }
  },
  {
    id: "prod_hoodie",
    sku: "NX-HOODIE",
    name: "NABA Build Hoodie",
    description: "Brushed-fleece hoodie for long build sessions.",
    price: { amount: 249900, currency: "BDT" }
  },
  {
    id: "prod_cap",
    sku: "NX-CAP",
    name: "NABA Founder Cap",
    description: "Low-profile cap with embroidered wordmark.",
    price: { amount: 89900, currency: "BDT" }
  }
];

export interface CheckoutInput {
  items?: CartLineInput[];
  customer?: Partial<CustomerInput>;
  paymentProvider?: string;
  shippingProvider?: string;
  idempotencyKey?: string;
  tenantId?: string;
}

export interface CommerceService {
  listProducts(tenantId?: string): Array<Product & { stock: number }>;
  quote(
    items: CartLineInput[],
    shippingProviderId?: string,
    region?: string,
    tenantId?: string
  ): Promise<Quote>;
  checkout(input: CheckoutInput): Promise<{ order: Order; payment: PaymentLike }>;
  verifyPayment(
    paymentId: string,
    tenantId?: string
  ): Promise<{ payment: PaymentLike; order: Order; accounting: { journalId: string | null } }>;
  /** Idempotently confirm a pending order from a succeeded payment event/webhook. */
  confirmFromPayment(paymentId: string, tenantId?: string): Promise<Order | undefined>;
  /** Release a pending order when its payment definitively failed. */
  cancelFromFailedPayment(paymentId: string, tenantId?: string): Promise<Order | undefined>;
  cancelOrder(orderId: string, tenantId?: string): Promise<Order>;
  getOrder(id: string, tenantId?: string): Order | undefined;
  listOrders(tenantId?: string): Order[];
}

export interface CommerceTenantState {
  orders: Order[];
  idempotency: Record<string, { orderId: string; paymentId: string }>;
}

/** Durable snapshot (v2): orders and idempotency keys are partitioned by tenant. */
export interface CommerceSnapshot {
  version: 2;
  tenants: Record<string, CommerceTenantState>;
}

/** Legacy v1 snapshot; migrated into the default tenant on load. */
export interface CommerceSnapshotV1 {
  version: 1;
  orders: Array<Omit<Order, "tenantId"> & { tenantId?: string }>;
  idempotency: Record<string, { orderId: string; paymentId: string }>;
}

export const COMMERCE_SNAPSHOT_VERSION = 2;
export const COMMERCE_STATE_KEY = "commerce";

export interface CommerceModuleOptions {
  country: CountryDefinition;
  shippingProviders?: ShippingProvider[];
  seedProducts?: ProductSeed[];
  store?: StateStore;
  taxEngine?: TaxEngine;
}

interface PersistHook {
  (snapshot: CommerceSnapshot): Promise<void> | void;
}

class CommerceServiceImpl implements CommerceService {
  private readonly country: CountryDefinition;
  private readonly products: Map<string, Product>;
  private readonly shippingProviders: Map<string, ShippingProvider>;
  private readonly orders = new Map<string, Order>();
  private readonly idempotency = new Map<string, Map<string, { orderId: string; paymentId: string }>>();
  private readonly taxEngine: TaxEngine | undefined;
  private inventory: InventoryLike | undefined;
  private payments: PaymentsLike | undefined;
  private events: EventSink | undefined;
  private accounting: AccountingLike | undefined;
  private persistHook: PersistHook | undefined;

  constructor(options: CommerceModuleOptions) {
    this.country = options.country;
    this.taxEngine = options.taxEngine;
    const seeds = options.seedProducts ?? DEFAULT_PRODUCTS;
    if (seeds.length === 0) {
      throw new NabaError("NO_PRODUCTS", "At least one product seed is required");
    }
    this.products = new Map();
    for (const seed of seeds) {
      if (seed.price.currency !== options.country.currency) {
        throw new NabaError(
          "CURRENCY_MISMATCH",
          `Product ${seed.id} uses ${seed.price.currency} but country currency is ${options.country.currency}`
        );
      }
      if (!Number.isInteger(seed.price.amount) || seed.price.amount <= 0) {
        throw new NabaError("INVALID_PRICE", `Product ${seed.id} has an invalid price`);
      }
      this.products.set(seed.id, { ...seed, description: seed.description ?? "" });
    }
    this.shippingProviders = new Map(
      (options.shippingProviders ?? []).map((provider) => [provider.id, provider])
    );
  }

  bind(
    inventory: InventoryLike,
    payments: PaymentsLike,
    events: EventSink,
    accounting?: AccountingLike
  ): void {
    this.inventory = inventory;
    this.payments = payments;
    this.events = events;
    this.accounting = accounting;
  }

  listProducts(tenantId?: string): Array<Product & { stock: number }> {
    const tenant = normalizeTenantId(tenantId);
    return [...this.products.values()].map((product) => ({
      ...product,
      price: { ...product.price },
      stock: this.requireInventory().available(product.sku, tenant)
    }));
  }

  listOrders(tenantId?: string): Order[] {
    const tenant = normalizeTenantId(tenantId);
    return [...this.orders.values()]
      .filter((order) => order.tenantId === tenant)
      .map(cloneOrder);
  }

  getOrder(id: string, tenantId?: string): Order | undefined {
    const order = this.scopedOrder(id, tenantId);
    return order ? cloneOrder(order) : undefined;
  }

  async quote(
    items: CartLineInput[],
    shippingProviderId?: string,
    region?: string,
    tenantId?: string
  ): Promise<Quote> {
    const tenant = normalizeTenantId(tenantId);
    const inventory = this.requireInventory();
    const lines = this.validateItems(items);
    let subtotal = 0;
    const quoteLines: QuoteLine[] = [];
    for (const line of lines) {
      const product = this.requireProduct(line.productId);
      const available = inventory.available(product.sku, tenant);
      if (available < line.quantity) {
        throw new NabaError(
          "INSUFFICIENT_STOCK",
          `Only ${available} unit(s) of ${product.name} available`,
          { status: 409, details: { productId: product.id, available, requested: line.quantity } }
        );
      }
      const lineTotal = product.price.amount * line.quantity;
      subtotal += lineTotal;
      quoteLines.push({
        productId: product.id,
        sku: product.sku,
        name: product.name,
        quantity: line.quantity,
        unitPrice: { ...product.price },
        lineTotal: { amount: lineTotal, currency: this.country.currency },
        ...(product.taxCategory ? { taxCategory: product.taxCategory } : {})
      });
    }

    const provider = this.resolveShippingProvider(shippingProviderId);
    const shippingAmount = provider
      ? (
          await provider.quote({
            country: this.country.code,
            subtotal: { amount: subtotal, currency: this.country.currency }
          })
        ).amount
      : { amount: 0, currency: this.country.currency };

    if (shippingAmount.currency !== this.country.currency) {
      throw new NabaError("CURRENCY_MISMATCH", "Shipping quote currency does not match country");
    }
    if (!Number.isInteger(shippingAmount.amount) || shippingAmount.amount < 0) {
      throw new NabaError("INVALID_SHIPPING_QUOTE", "Shipping quote must be a non-negative integer");
    }

    const tax = await this.calculateTaxGroups(quoteLines, region);
    const total = tax.inclusive
      ? subtotal + shippingAmount.amount
      : subtotal + tax.taxAmount + shippingAmount.amount;
    return {
      items: quoteLines,
      subtotal: { amount: subtotal, currency: this.country.currency },
      tax: { amount: tax.taxAmount, currency: this.country.currency },
      shipping: { amount: shippingAmount.amount, currency: this.country.currency },
      total: { amount: total, currency: this.country.currency },
      currency: this.country.currency,
      taxRate: tax.taxRate,
      taxJurisdiction: tax.taxJurisdiction
    };
  }

  async checkout(input: CheckoutInput): Promise<{ order: Order; payment: PaymentLike }> {
    if (!input || typeof input !== "object" || Array.isArray(input)) {
      throw new NabaError("VALIDATION_ERROR", "Request body must be a JSON object", {
        status: 400
      });
    }
    const tenant = normalizeTenantId(input.tenantId);
    const inventory = this.requireInventory();
    const payments = this.requirePayments();
    const idempotencyKey =
      typeof input.idempotencyKey === "string" ? input.idempotencyKey.trim() : "";
    if (idempotencyKey.length > 0 && (idempotencyKey.length < 8 || idempotencyKey.length > 128)) {
      throw new NabaError(
        "VALIDATION_ERROR",
        "idempotencyKey must be between 8 and 128 characters",
        { status: 400 }
      );
    }
    if (idempotencyKey) {
      const existing = this.idempotencyFor(tenant).get(idempotencyKey);
      if (existing) {
        const existingOrder = this.scopedOrder(existing.orderId, tenant);
        const existingPayment = payments.get(existing.paymentId, tenant);
        if (existingOrder && existingPayment) {
          return { order: cloneOrder(existingOrder), payment: existingPayment };
        }
      }
    }
    const items = this.validateItems(input.items ?? []);
    const customer = this.validateCustomer(input.customer ?? {});
    if (!input.paymentProvider) {
      throw new NabaError("VALIDATION_ERROR", "paymentProvider is required", { status: 400 });
    }
    const quote = await this.quote(items, input.shippingProvider, customer.region, tenant);
    const orderId = createId("ord");
    const reservation = inventory.reserve(
      quote.items.map((item) => ({ sku: item.sku, quantity: item.quantity })),
      orderId,
      tenant
    );
    const now = new Date().toISOString();
    const order: Order = {
      id: orderId,
      tenantId: tenant,
      status: "pending_payment",
      customer,
      items: quote.items,
      totals: quote,
      reservationId: reservation.id,
      createdAt: now,
      updatedAt: now
    };
    this.orders.set(order.id, order);

    try {
      const payment = await payments.create({
        orderId: order.id,
        amount: quote.total,
        provider: input.paymentProvider,
        customer: { name: customer.name, phone: customer.phone, email: customer.email },
        tenantId: tenant
      });
      order.paymentId = payment.id;
      order.updatedAt = new Date().toISOString();
      if (idempotencyKey) {
        this.idempotencyFor(tenant).set(idempotencyKey, {
          orderId: order.id,
          paymentId: payment.id
        });
      }
      this.emit(
        "order.created",
        {
          orderId: order.id,
          customerId: customer.phone,
          customer,
          totals: quote,
          itemCount: quote.items.reduce((sum, item) => sum + item.quantity, 0),
          paymentId: payment.id
        },
        tenant
      );
      await this.persist();
      return {
        order: cloneOrder(order),
        payment
      };
    } catch (error) {
      inventory.release(reservation.id, tenant);
      order.status = "cancelled";
      order.updatedAt = new Date().toISOString();
      await this.persist();
      throw error;
    }
  }

  async verifyPayment(paymentId: string, tenantId?: string): Promise<{
    payment: PaymentLike;
    order: Order;
    accounting: { journalId: string | null };
  }> {
    const tenant = normalizeTenantId(tenantId);
    const payments = this.requirePayments();
    const inventory = this.requireInventory();
    const existing = payments.get(paymentId, tenant);
    if (!existing) {
      throw new NabaError("PAYMENT_NOT_FOUND", `Payment ${paymentId} not found`, { status: 404 });
    }
    const order = this.scopedOrder(existing.orderId, tenant);
    if (!order) {
      throw new NabaError("ORDER_NOT_FOUND", `Order for payment ${paymentId} not found`, {
        status: 404
      });
    }
    if (order.status === "cancelled") {
      throw new NabaError("ORDER_CANCELLED", "Cannot verify payment for a cancelled order", {
        status: 409
      });
    }

    let payment: PaymentLike;
    try {
      payment = await payments.verify(paymentId, tenant);
    } catch (error) {
      if (order.status === "pending_payment") {
        if (order.reservationId) inventory.release(order.reservationId, tenant);
        order.status = "cancelled";
        order.updatedAt = new Date().toISOString();
        this.emit(
          "order.cancelled",
          {
            orderId: order.id,
            reason: "payment_failed",
            totals: order.totals
          },
          tenant
        );
        await this.persist();
      }
      throw error;
    }

    if (order.status === "pending_payment") {
      await this.confirmFromPayment(payment.id, tenant);
    }
    await this.events?.drain();
    await this.persist();
    const journalId = this.findJournal(order.id, tenant);
    return {
      payment,
      order: cloneOrder(order),
      accounting: { journalId }
    };
  }

  async confirmFromPayment(paymentId: string, tenantId?: string): Promise<Order | undefined> {
    const tenant = normalizeTenantId(tenantId);
    const payments = this.requirePayments();
    const payment = payments.get(paymentId, tenant);
    if (!payment) return undefined;
    const order = this.scopedOrder(payment.orderId, tenant);
    if (!order) return undefined;
    if (order.status !== "pending_payment") return cloneOrder(order);

    const inventory = this.requireInventory();
    if (order.reservationId) inventory.commit(order.reservationId, tenant);
    order.status = "confirmed";
    order.updatedAt = new Date().toISOString();
    this.emit(
      "order.confirmed",
      {
        orderId: order.id,
        paymentId: payment.id,
        totals: order.totals,
        customer: order.customer,
        items: order.items
      },
      tenant
    );
    await this.events?.drain();
    await this.persist();
    return cloneOrder(order);
  }

  async cancelFromFailedPayment(
    paymentId: string,
    tenantId?: string
  ): Promise<Order | undefined> {
    const tenant = normalizeTenantId(tenantId);
    const payment = this.requirePayments().get(paymentId, tenant);
    if (!payment) return undefined;
    const order = this.scopedOrder(payment.orderId, tenant);
    if (!order || order.status !== "pending_payment") return order;
    const inventory = this.requireInventory();
    if (order.reservationId) inventory.release(order.reservationId, tenant);
    order.status = "cancelled";
    order.updatedAt = new Date().toISOString();
    this.emit(
      "order.cancelled",
      {
        orderId: order.id,
        reason: "payment_failed",
        totals: order.totals
      },
      tenant
    );
    await this.events?.drain();
    await this.persist();
    return cloneOrder(order);
  }

  async cancelOrder(orderId: string, tenantId?: string): Promise<Order> {
    const tenant = normalizeTenantId(tenantId);
    const order = this.scopedOrder(orderId, tenant);
    if (!order) {
      throw new NabaError("ORDER_NOT_FOUND", `Order ${orderId} not found`, { status: 404 });
    }
    if (order.status === "cancelled") return cloneOrder(order);
    const inventory = this.requireInventory();

    if (order.status === "pending_payment") {
      if (order.reservationId) inventory.release(order.reservationId, tenant);
    } else {
      if (order.paymentId && this.payments) {
        try {
          await this.payments.refund(order.paymentId, undefined, tenant);
        } catch (error) {
          throw new NabaError(
            "REFUND_FAILED",
            "The payment could not be refunded; the order was not cancelled",
            {
              status: 502,
              details: {
                orderId: order.id,
                paymentId: order.paymentId,
                cause: error instanceof Error ? error.message : String(error)
              }
            }
          );
        }
      }
      for (const item of order.items) {
        inventory.restock(item.sku, item.quantity, tenant);
      }
    }
    order.status = "cancelled";
    order.updatedAt = new Date().toISOString();
    this.emit(
      "order.cancelled",
      {
        orderId: order.id,
        reason: "customer_request",
        totals: order.totals
      },
      tenant
    );
    await this.events?.drain();
    await this.persist();
    return cloneOrder(order);
  }

  setPersistence(hook: PersistHook | undefined): void {
    this.persistHook = hook;
  }

  /** Capture durable state: orders and scoped idempotency keys. */
  snapshot(): CommerceSnapshot {
    const tenants: Record<string, CommerceTenantState> = {};
    for (const order of this.orders.values()) {
      const state = (tenants[order.tenantId] ??= { orders: [], idempotency: {} });
      state.orders.push(cloneOrder(order));
    }
    for (const [tenant, keys] of this.idempotency) {
      const state = (tenants[tenant] ??= { orders: [], idempotency: {} });
      for (const [key, value] of keys) {
        state.idempotency[key] = { orderId: value.orderId, paymentId: value.paymentId };
      }
    }
    return { version: COMMERCE_SNAPSHOT_VERSION, tenants };
  }

  restore(snapshot: unknown): void {
    if (!snapshot || typeof snapshot !== "object" || Array.isArray(snapshot)) {
      throw corruptSnapshot("expected an object");
    }
    const version = (snapshot as { version?: unknown }).version;
    if (version === 1) {
      const legacy = snapshot as CommerceSnapshotV1;
      if (!Array.isArray(legacy.orders)) throw corruptSnapshot("orders must be an array");
      this.replaceState(
        new Map([
          [
            DEFAULT_TENANT,
            this.parseTenant(DEFAULT_TENANT, legacy.orders, legacy.idempotency ?? {})
          ]
        ])
      );
      return;
    }
    if (version !== COMMERCE_SNAPSHOT_VERSION) {
      throw new NabaError(
        "STORE_VERSION_UNSUPPORTED",
        `Commerce snapshot version ${String(version)} is not supported`,
        {
          status: 500,
          details: { found: version, supported: COMMERCE_SNAPSHOT_VERSION }
        }
      );
    }

    const data = snapshot as CommerceSnapshot;
    if (!isPlainObject(data.tenants)) throw corruptSnapshot("tenants must be an object");
    const tenants = new Map<string, { orders: Order[]; idempotency: Map<string, { orderId: string; paymentId: string }> }>();
    for (const [tenant, raw] of Object.entries(data.tenants)) {
      if (!isValidTenantId(tenant)) throw corruptSnapshot(`invalid tenant key "${tenant}"`);
      if (
        !raw ||
        typeof raw !== "object" ||
        !Array.isArray(raw.orders) ||
        !isPlainObject(raw.idempotency)
      ) {
        throw corruptSnapshot(`invalid state for tenant "${tenant}"`);
      }
      tenants.set(tenant, this.parseTenant(tenant, raw.orders, raw.idempotency));
    }
    this.replaceState(tenants);
  }

  private parseTenant(
    tenant: string,
    orders: Array<Order | (Omit<Order, "tenantId"> & { tenantId?: string })>,
    idempotency: Record<string, { orderId: string; paymentId: string }>
  ): { orders: Order[]; idempotency: Map<string, { orderId: string; paymentId: string }> } {
    const parsed = new Map<string, Order>();
    for (const raw of orders) {
      const order = this.parseOrder(raw, tenant);
      if (parsed.has(order.id)) throw corruptSnapshot(`duplicate order ${order.id}`);
      parsed.set(order.id, order);
    }
    const keys = new Map<string, { orderId: string; paymentId: string }>();
    for (const [key, value] of Object.entries(idempotency ?? {})) {
      if (
        !value ||
        typeof value.orderId !== "string" ||
        typeof value.paymentId !== "string" ||
        !parsed.has(value.orderId)
      ) {
        throw corruptSnapshot("invalid idempotency record");
      }
      keys.set(key, { orderId: value.orderId, paymentId: value.paymentId });
    }
    return { orders: [...parsed.values()], idempotency: keys };
  }

  private parseOrder(raw: unknown, tenant: string): Order {
    const order = raw as Order;
    if (
      !order ||
      typeof order.id !== "string" ||
      (order.tenantId !== undefined && order.tenantId !== tenant) ||
      !["pending_payment", "confirmed", "cancelled"].includes(order.status) ||
      !Array.isArray(order.items) ||
      !order.customer ||
      typeof order.customer !== "object" ||
      !order.totals ||
      !Array.isArray(order.totals.items) ||
      typeof order.totals.currency !== "string" ||
      !Number.isInteger(order.totals.total?.amount) ||
      !Number.isInteger(order.totals.subtotal?.amount) ||
      !Number.isInteger(order.totals.tax?.amount) ||
      !Number.isInteger(order.totals.shipping?.amount)
    ) {
      throw corruptSnapshot("invalid order record");
    }
    return cloneOrder({ ...order, tenantId: tenant });
  }

  private replaceState(
    tenants: Map<string, { orders: Order[]; idempotency: Map<string, { orderId: string; paymentId: string }> }>
  ): void {
    this.orders.clear();
    this.idempotency.clear();
    for (const [tenant, state] of tenants) {
      for (const order of state.orders) {
        if (order.tenantId !== tenant) throw corruptSnapshot("order tenant mismatch");
        this.orders.set(order.id, order);
      }
      this.idempotency.set(tenant, state.idempotency);
    }
  }

  private idempotencyFor(tenant: string): Map<string, { orderId: string; paymentId: string }> {
    let keys = this.idempotency.get(tenant);
    if (!keys) {
      keys = new Map();
      this.idempotency.set(tenant, keys);
    }
    return keys;
  }

  private scopedOrder(id: string, tenantId?: string): Order | undefined {
    const tenant = normalizeTenantId(tenantId);
    const order = this.orders.get(id);
    return order && order.tenantId === tenant ? order : undefined;
  }

  private async persist(): Promise<void> {
    await this.persistHook?.(this.snapshot());
  }

  private findJournal(orderId: string, tenantId?: string): string | null {
    return (
      this.accounting
        ?.list(normalizeTenantId(tenantId))
        .find((entry) => entry.reference === orderId)?.id ?? null
    );
  }

  private validateItems(items: CartLineInput[]): CartLineInput[] {
    if (!Array.isArray(items) || items.length === 0) {
      throw new NabaError("VALIDATION_ERROR", "At least one cart item is required", { status: 400 });
    }
    if (items.length > 50) {
      throw new NabaError("VALIDATION_ERROR", "Too many cart lines", { status: 400 });
    }
    const merged = new Map<string, number>();
    for (const item of items) {
      if (!item || typeof item.productId !== "string" || !item.productId) {
        throw new NabaError("VALIDATION_ERROR", "Each item requires a productId", { status: 400 });
      }
      if (!Number.isInteger(item.quantity) || item.quantity <= 0 || item.quantity > 100) {
        throw new NabaError("VALIDATION_ERROR", "Quantity must be an integer between 1 and 100", {
          status: 400
        });
      }
      this.requireProduct(item.productId);
      merged.set(item.productId, (merged.get(item.productId) ?? 0) + item.quantity);
    }
    return [...merged].map(([productId, quantity]) => ({ productId, quantity }));
  }

  private validateCustomer(customer: Partial<CustomerInput>): CustomerInput {
    const name = String(customer.name ?? "").trim();
    const phone = String(customer.phone ?? "").trim();
    const address = String(customer.address ?? "").trim();
    const postalCode = String(customer.postalCode ?? "").trim();
    const email = customer.email ? String(customer.email).trim() : undefined;
    const region = this.normalizeRegion(customer.region);

    if (name.length < 2) {
      throw new NabaError("VALIDATION_ERROR", "Customer name is required", { status: 400 });
    }
    if (!validatePhone(this.country.code, phone)) {
      throw new NabaError(
        "VALIDATION_ERROR",
        `A valid ${this.country.name} phone number is required (${this.country.phonePrefix})`,
        { status: 400, details: { field: "phone" } }
      );
    }
    if (address.length < 5) {
      throw new NabaError("VALIDATION_ERROR", "A delivery address is required", { status: 400 });
    }
    if (!validatePostalCode(this.country.code, postalCode)) {
      throw new NabaError(
        "VALIDATION_ERROR",
        `A valid ${this.country.name} postal code is required`,
        { status: 400, details: { field: "postalCode", example: this.country.postalCode.example } }
      );
    }
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      throw new NabaError("VALIDATION_ERROR", "Email address is invalid", { status: 400 });
    }
    return { name, phone, address, postalCode, ...(email ? { email } : {}), ...(region ? { region } : {}) };
  }

  private normalizeRegion(region: unknown): string | undefined {
    if (region === undefined || region === null) return undefined;
    if (typeof region !== "string") {
      throw new NabaError("VALIDATION_ERROR", "region must be a string", { status: 400 });
    }
    const trimmed = region.trim().toUpperCase();
    if (!trimmed) return undefined;
    if (!/^[A-Z0-9-]{1,16}$/.test(trimmed)) {
      throw new NabaError("VALIDATION_ERROR", "region must be 1-16 letters, digits or hyphens", {
        status: 400,
        details: { field: "region" }
      });
    }
    return trimmed;
  }

  /**
   * Tax comes from the injected engine when present (country + region aware),
   * otherwise from the country definition. All amounts stay in integer minor
   * units and are rounded exactly once.
   */
  private async calculateTaxGroups(
    lines: QuoteLine[],
    region: unknown
  ): Promise<{ taxAmount: number; taxRate: number; taxJurisdiction: string; inclusive: boolean }> {
    const subtotal = lines.reduce((sum, line) => sum + line.lineTotal.amount, 0);
    if (!this.taxEngine) return this.calculateTax(subtotal, region);
    const groups = new Map<string, number>();
    for (const line of lines) {
      const key = line.taxCategory ?? "";
      groups.set(key, (groups.get(key) ?? 0) + line.lineTotal.amount);
    }
    let taxAmount = 0;
    let inclusive = false;
    let jurisdiction = "";
    let weighted = 0;
    for (const [category, amount] of groups) {
      const result = await this.calculateTax(amount, region, category || undefined);
      taxAmount += result.taxAmount;
      weighted += result.taxRate * amount;
      inclusive = result.inclusive;
      if (!jurisdiction) jurisdiction = result.taxJurisdiction;
    }
    return {
      taxAmount,
      taxRate: subtotal > 0 ? weighted / subtotal : 0,
      taxJurisdiction: jurisdiction || (this.normalizeRegion(region) ? `${this.country.code}-${this.normalizeRegion(region)}` : this.country.code),
      inclusive
    };
  }

  private async calculateTax(
    subtotal: number,
    region: unknown,
    category?: string
  ): Promise<{ taxAmount: number; taxRate: number; taxJurisdiction: string; inclusive: boolean }> {
    const normalizedRegion = this.normalizeRegion(region);
    if (!this.taxEngine) {
      const rate = this.country.tax.rate;
      const inclusive = this.country.tax.inclusive === true;
      const taxAmount = roundHalfUp(
        inclusive ? subtotal - subtotal / (1 + rate) : subtotal * rate
      );
      return {
        taxAmount,
        taxRate: rate,
        taxJurisdiction: normalizedRegion
          ? `${this.country.code}-${normalizedRegion}`
          : this.country.code,
        inclusive
      };
    }

    let result: TaxResult;
    try {
      result = await this.taxEngine.calculate({
        country: this.country,
        subtotal: { amount: subtotal, currency: this.country.currency },
        ...(normalizedRegion ? { region: normalizedRegion } : {}),
        ...(category ? { category } : {})
      });
    } catch (error) {
      if (error instanceof NabaError) throw error;
      throw new NabaError("TAX_ENGINE_ERROR", "Tax calculation failed", {
        status: 500,
        details: { cause: error instanceof Error ? error.message : String(error) }
      });
    }
    if (
      !result ||
      !Number.isInteger(result.tax?.amount) ||
      result.tax.amount < 0 ||
      result.tax.currency !== this.country.currency ||
      typeof result.rate !== "number" ||
      !Number.isFinite(result.rate)
    ) {
      throw new NabaError("TAX_ENGINE_INVALID", "Tax engine returned an invalid result", {
        status: 500
      });
    }
    return {
      taxAmount: result.tax.amount,
      taxRate: result.rate,
      taxJurisdiction:
        result.jurisdiction ||
        (normalizedRegion ? `${this.country.code}-${normalizedRegion}` : this.country.code),
      inclusive: result.inclusive === true
    };
  }

  private resolveShippingProvider(id?: string): ShippingProvider | undefined {
    if (id) {
      const provider = this.shippingProviders.get(id);
      if (!provider) {
        throw new NabaError("PROVIDER_NOT_FOUND", `Unknown shipping provider ${id}`, {
          status: 400
        });
      }
      if (!supportsCountry(provider.countries, this.country.code)) {
        throw new NabaError(
          "PROVIDER_COUNTRY_MISMATCH",
          `${provider.label} does not serve ${this.country.code}`,
          { status: 400 }
        );
      }
      return provider;
    }
    return [...this.shippingProviders.values()].find((provider) =>
      supportsCountry(provider.countries, this.country.code)
    );
  }

  private requireProduct(id: string): Product {
    const product = this.products.get(id);
    if (!product) {
      throw new NabaError("PRODUCT_NOT_FOUND", `Product ${id} not found`, { status: 404 });
    }
    return product;
  }

  private requireInventory(): InventoryLike {
    if (!this.inventory) {
      throw new NabaError("MODULE_NOT_READY", "Inventory module is not registered", { status: 500 });
    }
    return this.inventory;
  }

  private requirePayments(): PaymentsLike {
    if (!this.payments) {
      throw new NabaError("MODULE_NOT_READY", "Payment module is not registered", { status: 500 });
    }
    return this.payments;
  }

  private emit(type: string, data: Record<string, unknown>, tenantId: string): void {
    this.events?.publish(type, data, normalizeTenantId(tenantId));
  }
}

export function createCommerceModule(options: CommerceModuleOptions): NabaModule & {
  service: CommerceService;
} {
  const service = new CommerceServiceImpl(options);
  const store = options.store;

  return {
    name: "commerce",
    version: "0.1.0",
    service,
    async register(context) {
      if (store) {
        await store.init();
        const snapshot = await store.load<CommerceSnapshot>(COMMERCE_STATE_KEY);
        if (snapshot !== undefined) service.restore(snapshot);
        service.setPersistence((next) => store.save(COMMERCE_STATE_KEY, next));
      }
      const inventory = context.services.tryGet<InventoryLike>("inventory");
      if (!inventory) {
        throw new NabaError("MODULE_NOT_READY", "Commerce requires the inventory module");
      }
      const payments = context.services.tryGet<PaymentsLike>("payments");
      if (!payments) {
        throw new NabaError("MODULE_NOT_READY", "Commerce requires the payment module");
      }
      const accounting = context.services.tryGet<AccountingLike>("accounting");
      service.bind(
        inventory,
        payments,
        {
          publish: (type, data, tenantId) => {
            context.events.publish({
              id: createId("evt"),
              type,
              version: 1,
              tenantId: normalizeTenantId(tenantId),
              occurredAt: new Date().toISOString(),
              source: "commerce",
              correlationId: String(data.orderId ?? "commerce"),
              data
            });
          },
          drain: () => context.events.drain()
        },
        accounting
      );
      context.services.set("commerce", service);

      context.events.subscribe("payment.succeeded", async (event) => {
        const data = event.data as { paymentId?: unknown };
        if (typeof data.paymentId !== "string") return;
        await service.confirmFromPayment(data.paymentId, event.tenantId);
      });
      context.events.subscribe("payment.failed", async (event) => {
        const data = event.data as { paymentId?: unknown };
        if (typeof data.paymentId !== "string") return;
        await service.cancelFromFailedPayment(data.paymentId, event.tenantId);
      });

      context.addRoute({
        method: "GET",
        path: "/api/catalog",
        handler: (ctx) =>
          json({ products: service.listProducts(ctx.tenantId ?? DEFAULT_TENANT) })
      });
      context.addRoute({
        method: "GET",
        path: "/api/products/:id",
        handler: (ctx) => {
          const product = service
            .listProducts(ctx.tenantId ?? DEFAULT_TENANT)
            .find((candidate) => candidate.id === ctx.params.id);
          if (!product) {
            throw new NabaError("PRODUCT_NOT_FOUND", "Product not found", { status: 404 });
          }
          return json({ product });
        }
      });
      context.addRoute({
        method: "POST",
        path: "/api/cart/quote",
        handler: async (ctx) => {
          const body = await ctx.json<{
            items?: CartLineInput[];
            shippingProvider?: string;
            region?: string;
          }>();
          if (!body || typeof body !== "object" || Array.isArray(body)) {
            throw new NabaError("VALIDATION_ERROR", "Request body must be a JSON object", {
              status: 400
            });
          }
          const quote = await service.quote(
            body.items ?? [],
            body.shippingProvider,
            body.region,
            ctx.tenantId ?? DEFAULT_TENANT
          );
          return json(quote);
        }
      });
      context.addRoute({
        method: "POST",
        path: "/api/checkout",
        handler: async (ctx) => {
          const body = await ctx.json<{
            items?: CartLineInput[];
            customer?: Partial<CustomerInput>;
            paymentProvider?: string;
            shippingProvider?: string;
            idempotencyKey?: string;
          }>();
          if (!body || typeof body !== "object" || Array.isArray(body)) {
            throw new NabaError("VALIDATION_ERROR", "Request body must be a JSON object", {
              status: 400
            });
          }
          // The runtime-derived tenant always wins over a body-supplied value.
          const result = await service.checkout({
            ...body,
            tenantId: ctx.tenantId ?? DEFAULT_TENANT
          });
          return json(result, { status: 201 });
        }
      });
      context.addRoute({
        method: "POST",
        path: "/api/payments/:id/verify",
        handler: async (ctx) => {
          const result = await service.verifyPayment(
            ctx.params.id ?? "",
            ctx.tenantId ?? DEFAULT_TENANT
          );
          return json(result);
        }
      });
      context.addRoute({
        method: "POST",
        path: "/api/orders/:id/cancel",
        handler: async (ctx) => {
          const order = await service.cancelOrder(
            ctx.params.id ?? "",
            ctx.tenantId ?? DEFAULT_TENANT
          );
          return json({ order });
        }
      });
      context.addRoute({
        method: "GET",
        path: "/api/orders",
        handler: (ctx) =>
          json({ orders: service.listOrders(ctx.tenantId ?? DEFAULT_TENANT) })
      });
      context.addRoute({
        method: "GET",
        path: "/api/orders/:id",
        handler: (ctx) => {
          const order = service.getOrder(ctx.params.id ?? "", ctx.tenantId ?? DEFAULT_TENANT);
          if (!order) {
            throw new NabaError("ORDER_NOT_FOUND", "Order not found", { status: 404 });
          }
          return json({ order });
        }
      });
    },
    async stop() {
      if (store) await store.flush();
    }
  };
}

function cloneOrder(order: Order): Order {
  return {
    ...order,
    customer: { ...order.customer },
    items: order.items.map((item) => ({
      ...item,
      unitPrice: { ...item.unitPrice },
      lineTotal: { ...item.lineTotal }
    })),
    totals: {
      items: order.totals.items.map((item) => ({
        ...item,
        unitPrice: { ...item.unitPrice },
        lineTotal: { ...item.lineTotal }
      })),
      subtotal: { ...order.totals.subtotal },
      tax: { ...order.totals.tax },
      shipping: { ...order.totals.shipping },
      total: { ...order.totals.total },
      currency: order.totals.currency,
      taxRate: order.totals.taxRate,
      taxJurisdiction: order.totals.taxJurisdiction
    }
  };
}

function supportsCountry(countries: string[], code: string): boolean {
  return countries.includes("*") || countries.includes(code);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function corruptSnapshot(reason: string): NabaError {
  return new NabaError("STORE_CORRUPT", `Commerce snapshot is corrupt: ${reason}`, {
    status: 500
  });
}
