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

test.describe("US storefront", () => {
  test("state is required; CA 7.25% tax and shipping quote; verify order", async ({
    page,
  }) => {
    await openStore(page, WEB.us);

    await expect(page.getByText("USD", { exact: true }).first()).toBeVisible();

    const drawer = await addProductToCart(page, "Naba Classic Tee");
    await goToCheckout(page, drawer);

    await page.locator("#customer-name").fill("Jordan Lee");
    await page.locator("#customer-phone").fill("+1 4155550123");
    await page
      .locator("#customer-address")
      .fill("500 Market Street, San Francisco, CA");
    await page.locator("#customer-postal").fill("94105");

    // No state selected yet: checkout must be blocked with a field error.
    await page.getByRole("button", { name: "Place sandbox order" }).click();
    await expect(
      page.getByText("Select the state for sales tax."),
    ).toBeVisible();
    await expect(page.locator("#order-result")).toHaveCount(0);

    const summary = orderSummary(page);

    // Selecting CA must re-quote with the statewide 7.25% rate and jurisdiction.
    await page.selectOption("#customer-state", "CA");
    await expect(
      summary.getByText("Sales Tax (7.25%) · US-CA"),
    ).toBeVisible();

    // Changing the shipping provider must change the server-side quote.
    await expect(quoteValue(summary, "Shipping")).toHaveText("$5.99");
    await page.selectOption("#shipping-provider", "ups");
    await expect(quoteValue(summary, "Shipping")).toHaveText("$8.99");
    await page.selectOption("#shipping-provider", "usps");
    await expect(quoteValue(summary, "Shipping")).toHaveText("$5.99");

    await page.selectOption("#payment-provider", "stripe");
    await page.selectOption("#shipping-provider", "usps");
    await page.getByRole("button", { name: "Place sandbox order" }).click();

    const result = page.locator("#order-result");
    await expect(result).toBeVisible();
    await expect(
      result.getByRole("heading", { name: /Order created/ }),
    ).toBeVisible();
    await expect(result.locator(".order-id")).toContainText(/ord_/);
    await expect(result.getByText(/stripe/i).first()).toBeVisible();

    await verifyPayment(page);

    await expect(page.locator("#order-result")).toContainText(/jrn_/);
    await expect(
      page.locator("#order-result").getByText(/· posted & balanced/),
    ).toBeVisible();
  });
});
