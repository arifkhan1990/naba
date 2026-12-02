/**
 * Types mirror the NABA v0.1 HTTP contract (docs/CONTRACTS.md §5, §6.3) plus
 * the additive v0.2 tax fields (docs/V0.2-CLOSURE.md, "Tax engine contract").
 * Extra fields returned by future versions are tolerated through index
 * signatures; nothing here depends on @nabasolution/* packages.
 */

export interface Money {
  /** Integer minor units (for example 125000 for BDT 1,250.00). */
  amount: number;
  /** ISO 4217 code, for example "BDT" or "USD". */
  currency: string;
  [key: string]: unknown;
}

/* ------------------------------------------------------------------ */
/* Catalog                                                             */
/* ------------------------------------------------------------------ */

export interface Product {
  id: string;
  sku: string;
  name: string;
  description: string;
  price: Money;
  image?: string;
  /** Live stock fields added by the commerce route. */
  stock?: number;
  available?: number;
  quantity?: number;
  inStock?: boolean;
  [key: string]: unknown;
}

export interface ProductList {
  products: Product[];
  [key: string]: unknown;
}

export interface CartLineInput {
  productId: string;
  quantity: number;
}

/* ------------------------------------------------------------------ */
/* Quote                                                               */
/* ------------------------------------------------------------------ */

export interface QuoteLine {
  productId: string;
  sku: string;
  name: string;
  quantity: number;
  unitPrice: Money;
  lineTotal: Money;
  [key: string]: unknown;
}

export interface Quote {
  items: QuoteLine[];
  subtotal: Money;
  tax: Money;
  shipping: Money;
  total: Money;
  currency: string;
  /** Additive from the v0.2 tax engine: effective rate for the selected region. */
  taxRate?: number;
  /** Additive from the v0.2 tax engine: jurisdiction label, e.g. "CA". */
  taxJurisdiction?: string;
  [key: string]: unknown;
}

/** Body sent to `POST /api/cart/quote`. `region` is only used by US stores. */
export interface QuoteRequest {
  items: CartLineInput[];
  shippingProvider?: string;
  region?: string;
}

/* ------------------------------------------------------------------ */
/* Orders                                                              */
/* ------------------------------------------------------------------ */

export interface Customer {
  name: string;
  phone: string;
  address: string;
  postalCode: string;
  /** US state code used for state-level sales tax. Omitted for non-US stores. */
  region?: string;
  email?: string;
  [key: string]: unknown;
}

export type OrderStatus = "pending_payment" | "confirmed" | "cancelled";

export interface OrderItem {
  productId: string;
  sku: string;
  name: string;
  quantity: number;
  unitPrice: Money;
  lineTotal: Money;
  [key: string]: unknown;
}

export interface Order {
  id: string;
  status: OrderStatus | string;
  customer: Customer;
  items: OrderItem[];
  totals: Quote;
  paymentId?: string;
  reservationId?: string;
  createdAt: string;
  updatedAt: string;
  [key: string]: unknown;
}

/* ------------------------------------------------------------------ */
/* Payments                                                            */
/* ------------------------------------------------------------------ */

export type PaymentStatus =
  | "requires_confirmation"
  | "succeeded"
  | "failed"
  | "refunded";

export interface Payment {
  id: string;
  orderId: string;
  provider: string;
  amount: Money;
  status: PaymentStatus | string;
  reference?: string;
  redirectUrl?: string;
  createdAt: string;
  [key: string]: unknown;
}

/* ------------------------------------------------------------------ */
/* Runtime discovery                                                   */
/* ------------------------------------------------------------------ */

export interface Health {
  status: string;
  app: string;
  version: string;
  country: string;
  uptimeMs: number;
  modules: string[];
  [key: string]: unknown;
}

export interface MetaApp {
  name: string;
  version?: string;
  environment?: string;
  [key: string]: unknown;
}

export interface MetaCountry {
  code: string;
  name?: string;
  flag?: string;
  currency?: string;
  locale?: string;
  phonePrefix?: string;
  postalCode?: {
    pattern?: string;
    example?: string;
    [key: string]: unknown;
  };
  tax?: {
    label?: string;
    rate?: number;
    inclusive?: boolean;
    /** Optional jurisdiction label supplied by newer runtimes. */
    jurisdiction?: string;
    [key: string]: unknown;
  };
  payments?: string[];
  shipping?: string[];
  [key: string]: unknown;
}

export interface MetaProvider {
  id: string;
  label?: string;
  kind?: string;
  [key: string]: unknown;
}

/**
 * `/api/meta` is a summary. The runtime may return app/country as objects or
 * codes, and providers under `providers` or `integrations`. `normalizeMeta`
 * in api.ts flattens all of those into NormalizedMeta.
 */
export interface Meta {
  app?: MetaApp | string;
  country?: MetaCountry | string;
  frontend?: string;
  database?: string;
  modules?: Array<string | { name?: string; [key: string]: unknown }>;
  providers?:
    | {
        payments?: Array<MetaProvider | string>;
        payment?: Array<MetaProvider | string>;
        shipping?: Array<MetaProvider | string>;
        [key: string]: unknown;
      }
    | Array<MetaProvider | string>;
  integrations?: {
    payments?: string[];
    payment?: string[];
    shipping?: string[];
    [key: string]: unknown;
  };
  payments?: Array<MetaProvider | string>;
  shipping?: Array<MetaProvider | string>;
  currency?: string;
  [key: string]: unknown;
}

export interface ProviderOption {
  id: string;
  label: string;
}

/** Flattened, UI-friendly view of `/api/meta` + `/api/health`. */
export interface NormalizedMeta {
  appName: string;
  appVersion?: string;
  countryCode?: string;
  countryName?: string;
  flag?: string;
  currency?: string;
  locale?: string;
  phonePrefix?: string;
  postalPattern?: string;
  postalExample?: string;
  taxLabel: string;
  taxRate?: number;
  taxJurisdiction?: string;
  moduleCount: number;
  payments: ProviderOption[];
  shipping: ProviderOption[];
  frontend?: string;
  database?: string;
}

/* ------------------------------------------------------------------ */
/* Checkout                                                            */
/* ------------------------------------------------------------------ */

export interface CheckoutRequest {
  items: CartLineInput[];
  customer: Customer;
  paymentProvider: string;
  shippingProvider: string;
}

export interface CheckoutResponse {
  order: Order;
  payment: Payment;
  [key: string]: unknown;
}

export interface VerifyResponse {
  order: Order;
  payment: Payment;
  accounting?: { journalId?: string | null };
  [key: string]: unknown;
}

/** Server error envelope: `{ error: { code, message, details? } }`. */
export interface ApiErrorShape {
  error?: {
    code?: string;
    message?: string;
    details?: unknown;
  };
  code?: string;
  message?: string;
  [key: string]: unknown;
}

/** An order created during this browser session. */
export interface SessionOrder {
  order: Order;
  payment?: Payment;
  accountingJournalId?: string;
}
