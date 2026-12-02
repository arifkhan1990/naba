#!/usr/bin/env node
/**
 * NABA acceptance probe.
 *
 * Imports a generated project's compiled server (without opening a socket) and
 * drives the full order lifecycle against the real runtime. Usage:
 *   node scripts/acceptance.mjs [examples/demo-store]
 */
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const project = resolve(process.argv[2] ?? "examples/demo-store");
const serverFile = resolve(project, "dist/src/server.js");
if (!existsSync(serverFile)) {
  console.error(`Missing ${serverFile}. Build the project first.`);
  process.exit(1);
}

// Use an isolated data directory so repeated acceptance runs always start from
// a clean seeded state and never pollute the generated project.
const dataDir = mkdtempSync(join(tmpdir(), "naba-accept-"));
process.env["NABA_DATA_DIR"] = dataDir;
process.env["NABA_AUDIT_LOG"] = join(dataDir, "audit.jsonl");

const metadataFile = resolve(project, ".naba/project.json");
const metadata = existsSync(metadataFile)
  ? JSON.parse(readFileSync(metadataFile, "utf8"))
  : {};

const serverModule = await import(pathToFileURL(serverFile).href);
const app = serverModule.app;
const shutdown = serverModule.shutdown;

const steps = [];
const check = (name, condition, detail = "") => {
  if (!condition) {
    console.error(`FAIL ${name}${detail ? ` — ${detail}` : ""}`);
    process.exitCode = 1;
    throw new Error(name);
  }
  steps.push({ name, detail });
  console.log(`PASS ${name}${detail ? ` — ${detail}` : ""}`);
};
const request = async (path, init) => {
  const response = await app.handle(new Request(`http://localhost${path}`, init));
  const body = await response.json().catch(() => null);
  return { response, body };
};
const post = (path, body) =>
  request(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body)
  });

try {
  const health = await request("/api/health");
  check("health", health.response.status === 200 && health.body?.status === "ok", health.body?.app);
  const meta = await request("/api/meta");
  check("meta", meta.response.status === 200);
  const country = meta.body.country.code;
  const currency = meta.body.country.currency;
  check("country pack", Boolean(currency) && Boolean(meta.body.country.tax), `${country} · ${currency}`);

  const catalog = await request("/api/catalog");
  check(
    "catalog",
    catalog.response.status === 200 && catalog.body.products.length >= 3,
    `${catalog.body.products.length} products`
  );
  const product = catalog.body.products[0];
  const initialStock = product.stock;
  const inventoryBefore = await request("/api/inventory");
  const stockBefore = inventoryBefore.body.items.find((item) => item.sku === product.sku);
  check("inventory endpoint", Boolean(stockBefore), product.sku);

  const shippingProvider = meta.body.integrations.shipping[0];
  const paymentProvider = meta.body.integrations.payments[0];
  const region = country === "US" ? "CA" : undefined;
  const quote = await post("/api/cart/quote", {
    items: [{ productId: product.id, quantity: 1 }],
    shippingProvider,
    ...(region ? { region } : {})
  });
  check("quote", quote.response.status === 200, quote.body?.total?.currency);
  const totals = quote.body;
  check(
    "quote arithmetic",
    totals.total.amount === totals.subtotal.amount + totals.tax.amount + totals.shipping.amount
  );
  if (country === "US") {
    check(
      "state tax applied",
      totals.tax.amount > 0 && totals.taxRate > 0 && totals.taxJurisdiction === "US-CA",
      `${totals.taxJurisdiction} ${(totals.taxRate * 100).toFixed(2)}%`
    );
  }

  const customer =
    country === "US"
      ? {
          name: "Jordan Lee",
          phone: "+1 4155550123",
          address: "500 Market Street, San Francisco, CA",
          postalCode: "94105",
          region: "CA"
        }
      : {
          name: "Ayesha Rahman",
          phone: "+8801712345678",
          address: "House 12, Road 5, Dhanmondi, Dhaka",
          postalCode: "1205"
        };

  const checkout = await post("/api/checkout", {
    items: [{ productId: product.id, quantity: 1 }],
    customer,
    paymentProvider,
    shippingProvider
  });
  check(
    "checkout",
    checkout.response.status === 201 && checkout.body.order.status === "pending_payment",
    `${checkout.body.order.id} · ${paymentProvider}`
  );
  check("sandbox redirect", Boolean(checkout.body.payment.redirectUrl));

  const inventoryReserved = await request("/api/inventory");
  const stockReserved = inventoryReserved.body.items.find((item) => item.sku === product.sku);
  check(
    "inventory reserved",
    stockReserved?.quantity === stockBefore.quantity && stockReserved?.reserved >= 1,
    `${stockReserved?.quantity} on hand · ${stockReserved?.reserved} reserved`
  );

  const verify = await post(`/api/payments/${checkout.body.payment.id}/verify`, {});
  check(
    "payment verify + order confirmed",
    verify.response.status === 200 && verify.body.order.status === "confirmed",
    verify.body.accounting?.journalId ? `journal ${verify.body.accounting.journalId}` : "no journal"
  );

  const trial = await request("/api/accounting/trial-balance");
  check("balanced accounting", trial.body.balanced === true, `${trial.body.totalDebit}/${trial.body.totalCredit}`);

  const after = await request("/api/catalog");
  const afterProduct = after.body.products.find((candidate) => candidate.id === product.id);
  check(
    "inventory committed",
    afterProduct.stock === initialStock - 1,
    `${initialStock} → ${afterProduct.stock} available`
  );
  const inventoryAfter = await request("/api/inventory");
  const stockAfter = inventoryAfter.body.items.find((item) => item.sku === product.sku);
  check(
    "stock ledger committed",
    stockAfter?.quantity === stockBefore.quantity - 1 && stockAfter?.reserved === 0,
    `${stockBefore.quantity} → ${stockAfter?.quantity} on hand · ${stockAfter?.reserved} reserved`
  );

  console.log(`\nPASS ${steps.length} checks · ${country} · ${currency} · ${metadata.preset ?? "preset"}`);
} catch (error) {
  console.error(`\nAcceptance failed: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
} finally {
  if (typeof shutdown === "function") await shutdown();
  else await app.close?.();
  rmSync(dataDir, { recursive: true, force: true });
}
