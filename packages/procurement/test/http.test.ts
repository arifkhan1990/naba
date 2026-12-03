import assert from "node:assert/strict";
import test from "node:test";
import { defineConfig } from "@nabasolution/core";
import type { Logger } from "@nabasolution/core";
import { createApp } from "@nabasolution/runtime";
import { createProcurementModule } from "../src/index.js";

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
    app: { name: "procurement-http", environment: "test" },
    country: { primary: "US", supported: ["US"] },
    modules: ["procurement"],
    integrations: { payments: [], shipping: [] }
  });
}

async function call(
  app: ReturnType<typeof createApp>,
  method: string,
  path: string,
  body?: unknown
): Promise<{ status: number; body: Record<string, unknown> }> {
  const init: RequestInit = { method };
  if (body !== undefined) {
    init.headers = { "content-type": "application/json" };
    init.body = JSON.stringify(body);
  }
  const response = await app.handle(new Request(`http://localhost${path}`, init));
  return {
    status: response.status,
    body: (await response.json()) as Record<string, unknown>
  };
}

test("procurement REST flow: supplier -> requisition -> RFQ -> PO -> receipt -> invoice", async () => {
  const procurement = createProcurementModule({ currency: "USD" });
  const app = createApp({ config: config(), modules: [procurement], logger: silent });

  const supplier = await call(app, "POST", "/api/procurement/suppliers", {
    name: "Contoso Supply",
    code: "SUP-100",
    leadTimeDays: 5
  });
  assert.equal(supplier.status, 201);
  const supplierId = (supplier.body.supplier as { id: string }).id;

  const requisition = await call(app, "POST", "/api/procurement/requisitions", {
    title: "Office refresh",
    department: "Operations",
    lines: [{ description: "Chair", quantity: 10, unitPrice: 12000 }]
  });
  assert.equal(requisition.status, 201);
  const requisitionId = (requisition.body.requisition as { id: string }).id;

  const submitted = await call(
    app,
    "POST",
    `/api/procurement/requisitions/${requisitionId}/submit`
  );
  assert.equal(submitted.status, 200);
  const approved = await call(
    app,
    "POST",
    `/api/procurement/requisitions/${requisitionId}/approve`,
    { approverId: "finance-user" }
  );
  assert.equal(approved.status, 200);
  assert.equal((approved.body.requisition as { status: string }).status, "approved");

  const rfq = await call(app, "POST", "/api/procurement/rfqs", {
    title: "Chair RFQ",
    requisitionId,
    supplierIds: [supplierId],
    dueAt: "2026-12-20"
  });
  assert.equal(rfq.status, 201);
  const rfqId = (rfq.body.rfq as { id: string }).id;

  const issued = await call(app, "POST", `/api/procurement/rfqs/${rfqId}/issue`);
  assert.equal(issued.status, 200);
  assert.equal((issued.body.rfq as { status: string }).status, "issued");

  const quote = await call(app, "POST", `/api/procurement/rfqs/${rfqId}/quotes`, {
    supplierId,
    lines: [{ description: "Chair", quantity: 10, unitPrice: 11000 }],
    leadTimeDays: 7
  });
  assert.equal(quote.status, 201);
  const quoteId = (quote.body.quote as { id: string }).id;

  const awarded = await call(app, "POST", `/api/procurement/rfqs/${rfqId}/award`, { quoteId });
  assert.equal(awarded.status, 200);
  assert.equal((awarded.body.rfq as { status: string }).status, "awarded");

  const order = await call(app, "POST", "/api/procurement/purchase-orders", {
    supplierId,
    quoteId,
    expectedDeliveryDate: "2030-01-01"
  });
  assert.equal(order.status, 201);
  const purchaseOrderId = (order.body.purchaseOrder as { id: string }).id;
  assert.equal((order.body.purchaseOrder as { total: { amount: number } }).total.amount, 110000);

  const poSubmitted = await call(
    app,
    "POST",
    `/api/procurement/purchase-orders/${purchaseOrderId}/submit`
  );
  assert.equal(poSubmitted.status, 200);
  const poApproved = await call(
    app,
    "POST",
    `/api/procurement/purchase-orders/${purchaseOrderId}/approve`,
    { approverId: "cfo" }
  );
  assert.equal(poApproved.status, 200);
  const poOrdered = await call(
    app,
    "POST",
    `/api/procurement/purchase-orders/${purchaseOrderId}/order`
  );
  assert.equal(poOrdered.status, 200);
  assert.equal((poOrdered.body.purchaseOrder as { status: string }).status, "ordered");

  const receipt = await call(
    app,
    "POST",
    `/api/procurement/purchase-orders/${purchaseOrderId}/receipts`,
    { lines: [{ description: "Chair", quantity: 10 }], receivedAt: "2029-12-31" }
  );
  assert.equal(receipt.status, 201);
  const receiptId = (receipt.body.receipt as { id: string }).id;
  assert.ok(receiptId);

  const invoice = await call(app, "POST", "/api/procurement/invoices", {
    supplierId,
    purchaseOrderId,
    invoiceNumber: "INV-900",
    amount: 110000
  });
  assert.equal(invoice.status, 201);
  const invoiceId = (invoice.body.invoice as { id: string }).id;
  const matched = await call(
    app,
    "POST",
    `/api/procurement/invoices/${invoiceId}/match`
  );
  assert.equal(matched.status, 200);
  assert.equal((matched.body.invoice as { status: string }).status, "matched");
  const approvedInvoice = await call(
    app,
    "POST",
    `/api/procurement/invoices/${invoiceId}/approve`
  );
  assert.equal(approvedInvoice.status, 200);
  assert.equal((approvedInvoice.body.invoice as { status: string }).status, "approved");

  const scorecard = await call(
    app,
    "GET",
    `/api/procurement/suppliers/${supplierId}/scorecard`
  );
  assert.equal(scorecard.status, 200);
  assert.equal((scorecard.body.scorecard as { qualityRate: number }).qualityRate, 100);

  const summary = await call(app, "GET", "/api/procurement/summary");
  assert.equal(summary.status, 200);
  assert.equal((summary.body as { pendingInvoices: number }).pendingInvoices, 0);

  const requisitions = await call(
    app,
    "GET",
    "/api/procurement/requisitions?status=converted"
  );
  assert.equal((requisitions.body.requisitions as unknown[]).length, 1);
  const orders = await call(app, "GET", "/api/procurement/purchase-orders?status=received");
  assert.equal((orders.body.purchaseOrders as unknown[]).length, 1);
});

