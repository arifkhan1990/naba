import {
  createId,
  DEFAULT_TENANT,
  isValidTenantId,
  NabaError,
  normalizeTenantId
} from "@nabasolution/core";
import type { Money, NabaModule, NabaRequest, StateStore } from "@nabasolution/core";
import { json } from "@nabasolution/runtime";

/* -------------------------------------------------------------------------- */
/* Public types                                                               */
/* -------------------------------------------------------------------------- */

export type SupplierStatus = "active" | "inactive" | "suspended";
export type RequisitionStatus =
  | "draft"
  | "submitted"
  | "approved"
  | "rejected"
  | "converted"
  | "cancelled";
export type RfqStatus = "draft" | "issued" | "closed" | "awarded" | "cancelled";
export type QuoteStatus = "received" | "selected" | "rejected";
export type PurchaseOrderStatus =
  | "draft"
  | "pending_approval"
  | "approved"
  | "ordered"
  | "partially_received"
  | "received"
  | "cancelled"
  | "closed";
export type InvoiceStatus = "pending_match" | "matched" | "exception" | "approved";

export interface Supplier {
  id: string;
  tenantId: string;
  name: string;
  code?: string;
  email?: string;
  phone?: string;
  status: SupplierStatus;
  leadTimeDays: number;
  paymentTerms?: string;
  createdAt: string;
  updatedAt: string;
}

export interface CreateSupplierInput {
  name: string;
  code?: string;
  email?: string;
  phone?: string;
  leadTimeDays?: number;
  paymentTerms?: string;
}

export interface UpdateSupplierInput {
  name?: string;
  code?: string;
  email?: string;
  phone?: string;
  status?: SupplierStatus;
  leadTimeDays?: number;
  paymentTerms?: string;
}

export interface ProcurementLineInput {
  description: string;
  quantity: number;
  unitPrice: number;
}

export interface RequisitionLine {
  description: string;
  quantity: number;
  unitPrice: Money;
  lineTotal: Money;
}

export interface Requisition {
  id: string;
  tenantId: string;
  title: string;
  requesterId?: string;
  department?: string;
  status: RequisitionStatus;
  lines: RequisitionLine[];
  total: Money;
  neededBy?: string;
  justification?: string;
  approvedBy?: string;
  approvedAt?: string;
  rejectedReason?: string;
  convertedPurchaseOrderId?: string;
  createdAt: string;
  updatedAt: string;
}

export interface CreateRequisitionInput {
  title: string;
  lines: ProcurementLineInput[];
  requesterId?: string;
  department?: string;
  neededBy?: string;
  justification?: string;
}

export interface UpdateRequisitionInput {
  title?: string;
  lines?: ProcurementLineInput[];
  requesterId?: string;
  department?: string;
  neededBy?: string;
  justification?: string;
}

export interface RfqLine {
  description: string;
  quantity: number;
}

export interface Rfq {
  id: string;
  tenantId: string;
  title: string;
  requisitionId?: string;
  status: RfqStatus;
  supplierIds: string[];
  lines: RfqLine[];
  dueAt?: string;
  awardedQuoteId?: string;
  createdAt: string;
  updatedAt: string;
}

export interface CreateRfqInput {
  title: string;
  supplierIds: string[];
  requisitionId?: string;
  lines?: Array<{ description: string; quantity: number }>;
  dueAt?: string;
}

export interface QuoteLine {
  description: string;
  quantity: number;
  unitPrice: Money;
  lineTotal: Money;
}

export interface Quote {
  id: string;
  tenantId: string;
  rfqId: string;
  supplierId: string;
  status: QuoteStatus;
  lines: QuoteLine[];
  total: Money;
  leadTimeDays?: number;
  validUntil?: string;
  createdAt: string;
  updatedAt: string;
}

export interface CreateQuoteInput {
  supplierId: string;
  lines: ProcurementLineInput[];
  leadTimeDays?: number;
  validUntil?: string;
}

export interface PurchaseOrderLine {
  description: string;
  quantity: number;
  unitPrice: Money;
  receivedQuantity: number;
  rejectedQuantity: number;
}

export interface PurchaseOrder {
  id: string;
  tenantId: string;
  supplierId: string;
  requisitionId?: string;
  rfqId?: string;
  quoteId?: string;
  status: PurchaseOrderStatus;
  lines: PurchaseOrderLine[];
  total: Money;
  expectedDeliveryDate?: string;
  approvedBy?: string;
  orderedAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface CreatePurchaseOrderInput {
  supplierId: string;
  lines?: ProcurementLineInput[];
  requisitionId?: string;
  rfqId?: string;
  quoteId?: string;
  expectedDeliveryDate?: string;
}

export interface GoodsReceiptLine {
  description: string;
  quantity: number;
  acceptedQuantity: number;
  rejectedQuantity: number;
}

export interface GoodsReceipt {
  id: string;
  tenantId: string;
  purchaseOrderId: string;
  lines: GoodsReceiptLine[];
  status: "completed";
  receivedAt: string;
  createdAt: string;
}

export interface ReceiveGoodsInput {
  lines: Array<{ description: string; quantity: number; rejectedQuantity?: number }>;
  receivedAt?: string;
}

export interface InvoiceMatch {
  poTotal: number;
  receivedValue: number;
  invoicedTotal: number;
  variance: number;
  reasons: string[];
}

export interface SupplierInvoice {
  id: string;
  tenantId: string;
  supplierId: string;
  purchaseOrderId: string;
  invoiceNumber: string;
  amount: Money;
  status: InvoiceStatus;
  match?: InvoiceMatch;
  createdAt: string;
  updatedAt: string;
}

export interface CreateSupplierInvoiceInput {
  supplierId: string;
  purchaseOrderId: string;
  invoiceNumber: string;
  amount: number;
  currency?: string;
}

export interface SupplierScorecard {
  supplierId: string;
  name: string;
  status: SupplierStatus;
  purchaseOrders: number;
  spend: number;
  receivedValue: number;
  onTimeDeliveries: number;
  lateDeliveries: number;
  onTimeRate: number;
  acceptedQuantity: number;
  rejectedQuantity: number;
  qualityRate: number;
  score: number;
  currency: string;
}

export interface ProcurementSummary {
  currency: string;
  suppliers: number;
  openRequisitions: number;
  pendingApprovals: number;
  openPurchaseOrders: number;
  openPurchaseOrderValue: number;
  pendingInvoices: number;
}

export interface SupplierFilter {
  q?: string;
  status?: SupplierStatus;
}

export interface RequisitionFilter {
  q?: string;
  status?: RequisitionStatus;
  department?: string;
}

export interface RfqFilter {
  q?: string;
  status?: RfqStatus;
  requisitionId?: string;
}

export interface PurchaseOrderFilter {
  q?: string;
  status?: PurchaseOrderStatus;
  supplierId?: string;
}

export interface InvoiceFilter {
  q?: string;
  status?: InvoiceStatus;
  supplierId?: string;
  purchaseOrderId?: string;
}

export interface ProcurementTenantState {
  suppliers: Supplier[];
  requisitions: Requisition[];
  rfqs: Rfq[];
  quotes: Quote[];
  purchaseOrders: PurchaseOrder[];
  receipts: GoodsReceipt[];
  invoices: SupplierInvoice[];
}

export interface ProcurementSnapshot {
  version: 1;
  tenants: Record<string, ProcurementTenantState>;
}

export const PROCUREMENT_SNAPSHOT_VERSION = 1;
export const PROCUREMENT_STATE_KEY = "procurement";

export interface ProcurementService {
  listSuppliers(filter?: SupplierFilter, tenantId?: string): Supplier[];
  getSupplier(id: string, tenantId?: string): Supplier | undefined;
  createSupplier(input: CreateSupplierInput, tenantId?: string): Supplier;
  updateSupplier(id: string, patch: UpdateSupplierInput, tenantId?: string): Supplier;
  archiveSupplier(id: string, tenantId?: string): Supplier;
  supplierScorecard(id: string, tenantId?: string): SupplierScorecard;

  listRequisitions(filter?: RequisitionFilter, tenantId?: string): Requisition[];
  getRequisition(id: string, tenantId?: string): Requisition | undefined;
  createRequisition(input: CreateRequisitionInput, tenantId?: string): Requisition;
  updateRequisition(id: string, patch: UpdateRequisitionInput, tenantId?: string): Requisition;
  submitRequisition(id: string, tenantId?: string): Requisition;
  approveRequisition(id: string, approverId: string, tenantId?: string): Requisition;
  rejectRequisition(id: string, reason: string, tenantId?: string): Requisition;
  cancelRequisition(id: string, reason?: string, tenantId?: string): Requisition;

  listRfqs(filter?: RfqFilter, tenantId?: string): Rfq[];
  getRfq(id: string, tenantId?: string): Rfq | undefined;
  createRfq(input: CreateRfqInput, tenantId?: string): Rfq;
  issueRfq(id: string, tenantId?: string): Rfq;
  closeRfq(id: string, tenantId?: string): Rfq;
  awardRfq(id: string, quoteId: string, tenantId?: string): Rfq;
  cancelRfq(id: string, reason?: string, tenantId?: string): Rfq;

  listQuotes(rfqId?: string, tenantId?: string): Quote[];
  getQuote(id: string, tenantId?: string): Quote | undefined;
  receiveQuote(rfqId: string, input: CreateQuoteInput, tenantId?: string): Quote;

  listPurchaseOrders(filter?: PurchaseOrderFilter, tenantId?: string): PurchaseOrder[];
  getPurchaseOrder(id: string, tenantId?: string): PurchaseOrder | undefined;
  createPurchaseOrder(input: CreatePurchaseOrderInput, tenantId?: string): PurchaseOrder;
  submitPurchaseOrder(id: string, tenantId?: string): PurchaseOrder;
  approvePurchaseOrder(id: string, approverId: string, tenantId?: string): PurchaseOrder;
  markPurchaseOrderOrdered(id: string, tenantId?: string): PurchaseOrder;
  cancelPurchaseOrder(id: string, reason?: string, tenantId?: string): PurchaseOrder;
  closePurchaseOrder(id: string, tenantId?: string): PurchaseOrder;

  listReceipts(purchaseOrderId?: string, tenantId?: string): GoodsReceipt[];
  receiveGoods(purchaseOrderId: string, input: ReceiveGoodsInput, tenantId?: string): GoodsReceipt;

  listInvoices(filter?: InvoiceFilter, tenantId?: string): SupplierInvoice[];
  getInvoice(id: string, tenantId?: string): SupplierInvoice | undefined;
  createInvoice(input: CreateSupplierInvoiceInput, tenantId?: string): SupplierInvoice;
  matchInvoice(id: string, tenantId?: string): SupplierInvoice;
  approveInvoice(id: string, tenantId?: string): SupplierInvoice;

  summary(tenantId?: string): ProcurementSummary;
}

/* -------------------------------------------------------------------------- */
/* Constants                                                                  */
/* -------------------------------------------------------------------------- */

const SUPPLIER_STATUSES: SupplierStatus[] = ["active", "inactive", "suspended"];
const REQUISITION_STATUSES: RequisitionStatus[] = [
  "draft",
  "submitted",
  "approved",
  "rejected",
  "converted",
  "cancelled"
];
const RFQ_STATUSES: RfqStatus[] = ["draft", "issued", "closed", "awarded", "cancelled"];
const PO_STATUSES: PurchaseOrderStatus[] = [
  "draft",
  "pending_approval",
  "approved",
  "ordered",
  "partially_received",
  "received",
  "cancelled",
  "closed"
];
const INVOICE_STATUSES: InvoiceStatus[] = ["pending_match", "matched", "exception", "approved"];

type PersistHook = (snapshot: ProcurementSnapshot) => void;
type EventSink = (type: string, data: Record<string, unknown>, tenantId: string) => void;

interface TenantProcurement {
  suppliers: Map<string, Supplier>;
  requisitions: Map<string, Requisition>;
  rfqs: Map<string, Rfq>;
  quotes: Map<string, Quote>;
  purchaseOrders: Map<string, PurchaseOrder>;
  receipts: Map<string, GoodsReceipt>;
  invoices: Map<string, SupplierInvoice>;
}

/* -------------------------------------------------------------------------- */
/* Validation helpers                                                         */
/* -------------------------------------------------------------------------- */

function corruptSnapshot(reason: string): NabaError {
  return new NabaError("STORE_CORRUPT", `Procurement snapshot is corrupt: ${reason}`, {
    status: 500
  });
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function requiredString(value: unknown, field: string): string {
  if (typeof value !== "string" || !value.trim()) {
    throw new NabaError("VALIDATION_ERROR", `${field} is required`, {
      status: 400,
      details: { field }
    });
  }
  return value.trim();
}

function optionalString(value: unknown, field: string): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "string") {
    throw new NabaError("VALIDATION_ERROR", `${field} must be a string`, {
      status: 400,
      details: { field }
    });
  }
  const trimmed = value.trim();
  return trimmed ? trimmed : undefined;
}

