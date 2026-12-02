import type { CountryDefinition } from "@nabasolution/core";

/**
 * United Arab Emirates country pack (AE).
 *
 * Data-only: currency, locale, timezone, tax and provider ids. No network calls.
 */
export const countryDefinition: CountryDefinition = {
  "code": "AE",
  "name": "United Arab Emirates",
  "flag": "🇦🇪",
  "currency": "AED",
  "locale": "ar-AE",
  "timezone": "Asia/Dubai",
  "phonePrefix": "+971",
  "postalCode": {
    "pattern": "^\\d{4,6}$",
    "example": "12345"
  },
  "tax": {
    "label": "VAT",
    "rate": 0.05,
    "inclusive": false
  },
  "addressFormat": [
    "address",
    "area",
    "city",
    "postalCode",
    "country"
  ],
  "payments": [
    "stripe",
    "paypal"
  ],
  "shipping": [
    "ups",
    "fedex"
  ],
  "sms": [
    "twilio"
  ],
  "fiscalYearStart": "01-01"
};

export default countryDefinition;
