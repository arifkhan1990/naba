import assert from "node:assert/strict";
import test from "node:test";
import { defineConfig, NabaError } from "@nabasolution/core";
import type { EventBus, Logger, NabaModule } from "@nabasolution/core";
import { createApp } from "@nabasolution/runtime";
import { createProcurementModule } from "../src/index.js";
import { createDurableStore } from "./durable-store.js";

const silent: Logger = {
  debug() {},
  info() {},
  warn() {},
  error() {},
  child() {
    return silent;
  }
};

function config() {
  return defineConfig({
    app: { name: "procurement-test", environment: "test" },
    country: { primary: "US", supported: ["US"] },
    modules: ["procurement"],
    integrations: { payments: [], shipping: [] }
  });
}

function code(error: unknown): string | undefined {
  return error instanceof NabaError ? error.code : undefined;
}

const lines = [
  { description: "Laptop", quantity: 10, unitPrice: 120000 },
  { description: "Docking station", quantity: 5, unitPrice: 25000 }
];

test("suppliers are validated, searchable and protected by open orders", () => {
  const procurement = createProcurementModule({ currency: "USD" });
  const supplier = procurement.service.createSupplier({
    name: "Acme Components",
    code: "SUP-001",
    email: "sales@acme.test",
    leadTimeDays: 7,
    paymentTerms: "net-30"
  });
  assert.equal(supplier.status, "active");
  assert.equal(supplier.leadTimeDays, 7);
  assert.equal(procurement.service.listSuppliers({ q: "acme" }).length, 1);

  assert.throws(
    () => procurement.service.createSupplier({ name: "Duplicate", code: "SUP-001" }),
    (error: unknown) => code(error) === "DUPLICATE_SUPPLIER_CODE"
  );
  assert.throws(
    () => procurement.service.createSupplier({ name: "Bad lead time", leadTimeDays: -1 }),
    (error: unknown) => code(error) === "VALIDATION_ERROR"
  );

  const order = procurement.service.createPurchaseOrder({
    supplierId: supplier.id,
    lines: [{ description: "Widget", quantity: 2, unitPrice: 1000 }]
  });
  assert.throws(
    () => procurement.service.archiveSupplier(supplier.id),
    (error: unknown) => code(error) === "SUPPLIER_HAS_OPEN_ORDERS"
  );
  procurement.service.cancelPurchaseOrder(order.id, "not needed");
  assert.equal(procurement.service.archiveSupplier(supplier.id).status, "inactive");
});

test("requisition lifecycle converts into a purchase order and reopens on cancel", () => {
  const procurement = createProcurementModule({ currency: "USD" });
  const supplier = procurement.service.createSupplier({ name: "Office Supplier" });
  const requisition = procurement.service.createRequisition({
    title: "Q4 laptop refresh",
    department: "IT",
    lines,
    justification: "New hires"
  });
  assert.equal(requisition.status, "draft");
  assert.equal(requisition.total.amount, 10 * 120000 + 5 * 25000);
  assert.equal(requisition.total.currency, "USD");

  const edited = procurement.service.updateRequisition(requisition.id, {
    title: "Q4 laptop refresh (revised)"
  });
  assert.equal(edited.title, "Q4 laptop refresh (revised)");

  const submitted = procurement.service.submitRequisition(requisition.id);
  assert.equal(submitted.status, "submitted");
  assert.throws(
    () => procurement.service.updateRequisition(requisition.id, { title: "late edit" }),
    (error: unknown) => code(error) === "REQUISITION_NOT_EDITABLE"
  );
  const approved = procurement.service.approveRequisition(requisition.id, "finance-user");
  assert.equal(approved.status, "approved");
  assert.equal(approved.approvedBy, "finance-user");

  const order = procurement.service.createPurchaseOrder({
    supplierId: supplier.id,
    requisitionId: requisition.id
  });
  assert.equal(order.status, "draft");
  assert.equal(order.lines.length, 2);
  assert.equal(order.total.amount, requisition.total.amount);
  assert.equal(procurement.service.getRequisition(requisition.id)?.status, "converted");
  assert.equal(
    procurement.service.getRequisition(requisition.id)?.convertedPurchaseOrderId,
    order.id
  );

  procurement.service.cancelPurchaseOrder(order.id, "budget freeze");
  assert.equal(procurement.service.getRequisition(requisition.id)?.status, "approved");
  assert.equal(
    procurement.service.getRequisition(requisition.id)?.convertedPurchaseOrderId,
    undefined
  );
});

