import type { CountryDefinition } from "./types.js";

/**
 * Built-in country packs.
 *
 * These are intentionally data-only: no network calls and no locale surprises.
 * Payment/shipping/SMS ids reference provider adapters that actually exist in
 * the v0.1 registry. Where none of the shipped adapters supports a country the
 * list is left empty rather than advertising a fake provider.
 */

const BD: CountryDefinition = {
  code: "BD",
  name: "Bangladesh",
  flag: "🇧🇩",
  currency: "BDT",
  locale: "bn-BD",
  timezone: "Asia/Dhaka",
  phonePrefix: "+880",
  postalCode: { pattern: "^\\d{4}$", example: "1205" },
  tax: { label: "VAT", rate: 0.15, inclusive: false },
  addressFormat: ["address", "area", "city", "postalCode", "country"],
  payments: ["bkash", "nagad", "sslcommerz"],
  shipping: ["pathao", "steadfast"],
  sms: ["bulksms"],
  fiscalYearStart: "07-01"
};

const US: CountryDefinition = {
  code: "US",
  name: "United States",
  flag: "🇺🇸",
  currency: "USD",
  locale: "en-US",
  timezone: "America/New_York",
  phonePrefix: "+1",
  postalCode: { pattern: "^\\d{5}(-\\d{4})?$", example: "94105" },
  tax: { label: "Sales Tax", rate: 0, inclusive: false },
  addressFormat: ["address", "city", "state", "postalCode", "country"],
  payments: ["stripe", "paypal", "googlepay"],
  shipping: ["usps", "ups", "fedex"],
  sms: ["twilio"],
  fiscalYearStart: "01-01"
};

const GB: CountryDefinition = {
  code: "GB",
  name: "United Kingdom",
  flag: "🇬🇧",
  currency: "GBP",
  locale: "en-GB",
  timezone: "Europe/London",
  phonePrefix: "+44",
  postalCode: {
    pattern: "^[A-Z]{1,2}\\d[A-Z\\d]?\\s?\\d[A-Z]{2}$",
    example: "SW1A 1AA"
  },
  tax: { label: "VAT", rate: 0.2, inclusive: false },
  addressFormat: ["address", "city", "postalCode", "country"],
  payments: ["stripe", "paypal", "googlepay"],
  shipping: ["ups", "fedex"],
  sms: ["twilio"],
  fiscalYearStart: "04-06"
};

const AE: CountryDefinition = {
  code: "AE",
  name: "United Arab Emirates",
  flag: "🇦🇪",
  currency: "AED",
  locale: "ar-AE",
  timezone: "Asia/Dubai",
  phonePrefix: "+971",
  postalCode: { pattern: "^\\d{4,6}$", example: "12345" },
  tax: { label: "VAT", rate: 0.05, inclusive: false },
  addressFormat: ["address", "area", "city", "postalCode", "country"],
  payments: ["stripe", "paypal"],
  shipping: ["ups", "fedex"],
  sms: ["twilio"],
  fiscalYearStart: "01-01"
};

const IN: CountryDefinition = {
  code: "IN",
  name: "India",
  flag: "🇮🇳",
  currency: "INR",
  locale: "en-IN",
  timezone: "Asia/Kolkata",
  phonePrefix: "+91",
  postalCode: { pattern: "^\\d{6}$", example: "560001" },
  tax: { label: "GST", rate: 0.18, inclusive: false },
  addressFormat: ["address", "area", "city", "state", "postalCode", "country"],
  payments: ["stripe", "googlepay"],
  shipping: ["ups", "fedex"],
  sms: ["twilio"],
  fiscalYearStart: "04-01"
};

const SG: CountryDefinition = {
  code: "SG",
  name: "Singapore",
  flag: "🇸🇬",
  currency: "SGD",
  locale: "en-SG",
  timezone: "Asia/Singapore",
  phonePrefix: "+65",
  postalCode: { pattern: "^\\d{6}$", example: "018956" },
  tax: { label: "GST", rate: 0.09, inclusive: false },
  addressFormat: ["address", "city", "postalCode", "country"],
  payments: ["stripe", "paypal", "googlepay"],
  shipping: ["ups", "fedex"],
  sms: ["twilio"],
  fiscalYearStart: "04-01"
};

const CA: CountryDefinition = {
  code: "CA",
  name: "Canada",
  flag: "🇨🇦",
  currency: "CAD",
  locale: "en-CA",
  timezone: "America/Toronto",
  phonePrefix: "+1",
  postalCode: { pattern: "^[A-Z]\\d[A-Z]\\s?\\d[A-Z]\\d$", example: "M5V 2T6" },
  tax: { label: "GST", rate: 0.05, inclusive: false },
  addressFormat: ["address", "city", "province", "postalCode", "country"],
  payments: ["stripe", "paypal", "googlepay"],
  shipping: ["ups", "fedex"],
  sms: ["twilio"],
  fiscalYearStart: "04-01"
};

const SA: CountryDefinition = {
  code: "SA",
  name: "Saudi Arabia",
  flag: "🇸🇦",
  currency: "SAR",
  locale: "ar-SA",
  timezone: "Asia/Riyadh",
  phonePrefix: "+966",
  postalCode: { pattern: "^\\d{5}(-\\d{4})?$", example: "11564" },
  tax: { label: "VAT", rate: 0.15, inclusive: false },
  addressFormat: ["address", "district", "city", "postalCode", "country"],
  payments: ["paypal"],
  shipping: ["ups", "fedex"],
  sms: ["twilio"],
  fiscalYearStart: "01-01"
};

export const COUNTRY_DEFINITIONS: CountryDefinition[] = [BD, US, GB, AE, IN, SG, CA, SA];

const BY_CODE = new Map(COUNTRY_DEFINITIONS.map((country) => [country.code, country]));

/** National subscriber-number lengths (without the country calling prefix). */
const NATIONAL_LENGTHS: Record<string, [number, number]> = {
  BD: [10, 10],
  US: [10, 10],
  GB: [9, 10],
  AE: [8, 9],
  IN: [10, 10],
  SG: [8, 8],
  CA: [10, 10],
  SA: [9, 9]
};

export function getCountry(code: string): CountryDefinition | undefined {
  if (typeof code !== "string") return undefined;
  return BY_CODE.get(code.trim().toUpperCase());
}

export function listCountries(): CountryDefinition[] {
  return [...COUNTRY_DEFINITIONS];
}

/**
 * Strict E.164-ish validation: `+`, the country prefix, digits only, and a
 * plausible national length. Spaces, dashes, dots and parentheses are ignored.
 * A leading `00` is normalised to `+`.
 */
export function validatePhone(countryCode: string, phone: string): boolean {
  const country = getCountry(countryCode);
  if (!country || typeof phone !== "string") return false;
  let normalized = phone.trim().replace(/[\s().-]/g, "");
  if (normalized.startsWith("00")) normalized = `+${normalized.slice(2)}`;
  if (!normalized.startsWith("+")) return false;
  if (!/^\+\d{8,15}$/.test(normalized)) return false;
  if (!normalized.startsWith(country.phonePrefix)) return false;
  const national = normalized.slice(country.phonePrefix.length);
  const [min, max] = NATIONAL_LENGTHS[country.code] ?? [6, 14];
  return national.length >= min && national.length <= max;
}

export function validatePostalCode(countryCode: string, code: string): boolean {
  const country = getCountry(countryCode);
  if (!country || typeof code !== "string") return false;
  const trimmed = code.trim();
  if (!trimmed) return false;
  try {
    return new RegExp(`^(?:${country.postalCode.pattern})$`, "i").test(trimmed);
  } catch {
    return false;
  }
}
