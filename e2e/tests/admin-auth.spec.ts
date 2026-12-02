import { expect, test, type APIRequestContext } from "@playwright/test";
import { ADMIN_ISSUER_KEY, API } from "../env";

const ADMIN = API.admin;
const JSON_HEADERS = { "content-type": "application/json" };

async function mintToken(
  request: APIRequestContext,
  permissions: string[],
): Promise<string> {
  const response = await request.post(`${ADMIN}/api/auth/token`, {
    headers: { ...JSON_HEADERS, "x-naba-issuer-key": ADMIN_ISSUER_KEY },
    data: { subject: "e2e-admin", permissions, ttlSeconds: 300 },
  });
  expect(response.status()).toBe(200);
  const body = (await response.json()) as { token?: string };
  expect(typeof body.token).toBe("string");
  return body.token as string;
}

test.describe("admin auth mode", () => {
  test("accounting rejects missing, malformed, and unauthorized tokens", async ({
    request,
  }) => {
    const unauthenticated = await request.get(
      `${ADMIN}/api/accounting/trial-balance`,
    );
    expect(unauthenticated.status()).toBe(401);

    const malformed = await request.get(
      `${ADMIN}/api/accounting/trial-balance`,
      { headers: { authorization: "Bearer not-a-real-token" } },
    );
    expect(malformed.status()).toBe(401);

    // A token signed by the correct secret but without accounting.read is a
    // valid identity with insufficient permission → 403, not 401.
    const limited = await mintToken(request, ["orders.read"]);
    const forbidden = await request.get(
      `${ADMIN}/api/accounting/trial-balance`,
      { headers: { authorization: `Bearer ${limited}` } },
    );
    expect(forbidden.status()).toBe(403);

    // Issuing privileged claims requires the issuer key.
    const wrongIssuer = await request.post(`${ADMIN}/api/auth/token`, {
      headers: { ...JSON_HEADERS, "x-naba-issuer-key": "wrong-key" },
      data: { subject: "e2e-admin", permissions: ["accounting.read"] },
    });
    expect(wrongIssuer.status()).toBe(401);
  });

  test("issuer key unlocks accounting and authenticated payment verification", async ({
    request,
  }) => {
    const token = await mintToken(request, [
      "accounting.read",
      "orders.read",
      "payments.read",
      "payments.verify",
    ]);
    const auth = { authorization: `Bearer ${token}` };

    const accounting = await request.get(
      `${ADMIN}/api/accounting/trial-balance`,
      { headers: auth },
    );
    expect(accounting.status()).toBe(200);

    // Checkout itself stays public; only verification is guarded.
    const checkout = await request.post(`${ADMIN}/api/checkout`, {
      headers: JSON_HEADERS,
      data: {
        items: [{ productId: "prod_tshirt", quantity: 1 }],
        customer: {
          name: "Admin Flow",
          phone: "+8801712345678",
          address: "House 1, Road 2, Dhaka",
          postalCode: "1205",
        },
        paymentProvider: "bkash",
        shippingProvider: "pathao",
      },
    });
    expect(checkout.status()).toBe(201);
    const order = (await checkout.json()) as {
      order: { id: string };
      payment: { id: string };
    };
    expect(order.order.id).toMatch(/^ord_/);
    expect(order.payment.id).toMatch(/^pay_/);

    const denied = await request.post(
      `${ADMIN}/api/payments/${order.payment.id}/verify`,
      { headers: JSON_HEADERS, data: {} },
    );
    expect(denied.status()).toBe(401);

    const verified = await request.post(
      `${ADMIN}/api/payments/${order.payment.id}/verify`,
      { headers: { ...JSON_HEADERS, ...auth }, data: {} },
    );
    expect(verified.status()).toBe(200);
    const body = (await verified.json()) as {
      order: { status: string };
      accounting?: { journalId?: string | null };
    };
    expect(body.order.status).toBe("confirmed");
    expect(body.accounting?.journalId).toMatch(/^jrn_/);

    const balanced = await request.get(
      `${ADMIN}/api/accounting/trial-balance`,
      { headers: auth },
    );
    expect(balanced.status()).toBe(200);
    expect((await balanced.json()) as { balanced?: boolean }).toMatchObject({
      balanced: true,
    });
  });
});