test("RFQ sourcing enforces invited suppliers, matching lines and award rules", () => {
  const procurement = createProcurementModule({ currency: "USD" });
  const first = procurement.service.createSupplier({ name: "First Supplier" });
  const second = procurement.service.createSupplier({ name: "Second Supplier" });
  const third = procurement.service.createSupplier({ name: "Third Supplier" });

  const requisition = procurement.service.createRequisition({
    title: "Networking gear",
    lines: [{ description: "Switch", quantity: 4, unitPrice: 50000 }]
  });
  procurement.service.submitRequisition(requisition.id);
  procurement.service.approveRequisition(requisition.id, "approver");

  const rfq = procurement.service.createRfq({
    title: "Switch RFQ",
    requisitionId: requisition.id,
    supplierIds: [first.id, second.id]
  });
  assert.equal(rfq.status, "draft");
  assert.equal(rfq.lines.length, 1);
  assert.equal(rfq.lines[0]?.description, "Switch");

  assert.throws(
    () =>
      procurement.service.receiveQuote(rfq.id, {
        supplierId: third.id,
        lines: [{ description: "Switch", quantity: 4, unitPrice: 49000 }]
      }),
    (error: unknown) => code(error) === "INVALID_RFQ_STATE"
  );

  procurement.service.issueRfq(rfq.id);
  assert.throws(
    () =>
      procurement.service.receiveQuote(rfq.id, {
        supplierId: third.id,
        lines: [{ description: "Switch", quantity: 4, unitPrice: 49000 }]
      }),
    (error: unknown) => code(error) === "SUPPLIER_NOT_INVITED"
  );
  assert.throws(
    () =>
      procurement.service.receiveQuote(rfq.id, {
        supplierId: first.id,
        lines: [{ description: "Wrong item", quantity: 4, unitPrice: 49000 }]
      }),
    (error: unknown) => code(error) === "QUOTE_LINE_MISMATCH"
  );

  const firstQuote = procurement.service.receiveQuote(rfq.id, {
    supplierId: first.id,
    lines: [{ description: "Switch", quantity: 4, unitPrice: 49000 }],
    leadTimeDays: 10
  });
  const secondQuote = procurement.service.receiveQuote(rfq.id, {
    supplierId: second.id,
    lines: [{ description: "Switch", quantity: 4, unitPrice: 52000 }],
    leadTimeDays: 5
  });
  assert.equal(firstQuote.total.amount, 4 * 49000);
  assert.throws(
    () =>
      procurement.service.receiveQuote(rfq.id, {
        supplierId: first.id,
        lines: [{ description: "Switch", quantity: 4, unitPrice: 49000 }]
      }),
    (error: unknown) => code(error) === "DUPLICATE_QUOTE"
  );

  const awarded = procurement.service.awardRfq(rfq.id, firstQuote.id);
  assert.equal(awarded.status, "awarded");
  assert.equal(awarded.awardedQuoteId, firstQuote.id);
  assert.equal(procurement.service.getQuote(firstQuote.id)?.status, "selected");
  assert.equal(procurement.service.getQuote(secondQuote.id)?.status, "rejected");
  assert.throws(
    () => procurement.service.awardRfq(rfq.id, secondQuote.id),
    (error: unknown) => code(error) === "RFQ_ALREADY_AWARDED"
  );

  const order = procurement.service.createPurchaseOrder({
    supplierId: first.id,
    quoteId: firstQuote.id
  });
  assert.equal(order.quoteId, firstQuote.id);
  assert.equal(order.rfqId, rfq.id);
  assert.equal(order.requisitionId, requisition.id);
  assert.equal(order.total.amount, firstQuote.total.amount);
  assert.equal(procurement.service.getRequisition(requisition.id)?.status, "converted");
});

