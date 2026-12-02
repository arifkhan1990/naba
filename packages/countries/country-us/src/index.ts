import type { CountryDefinition } from "@nabasolution/core";

/**
 * United States country pack (US).
 *
 * Data-only: currency, locale, timezone, tax and provider ids. No network calls.
 */
export const countryDefinition: CountryDefinition = {
  "code": "US",
  "name": "United States",
  "flag": "🇺🇸",
  "currency": "USD",
  "locale": "en-US",
  "timezone": "America/New_York",
  "phonePrefix": "+1",
  "postalCode": {
    "pattern": "^\\d{5}(-\\d{4})?$",
    "example": "94105"
  },
  "tax": {
    "label": "Sales Tax",
    "rate": 0,
    "inclusive": false
  },
  "addressFormat": [
    "address",
    "city",
    "state",
    "postalCode",
    "country"
  ],
  "payments": [
    "stripe",
    "paypal",
    "googlepay"
  ],
  "shipping": [
    "usps",
    "ups",
    "fedex"
  ],
  "sms": [
    "twilio"
  ],
  "fiscalYearStart": "01-01"
};

export default countryDefinition;
