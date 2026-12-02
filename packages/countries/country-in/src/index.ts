import type { CountryDefinition } from "@nabasolution/core";

/**
 * India country pack (IN).
 *
 * Data-only: currency, locale, timezone, tax and provider ids. No network calls.
 */
export const countryDefinition: CountryDefinition = {
  "code": "IN",
  "name": "India",
  "flag": "🇮🇳",
  "currency": "INR",
  "locale": "en-IN",
  "timezone": "Asia/Kolkata",
  "phonePrefix": "+91",
  "postalCode": {
    "pattern": "^\\d{6}$",
    "example": "560001"
  },
  "tax": {
    "label": "GST",
    "rate": 0.18,
    "inclusive": false
  },
  "addressFormat": [
    "address",
    "area",
    "city",
    "state",
    "postalCode",
    "country"
  ],
  "payments": [
    "stripe",
    "googlepay"
  ],
  "shipping": [
    "ups",
    "fedex"
  ],
  "sms": [
    "twilio"
  ],
  "fiscalYearStart": "04-01"
};

export default countryDefinition;
