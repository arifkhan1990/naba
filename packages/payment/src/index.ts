import {
  createId,
  DEFAULT_TENANT,
  isValidTenantId,
  NabaError,
  normalizeTenantId
} from "@nabasolution/core";
import type { Money, NabaModule, PaymentProvider, StateStore } from "@nabasolution/core";
import { json } from "@nabasolution/runtime";

export interface PaymentRecord {
  id: string;
  orderId: string;
  tenantId: string;
  provider: string;
  amount: Money;
  status: "requires_confirmation" | "succeeded" | "failed" | "refunded";
  reference?: string;
  redirectUrl?: string;
  createdAt: string;
  updatedAt: string;
}

export interface PaymentCreateInput {
  orderId: string;
  amount: Money;
  provider: string;
  customer?: { name?: string; phone?: string; email?: string };
  tenantId?: string;
}

export interface PaymentService {
  list(tenantId?: string): PaymentRecord[];
  get(id: string, tenantId?: string): PaymentRecord | undefined;
  create(input: PaymentCreateInput): Promise<PaymentRecord>;
  verify(id: string, tenantId?: string): Promise<PaymentRecord>;
  refund(id: string, amount?: Money, tenantId?: string): Promise<PaymentRecord>;
  handleWebhook(input: {
    provider: string;
    headers: Record<string, string>;
    body: string;
  }): Promise<{ payment: PaymentRecord; duplicate: boolean }>;
}

/** Durable snapshot (v2): payments are partitioned by tenant. */
export interface PaymentSnapshot {
  version: 2;
  tenants: Record<string, PaymentRecord[]>;
}

/** Legacy v1 snapshot; migrated into the default tenant on load. */
export interface PaymentSnapshotV1 {
  version: 1;
  payments: Array<Omit<PaymentRecord, "tenantId"> & { tenantId?: string }>;
}

export const PAYMENT_SNAPSHOT_VERSION = 2;
export const PAYMENT_STATE_KEY = "payments";

type EventSink = (type: string, data: Record<string, unknown>, tenantId: string) => void;
type PersistHook = (snapshot: PaymentSnapshot) => Promise<void> | void;

class PaymentServiceImpl implements PaymentService {
  private readonly providers: Map<string, PaymentProvider>;
  private readonly payments = new Map<string, PaymentRecord>();
  private eventSink: EventSink | undefined;
  private persistHook: PersistHook | undefined;

  constructor(providers: PaymentProvider[]) {
    this.providers = new Map();
    for (const provider of providers) {
      if (this.providers.has(provider.id)) {
        throw new NabaError("DUPLICATE_PROVIDER", `Duplicate payment provider ${provider.id}`);
      }
      this.providers.set(provider.id, provider);
    }
  }

  list(tenantId?: string): PaymentRecord[] {
    const tenant = normalizeTenantId(tenantId);
    return [...this.payments.values()]
      .filter((payment) => payment.tenantId === tenant)
      .map(clonePayment);
  }

  get(id: string, tenantId?: string): PaymentRecord | undefined {
    const payment = this.scoped(id, tenantId);
    return payment ? clonePayment(payment) : undefined;
  }

  async create(input: PaymentCreateInput): Promise<PaymentRecord> {
    const tenant = normalizeTenantId(input.tenantId);
    if (!input.orderId) {
      throw new NabaError("VALIDATION_ERROR", "orderId is required", { status: 400 });
    }
    if (!Number.isInteger(input.amount?.amount) || input.amount.amount <= 0) {
      throw new NabaError("VALIDATION_ERROR", "amount must be a positive integer in minor units", {
        status: 400
      });
    }
    if (!input.amount.currency) {
      throw new NabaError("VALIDATION_ERROR", "amount.currency is required", { status: 400 });
    }

    const provider = this.providers.get(input.provider);
    if (!provider) {
      throw new NabaError("PROVIDER_NOT_FOUND", `Unknown payment provider ${input.provider}`, {
        status: 400,
        details: { available: [...this.providers.keys()] }
      });
    }

    const result = await provider.createPayment({
      orderId: input.orderId,
      amount: { ...input.amount },
      customer: input.customer
    });

    const now = new Date().toISOString();
    const payment: PaymentRecord = {
      id: createId("pay"),
      orderId: input.orderId,
      tenantId: tenant,
      provider: provider.id,
      amount: { ...input.amount },
      status: "requires_confirmation",
      reference: result.providerReference,
      redirectUrl: result.redirectUrl,
      createdAt: now,
      updatedAt: now
    };
    this.payments.set(payment.id, payment);
    this.emit(
      "payment.initiated",
      {
        paymentId: payment.id,
        orderId: payment.orderId,
        provider: payment.provider,
        amount: payment.amount,
        reference: payment.reference
      },
      tenant
    );
    await this.persist();
    return clonePayment(payment);
  }

