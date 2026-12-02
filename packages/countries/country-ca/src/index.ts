import type { CountryDefinition } from "@nabasolution/core";

/**
 * Canada country pack (CA).
 *
 * Data-only: currency, locale, timezone, tax and provider ids. No network calls.
 */
export const countryDefinition: CountryDefinition = {
  "code": "CA",
  "name": "Canada",
  "flag": "🇨🇦",
  "currency": "CAD",
  "locale": "en-CA",
  "timezone": "America/Toronto",
  "phonePrefix": "+1",
  "postalCode": {
    "pattern": "^[A-Z]\\d[A-Z]\\s?\\d[A-Z]\\d$",
    "example": "M5V 2T6"
  },
  "tax": {
    "label": "GST",
    "rate": 0.05,
    "inclusive": false
  },
  "addressFormat": [
    "address",
    "city",
    "province",
    "postalCode",
    "country"
  ],
  "payments": [
    "stripe",
    "paypal",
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