test("purchase orders, goods receipts, invoice matching and scorecards", () => {
  const procurement = createProcurementModule({ currency: "USD" });
  const supplier = procurement.service.createSupplier({
    name: "Delivery Co",
    leadTimeDays: 3
  });
  const order = procurement.service.createPurchaseOrder({
    supplierId: supplier.id,
    lines: [{ description: "Monitor", quantity: 10, unitPrice: 10000 }],
    expectedDeliveryDate: "2030-01-01"
  });
  assert.equal(order.status, "draft");
  assert.throws(
    () => procurement.service.receiveGoods(order.id, { lines: [] }),
    (error: unknown) => code(error) === "INVALID_PO_STATE"
  );

  procurement.service.submitPurchaseOrder(order.id);
  assert.equal(procurement.service.getPurchaseOrder(order.id)?.status, "pending_approval");
  procurement.service.approvePurchaseOrder(order.id, "cfo");
  assert.equal(procurement.service.getPurchaseOrder(order.id)?.status, "approved");
  procurement.service.markPurchaseOrderOrdered(order.id);
  assert.equal(procurement.service.getPurchaseOrder(order.id)?.status, "ordered");

  const firstReceipt = procurement.service.receiveGoods(order.id, {
    lines: [{ description: "Monitor", quantity: 5 }],
    receivedAt: "2029-12-31"
  });
  assert.equal(firstReceipt.lines[0]?.acceptedQuantity, 5);
  assert.equal(procurement.service.getPurchaseOrder(order.id)?.status, "partially_received");

  const partialInvoice = procurement.service.createInvoice({
    supplierId: supplier.id,
    purchaseOrderId: order.id,
    invoiceNumber: "INV-001",
    amount: 50000
  });
  const matched = procurement.service.matchInvoice(partialInvoice.id);
  assert.equal(matched.status, "matched");
  assert.equal(matched.match?.receivedValue, 50000);
  assert.equal(procurement.service.approveInvoice(partialInvoice.id).status, "approved");

  const finalReceipt = procurement.service.receiveGoods(order.id, {
    lines: [{ description: "Monitor", quantity: 5 }]
  });
  assert.equal(finalReceipt.lines[0]?.quantity, 5);
  assert.equal(procurement.service.getPurchaseOrder(order.id)?.status, "received");

  const secondInvoice = procurement.service.createInvoice({
    supplierId: supplier.id,
    purchaseOrderId: order.id,
    invoiceNumber: "INV-002",
    amount: 50000
  });
  assert.equal(procurement.service.matchInvoice(secondInvoice.id).status, "matched");

  const overInvoice = procurement.service.createInvoice({
    supplierId: supplier.id,
    purchaseOrderId: order.id,
    invoiceNumber: "INV-003",
    amount: 150000
  });
  const exception = procurement.service.matchInvoice(overInvoice.id);
  assert.equal(exception.status, "exception");
  assert.ok(exception.match?.reasons.includes("OVER_PO_TOTAL"));
  assert.throws(
    () => procurement.service.approveInvoice(overInvoice.id),
    (error: unknown) => code(error) === "INVOICE_NOT_MATCHED"
  );

  assert.throws(
    () => procurement.service.receiveGoods(order.id, { lines: [] }),
    (error: unknown) => code(error) === "INVALID_PO_STATE"
  );
  procurement.service.closePurchaseOrder(order.id);
  assert.equal(procurement.service.getPurchaseOrder(order.id)?.status, "closed");

  const scorecard = procurement.service.supplierScorecard(supplier.id);
  assert.equal(scorecard.purchaseOrders, 1);
  assert.equal(scorecard.spend, 100000);
  assert.equal(scorecard.acceptedQuantity, 10);
  assert.equal(scorecard.rejectedQuantity, 0);
  assert.equal(scorecard.onTimeDeliveries, 2);
  assert.equal(scorecard.lateDeliveries, 0);
  assert.equal(scorecard.onTimeRate, 100);
  assert.equal(scorecard.qualityRate, 100);
  assert.equal(scorecard.score, 100);
});

test("receipts reject unknown lines and over-delivery atomically", () => {
  const procurement = createProcurementModule({ currency: "USD" });
  const supplier = procurement.service.createSupplier({ name: "Atomic Co" });
  const order = procurement.service.createPurchaseOrder({
    supplierId: supplier.id,
    lines: [{ description: "Keyboard", quantity: 2, unitPrice: 5000 }]
  });
  procurement.service.submitPurchaseOrder(order.id);
  procurement.service.approvePurchaseOrder(order.id, "approver");
  procurement.service.markPurchaseOrderOrdered(order.id);

  assert.throws(
    () =>
      procurement.service.receiveGoods(order.id, {
        lines: [{ description: "Mouse", quantity: 1 }]
      }),
    (error: unknown) => code(error) === "PO_LINE_NOT_FOUND"
  );
  assert.equal(procurement.service.getPurchaseOrder(order.id)?.lines[0]?.receivedQuantity, 0);

  assert.throws(
    () =>
      procurement.service.receiveGoods(order.id, {
        lines: [{ description: "Keyboard", quantity: 3 }]
      }),
    (error: unknown) => code(error) === "OVER_RECEIPT"
  );
  assert.equal(procurement.service.getPurchaseOrder(order.id)?.lines[0]?.receivedQuantity, 0);
});