  async verify(id: string, tenantId?: string): Promise<PaymentRecord> {
    const tenant = normalizeTenantId(tenantId);
    const payment = this.requireScoped(id, tenant);
    if (payment.status === "succeeded") return clonePayment(payment);
    if (payment.status !== "requires_confirmation") {
      throw new NabaError("INVALID_PAYMENT_STATE", `Payment ${id} is ${payment.status}`, {
        status: 409
      });
    }

    const provider = this.providers.get(payment.provider);
    if (!provider) {
      throw new NabaError("PROVIDER_NOT_FOUND", `Unknown payment provider ${payment.provider}`, {
        status: 500
      });
    }

    const result = await provider.verifyPayment({
      providerReference: payment.reference ?? "",
      paymentId: payment.id
    });

    payment.updatedAt = new Date().toISOString();
    if (result.status !== "succeeded") {
      payment.status = "failed";
      this.emit(
        "payment.failed",
        {
          paymentId: payment.id,
          orderId: payment.orderId,
          provider: payment.provider
        },
        tenant
      );
      await this.persist();
      throw new NabaError("PAYMENT_FAILED", "Payment verification failed", {
        status: 402,
        details: { paymentId: payment.id }
      });
    }

    payment.status = "succeeded";
    this.emit(
      "payment.succeeded",
      {
        paymentId: payment.id,
        orderId: payment.orderId,
        provider: payment.provider,
        amount: payment.amount,
        reference: payment.reference
      },
      tenant
    );
    await this.persist();
    return clonePayment(payment);
  }

  async refund(id: string, amount?: Money, tenantId?: string): Promise<PaymentRecord> {    const tenant = normalizeTenantId(tenantId);
    const payment = this.requireScoped(id, tenant);
    if (payment.status === "refunded") return clonePayment(payment);
    if (payment.status !== "succeeded") {
      throw new NabaError("INVALID_PAYMENT_STATE", `Payment ${id} cannot be refunded from ${payment.status}`, {
        status: 409
      });
    }
    const refundAmount = amount ?? payment.amount;
    if (refundAmount.currency !== payment.amount.currency) {
      throw new NabaError("CURRENCY_MISMATCH", "Refund currency must match payment currency", {
        status: 400
      });
    }
    if (
      !Number.isInteger(refundAmount.amount) ||
      refundAmount.amount <= 0 ||
      refundAmount.amount > payment.amount.amount
    ) {
      throw new NabaError("VALIDATION_ERROR", "Invalid refund amount", { status: 400 });
    }

    const provider = this.providers.get(payment.provider);
    if (!provider) {
      throw new NabaError("PROVIDER_NOT_FOUND", `Unknown payment provider ${payment.provider}`, {
        status: 500
      });
    }
    await provider.refund({
      providerReference: payment.reference ?? "",
      amount: { ...refundAmount }
    });

    payment.status = "refunded";
    payment.updatedAt = new Date().toISOString();
    this.emit(
      "payment.refunded",
      {
        paymentId: payment.id,
        orderId: payment.orderId,
        provider: payment.provider,
        amount: refundAmount
      },
      tenant
    );
    await this.persist();
    return clonePayment(payment);
  }

