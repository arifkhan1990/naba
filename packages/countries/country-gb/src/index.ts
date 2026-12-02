import type { CountryDefinition } from "@nabasolution/core";

/**
 * United Kingdom country pack (GB).
 *
 * Data-only: currency, locale, timezone, tax and provider ids. No network calls.
 */
export const countryDefinition: CountryDefinition = {
  "code": "GB",
  "name": "United Kingdom",
  "flag": "🇬🇧",
  "currency": "GBP",
  "locale": "en-GB",
  "timezone": "Europe/London",
  "phonePrefix": "+44",
  "postalCode": {
    "pattern": "^[A-Z]{1,2}\\d[A-Z\\d]?\\s?\\d[A-Z]{2}$",
    "example": "SW1A 1AA"
  },
  "tax": {
    "label": "VAT",
    "rate": 0.2,
    "inclusive": false
  },
  "addressFormat": [
    "address",
    "city",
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
  "fiscalYearStart": "04-06"
};

export default countryDefinition;
