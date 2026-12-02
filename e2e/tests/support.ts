import { expect, type Locator, type Page } from "@playwright/test";

/** Navigate to a storefront and wait until it has reached the API. */
export async function openStore(page: Page, url: string): Promise<void> {
  await page.goto(url, { waitUntil: "domcontentloaded" });
  await expect(page.getByText("API online")).toBeVisible();
}

/** Add a named catalog card to the cart; returns the cart dialog. */
export async function addProductToCart(
  page: Page,
  productName: string,
): Promise<Locator> {
  const card = page
    .getByRole("article")
    .filter({ hasText: productName });
  await expect(card).toBeVisible();
  await card.getByRole("button", { name: "Add to cart" }).click();

  const drawer = page.getByRole("dialog", { name: "Your cart" });
  await expect(drawer).toBeVisible();
  return drawer;
}

/** Use the cart drawer CTA and wait for the checkout form to render. */
export async function goToCheckout(
  page: Page,
  drawer: Locator,
): Promise<void> {
  await drawer
    .getByRole("button", { name: "Continue to checkout" })
    .click();
  await expect(page.getByRole("heading", { name: "Checkout" })).toBeVisible();
  await expect(page.locator("#customer-name")).toBeVisible();
  // The app scrolls to checkout and focuses the first field after a short
  // timeout. Waiting for that focus prevents a later field fill from racing
  // with the focus move (text would land in the wrong input).
  await expect(page.locator("#customer-name")).toBeFocused();
}

/** The order-summary panel (the cart drawer also contains a compact copy). */
export function orderSummary(page: Page): Locator {
  return page.getByRole("complementary", { name: "Order summary" });
}

/** A quote row's value, e.g. quoteValue(summary, "Shipping") → `$5.99`. */
export function quoteValue(scope: Locator, label: string): Locator {
  return scope.locator(".quote-row").filter({ hasText: label }).locator("dd");
}

export async function placeOrder(page: Page): Promise<Locator> {
  await page.getByRole("button", { name: "Place sandbox order" }).click();
  const result = page.locator("#order-result");
  await expect(result).toBeVisible();
  return result;
}

export async function verifyPayment(page: Page): Promise<Locator> {
  const result = page.locator("#order-result");
  await result
    .getByRole("button", { name: "Simulate payment verification" })
    .click();
  await expect(
    result.getByRole("heading", { name: "Payment confirmed" }),
  ).toBeVisible();
  return result;
}
