import { expect, test } from "@playwright/test";
import { WEB } from "../env";
import {
  addProductToCart,
  goToCheckout,
  openStore,
  orderSummary,
  quoteValue,
  verifyPayment,
} from "./support";

test.describe("Bangladesh storefront", () => {
  test("boots with the BD API and renders the seeded catalog", async ({
    page,
  }) => {
    await openStore(page, WEB.bd);

    await expect(
      page.locator(".meta-chip").filter({ hasText: "Country" }),
    ).toContainText("BD");
    await expect(
      page.locator(".meta-chip").filter({ hasText: "Currency" }),
    ).toContainText("BDT");
    await expect(
      page.getByRole("heading", { name: "Catalog" }),
    ).toBeVisible();

    // `article` is the product card's semantic role (the same hook
    // `tests/support.ts` uses), so the count does not depend on a styling
    // class that each storefront skin is free to rename.
    await expect(page.getByRole("article")).toHaveCount(3);
    await expect(page.getByText("The store API is unreachable")).toHaveCount(0);
  });

  test("catalog → VAT 15% quote → checkout → verify → journal", async ({
    page,
  }) => {
    await openStore(page, WEB.bd);

    const drawer = await addProductToCart(page, "Naba Classic Tee");
    await expect(drawer.getByText(/VAT \(15%\)/)).toBeVisible();
    // Money in the BD storefront is formatted with bn-BD digits, so assert the
    // row is populated rather than pinning a rendered amount.
    await expect(quoteValue(drawer, "VAT")).not.toHaveText("—");

    await goToCheckout(page, drawer);

    await page.locator("#customer-name").fill("Ayesha Rahman");
    await page.locator("#customer-phone").fill("+8801712345678");
    await page
      .locator("#customer-address")
      .fill("House 12, Road 5, Dhanmondi, Dhaka");
    await page.locator("#customer-postal").fill("1205");
    await page.selectOption("#payment-provider", "bkash");
    await page.selectOption("#shipping-provider", "pathao");

    const summary = orderSummary(page);
    await expect(summary.getByText(/VAT \(15%\)/)).toBeVisible();
    await expect(quoteValue(summary, "VAT")).not.toHaveText("—");
    await expect(quoteValue(summary, "Subtotal")).not.toHaveText("—");

    await page.getByRole("button", { name: "Place sandbox order" }).click();

    const result = page.locator("#order-result");
    await expect(result).toBeVisible();
    await expect(
      result.getByRole("heading", { name: /Order created/ }),
    ).toBeVisible();
    await expect(result.locator(".order-id")).toContainText(/ord_/);
    await expect(result.getByText(/bkash/i).first()).toBeVisible();

    await verifyPayment(page);

    await expect(
      page.getByText(
        "Payment verified, order confirmed, and inventory committed.",
      ),
    ).toBeVisible();
    // The accounting journal id is only rendered after a successful verify.
    await expect(page.locator("#order-result")).toContainText(/jrn_/);
    await expect(
      page.locator("#order-result").getByText(/· posted & balanced/),
    ).toBeVisible();
  });
});