function parseIsoDate(value: unknown, field: string): string | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  if (typeof value !== "string") {
    throw new NabaError("VALIDATION_ERROR", `${field} must be an ISO date string`, {
      status: 400,
      details: { field }
    });
  }
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    throw new NabaError("VALIDATION_ERROR", `${field} must be a valid date`, {
      status: 400,
      details: { field }
    });
  }
  return parsed.toISOString();
}

function assertEnum<T extends string>(value: unknown, allowed: readonly T[], field: string): T {
  if (typeof value !== "string" || !allowed.includes(value as T)) {
    throw new NabaError("VALIDATION_ERROR", `${field} must be one of ${allowed.join(", ")}`, {
      status: 400,
      details: { field, allowed }
    });
  }
  return value as T;
}

function positiveInteger(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value <= 0) {
    throw new NabaError("VALIDATION_ERROR", `${field} must be a positive integer`, {
      status: 400,
      details: { field }
    });
  }
  return value;
}

function nonNegativeInteger(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0) {
    throw new NabaError("VALIDATION_ERROR", `${field} must be a non-negative integer`, {
      status: 400,
      details: { field }
    });
  }
  return value;
}

function matches(query: string | undefined, ...values: Array<string | undefined>): boolean {
  if (!query?.trim()) return true;
  const needle = query.trim().toLowerCase();
  return values.some((value) => value?.toLowerCase().includes(needle));
}

function multiplyMoney(unitPrice: Money, quantity: number): Money {
  const amount = unitPrice.amount * quantity;
  if (!Number.isSafeInteger(amount)) {
    throw new NabaError("AMOUNT_OVERFLOW", "Line total exceeds the safe integer range", {
      status: 422
    });
  }
  return { amount, currency: unitPrice.currency };
}

function sumMoney(values: Money[]): Money {
  const currency = values[0]?.currency;
  if (!currency) return { amount: 0, currency: "" };
  let amount = 0;
  for (const value of values) {
    if (value.currency !== currency) {
      throw new NabaError("CURRENCY_MISMATCH", "Cannot sum different currencies", {
        status: 422
      });
    }
    amount += value.amount;
    if (!Number.isSafeInteger(amount)) {
      throw new NabaError("AMOUNT_OVERFLOW", "Total exceeds the safe integer range", {
        status: 422
      });
    }
  }
  return { amount, currency };
}

function cloneSupplier(supplier: Supplier): Supplier {
  return { ...supplier };
}

function cloneLine(line: RequisitionLine): RequisitionLine {
  return { ...line, unitPrice: { ...line.unitPrice }, lineTotal: { ...line.lineTotal } };
}

function cloneRequisition(requisition: Requisition): Requisition {
  return { ...requisition, lines: requisition.lines.map(cloneLine), total: { ...requisition.total } };
}

function cloneRfq(rfq: Rfq): Rfq {
  return {
    ...rfq,
    supplierIds: [...rfq.supplierIds],
    lines: rfq.lines.map((line) => ({ ...line }))
  };
}

function cloneQuote(quote: Quote): Quote {
  return {
    ...quote,
    lines: quote.lines.map((line) => ({
      ...line,
      unitPrice: { ...line.unitPrice },
      lineTotal: { ...line.lineTotal }
    })),
    total: { ...quote.total }
  };
}

function clonePurchaseOrder(order: PurchaseOrder): PurchaseOrder {
  return {
    ...order,
    lines: order.lines.map((line) => ({
      ...line,
      unitPrice: { ...line.unitPrice }
    })),
    total: { ...order.total }
  };
}

function cloneReceipt(receipt: GoodsReceipt): GoodsReceipt {
  return { ...receipt, lines: receipt.lines.map((line) => ({ ...line })) };
}

function cloneInvoice(invoice: SupplierInvoice): SupplierInvoice {
  return {
    ...invoice,
    amount: { ...invoice.amount },
    match: invoice.match
      ? { ...invoice.match, reasons: [...invoice.match.reasons] }
      : undefined
  };
}

function roundPercent(value: number): number {
  return Math.round(value * 10) / 10;
}

/* -------------------------------------------------------------------------- */
/* Service implementation                                                     */
/* -------------------------------------------------------------------------- */

class ProcurementServiceImpl implements ProcurementService {
  private readonly tenants = new Map<string, TenantProcurement>();
  private readonly currency: string;
  private eventSink: EventSink | undefined;
  private persistHook: PersistHook | undefined;

  constructor(options: ProcurementModuleOptions) {
    this.currency = normalizeCurrency(options.currency ?? "USD");
    this.tenants.set(DEFAULT_TENANT, this.createTenant());
  }

  /* Suppliers ------------------------------------------------------------- */

