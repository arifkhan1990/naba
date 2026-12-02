import { describe, expect, it } from "vitest";
import {
  toCheckoutPayloadValues,
  validateCheckout,
  type CheckoutValues,
} from "./checkout";
import type { NormalizedMeta } from "./types";

type MetaSlice = Pick<
  NormalizedMeta,
  "countryCode" | "postalPattern" | "postalExample"
>;

const bdMeta: MetaSlice = {
  countryCode: "BD",
  postalPattern: "^\\d{4}$",
  postalExample: "1205",
};

const usMeta: MetaSlice = {
  countryCode: "US",
  postalPattern: "^\\d{5}(-\\d{4})?$",
  postalExample: "94105",
};

function values(extra: Partial<CheckoutValues> = {}): CheckoutValues {
  return {
    name: "Ayesha Rahman",
    phone: "+8801712345678",
    address: "House 12, Road 5, Dhanmondi, Dhaka 1205",
    postalCode: "1205",
    region: "",
    paymentProvider: "bkash",
    shippingProvider: "pathao",
    ...extra,
  };
}

function usValues(extra: Partial<CheckoutValues> = {}): CheckoutValues {
  return values({
    phone: "+1 415 555 0132",
    address: "1 Market Street, San Francisco",
    postalCode: "94105",
    region: "CA",
    paymentProvider: "stripe",
    shippingProvider: "usps",
    ...extra,
  });
}

describe("validateCheckout: Bangladesh", () => {
  it("accepts a four-digit Dhaka postal code", () => {
    expect(validateCheckout(values(), bdMeta)).toEqual({});
  });

  it("rejects postal codes that are not exactly four digits", () => {
    expect(validateCheckout(values({ postalCode: "123" }), bdMeta).postalCode).toBe(
      "Use the local format (e.g. 1205).",
    );
    expect(validateCheckout(values({ postalCode: "12050" }), bdMeta).postalCode).toBeTruthy();
    expect(validateCheckout(values({ postalCode: "12 05" }), bdMeta).postalCode).toBeTruthy();
  });

  it("falls back to the BD pattern when meta omits it", () => {
    const noPattern: MetaSlice = { countryCode: "BD" };

    expect(validateCheckout(values(), noPattern).postalCode).toBeUndefined();
    expect(
      validateCheckout(values({ postalCode: "12" }), noPattern).postalCode,
    ).toBeTruthy();
  });

  it("never requires or sends a region for Bangladesh", () => {
    const withRegion = validateCheckout(values({ region: "ZZ" }), bdMeta);
    const payload = toCheckoutPayloadValues(values({ region: "CA" }), bdMeta);

    expect(withRegion.region).toBeUndefined();
    expect(payload.region).toBe("");
  });
});

describe("validateCheckout: United States", () => {
  it("accepts ZIP and ZIP+4 with a supported state", () => {
    expect(validateCheckout(usValues(), usMeta)).toEqual({});
    expect(
      validateCheckout(usValues({ postalCode: "94105-1234" }), usMeta),
    ).toEqual({});
  });

  it("rejects ZIPs that do not match the US format", () => {
    expect(validateCheckout(usValues({ postalCode: "1234" }), usMeta).postalCode).toBeTruthy();
    expect(validateCheckout(usValues({ postalCode: "ABCDE" }), usMeta).postalCode).toBeTruthy();
    expect(
      validateCheckout(usValues({ postalCode: "94105-12" }), usMeta).postalCode,
    ).toBeTruthy();
  });

  it("requires a supported state code", () => {
    expect(validateCheckout(usValues({ region: "" }), usMeta).region).toBe(
      "Select the state for sales tax.",
    );
    expect(validateCheckout(usValues({ region: "ZZ" }), usMeta).region).toBeTruthy();
    expect(validateCheckout(usValues({ region: "ca" }), usMeta).region).toBeUndefined();
  });

  it("normalizes the state code to uppercase in the payload", () => {
    expect(
      toCheckoutPayloadValues(usValues({ region: "ca" }), usMeta).region,
    ).toBe("CA");
    expect(
      toCheckoutPayloadValues(usValues({ region: "ny", name: "  Sam  " }), usMeta)
        .name,
    ).toBe("Sam");
  });
});

describe("validateCheckout: required fields and phone", () => {
  it("reports every empty required field", () => {
    const errors = validateCheckout(
      {
        name: "",
        phone: "",
        address: "",
        postalCode: "",
        region: "",
        paymentProvider: "",
        shippingProvider: "",
      },
      bdMeta,
    );

    expect(errors.name).toBe("Enter your full name.");
    expect(errors.phone).toBe("Enter a phone number.");
    expect(errors.address).toBeTruthy();
    expect(errors.postalCode).toBe("Enter a postal code.");
    expect(errors.paymentProvider).toBe("Choose a payment provider.");
    expect(errors.shippingProvider).toBe("Choose a shipping provider.");
  });

  it("validates phone length and characters", () => {
    expect(validateCheckout(values({ phone: "+880 1712-345678" }), bdMeta).phone).toBeUndefined();
    expect(validateCheckout(values({ phone: "12345" }), bdMeta).phone).toBeTruthy();
    expect(validateCheckout(values({ phone: "call me" }), bdMeta).phone).toBeTruthy();
    expect(
      validateCheckout(values({ phone: "+1234567890123456" }), bdMeta).phone,
    ).toBeTruthy();
  });
});

describe("validateCheckout: unknown country", () => {
  it("does not require a region and only checks what it knows", () => {
    const errors = validateCheckout(values({ region: "" }), { countryCode: "GB" });

    expect(errors.region).toBeUndefined();
    expect(errors.postalCode).toBeTruthy(); // 1205 is not a valid UK postcode
  });
});