test("procurement events carry tenant and source", async () => {
  let bus: EventBus | undefined;
  const capture: NabaModule = {
    name: "event-capture",
    register(context) {
      bus = context.events;
    }
  };
  const procurement = createProcurementModule({ currency: "USD" });
  const app = createApp({ config: config(), modules: [capture, procurement], logger: silent });
  await app.handle(new Request("http://localhost/api/health"));

  const supplier = procurement.service.createSupplier({ name: "Event Co" }, "acme");
  const requisition = procurement.service.createRequisition(
    { title: "Event requisition", lines: [{ description: "Item", quantity: 1, unitPrice: 100 }] },
    "acme"
  );
  procurement.service.submitRequisition(requisition.id, "acme");
  procurement.service.approveRequisition(requisition.id, "approver", "acme");
  procurement.service.createPurchaseOrder(
    { supplierId: supplier.id, requisitionId: requisition.id },
    "acme"
  );

  const types = bus?.history().map((event) => event.type) ?? [];
  assert.ok(types.includes("procurement.supplier.created"));
  assert.ok(types.includes("procurement.requisition.created"));
  assert.ok(types.includes("procurement.requisition.submitted"));
  assert.ok(types.includes("procurement.requisition.approved"));
  assert.ok(types.includes("procurement.requisition.converted"));
  assert.ok(types.includes("procurement.purchase_order.created"));
  const event = bus?.history().find((entry) => entry.type === "procurement.purchase_order.created");
  assert.equal(event?.tenantId, "acme");
  assert.equal(event?.source, "procurement");
});

test("procurement state survives a restart", async () => {
  const store = createDurableStore();
  const first = createProcurementModule({ currency: "USD", store });
  const firstApp = createApp({ config: config(), modules: [first], logger: silent });
  await firstApp.handle(new Request("http://localhost/api/health"));

  const supplier = first.service.createSupplier({ name: "Persisted Supplier" }, "acme");
  const requisition = first.service.createRequisition(
    { title: "Persisted requisition", lines: [{ description: "Item", quantity: 2, unitPrice: 500 }] },
    "acme"
  );
  first.service.submitRequisition(requisition.id, "acme");
  first.service.approveRequisition(requisition.id, "approver", "acme");
  const order = first.service.createPurchaseOrder(
    { supplierId: supplier.id, requisitionId: requisition.id },
    "acme"
  );
  await first.stop?.();

  const second = createProcurementModule({ currency: "USD", store });
  const secondApp = createApp({ config: config(), modules: [second], logger: silent });
  await secondApp.handle(new Request("http://localhost/api/health"));

  assert.equal(second.service.getSupplier(supplier.id, "acme")?.name, "Persisted Supplier");
  assert.equal(second.service.getPurchaseOrder(order.id, "acme")?.total.amount, 1000);
  assert.equal(second.service.getRequisition(requisition.id, "acme")?.status, "converted");
  assert.equal(second.service.listSuppliers({}, "default").length, 0);
  await second.stop?.();
});

test("summary reports open work and pending approvals", () => {
  const procurement = createProcurementModule({ currency: "USD" });
  const supplier = procurement.service.createSupplier({ name: "Summary Co" });
  const requisition = procurement.service.createRequisition({
    title: "Summary req",
    lines: [{ description: "Item", quantity: 1, unitPrice: 1000 }]
  });
  procurement.service.submitRequisition(requisition.id);
  const order = procurement.service.createPurchaseOrder({
    supplierId: supplier.id,
    lines: [{ description: "Order item", quantity: 1, unitPrice: 5000 }]
  });
  procurement.service.submitPurchaseOrder(order.id);

  const summary = procurement.service.summary();
  assert.equal(summary.suppliers, 1);
  assert.equal(summary.openRequisitions, 1);
  assert.equal(summary.pendingApprovals, 2);
  assert.equal(summary.openPurchaseOrders, 1);
  assert.equal(summary.openPurchaseOrderValue, 5000);
  assert.equal(summary.currency, "USD");
});
