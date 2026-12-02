import type { NormalizedMeta } from "./types";
import { isUSStore, usStateFor } from "./tax";

/** Form values collected by `CheckoutForm` and sent to `POST /api/checkout`. */
export interface CheckoutValues {
  name: string;
  phone: string;
  address: string;
  postalCode: string;
  /** Two-letter US state code; ignored for non-US stores. */
  region: string;
  paymentProvider: string;
  shippingProvider: string;
}

export type CheckoutField = keyof CheckoutValues;
export type FieldErrors = Partial<Record<CheckoutField, string>>;

/** Keyboard/focus order for the first invalid field. */
export const CHECKOUT_FIELD_ORDER: readonly CheckoutField[] = [
  "name",
  "phone",
  "address",
  "region",
  "postalCode",
  "paymentProvider",
  "shippingProvider",
];

/** DOM ids, shared by the form, its labels, and focus management. */
export const CHECKOUT_FIELD_IDS: Record<CheckoutField, string> = {
  name: "customer-name",
  phone: "customer-phone",
  address: "customer-address",
  postalCode: "customer-postal",
  region: "customer-state",
  paymentProvider: "payment-provider",
  shippingProvider: "shipping-provider",
};

const PHONE_ALLOWED = /^\+?[0-9\s()-]+$/;

/**
 * Built-in postal rules so validation still works when `/api/meta` omits the
 * pattern. The API stays the source of truth; this is only a UX check.
 */
const POSTAL_FALLBACKS: Record<string, { pattern: string; example: string }> = {
  BD: { pattern: "^\\d{4}$", example: "1205" },
  US: { pattern: "^\\d{5}(-\\d{4})?$", example: "94105" },
  GB: {
    pattern: "^[A-Z]{1,2}\\d[A-Z\\d]?\\s?\\d[A-Z]{2}$",
    example: "SW1A 1AA",
  },
};

function postalRule(
  meta: Pick<NormalizedMeta, "countryCode" | "postalPattern" | "postalExample"> | null,
): { pattern: string; example?: string } | null {
  if (meta?.postalPattern) {
    return { pattern: meta.postalPattern, example: meta.postalExample };
  }
  const code = meta?.countryCode?.trim().toUpperCase();
  if (!code) return null;
  return POSTAL_FALLBACKS[code] ?? null;
}

/**
 * Validate checkout values. Country comes from `/api/meta`:
 * - US: postal code must be a ZIP (12345 or 12345-6789) and a supported state
 *   is required.
 * - BD: four-digit postal code, no region field at all.
 * - Unknown country: only required fields and any pattern the API sent.
 */
export function validateCheckout(
  values: CheckoutValues,
  meta: Pick<NormalizedMeta, "countryCode" | "postalPattern" | "postalExample"> | null,
): FieldErrors {
  const errors: FieldErrors = {};

  if (values.name.trim().length < 2) {
    errors.name = "Enter your full name.";
  }

  const phone = values.phone.trim();
  const digits = phone.replace(/\D/g, "");
  if (!phone) {
    errors.phone = "Enter a phone number.";
  } else if (!PHONE_ALLOWED.test(phone) || digits.length < 7 || digits.length > 15) {
    errors.phone =
      "Use 7–15 digits with an optional + and spaces, hyphens, or brackets.";
  }

  if (values.address.trim().length < 6) {
    errors.address = "Enter a delivery address of at least 6 characters.";
  }

  const postal = values.postalCode.trim();
  if (!postal) {
    errors.postalCode = "Enter a postal code.";
  } else {
    const rule = postalRule(meta);
    if (rule) {
      try {
        if (!new RegExp(rule.pattern).test(postal)) {
          errors.postalCode = `Use the local format${
            rule.example ? ` (e.g. ${rule.example})` : ""
          }.`;
        }
      } catch {
        // An invalid pattern from config should not block checkout.
      }
    }
  }

  if (isUSStore(meta) && !usStateFor(values.region)) {
    errors.region = "Select the state for sales tax.";
  }

  if (!values.paymentProvider) {
    errors.paymentProvider = "Choose a payment provider.";
  }
  if (!values.shippingProvider) {
    errors.shippingProvider = "Choose a shipping provider.";
  }

  return errors;
}

/** Trim values and keep `region` only when the store is US-based. */
export function toCheckoutPayloadValues(
  values: CheckoutValues,
  meta: Pick<NormalizedMeta, "countryCode"> | null,
): CheckoutValues {
  return {
    name: values.name.trim(),
    phone: values.phone.trim(),
    address: values.address.trim(),
    postalCode: values.postalCode.trim(),
    region: isUSStore(meta) ? (usStateFor(values.region)?.code ?? "") : "",
    paymentProvider: values.paymentProvider,
    shippingProvider: values.shippingProvider,
  };
}
