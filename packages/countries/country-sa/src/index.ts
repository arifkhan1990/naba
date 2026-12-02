import type { CountryDefinition } from "@nabasolution/core";

/**
 * Saudi Arabia country pack (SA).
 *
 * Data-only: currency, locale, timezone, tax and provider ids. No network calls.
 */
export const countryDefinition: CountryDefinition = {
  "code": "SA",
  "name": "Saudi Arabia",
  "flag": "🇸🇦",
  "currency": "SAR",
  "locale": "ar-SA",
  "timezone": "Asia/Riyadh",
  "phonePrefix": "+966",
  "postalCode": {
    "pattern": "^\\d{5}(-\\d{4})?$",
    "example": "11564"
  },
  "tax": {
    "label": "VAT",
    "rate": 0.15,
    "inclusive": false
  },
  "addressFormat": [
    "address",
    "district",
    "city",
    "postalCode",
    "country"
  ],
  "payments": [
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