  listSuppliers(filter: SupplierFilter = {}, tenantId?: string): Supplier[] {
    if (filter.status !== undefined) assertEnum(filter.status, SUPPLIER_STATUSES, "status");
    return [...this.tenant(tenantId).suppliers.values()]
      .filter(
        (supplier) =>
          (filter.status === undefined || supplier.status === filter.status) &&
          matches(filter.q, supplier.name, supplier.code, supplier.email, supplier.phone)
      )
      .map(cloneSupplier)
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  getSupplier(id: string, tenantId?: string): Supplier | undefined {
    const supplier = this.tenant(tenantId).suppliers.get(id);
    return supplier ? cloneSupplier(supplier) : undefined;
  }

  createSupplier(input: CreateSupplierInput, tenantId?: string): Supplier {
    const tenant = normalizeTenantId(tenantId);
    const name = requiredString(input?.name, "name");
    const code = optionalString(input.code, "code");
    this.assertUniqueSupplierCode(code, undefined, tenant);
    const now = new Date().toISOString();
    const leadTimeDays =
      input.leadTimeDays === undefined ? 0 : nonNegativeInteger(input.leadTimeDays, "leadTimeDays");
    const supplier: Supplier = {
      id: createId("sup"),
      tenantId: tenant,
      name,
      code,
      email: optionalString(input.email, "email"),
      phone: optionalString(input.phone, "phone"),
      status: "active",
      leadTimeDays,
      paymentTerms: optionalString(input.paymentTerms, "paymentTerms"),
      createdAt: now,
      updatedAt: now
    };
    this.tenant(tenant).suppliers.set(supplier.id, supplier);
    this.emit("procurement.supplier.created", { supplierId: supplier.id, name: supplier.name }, tenant);
    this.persist();
    return cloneSupplier(supplier);
  }

  updateSupplier(id: string, patch: UpdateSupplierInput, tenantId?: string): Supplier {
    const tenant = normalizeTenantId(tenantId);
    const supplier = this.requireSupplier(id, tenant);
    if (patch.name !== undefined) supplier.name = requiredString(patch.name, "name");
    if (patch.code !== undefined) {
      const code = optionalString(patch.code, "code");
      this.assertUniqueSupplierCode(code, supplier.id, tenant);
      supplier.code = code;
    }
    if (patch.email !== undefined) supplier.email = optionalString(patch.email, "email");
    if (patch.phone !== undefined) supplier.phone = optionalString(patch.phone, "phone");
    if (patch.leadTimeDays !== undefined) {
      supplier.leadTimeDays = nonNegativeInteger(patch.leadTimeDays, "leadTimeDays");
    }
    if (patch.paymentTerms !== undefined) {
      supplier.paymentTerms = optionalString(patch.paymentTerms, "paymentTerms");
    }
    if (patch.status !== undefined) {
      const status = assertEnum(patch.status, SUPPLIER_STATUSES, "status");
      if (status !== "active") this.assertNoOpenPurchaseOrders(supplier.id, tenant);
      supplier.status = status;
    }
    supplier.updatedAt = new Date().toISOString();
    this.emit("procurement.supplier.updated", { supplierId: supplier.id, name: supplier.name }, tenant);
    this.persist();
    return cloneSupplier(supplier);
  }

  archiveSupplier(id: string, tenantId?: string): Supplier {
    const supplier = this.updateSupplier(id, { status: "inactive" }, tenantId);
    this.emit("procurement.supplier.archived", { supplierId: id }, supplier.tenantId);
    return supplier;
  }

  supplierScorecard(id: string, tenantId?: string): SupplierScorecard {
    const tenant = normalizeTenantId(tenantId);
    const supplier = this.requireSupplier(id, tenant);
    const state = this.tenant(tenant);
    const orders = [...state.purchaseOrders.values()].filter(
      (order) => order.supplierId === id
    );
    const spendOrders = orders.filter((order) =>
      ["ordered", "partially_received", "received", "closed"].includes(order.status)
    );
    const spend = spendOrders.reduce((total, order) => total + order.total.amount, 0);
    const receipts = [...state.receipts.values()].filter((receipt) => {
      const order = state.purchaseOrders.get(receipt.purchaseOrderId);
      return order?.supplierId === id;
    });
    let onTime = 0;
    let late = 0;
    for (const receipt of receipts) {
      const order = state.purchaseOrders.get(receipt.purchaseOrderId);
      if (!order?.expectedDeliveryDate) continue;
      if (receipt.receivedAt <= order.expectedDeliveryDate) onTime += 1;
      else late += 1;
    }
    const accepted = orders.reduce(
      (total, order) => total + order.lines.reduce((sum, line) => sum + line.receivedQuantity, 0),
      0
    );
    const rejected = orders.reduce(
      (total, order) => total + order.lines.reduce((sum, line) => sum + line.rejectedQuantity, 0),
      0
    );
    const receivedValue = spendOrders.reduce(
      (total, order) =>
        total +
        order.lines.reduce(
          (sum, line) => sum + line.receivedQuantity * line.unitPrice.amount,
          0
        ),
      0
    );
    const onTimeRate = onTime + late === 0 ? 0 : roundPercent((onTime / (onTime + late)) * 100);
    const qualityRate =
      accepted + rejected === 0 ? 0 : roundPercent((accepted / (accepted + rejected)) * 100);
    const score =
      onTimeRate === 0 && qualityRate === 0
        ? 0
        : onTimeRate === 0
          ? qualityRate
          : qualityRate === 0
            ? onTimeRate
            : roundPercent((onTimeRate + qualityRate) / 2);

    return {
      supplierId: supplier.id,
      name: supplier.name,
      status: supplier.status,
      purchaseOrders: orders.length,
      spend,
      receivedValue,
      onTimeDeliveries: onTime,
      lateDeliveries: late,
      onTimeRate,
      acceptedQuantity: accepted,
      rejectedQuantity: rejected,
      qualityRate,
      score,
      currency: this.currency
    };
  }

  /* Requisitions ----------------------------------------------------------- */

  listRequisitions(filter: RequisitionFilter = {}, tenantId?: string): Requisition[] {
    if (filter.status !== undefined) assertEnum(filter.status, REQUISITION_STATUSES, "status");
    return [...this.tenant(tenantId).requisitions.values()]
      .filter(
        (requisition) =>
          (filter.status === undefined || requisition.status === filter.status) &&
          (filter.department === undefined || requisition.department === filter.department) &&
          matches(filter.q, requisition.title, requisition.department, requisition.justification)
      )
      .map(cloneRequisition)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  getRequisition(id: string, tenantId?: string): Requisition | undefined {
    const requisition = this.tenant(tenantId).requisitions.get(id);
    return requisition ? cloneRequisition(requisition) : undefined;
  }

  createRequisition(input: CreateRequisitionInput, tenantId?: string): Requisition {
    const tenant = normalizeTenantId(tenantId);
    const title = requiredString(input?.title, "title");
    const lines = this.buildLines(input.lines);
    const now = new Date().toISOString();
    const requisition: Requisition = {
      id: createId("req"),
      tenantId: tenant,
      title,
      requesterId: optionalString(input.requesterId, "requesterId"),
      department: optionalString(input.department, "department"),
      status: "draft",
      lines,
      total: sumMoney(lines.map((line) => line.lineTotal)),
      neededBy: parseIsoDate(input.neededBy, "neededBy"),
      justification: optionalString(input.justification, "justification"),
      createdAt: now,
      updatedAt: now
    };
    this.tenant(tenant).requisitions.set(requisition.id, requisition);
    this.emit(
      "procurement.requisition.created",
      { requisitionId: requisition.id, title: requisition.title },
      tenant
    );
    this.persist();
    return cloneRequisition(requisition);
  }

  updateRequisition(id: string, patch: UpdateRequisitionInput, tenantId?: string): Requisition {
    const tenant = normalizeTenantId(tenantId);
    const requisition = this.requireRequisition(id, tenant);
    if (requisition.status !== "draft") {
      throw new NabaError("REQUISITION_NOT_EDITABLE", `Requisition ${id} is ${requisition.status}`, {
        status: 409
      });
    }
    if (patch.title !== undefined) requisition.title = requiredString(patch.title, "title");
    if (patch.lines !== undefined) {
      requisition.lines = this.buildLines(patch.lines);
      requisition.total = sumMoney(requisition.lines.map((line) => line.lineTotal));
    }
    if (patch.requesterId !== undefined) {
      requisition.requesterId = optionalString(patch.requesterId, "requesterId");
    }
    if (patch.department !== undefined) {
      requisition.department = optionalString(patch.department, "department");
    }
    if (patch.neededBy !== undefined) requisition.neededBy = parseIsoDate(patch.neededBy, "neededBy");
    if (patch.justification !== undefined) {
      requisition.justification = optionalString(patch.justification, "justification");
    }
    requisition.updatedAt = new Date().toISOString();
    this.persist();
    return cloneRequisition(requisition);
  }

  submitRequisition(id: string, tenantId?: string): Requisition {
    const requisition = this.requireRequisition(id, normalizeTenantId(tenantId));
    if (requisition.status === "submitted") return cloneRequisition(requisition);
    if (requisition.status !== "draft") {
      throw new NabaError("INVALID_REQUISITION_STATE", `Requisition ${id} is ${requisition.status}`, {
        status: 409
      });
    }
    requisition.status = "submitted";
    requisition.updatedAt = new Date().toISOString();
    this.emit(
      "procurement.requisition.submitted",
      { requisitionId: requisition.id, total: requisition.total.amount },
      requisition.tenantId
    );
    this.persist();
    return cloneRequisition(requisition);
  }

  approveRequisition(id: string, approverId: string, tenantId?: string): Requisition {
    const requisition = this.requireRequisition(id, normalizeTenantId(tenantId));
    const approver = requiredString(approverId, "approverId");
    if (requisition.status === "approved") return cloneRequisition(requisition);
    if (requisition.status !== "submitted") {
      throw new NabaError("INVALID_REQUISITION_STATE", `Requisition ${id} is ${requisition.status}`, {
        status: 409
      });
    }
    requisition.status = "approved";
    requisition.approvedBy = approver;
    requisition.approvedAt = new Date().toISOString();
    requisition.updatedAt = requisition.approvedAt;
    this.emit(
      "procurement.requisition.approved",
      { requisitionId: requisition.id, approverId: approver },
      requisition.tenantId
    );
    this.persist();
    return cloneRequisition(requisition);
  }

  rejectRequisition(id: string, reason: string, tenantId?: string): Requisition {
    const requisition = this.requireRequisition(id, normalizeTenantId(tenantId));
    const rejection = requiredString(reason, "reason");
    if (requisition.status === "rejected") return cloneRequisition(requisition);
    if (requisition.status !== "submitted") {
      throw new NabaError("INVALID_REQUISITION_STATE", `Requisition ${id} is ${requisition.status}`, {
        status: 409
      });
    }
    requisition.status = "rejected";
    requisition.rejectedReason = rejection;
    requisition.updatedAt = new Date().toISOString();
    this.emit(
      "procurement.requisition.rejected",
      { requisitionId: requisition.id, reason: rejection },
      requisition.tenantId
    );
    this.persist();
    return cloneRequisition(requisition);
  }

  cancelRequisition(id: string, reason?: string, tenantId?: string): Requisition {
    const requisition = this.requireRequisition(id, normalizeTenantId(tenantId));
    if (requisition.status === "cancelled") return cloneRequisition(requisition);
    if (requisition.status === "converted") {
      throw new NabaError("REQUISITION_ALREADY_CONVERTED", `Requisition ${id} has a purchase order`, {
        status: 409
      });
    }
    requisition.status = "cancelled";
    requisition.rejectedReason = optionalString(reason, "reason");
    requisition.updatedAt = new Date().toISOString();
    this.persist();
    return cloneRequisition(requisition);
  }

  /* RFQs and quotes -------------------------------------------------------- */

  listRfqs(filter: RfqFilter = {}, tenantId?: string): Rfq[] {
    if (filter.status !== undefined) assertEnum(filter.status, RFQ_STATUSES, "status");
    return [...this.tenant(tenantId).rfqs.values()]
      .filter(
        (rfq) =>
          (filter.status === undefined || rfq.status === filter.status) &&
          (filter.requisitionId === undefined || rfq.requisitionId === filter.requisitionId) &&
          matches(filter.q, rfq.title)
      )
      .map(cloneRfq)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  getRfq(id: string, tenantId?: string): Rfq | undefined {
    const rfq = this.tenant(tenantId).rfqs.get(id);
    return rfq ? cloneRfq(rfq) : undefined;
  }

  createRfq(input: CreateRfqInput, tenantId?: string): Rfq {
    const tenant = normalizeTenantId(tenantId);
    const title = requiredString(input?.title, "title");
    const supplierIds = this.normalizeSupplierIds(input.supplierIds, tenant);
    const requisitionId = optionalString(input.requisitionId, "requisitionId");
    let lines: RfqLine[];
    if (input.lines !== undefined) {
      lines = this.buildRfqLines(input.lines);
    } else if (requisitionId) {
      const requisition = this.requireRequisition(requisitionId, tenant);
      lines = requisition.lines.map((line) => ({
        description: line.description,
        quantity: line.quantity
      }));
    } else {
      throw new NabaError("VALIDATION_ERROR", "RFQ lines or a requisitionId are required", {
        status: 400
      });
    }
    if (requisitionId) this.requireRequisition(requisitionId, tenant);
    const now = new Date().toISOString();
    const rfq: Rfq = {
      id: createId("rfq"),
      tenantId: tenant,
      title,
      requisitionId,
      status: "draft",
      supplierIds,
      lines,
      dueAt: parseIsoDate(input.dueAt, "dueAt"),
      createdAt: now,
      updatedAt: now
    };
    this.tenant(tenant).rfqs.set(rfq.id, rfq);
    this.emit("procurement.rfq.created", { rfqId: rfq.id, title: rfq.title }, tenant);
    this.persist();
    return cloneRfq(rfq);
  }

  issueRfq(id: string, tenantId?: string): Rfq {
    const rfq = this.requireRfq(id, normalizeTenantId(tenantId));
    if (rfq.status === "issued") return cloneRfq(rfq);
    if (rfq.status !== "draft") {
      throw new NabaError("INVALID_RFQ_STATE", `RFQ ${id} is ${rfq.status}`, { status: 409 });
    }
    for (const supplierId of rfq.supplierIds) {
      const supplier = this.requireSupplier(supplierId, rfq.tenantId);
      if (supplier.status !== "active") {
        throw new NabaError(
          "SUPPLIER_INACTIVE",
          `Supplier ${supplierId} is ${supplier.status} and cannot receive an RFQ`,
          { status: 409 }
        );
      }
    }
    rfq.status = "issued";
    rfq.updatedAt = new Date().toISOString();
    this.emit(
      "procurement.rfq.issued",
      { rfqId: rfq.id, supplierIds: rfq.supplierIds },
      rfq.tenantId
    );
    this.persist();
    return cloneRfq(rfq);
  }

  closeRfq(id: string, tenantId?: string): Rfq {
    const rfq = this.requireRfq(id, normalizeTenantId(tenantId));
    if (rfq.status === "closed") return cloneRfq(rfq);
    if (rfq.status !== "issued") {
      throw new NabaError("INVALID_RFQ_STATE", `RFQ ${id} is ${rfq.status}`, { status: 409 });
    }
    rfq.status = "closed";
    rfq.updatedAt = new Date().toISOString();
    this.persist();
    return cloneRfq(rfq);
  }

  awardRfq(id: string, quoteId: string, tenantId?: string): Rfq {
    const rfq = this.requireRfq(id, normalizeTenantId(tenantId));
    if (rfq.status === "awarded") {
      if (rfq.awardedQuoteId === quoteId) return cloneRfq(rfq);
      throw new NabaError(
        "RFQ_ALREADY_AWARDED",
        `RFQ ${id} is already awarded to quote ${rfq.awardedQuoteId}`,
        { status: 409, details: { awardedQuoteId: rfq.awardedQuoteId } }
      );
    }
    if (rfq.status !== "issued" && rfq.status !== "closed") {
      throw new NabaError("INVALID_RFQ_STATE", `RFQ ${id} is ${rfq.status}`, { status: 409 });
    }
    const quote = this.requireQuote(quoteId, rfq.tenantId);
    if (quote.rfqId !== rfq.id) {
      throw new NabaError("QUOTE_RFQ_MISMATCH", `Quote ${quoteId} does not belong to RFQ ${id}`, {
        status: 409
      });
    }
    if (quote.status !== "received") {
      throw new NabaError("QUOTE_NOT_SELECTABLE", `Quote ${quoteId} is ${quote.status}`, {
        status: 409
      });
    }
    for (const other of this.tenant(rfq.tenantId).quotes.values()) {
      if (other.rfqId === rfq.id && other.id !== quote.id && other.status === "received") {
        other.status = "rejected";
        other.updatedAt = new Date().toISOString();
      }
    }
    quote.status = "selected";
    quote.updatedAt = new Date().toISOString();
    rfq.status = "awarded";
    rfq.awardedQuoteId = quote.id;
    rfq.updatedAt = new Date().toISOString();
    this.emit(
      "procurement.quote.selected",
      { quoteId: quote.id, rfqId: rfq.id, supplierId: quote.supplierId, total: quote.total.amount },
      rfq.tenantId
    );
    this.emit(
      "procurement.rfq.awarded",
      { rfqId: rfq.id, quoteId: quote.id, supplierId: quote.supplierId },
      rfq.tenantId
    );
    this.persist();
    return cloneRfq(rfq);
  }

  cancelRfq(id: string, reason?: string, tenantId?: string): Rfq {
    const rfq = this.requireRfq(id, normalizeTenantId(tenantId));
    if (rfq.status === "cancelled") return cloneRfq(rfq);
    if (rfq.status === "awarded") {
      throw new NabaError("RFQ_ALREADY_AWARDED", `RFQ ${id} has been awarded`, { status: 409 });
    }
    rfq.status = "cancelled";
    rfq.updatedAt = new Date().toISOString();
    this.emit(
      "procurement.rfq.cancelled",
      { rfqId: rfq.id, reason: optionalString(reason, "reason") ?? null },
      rfq.tenantId
    );
    this.persist();
    return cloneRfq(rfq);
  }

  listQuotes(rfqId?: string, tenantId?: string): Quote[] {
    return [...this.tenant(tenantId).quotes.values()]
      .filter((quote) => rfqId === undefined || quote.rfqId === rfqId)
      .map(cloneQuote)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  getQuote(id: string, tenantId?: string): Quote | undefined {
    const quote = this.tenant(tenantId).quotes.get(id);
    return quote ? cloneQuote(quote) : undefined;
  }

  receiveQuote(rfqId: string, input: CreateQuoteInput, tenantId?: string): Quote {
    const tenant = normalizeTenantId(tenantId);
    const rfq = this.requireRfq(rfqId, tenant);
    if (rfq.status !== "issued") {
      throw new NabaError("INVALID_RFQ_STATE", `RFQ ${rfqId} is ${rfq.status}; quotes are closed`, {
        status: 409
      });
    }
    const supplierId = requiredString(input?.supplierId, "supplierId");
    this.requireSupplier(supplierId, tenant);
    if (!rfq.supplierIds.includes(supplierId)) {
      throw new NabaError(
        "SUPPLIER_NOT_INVITED",
        `Supplier ${supplierId} was not invited to RFQ ${rfqId}`,
        { status: 403 }
      );
    }
    const existing = [...this.tenant(tenant).quotes.values()].find(
      (quote) => quote.rfqId === rfqId && quote.supplierId === supplierId
    );
    if (existing) {
      throw new NabaError(
        "DUPLICATE_QUOTE",
        `Supplier ${supplierId} already submitted a quote for RFQ ${rfqId}`,
        { status: 409 }
      );
    }
    const lines = this.buildQuoteLines(input.lines, rfq.lines);
    const now = new Date().toISOString();
    const quote: Quote = {
      id: createId("quo"),
      tenantId: tenant,
      rfqId,
      supplierId,
      status: "received",
      lines,
      total: sumMoney(lines.map((line) => line.lineTotal)),
      leadTimeDays:
        input.leadTimeDays === undefined
          ? undefined
          : nonNegativeInteger(input.leadTimeDays, "leadTimeDays"),
      validUntil: parseIsoDate(input.validUntil, "validUntil"),
      createdAt: now,
      updatedAt: now
    };
    this.tenant(tenant).quotes.set(quote.id, quote);
    this.emit(
      "procurement.quote.received",
      { quoteId: quote.id, rfqId, supplierId, total: quote.total.amount },
      tenant
    );
    this.persist();
    return cloneQuote(quote);
  }

  /* Purchase orders -------------------------------------------------------- */

  listPurchaseOrders(filter: PurchaseOrderFilter = {}, tenantId?: string): PurchaseOrder[] {
    if (filter.status !== undefined) assertEnum(filter.status, PO_STATUSES, "status");
    return [...this.tenant(tenantId).purchaseOrders.values()]
      .filter(
        (order) =>
          (filter.status === undefined || order.status === filter.status) &&
          (filter.supplierId === undefined || order.supplierId === filter.supplierId) &&
          matches(filter.q, order.id, order.status)
      )
      .map(clonePurchaseOrder)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  getPurchaseOrder(id: string, tenantId?: string): PurchaseOrder | undefined {
    const order = this.tenant(tenantId).purchaseOrders.get(id);
    return order ? clonePurchaseOrder(order) : undefined;
  }

  createPurchaseOrder(input: CreatePurchaseOrderInput, tenantId?: string): PurchaseOrder {
    const tenant = normalizeTenantId(tenantId);
    const supplierId = requiredString(input?.supplierId, "supplierId");
    const supplier = this.requireSupplier(supplierId, tenant);
    if (supplier.status !== "active") {
      throw new NabaError(
        "SUPPLIER_INACTIVE",
        `Supplier ${supplierId} is ${supplier.status} and cannot receive a purchase order`,
        { status: 409 }
      );
    }
    let requisitionId = optionalString(input.requisitionId, "requisitionId");
    let rfqId = optionalString(input.rfqId, "rfqId");
    const quoteId = optionalString(input.quoteId, "quoteId");
    let lines: PurchaseOrderLine[];
    if (quoteId) {
      const quote = this.requireQuote(quoteId, tenant);
      if (quote.supplierId !== supplierId) {
        throw new NabaError(
          "SUPPLIER_QUOTE_MISMATCH",
          `Quote ${quoteId} belongs to supplier ${quote.supplierId}`,
          { status: 409 }
        );
      }
      if (quote.status !== "selected") {
        throw new NabaError(
          "QUOTE_NOT_SELECTED",
          `Quote ${quoteId} must be selected before creating a purchase order`,
          { status: 409 }
        );
      }
      const rfq = this.requireRfq(quote.rfqId, tenant);
      if (rfqId && rfqId !== rfq.id) {
        throw new NabaError("RFQ_QUOTE_MISMATCH", `Quote ${quoteId} belongs to RFQ ${rfq.id}`, {
          status: 409
        });
      }
      rfqId = rfq.id;
      if (!requisitionId && rfq.requisitionId) requisitionId = rfq.requisitionId;
      lines = quote.lines.map((line) => ({
        description: line.description,
        quantity: line.quantity,
        unitPrice: { ...line.unitPrice },
        receivedQuantity: 0,
        rejectedQuantity: 0
      }));
    } else if (requisitionId) {
      const requisition = this.requireRequisition(requisitionId, tenant);
      if (requisition.status !== "approved") {
        throw new NabaError(
          "REQUISITION_NOT_APPROVED",
          `Requisition ${requisitionId} is ${requisition.status}; approve it before ordering`,
          { status: 409 }
        );
      }
      lines = requisition.lines.map((line) => ({
        description: line.description,
        quantity: line.quantity,
        unitPrice: { ...line.unitPrice },
        receivedQuantity: 0,
        rejectedQuantity: 0
      }));
    } else {
      lines = this.buildPurchaseOrderLines(input.lines);
    }
    const total = sumMoney(lines.map((line) => multiplyMoney(line.unitPrice, line.quantity)));
    const now = new Date().toISOString();
    const order: PurchaseOrder = {
      id: createId("po"),
      tenantId: tenant,
      supplierId,
      requisitionId,
      rfqId,
      quoteId,
      status: "draft",
      lines,
      total,
      expectedDeliveryDate: parseIsoDate(input.expectedDeliveryDate, "expectedDeliveryDate"),
      createdAt: now,
      updatedAt: now
    };
    const state = this.tenant(tenant);
    state.purchaseOrders.set(order.id, order);
    if (requisitionId) {
      const requisition = this.requireRequisition(requisitionId, tenant);
      requisition.status = "converted";
      requisition.convertedPurchaseOrderId = order.id;
      requisition.updatedAt = now;
      this.emit(
        "procurement.requisition.converted",
        { requisitionId, purchaseOrderId: order.id },
        tenant
      );
    }
    this.emit(
      "procurement.purchase_order.created",
      { purchaseOrderId: order.id, supplierId, total: total.amount },
      tenant
    );
    this.persist();
    return clonePurchaseOrder(order);
  }

  submitPurchaseOrder(id: string, tenantId?: string): PurchaseOrder {
    const order = this.requirePurchaseOrder(id, normalizeTenantId(tenantId));
    if (order.status === "pending_approval") return clonePurchaseOrder(order);
    if (order.status !== "draft") {
      throw new NabaError("INVALID_PO_STATE", `Purchase order ${id} is ${order.status}`, {
        status: 409
      });
    }
    order.status = "pending_approval";
    order.updatedAt = new Date().toISOString();
    this.emit(
      "procurement.purchase_order.submitted",
      { purchaseOrderId: order.id, total: order.total.amount },
      order.tenantId
    );
    this.persist();
    return clonePurchaseOrder(order);
  }

  approvePurchaseOrder(id: string, approverId: string, tenantId?: string): PurchaseOrder {
    const order = this.requirePurchaseOrder(id, normalizeTenantId(tenantId));
    const approver = requiredString(approverId, "approverId");
    if (order.status === "approved") return clonePurchaseOrder(order);
    if (order.status !== "pending_approval") {
      throw new NabaError("INVALID_PO_STATE", `Purchase order ${id} is ${order.status}`, {
        status: 409
      });
    }
    order.status = "approved";
    order.approvedBy = approver;
    order.updatedAt = new Date().toISOString();
    this.emit(
      "procurement.purchase_order.approved",
      { purchaseOrderId: order.id, approverId: approver, total: order.total.amount },
      order.tenantId
    );
    this.persist();
    return clonePurchaseOrder(order);
  }

  markPurchaseOrderOrdered(id: string, tenantId?: string): PurchaseOrder {
    const order = this.requirePurchaseOrder(id, normalizeTenantId(tenantId));
    if (order.status === "ordered") return clonePurchaseOrder(order);
    if (order.status !== "approved") {
      throw new NabaError("INVALID_PO_STATE", `Purchase order ${id} is ${order.status}`, {
        status: 409
      });
    }
    order.status = "ordered";
    order.orderedAt = new Date().toISOString();
    order.updatedAt = order.orderedAt;
    this.emit(
      "procurement.purchase_order.ordered",
      { purchaseOrderId: order.id, supplierId: order.supplierId, total: order.total.amount },
      order.tenantId
    );
    this.persist();
    return clonePurchaseOrder(order);
  }

  cancelPurchaseOrder(id: string, reason?: string, tenantId?: string): PurchaseOrder {
    const order = this.requirePurchaseOrder(id, normalizeTenantId(tenantId));
    if (order.status === "cancelled") return clonePurchaseOrder(order);
    if (["received", "closed", "partially_received"].includes(order.status)) {
      throw new NabaError(
        "PO_HAS_RECEIPTS",
        `Purchase order ${id} cannot be cancelled after receiving goods`,
        { status: 409 }
      );
    }
    const received = order.lines.reduce((total, line) => total + line.receivedQuantity, 0);
    if (received > 0) {
      throw new NabaError("PO_HAS_RECEIPTS", `Purchase order ${id} already has receipts`, {
        status: 409
      });
    }
    order.status = "cancelled";
    order.updatedAt = new Date().toISOString();
    if (order.requisitionId) {
      const requisition = this.tenant(order.tenantId).requisitions.get(order.requisitionId);
      if (requisition && requisition.status === "converted") {
        requisition.status = "approved";
        requisition.convertedPurchaseOrderId = undefined;
        requisition.updatedAt = order.updatedAt;
      }
    }
    this.emit(
      "procurement.purchase_order.cancelled",
      { purchaseOrderId: order.id, reason: optionalString(reason, "reason") ?? null },
      order.tenantId
    );
    this.persist();
    return clonePurchaseOrder(order);
  }

  closePurchaseOrder(id: string, tenantId?: string): PurchaseOrder {
    const order = this.requirePurchaseOrder(id, normalizeTenantId(tenantId));
    if (order.status === "closed") return clonePurchaseOrder(order);
    if (order.status !== "received") {
      throw new NabaError(
        "INVALID_PO_STATE",
        `Purchase order ${id} must be fully received before it can be closed`,
        { status: 409 }
      );
    }
    order.status = "closed";
    order.updatedAt = new Date().toISOString();
    this.persist();
    return clonePurchaseOrder(order);
  }

  /* Receiving -------------------------------------------------------------- */

  listReceipts(purchaseOrderId?: string, tenantId?: string): GoodsReceipt[] {
    return [...this.tenant(tenantId).receipts.values()]
      .filter((receipt) => purchaseOrderId === undefined || receipt.purchaseOrderId === purchaseOrderId)
      .map(cloneReceipt)
      .sort((a, b) => b.receivedAt.localeCompare(a.receivedAt));
  }

  receiveGoods(purchaseOrderId: string, input: ReceiveGoodsInput, tenantId?: string): GoodsReceipt {
    const tenant = normalizeTenantId(tenantId);
    const order = this.requirePurchaseOrder(purchaseOrderId, tenant);
    if (order.status !== "ordered" && order.status !== "partially_received") {
      throw new NabaError(
        "INVALID_PO_STATE",
        `Purchase order ${purchaseOrderId} is ${order.status}; mark it ordered before receiving`,
        { status: 409 }
      );
    }
    if (!Array.isArray(input?.lines) || input.lines.length === 0) {
      throw new NabaError("VALIDATION_ERROR", "At least one receipt line is required", {
        status: 400
      });
    }
    const receivedAt = parseIsoDate(input.receivedAt, "receivedAt") ?? new Date().toISOString();
    const receiptLines: GoodsReceiptLine[] = [];
    const pending: Array<{ line: PurchaseOrderLine; accepted: number; rejected: number }> = [];

    for (const raw of input.lines) {
      const description = requiredString(raw.description, "description");
      const quantity = positiveInteger(raw.quantity, "quantity");
      const rejected = raw.rejectedQuantity === undefined ? 0 : nonNegativeInteger(raw.rejectedQuantity, "rejectedQuantity");
      if (rejected > quantity) {
        throw new NabaError(
          "VALIDATION_ERROR",
          "rejectedQuantity cannot exceed the received quantity",
          { status: 400 }
        );
      }
      const accepted = quantity - rejected;
      const line = order.lines.find((candidate) => candidate.description === description);
      if (!line) {
        throw new NabaError(
          "PO_LINE_NOT_FOUND",
          `Purchase order ${purchaseOrderId} has no line "${description}"`,
          { status: 404 }
        );
      }
      const already = line.receivedQuantity + line.rejectedQuantity;
      if (already + quantity > line.quantity) {
        throw new NabaError(
          "OVER_RECEIPT",
          `Receipt for "${description}" exceeds the ordered quantity`,
          {
            status: 409,
            details: { ordered: line.quantity, already, requested: quantity }
          }
        );
      }
      pending.push({ line, accepted, rejected });
      receiptLines.push({ description, quantity, acceptedQuantity: accepted, rejectedQuantity: rejected });
    }

    for (const entry of pending) {
      entry.line.receivedQuantity += entry.accepted;
      entry.line.rejectedQuantity += entry.rejected;
    }
    const fullyReceived = order.lines.every(
      (line) => line.receivedQuantity + line.rejectedQuantity >= line.quantity
    );
    order.status = fullyReceived ? "received" : "partially_received";
    order.updatedAt = new Date().toISOString();

    const receipt: GoodsReceipt = {
      id: createId("grn"),
      tenantId: tenant,
      purchaseOrderId,
      lines: receiptLines,
      status: "completed",
      receivedAt,
      createdAt: new Date().toISOString()
    };
    this.tenant(tenant).receipts.set(receipt.id, receipt);
    this.emit(
      "procurement.goods_receipt.completed",
      {
        receiptId: receipt.id,
        purchaseOrderId,
        supplierId: order.supplierId,
        lines: receiptLines.length
      },
      tenant
    );
    this.persist();
    return cloneReceipt(receipt);
  }

  /* Invoices --------------------------------------------------------------- */

  listInvoices(filter: InvoiceFilter = {}, tenantId?: string): SupplierInvoice[] {
    if (filter.status !== undefined) assertEnum(filter.status, INVOICE_STATUSES, "status");
    return [...this.tenant(tenantId).invoices.values()]
      .filter(
        (invoice) =>
          (filter.status === undefined || invoice.status === filter.status) &&
          (filter.supplierId === undefined || invoice.supplierId === filter.supplierId) &&
          (filter.purchaseOrderId === undefined ||
            invoice.purchaseOrderId === filter.purchaseOrderId) &&
          matches(filter.q, invoice.invoiceNumber, invoice.purchaseOrderId)
      )
      .map(cloneInvoice)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  getInvoice(id: string, tenantId?: string): SupplierInvoice | undefined {
    const invoice = this.tenant(tenantId).invoices.get(id);
    return invoice ? cloneInvoice(invoice) : undefined;
  }

  createInvoice(input: CreateSupplierInvoiceInput, tenantId?: string): SupplierInvoice {
    const tenant = normalizeTenantId(tenantId);
    const supplierId = requiredString(input?.supplierId, "supplierId");
    const purchaseOrderId = requiredString(input.purchaseOrderId, "purchaseOrderId");
    const invoiceNumber = requiredString(input.invoiceNumber, "invoiceNumber");
    const order = this.requirePurchaseOrder(purchaseOrderId, tenant);
    if (order.supplierId !== supplierId) {
      throw new NabaError(
        "SUPPLIER_PO_MISMATCH",
        `Purchase order ${purchaseOrderId} belongs to supplier ${order.supplierId}`,
        { status: 409 }
      );
    }
    const existing = [...this.tenant(tenant).invoices.values()].find(
      (invoice) => invoice.supplierId === supplierId && invoice.invoiceNumber === invoiceNumber
    );
    if (existing) {
      throw new NabaError(
        "DUPLICATE_INVOICE",
        `Invoice ${invoiceNumber} already exists for supplier ${supplierId}`,
        { status: 409 }
      );
    }
    const amount = this.normalizeMoney(input.amount, input.currency);
    if (amount.amount <= 0) {
      throw new NabaError("VALIDATION_ERROR", "Invoice amount must be positive", {
        status: 400
      });
    }
    const now = new Date().toISOString();
    const invoice: SupplierInvoice = {
      id: createId("inv"),
      tenantId: tenant,
      supplierId,
      purchaseOrderId,
      invoiceNumber,
      amount,
      status: "pending_match",
      createdAt: now,
      updatedAt: now
    };
    this.tenant(tenant).invoices.set(invoice.id, invoice);
    this.persist();
    return cloneInvoice(invoice);
  }

  matchInvoice(id: string, tenantId?: string): SupplierInvoice {
    const tenant = normalizeTenantId(tenantId);
    const invoice = this.requireInvoice(id, tenant);
    if (invoice.status === "approved") return cloneInvoice(invoice);
    const order = this.requirePurchaseOrder(invoice.purchaseOrderId, tenant);
    const receivedValue = order.lines.reduce(
      (total, line) => total + line.receivedQuantity * line.unitPrice.amount,
      0
    );
    const otherInvoiced = [...this.tenant(tenant).invoices.values()]
      .filter(
        (other) =>
          other.id !== invoice.id &&
          other.purchaseOrderId === invoice.purchaseOrderId &&
          (other.status === "matched" || other.status === "approved")
      )
      .reduce((total, other) => total + other.amount.amount, 0);
    const invoicedTotal = otherInvoiced + invoice.amount.amount;
    const reasons: string[] = [];
    if (!["ordered", "partially_received", "received", "closed"].includes(order.status)) {
      reasons.push("PO_NOT_ORDERED");
    }
    if (receivedValue === 0) reasons.push("NO_RECEIPTS");
    if (invoice.amount.amount > order.total.amount) reasons.push("OVER_PO_TOTAL");
    if (invoice.amount.amount > receivedValue) reasons.push("OVER_RECEIVED_VALUE");
    if (invoicedTotal > order.total.amount) reasons.push("OVER_INVOICED");
    if (invoicedTotal > receivedValue) reasons.push("OVER_RECEIVED_INVOICED");

    invoice.match = {
      poTotal: order.total.amount,
      receivedValue,
      invoicedTotal,
      variance: receivedValue - invoicedTotal,
      reasons
    };
    invoice.status = reasons.length === 0 ? "matched" : "exception";
    invoice.updatedAt = new Date().toISOString();
    this.emit(
      invoice.status === "matched" ? "procurement.invoice.matched" : "procurement.invoice.exception",
      {
        invoiceId: invoice.id,
        purchaseOrderId: invoice.purchaseOrderId,
        status: invoice.status,
        amount: invoice.amount.amount,
        reasons
      },
      tenant
    );
    this.persist();
    return cloneInvoice(invoice);
  }

  approveInvoice(id: string, tenantId?: string): SupplierInvoice {
    const invoice = this.requireInvoice(id, normalizeTenantId(tenantId));
    if (invoice.status === "approved") return cloneInvoice(invoice);
    if (invoice.status !== "matched") {
      throw new NabaError(
        "INVOICE_NOT_MATCHED",
        `Invoice ${id} is ${invoice.status}; resolve matching exceptions first`,
        { status: 409 }
      );
    }
    invoice.status = "approved";
    invoice.updatedAt = new Date().toISOString();
    this.emit(
      "procurement.invoice.approved",
      { invoiceId: invoice.id, purchaseOrderId: invoice.purchaseOrderId, amount: invoice.amount.amount },
      invoice.tenantId
    );
    this.persist();
    return cloneInvoice(invoice);
  }

  /* Summary ---------------------------------------------------------------- */

  summary(tenantId?: string): ProcurementSummary {
    const state = this.tenant(tenantId);
    const openOrders = [...state.purchaseOrders.values()].filter((order) =>
      ["draft", "pending_approval", "approved", "ordered", "partially_received"].includes(
        order.status
      )
    );
    return {
      currency: this.currency,
      suppliers: [...state.suppliers.values()].filter((supplier) => supplier.status === "active").length,
      openRequisitions: [...state.requisitions.values()].filter((requisition) =>
        ["draft", "submitted", "approved"].includes(requisition.status)
      ).length,
      pendingApprovals: [...state.requisitions.values()].filter(
        (requisition) => requisition.status === "submitted"
      ).length +
        [...state.purchaseOrders.values()].filter((order) => order.status === "pending_approval")
          .length,
      openPurchaseOrders: openOrders.length,
      openPurchaseOrderValue: openOrders.reduce((total, order) => total + order.total.amount, 0),
      pendingInvoices: [...state.invoices.values()].filter((invoice) =>
        ["pending_match", "exception", "matched"].includes(invoice.status)
      ).length
    };
  }

  /* Persistence / events --------------------------------------------------- */

  setEventSink(sink: EventSink): void {
    this.eventSink = sink;
  }

  setPersistence(hook: PersistHook | undefined): void {
    this.persistHook = hook;
  }

  snapshot(): ProcurementSnapshot {
    const tenants: Record<string, ProcurementTenantState> = {};
    for (const [tenant, state] of this.tenants) {
      tenants[tenant] = {
        suppliers: [...state.suppliers.values()].map(cloneSupplier),
        requisitions: [...state.requisitions.values()].map(cloneRequisition),
        rfqs: [...state.rfqs.values()].map(cloneRfq),
        quotes: [...state.quotes.values()].map(cloneQuote),
        purchaseOrders: [...state.purchaseOrders.values()].map(clonePurchaseOrder),
        receipts: [...state.receipts.values()].map(cloneReceipt),
        invoices: [...state.invoices.values()].map(cloneInvoice)
      };
    }
    return { version: PROCUREMENT_SNAPSHOT_VERSION, tenants };
  }

  restore(snapshot: unknown): void {
    if (!isPlainObject(snapshot)) throw corruptSnapshot("expected an object");
    if (snapshot.version !== PROCUREMENT_SNAPSHOT_VERSION) {
      throw new NabaError(
        "STORE_VERSION_UNSUPPORTED",
        `Procurement snapshot version ${String(snapshot.version)} is not supported`,
        {
          status: 500,
          details: { found: snapshot.version, supported: PROCUREMENT_SNAPSHOT_VERSION }
        }
      );
    }
    if (!isPlainObject(snapshot.tenants)) throw corruptSnapshot("tenants must be an object");
    const next = new Map<string, TenantProcurement>();
    for (const [tenant, raw] of Object.entries(snapshot.tenants)) {
      if (!isValidTenantId(tenant)) throw corruptSnapshot(`invalid tenant key "${tenant}"`);
      if (!isPlainObject(raw)) throw corruptSnapshot(`invalid tenant "${tenant}"`);
      next.set(tenant, this.parseTenant(tenant, raw));
    }
    this.tenants.clear();
    for (const [tenant, state] of next) this.tenants.set(tenant, state);
  }

  /* Internals -------------------------------------------------------------- */

  private parseTenant(tenant: string, raw: Record<string, unknown>): TenantProcurement {
    const state = this.createTenant();
    for (const value of this.requireArray(raw.suppliers, "suppliers")) {
      const supplier = parseSupplier(value, tenant);
      if (state.suppliers.has(supplier.id)) throw corruptSnapshot(`duplicate supplier ${supplier.id}`);
      state.suppliers.set(supplier.id, supplier);
    }
    for (const value of this.requireArray(raw.requisitions, "requisitions")) {
      const requisition = parseRequisition(value, tenant);
      if (state.requisitions.has(requisition.id)) {
        throw corruptSnapshot(`duplicate requisition ${requisition.id}`);
      }
      state.requisitions.set(requisition.id, requisition);
    }
    for (const value of this.requireArray(raw.rfqs, "rfqs")) {
      const rfq = parseRfq(value, tenant);
      if (state.rfqs.has(rfq.id)) throw corruptSnapshot(`duplicate RFQ ${rfq.id}`);
      state.rfqs.set(rfq.id, rfq);
    }
    for (const value of this.requireArray(raw.quotes, "quotes")) {
      const quote = parseQuote(value, tenant);
      if (state.quotes.has(quote.id)) throw corruptSnapshot(`duplicate quote ${quote.id}`);
      state.quotes.set(quote.id, quote);
    }
    for (const value of this.requireArray(raw.purchaseOrders, "purchaseOrders")) {
      const order = parsePurchaseOrder(value, tenant);
      if (state.purchaseOrders.has(order.id)) {
        throw corruptSnapshot(`duplicate purchase order ${order.id}`);
      }
      state.purchaseOrders.set(order.id, order);
    }
    for (const value of this.requireArray(raw.receipts, "receipts")) {
      const receipt = parseReceipt(value, tenant);
      if (state.receipts.has(receipt.id)) throw corruptSnapshot(`duplicate receipt ${receipt.id}`);
      state.receipts.set(receipt.id, receipt);
    }
    for (const value of this.requireArray(raw.invoices, "invoices")) {
      const invoice = parseInvoice(value, tenant);
      if (state.invoices.has(invoice.id)) throw corruptSnapshot(`duplicate invoice ${invoice.id}`);
      state.invoices.set(invoice.id, invoice);
    }
    return state;
  }

  private requireArray(value: unknown, field: string): unknown[] {
    if (!Array.isArray(value)) throw corruptSnapshot(`${field} must be an array`);
    return value;
  }

  private tenant(tenantId?: string): TenantProcurement {
    const id = normalizeTenantId(tenantId);
    let state = this.tenants.get(id);
    if (!state) {
      state = this.createTenant();
      this.tenants.set(id, state);
    }
    return state;
  }

  private createTenant(): TenantProcurement {
    return {
      suppliers: new Map(),
      requisitions: new Map(),
      rfqs: new Map(),
      quotes: new Map(),
      purchaseOrders: new Map(),
      receipts: new Map(),
      invoices: new Map()
    };
  }

  private requireSupplier(id: string, tenant: string): Supplier {
    const supplier = this.tenant(tenant).suppliers.get(id);
    if (!supplier) {
      throw new NabaError("SUPPLIER_NOT_FOUND", `Supplier ${id} not found`, { status: 404 });
    }
    return supplier;
  }

  private requireRequisition(id: string, tenant: string): Requisition {
    const requisition = this.tenant(tenant).requisitions.get(id);
    if (!requisition) {
      throw new NabaError("REQUISITION_NOT_FOUND", `Requisition ${id} not found`, {
        status: 404
      });
    }
    return requisition;
  }

  private requireRfq(id: string, tenant: string): Rfq {
    const rfq = this.tenant(tenant).rfqs.get(id);
    if (!rfq) throw new NabaError("RFQ_NOT_FOUND", `RFQ ${id} not found`, { status: 404 });
    return rfq;
  }

  private requireQuote(id: string, tenant: string): Quote {
    const quote = this.tenant(tenant).quotes.get(id);
    if (!quote) throw new NabaError("QUOTE_NOT_FOUND", `Quote ${id} not found`, { status: 404 });
    return quote;
  }

  private requirePurchaseOrder(id: string, tenant: string): PurchaseOrder {
    const order = this.tenant(tenant).purchaseOrders.get(id);
    if (!order) {
      throw new NabaError("PURCHASE_ORDER_NOT_FOUND", `Purchase order ${id} not found`, {
        status: 404
      });
    }
    return order;
  }

  private requireInvoice(id: string, tenant: string): SupplierInvoice {
    const invoice = this.tenant(tenant).invoices.get(id);
    if (!invoice) {
      throw new NabaError("INVOICE_NOT_FOUND", `Invoice ${id} not found`, { status: 404 });
    }
    return invoice;
  }

  private assertUniqueSupplierCode(
    code: string | undefined,
    exceptId: string | undefined,
    tenant: string
  ): void {
    if (!code) return;
    for (const supplier of this.tenant(tenant).suppliers.values()) {
      if (supplier.id !== exceptId && supplier.code === code) {
        throw new NabaError("DUPLICATE_SUPPLIER_CODE", `Supplier code ${code} already exists`, {
          status: 409
        });
      }
    }
  }

  private assertNoOpenPurchaseOrders(supplierId: string, tenant: string): void {
    const open = [...this.tenant(tenant).purchaseOrders.values()].find(
      (order) =>
        order.supplierId === supplierId &&
        ["draft", "pending_approval", "approved", "ordered", "partially_received"].includes(
          order.status
        )
    );
    if (open) {
      throw new NabaError(
        "SUPPLIER_HAS_OPEN_ORDERS",
        `Supplier ${supplierId} still has open purchase order ${open.id}`,
        { status: 409, details: { purchaseOrderId: open.id } }
      );
    }
  }

  private normalizeSupplierIds(value: unknown, tenant: string): string[] {
    if (!Array.isArray(value) || value.length === 0) {
      throw new NabaError("VALIDATION_ERROR", "At least one supplier is required", {
        status: 400
      });
    }
    const ids: string[] = [];
    for (const raw of value) {
      const id = requiredString(raw, "supplierId");
      if (!ids.includes(id)) ids.push(id);
    }
    for (const id of ids) this.requireSupplier(id, tenant);
    return ids;
  }

  private buildLines(value: unknown): RequisitionLine[] {
    if (!Array.isArray(value) || value.length === 0) {
      throw new NabaError("VALIDATION_ERROR", "At least one line is required", { status: 400 });
    }
    return value.map((raw, index) => {
      if (!isPlainObject(raw)) {
        throw new NabaError("VALIDATION_ERROR", `lines[${index}] must be an object`, {
          status: 400
        });
      }
      const unitPrice = this.normalizeMoney(raw.unitPrice, undefined, `lines[${index}].unitPrice`);
      const quantity = positiveInteger(raw.quantity, `lines[${index}].quantity`);
      return {
        description: requiredString(raw.description, `lines[${index}].description`),
        quantity,
        unitPrice,
        lineTotal: multiplyMoney(unitPrice, quantity)
      };
    });
  }

  private buildRfqLines(value: unknown): RfqLine[] {
    if (!Array.isArray(value) || value.length === 0) {
      throw new NabaError("VALIDATION_ERROR", "At least one RFQ line is required", {
        status: 400
      });
    }
    return value.map((raw, index) => {
      if (!isPlainObject(raw)) {
        throw new NabaError("VALIDATION_ERROR", `lines[${index}] must be an object`, {
          status: 400
        });
      }
      return {
        description: requiredString(raw.description, `lines[${index}].description`),
        quantity: positiveInteger(raw.quantity, `lines[${index}].quantity`)
      };
    });
  }

  private buildQuoteLines(value: unknown, rfqLines: RfqLine[]): QuoteLine[] {
    if (!Array.isArray(value) || value.length === 0) {
      throw new NabaError("VALIDATION_ERROR", "At least one quote line is required", {
        status: 400
      });
    }
    if (value.length !== rfqLines.length) {
      throw new NabaError(
        "QUOTE_LINE_COUNT_MISMATCH",
        `Quote must contain ${rfqLines.length} line(s)`,
        { status: 422 }
      );
    }
    const lines = value.map((raw, index) => {
      if (!isPlainObject(raw)) {
        throw new NabaError("VALIDATION_ERROR", `lines[${index}] must be an object`, {
          status: 400
        });
      }
      const rfqLine = rfqLines[index];
      if (!rfqLine) throw new NabaError("VALIDATION_ERROR", "RFQ line is missing", { status: 400 });
      const description = requiredString(raw.description, `lines[${index}].description`);
      const quantity = positiveInteger(raw.quantity, `lines[${index}].quantity`);
      if (description !== rfqLine.description || quantity !== rfqLine.quantity) {
        throw new NabaError(
          "QUOTE_LINE_MISMATCH",
          `Quote line ${index + 1} must match the RFQ line`,
          { status: 422 }
        );
      }
      const unitPrice = this.normalizeMoney(
        raw.unitPrice,
        undefined,
        `lines[${index}].unitPrice`
      );
      return {
        description,
        quantity,
        unitPrice,
        lineTotal: multiplyMoney(unitPrice, quantity)
      };
    });
    return lines;
  }

  private buildPurchaseOrderLines(value: unknown): PurchaseOrderLine[] {
    if (!Array.isArray(value) || value.length === 0) {
      throw new NabaError("VALIDATION_ERROR", "At least one line is required", { status: 400 });
    }
    return value.map((raw, index) => {
      if (!isPlainObject(raw)) {
        throw new NabaError("VALIDATION_ERROR", `lines[${index}] must be an object`, {
          status: 400
        });
      }
      const unitPrice = this.normalizeMoney(raw.unitPrice, undefined, `lines[${index}].unitPrice`);
      const quantity = positiveInteger(raw.quantity, `lines[${index}].quantity`);
      return {
        description: requiredString(raw.description, `lines[${index}].description`),
        quantity,
        unitPrice,
        receivedQuantity: 0,
        rejectedQuantity: 0
      };
    });
  }

  private normalizeMoney(amount: unknown, currency: string | undefined, field = "amount"): Money {
    if (typeof amount !== "number" || !Number.isInteger(amount) || amount < 0) {
      throw new NabaError("VALIDATION_ERROR", `${field} must be a non-negative integer`, {
        status: 400,
        details: { field }
      });
    }
    const code = normalizeCurrency(currency ?? this.currency);
    if (code !== this.currency) {
      throw new NabaError(
        "CURRENCY_MISMATCH",
        `Procurement is configured for ${this.currency}, received ${code}`,
        { status: 422, details: { configured: this.currency, received: code } }
      );
    }
    return { amount, currency: code };
  }

  private emit(type: string, data: Record<string, unknown>, tenantId: string): void {
    this.eventSink?.(type, data, normalizeTenantId(tenantId));
  }

  private persist(): void {
    this.persistHook?.(this.snapshot());
  }
}

/* -------------------------------------------------------------------------- */
/* Snapshot parsing                                                           */
/* -------------------------------------------------------------------------- */

function snapshotString(value: unknown, field: string): string {
  if (typeof value !== "string" || !value) throw corruptSnapshot(`${field} must be a string`);
  return value;
}

function snapshotOptionalString(value: unknown, field: string): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "string") throw corruptSnapshot(`${field} must be a string`);
  return value;
}

function snapshotMoney(value: unknown, field: string): Money {
  if (!isPlainObject(value)) throw corruptSnapshot(`${field} must be money`);
  return {
    amount: snapshotInteger(value.amount, `${field}.amount`),
    currency: snapshotString(value.currency, `${field}.currency`)
  };
}

function snapshotInteger(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0) {
    throw corruptSnapshot(`${field} must be a non-negative integer`);
  }
  return value;
}

function parseSupplier(value: unknown, tenant: string): Supplier {
  if (!isPlainObject(value)) throw corruptSnapshot("invalid supplier");
  const status = value.status;
  if (typeof status !== "string" || !SUPPLIER_STATUSES.includes(status as SupplierStatus)) {
    throw corruptSnapshot("invalid supplier status");
  }
  return {
    id: snapshotString(value.id, "supplier.id"),
    tenantId: tenant,
    name: snapshotString(value.name, "supplier.name"),
    code: snapshotOptionalString(value.code, "supplier.code"),
    email: snapshotOptionalString(value.email, "supplier.email"),
    phone: snapshotOptionalString(value.phone, "supplier.phone"),
    status: status as SupplierStatus,
    leadTimeDays: snapshotInteger(value.leadTimeDays, "supplier.leadTimeDays"),
    paymentTerms: snapshotOptionalString(value.paymentTerms, "supplier.paymentTerms"),
    createdAt: snapshotString(value.createdAt, "supplier.createdAt"),
    updatedAt: snapshotString(value.updatedAt, "supplier.updatedAt")
  };
}

function parseRequisition(value: unknown, tenant: string): Requisition {
  if (!isPlainObject(value)) throw corruptSnapshot("invalid requisition");
  const status = value.status;
  if (
    typeof status !== "string" ||
    !REQUISITION_STATUSES.includes(status as RequisitionStatus)
  ) {
    throw corruptSnapshot("invalid requisition status");
  }
  if (!Array.isArray(value.lines)) throw corruptSnapshot("invalid requisition lines");
  return {
    id: snapshotString(value.id, "requisition.id"),
    tenantId: tenant,
    title: snapshotString(value.title, "requisition.title"),
    requesterId: snapshotOptionalString(value.requesterId, "requisition.requesterId"),
    department: snapshotOptionalString(value.department, "requisition.department"),
    status: status as RequisitionStatus,
    lines: value.lines.map((line) => {
      if (!isPlainObject(line)) throw corruptSnapshot("invalid requisition line");
      return {
        description: snapshotString(line.description, "requisition.line.description"),
        quantity: snapshotInteger(line.quantity, "requisition.line.quantity"),
        unitPrice: snapshotMoney(line.unitPrice, "requisition.line.unitPrice"),
        lineTotal: snapshotMoney(line.lineTotal, "requisition.line.lineTotal")
      };
    }),
    total: snapshotMoney(value.total, "requisition.total"),
    neededBy: snapshotOptionalString(value.neededBy, "requisition.neededBy"),
    justification: snapshotOptionalString(value.justification, "requisition.justification"),
    approvedBy: snapshotOptionalString(value.approvedBy, "requisition.approvedBy"),
    approvedAt: snapshotOptionalString(value.approvedAt, "requisition.approvedAt"),
    rejectedReason: snapshotOptionalString(value.rejectedReason, "requisition.rejectedReason"),
    convertedPurchaseOrderId: snapshotOptionalString(
      value.convertedPurchaseOrderId,
      "requisition.convertedPurchaseOrderId"
    ),
    createdAt: snapshotString(value.createdAt, "requisition.createdAt"),
    updatedAt: snapshotString(value.updatedAt, "requisition.updatedAt")
  };
}

function parseRfq(value: unknown, tenant: string): Rfq {
  if (!isPlainObject(value)) throw corruptSnapshot("invalid RFQ");
  const status = value.status;
  if (typeof status !== "string" || !RFQ_STATUSES.includes(status as RfqStatus)) {
    throw corruptSnapshot("invalid RFQ status");
  }
  if (!Array.isArray(value.supplierIds)) throw corruptSnapshot("invalid RFQ suppliers");
  if (!Array.isArray(value.lines)) throw corruptSnapshot("invalid RFQ lines");
  return {
    id: snapshotString(value.id, "rfq.id"),
    tenantId: tenant,
    title: snapshotString(value.title, "rfq.title"),
    requisitionId: snapshotOptionalString(value.requisitionId, "rfq.requisitionId"),
    status: status as RfqStatus,
    supplierIds: value.supplierIds.map((id) => snapshotString(id, "rfq.supplierId")),
    lines: value.lines.map((line) => {
      if (!isPlainObject(line)) throw corruptSnapshot("invalid RFQ line");
      return {
        description: snapshotString(line.description, "rfq.line.description"),
        quantity: snapshotInteger(line.quantity, "rfq.line.quantity")
      };
    }),
    dueAt: snapshotOptionalString(value.dueAt, "rfq.dueAt"),
    awardedQuoteId: snapshotOptionalString(value.awardedQuoteId, "rfq.awardedQuoteId"),
    createdAt: snapshotString(value.createdAt, "rfq.createdAt"),
    updatedAt: snapshotString(value.updatedAt, "rfq.updatedAt")
  };
}

function parseQuote(value: unknown, tenant: string): Quote {
  if (!isPlainObject(value)) throw corruptSnapshot("invalid quote");
  const status = value.status;
  if (typeof status !== "string" || !["received", "selected", "rejected"].includes(status)) {
    throw corruptSnapshot("invalid quote status");
  }
  if (!Array.isArray(value.lines)) throw corruptSnapshot("invalid quote lines");
  return {
    id: snapshotString(value.id, "quote.id"),
    tenantId: tenant,
    rfqId: snapshotString(value.rfqId, "quote.rfqId"),
    supplierId: snapshotString(value.supplierId, "quote.supplierId"),
    status: status as QuoteStatus,
    lines: value.lines.map((line) => {
      if (!isPlainObject(line)) throw corruptSnapshot("invalid quote line");
      return {
        description: snapshotString(line.description, "quote.line.description"),
        quantity: snapshotInteger(line.quantity, "quote.line.quantity"),
        unitPrice: snapshotMoney(line.unitPrice, "quote.line.unitPrice"),
        lineTotal: snapshotMoney(line.lineTotal, "quote.line.lineTotal")
      };
    }),
    total: snapshotMoney(value.total, "quote.total"),
    leadTimeDays:
      value.leadTimeDays === undefined
        ? undefined
        : snapshotInteger(value.leadTimeDays, "quote.leadTimeDays"),
    validUntil: snapshotOptionalString(value.validUntil, "quote.validUntil"),
    createdAt: snapshotString(value.createdAt, "quote.createdAt"),
    updatedAt: snapshotString(value.updatedAt, "quote.updatedAt")
  };
}

function parsePurchaseOrder(value: unknown, tenant: string): PurchaseOrder {
  if (!isPlainObject(value)) throw corruptSnapshot("invalid purchase order");
  const status = value.status;
  if (typeof status !== "string" || !PO_STATUSES.includes(status as PurchaseOrderStatus)) {
    throw corruptSnapshot("invalid purchase order status");
  }
  if (!Array.isArray(value.lines)) throw corruptSnapshot("invalid purchase order lines");
  return {
    id: snapshotString(value.id, "purchaseOrder.id"),
    tenantId: tenant,
    supplierId: snapshotString(value.supplierId, "purchaseOrder.supplierId"),
    requisitionId: snapshotOptionalString(value.requisitionId, "purchaseOrder.requisitionId"),
    rfqId: snapshotOptionalString(value.rfqId, "purchaseOrder.rfqId"),
    quoteId: snapshotOptionalString(value.quoteId, "purchaseOrder.quoteId"),
    status: status as PurchaseOrderStatus,
    lines: value.lines.map((line) => {
      if (!isPlainObject(line)) throw corruptSnapshot("invalid purchase order line");
      return {
        description: snapshotString(line.description, "purchaseOrder.line.description"),
        quantity: snapshotInteger(line.quantity, "purchaseOrder.line.quantity"),
        unitPrice: snapshotMoney(line.unitPrice, "purchaseOrder.line.unitPrice"),
        receivedQuantity: snapshotInteger(
          line.receivedQuantity,
          "purchaseOrder.line.receivedQuantity"
        ),
        rejectedQuantity: snapshotInteger(
          line.rejectedQuantity,
          "purchaseOrder.line.rejectedQuantity"
        )
      };
    }),
    total: snapshotMoney(value.total, "purchaseOrder.total"),
    expectedDeliveryDate: snapshotOptionalString(
      value.expectedDeliveryDate,
      "purchaseOrder.expectedDeliveryDate"
    ),
    approvedBy: snapshotOptionalString(value.approvedBy, "purchaseOrder.approvedBy"),
    orderedAt: snapshotOptionalString(value.orderedAt, "purchaseOrder.orderedAt"),
    createdAt: snapshotString(value.createdAt, "purchaseOrder.createdAt"),
    updatedAt: snapshotString(value.updatedAt, "purchaseOrder.updatedAt")
  };
}

function parseReceipt(value: unknown, tenant: string): GoodsReceipt {
  if (!isPlainObject(value)) throw corruptSnapshot("invalid goods receipt");
  if (value.status !== "completed") throw corruptSnapshot("invalid goods receipt status");
  if (!Array.isArray(value.lines)) throw corruptSnapshot("invalid goods receipt lines");
  return {
    id: snapshotString(value.id, "goodsReceipt.id"),
    tenantId: tenant,
    purchaseOrderId: snapshotString(value.purchaseOrderId, "goodsReceipt.purchaseOrderId"),
    lines: value.lines.map((line) => {
      if (!isPlainObject(line)) throw corruptSnapshot("invalid goods receipt line");
      return {
        description: snapshotString(line.description, "goodsReceipt.line.description"),
        quantity: snapshotInteger(line.quantity, "goodsReceipt.line.quantity"),
        acceptedQuantity: snapshotInteger(
          line.acceptedQuantity,
          "goodsReceipt.line.acceptedQuantity"
        ),
        rejectedQuantity: snapshotInteger(
          line.rejectedQuantity,
          "goodsReceipt.line.rejectedQuantity"
        )
      };
    }),
    status: "completed",
    receivedAt: snapshotString(value.receivedAt, "goodsReceipt.receivedAt"),
    createdAt: snapshotString(value.createdAt, "goodsReceipt.createdAt")
  };
}

function parseInvoice(value: unknown, tenant: string): SupplierInvoice {
  if (!isPlainObject(value)) throw corruptSnapshot("invalid invoice");
  const status = value.status;
  if (typeof status !== "string" || !INVOICE_STATUSES.includes(status as InvoiceStatus)) {
    throw corruptSnapshot("invalid invoice status");
  }
  let match: InvoiceMatch | undefined;
  if (value.match !== undefined) {
    if (!isPlainObject(value.match) || !Array.isArray(value.match.reasons)) {
      throw corruptSnapshot("invalid invoice match");
    }
    match = {
      poTotal: snapshotInteger(value.match.poTotal, "invoice.match.poTotal"),
      receivedValue: snapshotInteger(value.match.receivedValue, "invoice.match.receivedValue"),
      invoicedTotal: snapshotInteger(
        value.match.invoicedTotal ?? value.match.receivedValue,
        "invoice.match.invoicedTotal"
      ),
      variance:
        typeof value.match.variance === "number" && Number.isInteger(value.match.variance)
          ? value.match.variance
          : 0,
      reasons: value.match.reasons.map((reason) => snapshotString(reason, "invoice.match.reason"))
    };
  }
  return {
    id: snapshotString(value.id, "invoice.id"),
    tenantId: tenant,
    supplierId: snapshotString(value.supplierId, "invoice.supplierId"),
    purchaseOrderId: snapshotString(value.purchaseOrderId, "invoice.purchaseOrderId"),
    invoiceNumber: snapshotString(value.invoiceNumber, "invoice.invoiceNumber"),
    amount: snapshotMoney(value.amount, "invoice.amount"),
    status: status as InvoiceStatus,
    match,
    createdAt: snapshotString(value.createdAt, "invoice.createdAt"),
    updatedAt: snapshotString(value.updatedAt, "invoice.updatedAt")
  };
}

function normalizeCurrency(value: string | undefined): string {
  const code = String(value ?? "").trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(code)) {
    throw new NabaError("PROCUREMENT_CONFIG_INVALID", "currency must be a three-letter ISO code");
  }
  return code;
}

/* -------------------------------------------------------------------------- */
/* Module factory                                                             */
/* -------------------------------------------------------------------------- */

export interface ProcurementModuleOptions {
  currency?: string;
  store?: StateStore;
}

export function createProcurementModule(
  options: ProcurementModuleOptions = {}
): NabaModule & { service: ProcurementService } {
  const service = new ProcurementServiceImpl(options);
  const store = options.store;

  return {
    name: "procurement",
    version: "0.1.0",
    service,
    async register(context) {
      if (store) {
        await store.init();
        const snapshot = await store.load<unknown>(PROCUREMENT_STATE_KEY);
        if (snapshot !== undefined) service.restore(snapshot);
        service.setPersistence((next) => {
          void store.save(PROCUREMENT_STATE_KEY, next).catch((error: unknown) => {
            context.logger.error("procurement persistence failed", {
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
          source: "procurement",
          correlationId: String(
            data.purchaseOrderId ??
              data.requisitionId ??
              data.rfqId ??
              data.quoteId ??
              data.invoiceId ??
              data.supplierId ??
              "procurement"
          ),
          data
        });
      });
      context.services.set("procurement", service);

      const tenantOf = (tenantId?: string): string => tenantId ?? DEFAULT_TENANT;

      context.addRoute({
        method: "GET",
        path: "/api/procurement/suppliers",
        handler: (ctx) =>
          json({
            suppliers: service.listSuppliers(
              {
                q: ctx.query.get("q") ?? undefined,
                status: (ctx.query.get("status") as SupplierStatus | null) ?? undefined
              },
              tenantOf(ctx.tenantId)
            )
          })
      });
      context.addRoute({
        method: "POST",
        path: "/api/procurement/suppliers",
        handler: async (ctx) =>
          json(
            {
              supplier: service.createSupplier(
                await body<CreateSupplierInput>(ctx),
                tenantOf(ctx.tenantId)
              )
            },
            { status: 201 }
          )
      });
      context.addRoute({
        method: "GET",
        path: "/api/procurement/suppliers/:id",
        handler: (ctx) => {
          const supplier = service.getSupplier(ctx.params.id ?? "", tenantOf(ctx.tenantId));
          if (!supplier) {
            throw new NabaError("SUPPLIER_NOT_FOUND", "Supplier not found", { status: 404 });
          }
          return json({ supplier });
        }
      });
      context.addRoute({
        method: "PATCH",
        path: "/api/procurement/suppliers/:id",
        handler: async (ctx) =>
          json({
            supplier: service.updateSupplier(
              ctx.params.id ?? "",
              await body<UpdateSupplierInput>(ctx),
              tenantOf(ctx.tenantId)
            )
          })
      });
      context.addRoute({
        method: "POST",
        path: "/api/procurement/suppliers/:id/archive",
        handler: (ctx) =>
          json({
            supplier: service.archiveSupplier(ctx.params.id ?? "", tenantOf(ctx.tenantId))
          })
      });
      context.addRoute({
        method: "GET",
        path: "/api/procurement/suppliers/:id/scorecard",
        handler: (ctx) =>
          json({
            scorecard: service.supplierScorecard(
              ctx.params.id ?? "",
              tenantOf(ctx.tenantId)
            )
          })
      });

      context.addRoute({
        method: "GET",
        path: "/api/procurement/requisitions",
        handler: (ctx) =>
          json({
            requisitions: service.listRequisitions(
              {
                q: ctx.query.get("q") ?? undefined,
                status: (ctx.query.get("status") as RequisitionStatus | null) ?? undefined,
                department: ctx.query.get("department") ?? undefined
              },
              tenantOf(ctx.tenantId)
            )
          })
      });
      context.addRoute({
        method: "POST",
        path: "/api/procurement/requisitions",
        handler: async (ctx) =>
          json(
            {
              requisition: service.createRequisition(
                await body<CreateRequisitionInput>(ctx),
                tenantOf(ctx.tenantId)
              )
            },
            { status: 201 }
          )
      });
      context.addRoute({
        method: "GET",
        path: "/api/procurement/requisitions/:id",
        handler: (ctx) => {
          const requisition = service.getRequisition(
            ctx.params.id ?? "",
            tenantOf(ctx.tenantId)
          );
          if (!requisition) {
            throw new NabaError("REQUISITION_NOT_FOUND", "Requisition not found", {
              status: 404
            });
          }
          return json({ requisition });
        }
      });
      context.addRoute({
        method: "PATCH",
        path: "/api/procurement/requisitions/:id",
        handler: async (ctx) =>
          json({
            requisition: service.updateRequisition(
              ctx.params.id ?? "",
              await body<UpdateRequisitionInput>(ctx),
              tenantOf(ctx.tenantId)
            )
          })
      });
      context.addRoute({
        method: "POST",
        path: "/api/procurement/requisitions/:id/submit",
        handler: (ctx) =>
          json({
            requisition: service.submitRequisition(
              ctx.params.id ?? "",
              tenantOf(ctx.tenantId)
            )
          })
      });
      context.addRoute({
        method: "POST",
        path: "/api/procurement/requisitions/:id/approve",
        handler: async (ctx) => {
          const input = await body<{ approverId: string }>(ctx);
          return json({
            requisition: service.approveRequisition(
              ctx.params.id ?? "",
              input.approverId,
              tenantOf(ctx.tenantId)
            )
          });
        }
      });
      context.addRoute({
        method: "POST",
        path: "/api/procurement/requisitions/:id/reject",
        handler: async (ctx) => {
          const input = await body<{ reason: string }>(ctx);
          return json({
            requisition: service.rejectRequisition(
              ctx.params.id ?? "",
              input.reason,
              tenantOf(ctx.tenantId)
            )
          });
        }
      });
      context.addRoute({
        method: "POST",
        path: "/api/procurement/requisitions/:id/cancel",
        handler: async (ctx) => {
          const input = await optionalBody<{ reason?: string }>(ctx);
          return json({
            requisition: service.cancelRequisition(
              ctx.params.id ?? "",
              input?.reason,
              tenantOf(ctx.tenantId)
            )
          });
        }
      });

      context.addRoute({
        method: "GET",
        path: "/api/procurement/rfqs",
        handler: (ctx) =>
          json({
            rfqs: service.listRfqs(
              {
                q: ctx.query.get("q") ?? undefined,
                status: (ctx.query.get("status") as RfqStatus | null) ?? undefined,
                requisitionId: ctx.query.get("requisitionId") ?? undefined
              },
              tenantOf(ctx.tenantId)
            )
          })
      });
      context.addRoute({
        method: "POST",
        path: "/api/procurement/rfqs",
        handler: async (ctx) =>
          json(
            {
              rfq: service.createRfq(
                await body<CreateRfqInput>(ctx),
                tenantOf(ctx.tenantId)
              )
            },
            { status: 201 }
          )
      });
      context.addRoute({
        method: "GET",
        path: "/api/procurement/rfqs/:id",
        handler: (ctx) => {
          const rfq = service.getRfq(ctx.params.id ?? "", tenantOf(ctx.tenantId));
          if (!rfq) throw new NabaError("RFQ_NOT_FOUND", "RFQ not found", { status: 404 });
          return json({ rfq });
        }
      });
      context.addRoute({
        method: "POST",
        path: "/api/procurement/rfqs/:id/issue",
        handler: (ctx) =>
          json({ rfq: service.issueRfq(ctx.params.id ?? "", tenantOf(ctx.tenantId)) })
      });
      context.addRoute({
        method: "POST",
        path: "/api/procurement/rfqs/:id/close",
        handler: (ctx) =>
          json({ rfq: service.closeRfq(ctx.params.id ?? "", tenantOf(ctx.tenantId)) })
      });
      context.addRoute({
        method: "POST",
        path: "/api/procurement/rfqs/:id/award",
        handler: async (ctx) => {
          const input = await body<{ quoteId: string }>(ctx);
          return json({
            rfq: service.awardRfq(
              ctx.params.id ?? "",
              input.quoteId,
              tenantOf(ctx.tenantId)
            )
          });
        }
      });
      context.addRoute({
        method: "POST",
        path: "/api/procurement/rfqs/:id/cancel",
        handler: async (ctx) => {
          const input = await optionalBody<{ reason?: string }>(ctx);
          return json({
            rfq: service.cancelRfq(
              ctx.params.id ?? "",
              input?.reason,
              tenantOf(ctx.tenantId)
            )
          });
        }
      });
      context.addRoute({
        method: "POST",
        path: "/api/procurement/rfqs/:id/quotes",
        handler: async (ctx) =>
          json(
            {
              quote: service.receiveQuote(
                ctx.params.id ?? "",
                await body<CreateQuoteInput>(ctx),
                tenantOf(ctx.tenantId)
              )
            },
            { status: 201 }
          )
      });
      context.addRoute({
        method: "GET",
        path: "/api/procurement/quotes",
        handler: (ctx) =>
          json({
            quotes: service.listQuotes(
              ctx.query.get("rfqId") ?? undefined,
              tenantOf(ctx.tenantId)
            )
          })
      });
      context.addRoute({
        method: "GET",
        path: "/api/procurement/quotes/:id",
        handler: (ctx) => {
          const quote = service.getQuote(ctx.params.id ?? "", tenantOf(ctx.tenantId));
          if (!quote) throw new NabaError("QUOTE_NOT_FOUND", "Quote not found", { status: 404 });
          return json({ quote });
        }
      });

      context.addRoute({
        method: "GET",
        path: "/api/procurement/purchase-orders",
        handler: (ctx) =>
          json({
            purchaseOrders: service.listPurchaseOrders(
              {
                q: ctx.query.get("q") ?? undefined,
                status: (ctx.query.get("status") as PurchaseOrderStatus | null) ?? undefined,
                supplierId: ctx.query.get("supplierId") ?? undefined
              },
              tenantOf(ctx.tenantId)
            )
          })
      });
      context.addRoute({
        method: "POST",
        path: "/api/procurement/purchase-orders",
        handler: async (ctx) =>
          json(
            {
              purchaseOrder: service.createPurchaseOrder(
                await body<CreatePurchaseOrderInput>(ctx),
                tenantOf(ctx.tenantId)
              )
            },
            { status: 201 }
          )
      });
      context.addRoute({
        method: "GET",
        path: "/api/procurement/purchase-orders/:id",
        handler: (ctx) => {
          const order = service.getPurchaseOrder(ctx.params.id ?? "", tenantOf(ctx.tenantId));
          if (!order) {
            throw new NabaError("PURCHASE_ORDER_NOT_FOUND", "Purchase order not found", {
              status: 404
            });
          }
          return json({ purchaseOrder: order });
        }
      });
      context.addRoute({
        method: "POST",
        path: "/api/procurement/purchase-orders/:id/submit",
        handler: (ctx) =>
          json({
            purchaseOrder: service.submitPurchaseOrder(
              ctx.params.id ?? "",
              tenantOf(ctx.tenantId)
            )
          })
      });
      context.addRoute({
        method: "POST",
        path: "/api/procurement/purchase-orders/:id/approve",
        handler: async (ctx) => {
          const input = await body<{ approverId: string }>(ctx);
          return json({
            purchaseOrder: service.approvePurchaseOrder(
              ctx.params.id ?? "",
              input.approverId,
              tenantOf(ctx.tenantId)
            )
          });
        }
      });
      context.addRoute({
        method: "POST",
        path: "/api/procurement/purchase-orders/:id/order",
        handler: (ctx) =>
          json({
            purchaseOrder: service.markPurchaseOrderOrdered(
              ctx.params.id ?? "",
              tenantOf(ctx.tenantId)
            )
          })
      });
      context.addRoute({
        method: "POST",
        path: "/api/procurement/purchase-orders/:id/cancel",
        handler: async (ctx) => {
          const input = await optionalBody<{ reason?: string }>(ctx);
          return json({
            purchaseOrder: service.cancelPurchaseOrder(
              ctx.params.id ?? "",
              input?.reason,
              tenantOf(ctx.tenantId)
            )
          });
        }
      });
      context.addRoute({
        method: "POST",
        path: "/api/procurement/purchase-orders/:id/close",
        handler: (ctx) =>
          json({
            purchaseOrder: service.closePurchaseOrder(
              ctx.params.id ?? "",
              tenantOf(ctx.tenantId)
            )
          })
      });
      context.addRoute({
        method: "POST",
        path: "/api/procurement/purchase-orders/:id/receipts",
        handler: async (ctx) =>
          json(
            {
              receipt: service.receiveGoods(
                ctx.params.id ?? "",
                await body<ReceiveGoodsInput>(ctx),
                tenantOf(ctx.tenantId)
              )
            },
            { status: 201 }
          )
      });
      context.addRoute({
        method: "GET",
        path: "/api/procurement/receipts",
        handler: (ctx) =>
          json({
            receipts: service.listReceipts(
              ctx.query.get("purchaseOrderId") ?? undefined,
              tenantOf(ctx.tenantId)
            )
          })
      });

      context.addRoute({
        method: "GET",
        path: "/api/procurement/invoices",
        handler: (ctx) =>
          json({
            invoices: service.listInvoices(
              {
                q: ctx.query.get("q") ?? undefined,
                status: (ctx.query.get("status") as InvoiceStatus | null) ?? undefined,
                supplierId: ctx.query.get("supplierId") ?? undefined,
                purchaseOrderId: ctx.query.get("purchaseOrderId") ?? undefined
              },
              tenantOf(ctx.tenantId)
            )
          })
      });
      context.addRoute({
        method: "POST",
        path: "/api/procurement/invoices",
        handler: async (ctx) =>
          json(
            {
              invoice: service.createInvoice(
                await body<CreateSupplierInvoiceInput>(ctx),
                tenantOf(ctx.tenantId)
              )
            },
            { status: 201 }
          )
      });
      context.addRoute({
        method: "GET",
        path: "/api/procurement/invoices/:id",
        handler: (ctx) => {
          const invoice = service.getInvoice(ctx.params.id ?? "", tenantOf(ctx.tenantId));
          if (!invoice) {
            throw new NabaError("INVOICE_NOT_FOUND", "Invoice not found", { status: 404 });
          }
          return json({ invoice });
        }
      });
      context.addRoute({
        method: "POST",
        path: "/api/procurement/invoices/:id/match",
        handler: (ctx) =>
          json({
            invoice: service.matchInvoice(ctx.params.id ?? "", tenantOf(ctx.tenantId))
          })
      });
      context.addRoute({
        method: "POST",
        path: "/api/procurement/invoices/:id/approve",
        handler: (ctx) =>
          json({
            invoice: service.approveInvoice(ctx.params.id ?? "", tenantOf(ctx.tenantId))
          })
      });
      context.addRoute({
        method: "GET",
        path: "/api/procurement/summary",
        handler: (ctx) => json(service.summary(tenantOf(ctx.tenantId)))
      });
    },
    async stop() {
      if (store) await store.flush();
    }
  };
}

async function body<T>(ctx: NabaRequest): Promise<T> {
  const value = await ctx.json<unknown>();
  if (!isPlainObject(value)) {
    throw new NabaError("VALIDATION_ERROR", "Request body must be a JSON object", {
      status: 400
    });
  }
  return value as T;
}

async function optionalBody<T>(ctx: NabaRequest): Promise<T | undefined> {
  try {
    const value = await ctx.json<unknown>();
    if (value === undefined || value === null) return undefined;
    if (!isPlainObject(value)) {
      throw new NabaError("VALIDATION_ERROR", "Request body must be a JSON object", {
        status: 400
      });
    }
    return value as T;
  } catch (error) {
    if (error instanceof NabaError && error.code === "INVALID_JSON") return undefined;
    throw error;
  }
}
