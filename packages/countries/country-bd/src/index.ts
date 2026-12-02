import type { CountryDefinition } from "@nabasolution/core";

/**
 * Bangladesh country pack (BD).
 *
 * Data-only: currency, locale, timezone, tax and provider ids. No network calls.
 */
export const countryDefinition: CountryDefinition = {
  "code": "BD",
  "name": "Bangladesh",
  "flag": "🇧🇩",
  "currency": "BDT",
  "locale": "bn-BD",
  "timezone": "Asia/Dhaka",
  "phonePrefix": "+880",
  "postalCode": {
    "pattern": "^\\d{4}$",
    "example": "1205"
  },
  "tax": {
    "label": "VAT",
    "rate": 0.15,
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
    "bkash",
    "nagad",
    "sslcommerz"
  ],
  "shipping": [
    "pathao",
    "steadfast"
  ],
  "sms": [
    "bulksms"
  ],
  "fiscalYearStart": "07-01"
};

export default countryDefinition;