  async handleWebhook(input: {
    provider: string;
    headers: Record<string, string>;
    body: string;
  }): Promise<{ payment: PaymentRecord; duplicate: boolean }> {
    const provider = this.providers.get(input.provider);
    if (!provider) {
      throw new NabaError("PROVIDER_NOT_FOUND", `Unknown payment provider ${input.provider}`, {
        status: 404,
        details: { available: [...this.providers.keys()] }
      });
    }
    if (typeof provider.verifyWebhook !== "function") {
      throw new NabaError(
        "PROVIDER_WEBHOOK_UNSUPPORTED",
        `Payment provider ${input.provider} does not support webhook verification`,
        { status: 400 }
      );
    }

    const result = await provider.verifyWebhook({
      headers: { ...input.headers },
      body: input.body
    });
    if (
      !result ||
      typeof result.providerReference !== "string" ||
      result.providerReference.length === 0 ||
      (result.status !== "succeeded" && result.status !== "failed")
    ) {
      throw new NabaError(
        "PROVIDER_RESPONSE_INVALID",
        `Payment provider ${input.provider} returned an invalid webhook result`,
        { status: 502 }
      );
    }

    let payment: PaymentRecord | undefined;
    for (const candidate of this.payments.values()) {
      if (candidate.reference === result.providerReference) {
        payment = candidate;
        break;
      }
    }
    if (!payment) {
      throw new NabaError(
        "PAYMENT_NOT_FOUND",
        `No payment matches reference ${result.providerReference}`,
        { status: 404 }
      );
    }

    // Terminal states are idempotent: a duplicate success never downgrades or
    // re-emits; a later failure/retry after a terminal state is ignored.
    if (
      payment.status === "succeeded" ||
      payment.status === "refunded" ||
      payment.status === "failed"
    ) {
      return { payment: clonePayment(payment), duplicate: true };
    }
    payment.updatedAt = new Date().toISOString();
    if (result.status === "succeeded") {
      payment.status = "succeeded";
      this.emit(
        "payment.succeeded",
        {
          paymentId: payment.id,
          orderId: payment.orderId,
          provider: payment.provider,
          amount: payment.amount,
          reference: payment.reference
        },
        payment.tenantId
      );
    } else {
      payment.status = "failed";
      this.emit(
        "payment.failed",
        {
          paymentId: payment.id,
          orderId: payment.orderId,
          provider: payment.provider,
          amount: payment.amount,
          reference: payment.reference
        },
        payment.tenantId
      );
    }
    await this.persist();
    return { payment: clonePayment(payment), duplicate: false };
  }

  setEventSink(sink: EventSink): void {
    this.eventSink = sink;
  }

  setPersistence(hook: PersistHook | undefined): void {
    this.persistHook = hook;
  }

  snapshot(): PaymentSnapshot {
    const tenants: Record<string, PaymentRecord[]> = {};
    for (const payment of this.payments.values()) {
      (tenants[payment.tenantId] ??= []).push(clonePayment(payment));
    }
    return { version: PAYMENT_SNAPSHOT_VERSION, tenants };
  }

  restore(snapshot: unknown): void {
    if (!snapshot || typeof snapshot !== "object" || Array.isArray(snapshot)) {
      throw corruptSnapshot("expected an object");
    }
    const version = (snapshot as { version?: unknown }).version;
    if (version === 1) {
      const legacy = snapshot as PaymentSnapshotV1;
      if (!Array.isArray(legacy.payments)) {
        throw corruptSnapshot("payments must be an array");
      }
      this.replace(new Map([[DEFAULT_TENANT, legacy.payments.map((payment) => this.parsePayment(payment, DEFAULT_TENANT))]]));
      return;
    }
    if (version !== PAYMENT_SNAPSHOT_VERSION) {
      throw new NabaError(
        "STORE_VERSION_UNSUPPORTED",
        `Payment snapshot version ${String(version)} is not supported`,
        {
          status: 500,
          details: { found: version, supported: PAYMENT_SNAPSHOT_VERSION }
        }
      );
    }

    const data = snapshot as PaymentSnapshot;
    if (!isPlainObject(data.tenants)) {
      throw corruptSnapshot("tenants must be an object");
    }
    const tenants = new Map<string, PaymentRecord[]>();
    for (const [tenant, raw] of Object.entries(data.tenants)) {
      if (!isValidTenantId(tenant)) throw corruptSnapshot(`invalid tenant key "${tenant}"`);
      if (!Array.isArray(raw)) throw corruptSnapshot(`payments for "${tenant}" must be an array`);
      tenants.set(tenant, raw.map((payment) => this.parsePayment(payment, tenant)));
    }
    this.replace(tenants);
  }

