import type { CountryDefinition } from "@nabasolution/core";

/**
 * Singapore country pack (SG).
 *
 * Data-only: currency, locale, timezone, tax and provider ids. No network calls.
 */
export const countryDefinition: CountryDefinition = {
  "code": "SG",
  "name": "Singapore",
  "flag": "🇸🇬",
  "currency": "SGD",
  "locale": "en-SG",
  "timezone": "Asia/Singapore",
  "phonePrefix": "+65",
  "postalCode": {
    "pattern": "^\\d{6}$",
    "example": "018956"
  },
  "tax": {
    "label": "GST",
    "rate": 0.09,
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
  "fiscalYearStart": "04-01"
};

export default countryDefinition;