test("procurement routes return stable validation and state errors", async () => {
  const procurement = createProcurementModule({ currency: "USD" });
  const app = createApp({ config: config(), modules: [procurement], logger: silent });

  const invalid = await call(app, "POST", "/api/procurement/suppliers", { name: "" });
  assert.equal(invalid.status, 400);
  assert.equal((invalid.body.error as { code: string }).code, "VALIDATION_ERROR");

  const missing = await call(app, "GET", "/api/procurement/suppliers/sup_missing");
  assert.equal(missing.status, 404);

  const noBody = await call(app, "POST", "/api/procurement/suppliers", undefined);
  assert.equal(noBody.status, 400);

  const missingRequisition = await call(
    app,
    "POST",
    "/api/procurement/requisitions/req_missing/submit"
  );
  assert.equal(missingRequisition.status, 404);

  const supplier = await call(app, "POST", "/api/procurement/suppliers", {
    name: "State Supplier"
  });
  const supplierId = (supplier.body.supplier as { id: string }).id;
  const order = await call(app, "POST", "/api/procurement/purchase-orders", {
    supplierId,
    lines: [{ description: "Item", quantity: 1, unitPrice: 100 }]
  });
  const purchaseOrderId = (order.body.purchaseOrder as { id: string }).id;
  const receiveTooEarly = await call(
    app,
    "POST",
    `/api/procurement/purchase-orders/${purchaseOrderId}/receipts`,
    { lines: [{ description: "Item", quantity: 1 }] }
  );
  assert.equal(receiveTooEarly.status, 409);
  assert.equal(
    (receiveTooEarly.body.error as { code: string }).code,
    "INVALID_PO_STATE"
  );
});