  private parsePayment(raw: unknown, tenant: string): PaymentRecord {
    const payment = raw as PaymentRecord;
    if (
      !payment ||
      typeof payment.id !== "string" ||
      typeof payment.orderId !== "string" ||
      typeof payment.provider !== "string" ||
      (payment.tenantId !== undefined && payment.tenantId !== tenant) ||
      !Number.isInteger(payment.amount?.amount) ||
      typeof payment.amount?.currency !== "string" ||
      !["requires_confirmation", "succeeded", "failed", "refunded"].includes(payment.status)
    ) {
      throw corruptSnapshot("invalid payment record");
    }
    return { ...payment, tenantId: tenant, amount: { ...payment.amount } };
  }

  private replace(tenants: Map<string, PaymentRecord[]>): void {
    this.payments.clear();
    for (const [tenant, payments] of tenants) {
      for (const payment of payments) {
        if (payment.tenantId !== tenant) throw corruptSnapshot("payment tenant mismatch");
        this.payments.set(payment.id, payment);
      }
    }
  }

  private scoped(id: string, tenantId?: string): PaymentRecord | undefined {
    const tenant = normalizeTenantId(tenantId);
    const payment = this.payments.get(id);
    return payment && payment.tenantId === tenant ? payment : undefined;
  }

  private requireScoped(id: string, tenantId?: string): PaymentRecord {
    const payment = this.scoped(id, tenantId);
    if (!payment) {
      throw new NabaError("PAYMENT_NOT_FOUND", `Payment ${id} not found`, { status: 404 });
    }
    return payment;
  }

  private async persist(): Promise<void> {
    await this.persistHook?.(this.snapshot());
  }

  private emit(type: string, data: Record<string, unknown>, tenantId: string): void {
    this.eventSink?.(type, data, tenantId);
  }
}

export interface PaymentModuleOptions {
  providers: PaymentProvider[];
  store?: StateStore;
}

export function createPaymentModule(options: PaymentModuleOptions): NabaModule & {
  service: PaymentService;
} {
  if (!options?.providers || options.providers.length === 0) {
    throw new NabaError("NO_PAYMENT_PROVIDER", "At least one payment provider is required");
  }
  const service = new PaymentServiceImpl(options.providers);
  const store = options.store;

  return {
    name: "payment",
    version: "0.1.0",
    service,
    async register(context) {
      if (store) {
        await store.init();
        const snapshot = await store.load<unknown>(PAYMENT_STATE_KEY);
        if (snapshot !== undefined) service.restore(snapshot);
        service.setPersistence((next) => store.save(PAYMENT_STATE_KEY, next));
      }
      service.setEventSink((type, data, tenantId) => {
        context.events.publish({
          id: createId("evt"),
          type,
          version: 1,
          tenantId: normalizeTenantId(tenantId),
          occurredAt: new Date().toISOString(),
          source: "payment",
          correlationId: String(data.orderId ?? data.paymentId ?? "payment"),
          data
        });
      });
      context.services.set("payments", service);
      context.addRoute({
        method: "GET",
        path: "/api/payments",
        handler: (ctx) => json({ payments: service.list(ctx.tenantId ?? DEFAULT_TENANT) })
      });
      context.addRoute({
        method: "GET",
        path: "/api/payments/:id",
        handler: (ctx) => {
          const payment = service.get(ctx.params.id ?? "", ctx.tenantId ?? DEFAULT_TENANT);
          if (!payment) {
            throw new NabaError("PAYMENT_NOT_FOUND", "Payment not found", { status: 404 });
          }
          return json({ payment });
        }
      });
      context.addRoute({
        method: "POST",
        path: "/api/webhooks/:provider",
        handler: async (ctx) => {
          const body = await ctx.request.text();
          const headers: Record<string, string> = {};
          ctx.request.headers.forEach((value, key) => {
            headers[key.toLowerCase()] = value;
          });
          const result = await service.handleWebhook({
            provider: ctx.params.provider ?? "",
            headers,
            body
          });
          return json({
            received: true,
            duplicate: result.duplicate,
            payment: result.payment
          });
        }
      });
    },
    async stop() {
      if (store) await store.flush();
    }
  };
}

function clonePayment(payment: PaymentRecord): PaymentRecord {
  return { ...payment, amount: { ...payment.amount } };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function corruptSnapshot(reason: string): NabaError {
  return new NabaError("STORE_CORRUPT", `Payment snapshot is corrupt: ${reason}`, {
    status: 500
  });
}
