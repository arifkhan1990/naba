import type {
  CartLineInput,
  CheckoutRequest,
  CheckoutResponse,
  Customer,
  Health,
  Meta,
  Money,
  NormalizedMeta,
  Order,
  OrderItem,
  Payment,
  Product,
  ProviderOption,
  Quote,
  QuoteLine,
  QuoteRequest,
  VerifyResponse,
} from "./types";

/* ------------------------------------------------------------------ */
/* Configuration                                                       */
/* ------------------------------------------------------------------ */

const DEFAULT_API_BASE = "http://localhost:3000";

const configuredBase = import.meta.env.VITE_API_BASE as string | undefined;
/**
 * Unset env => default runtime URL. Explicit empty string => relative `/api`
 * so the Vite dev proxy handles requests.
 */
export const apiBase = (
  configuredBase === undefined ? DEFAULT_API_BASE : configuredBase
)
  .trim()
  .replace(/\/+$/, "");

export const apiBaseLabel = apiBase || "same origin (/api)";

function apiUrl(path: string): string {
  return `${apiBase}${path}`;
}

/* ------------------------------------------------------------------ */
/* Errors                                                              */
/* ------------------------------------------------------------------ */

export class ApiError extends Error {
  readonly code: string;
  readonly status: number;
  readonly details?: unknown;

  constructor(code: string, message: string, status = 0, details?: unknown) {
    super(message);
    this.name = "ApiError";
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

const STATUS_MESSAGES: Record<number, string> = {
  400: "The request was rejected. Check the form and try again.",
  401: "This request needs a valid session token.",
  402: "The sandbox payment provider declined the payment.",
  404: "The requested record was not found.",
  409: "There is not enough stock left for this order.",
  500: "The store API hit an internal error. Try again.",
};

function extractError(
  payload: unknown,
  status: number,
): { code: string; message: string; details: unknown } {
  if (isRecord(payload)) {
    const nested = isRecord(payload.error) ? payload.error : null;
    const code =
      asString(nested?.code) ?? asString(payload.code) ?? `HTTP_${status}`;
    const message =
      asString(nested?.message) ??
      asString(payload.message) ??
      STATUS_MESSAGES[status] ??
      `Request failed with status ${status}.`;
    const details = nested?.details ?? payload.details;
    return { code, message, details };
  }

  return {
    code: `HTTP_${status}`,
    message:
      typeof payload === "string" && payload.trim()
        ? payload.trim()
        : (STATUS_MESSAGES[status] ?? `Request failed with status ${status}.`),
    details: payload,
  };
}

export function isRequestAborted(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "name" in error &&
    (error as { name?: unknown }).name === "AbortError"
  );
}

export function errorMessage(
  error: unknown,
  fallback = "Something went wrong. Please try again.",
): string {
  if (error instanceof ApiError) return error.message;
  if (error instanceof Error && error.message) return error.message;
  return fallback;
}

/* ------------------------------------------------------------------ */
/* Transport                                                           */
/* ------------------------------------------------------------------ */

async function request<T>(
  path: string,
  init: RequestInit = {},
  signal?: AbortSignal,
): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set("Accept", "application/json");
  if (init.body !== undefined && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  const timeout =
    typeof AbortSignal.timeout === "function"
      ? AbortSignal.timeout(15_000)
      : undefined;

  let response: Response;
  try {
    response = await fetch(apiUrl(path), {
      ...init,
      headers,
      signal: signal ?? timeout,
    });
  } catch (error) {
    if (isRequestAborted(error)) throw error;
    throw new ApiError(
      "NETWORK_ERROR",
      `Cannot reach the store API at ${apiBaseLabel}. Start it from the project root with pnpm dev, or set VITE_API_BASE.`,
      0,
    );
  }

  const text = await response.text();
  let payload: unknown = null;
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      payload = text;
    }
  }

  if (!response.ok) {
    const { code, message, details } = extractError(payload, response.status);
    throw new ApiError(code, message, response.status, details);
  }

  return payload as T;
}

/* ------------------------------------------------------------------ */
/* Small runtime guards                                                */
/* ------------------------------------------------------------------ */

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function asString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value : undefined;
}

function asNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value)
    ? value
    : undefined;
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

/* ------------------------------------------------------------------ */
/* Meta normalization                                                  */
/* ------------------------------------------------------------------ */

function titleCase(id: string): string {
  return id
    .split(/[-_]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

/** Build a regional-indicator flag when meta only returns a country code. */
function flagFromCode(code: string | undefined): string | undefined {
  if (!code || !/^[A-Za-z]{2}$/.test(code)) return undefined;
  return String.fromCodePoint(
    ...[...code.toUpperCase()].map(
      (char) => 0x1f1e6 + char.charCodeAt(0) - 65,
    ),
  );
}

/** Flatten the `/api/meta` summary into something the UI can render. */
export function normalizeMeta(
  metaValue: Meta | null,
  health?: Health | null,
): NormalizedMeta {
  const meta = metaValue ?? {};
  const app = typeof meta.app === "object" && meta.app !== null ? meta.app : null;
  const country =
    typeof meta.country === "object" && meta.country !== null
      ? meta.country
      : null;

  const countryCodeRaw =
    typeof meta.country === "string"
      ? meta.country
      : (country?.code ?? asString(health?.country) ?? asString(meta.countryCode));
  const countryCode = countryCodeRaw
    ? countryCodeRaw.trim().toUpperCase()
    : undefined;

  const moduleNames: string[] = [];
  if (Array.isArray(meta.modules)) {
    for (const entry of meta.modules) {
      if (typeof entry === "string") moduleNames.push(entry);
      else if (isRecord(entry) && typeof entry.name === "string") {
        moduleNames.push(entry.name);
      }
    }
  }
  if (moduleNames.length === 0 && Array.isArray(health?.modules)) {
    for (const entry of health.modules) {
      if (typeof entry === "string") moduleNames.push(entry);
    }
  }

  const countryShipping = new Set(
    asArray(country?.shipping).filter(
      (entry): entry is string => typeof entry === "string",
    ),
  );

  const paymentMap = new Map<string, ProviderOption>();
  const shippingMap = new Map<string, ProviderOption>();

  const addProvider = (kind: "payment" | "shipping", raw: unknown): void => {
    const map = kind === "payment" ? paymentMap : shippingMap;

    if (typeof raw === "string") {
      const id = raw.trim();
      if (!id || map.has(id)) return;
      map.set(id, { id, label: titleCase(id) });
      return;
    }

    if (!isRecord(raw)) return;
    const id = asString(raw.id) ?? asString(raw.provider);
    if (!id) return;
    const label = asString(raw.label) ?? titleCase(id);
    map.set(id, { id, label });
  };

  const addProviderList = (
    kind: "payment" | "shipping",
    list: unknown[],
  ): void => {
    for (const entry of list) addProvider(kind, entry);
  };

  // 1. Explicit provider objects (may include labels and a kind).
  if (Array.isArray(meta.providers)) {
    for (const entry of meta.providers) {
      const kind =
        isRecord(entry) && typeof entry.kind === "string"
          ? entry.kind.toLowerCase()
          : "";
      const id =
        typeof entry === "string"
          ? entry
          : isRecord(entry)
            ? (asString(entry.id) ?? asString(entry.provider))
            : undefined;
      if (!id) continue;

      if (kind.includes("ship")) addProvider("shipping", entry);
      else if (kind.includes("pay")) addProvider("payment", entry);
      else if (countryShipping.has(id)) addProvider("shipping", entry);
      else addProvider("payment", entry);
    }
  } else if (isRecord(meta.providers)) {
    addProviderList(
      "payment",
      asArray(meta.providers.payments ?? meta.providers.payment),
    );
    addProviderList("shipping", asArray(meta.providers.shipping));
  }

  // 2. Integration id lists from meta/country.
  addProviderList(
    "payment",
    asArray(meta.integrations?.payments ?? meta.integrations?.payment),
  );
  addProviderList("shipping", asArray(meta.integrations?.shipping));
  addProviderList("payment", asArray(meta.payments));
  addProviderList("shipping", asArray(meta.shipping));
  addProviderList("payment", asArray(country?.payments));
  addProviderList("shipping", asArray(country?.shipping));

  // 3. Derive ids from installed module names (@nabasolution/payment-bkash, ...).
  const modulePattern = /^(?:@nabasolution\/)?(payment|shipping)-([a-z0-9][a-z0-9-]*)$/i;
  for (const name of moduleNames) {
    const match = modulePattern.exec(name);
    if (!match) continue;
    const [, kind, id] = match;
    if (!kind || !id) continue;
    addProvider(kind.toLowerCase() === "shipping" ? "shipping" : "payment", id);
  }

  return {
    appName:
      asString(app?.name) ??
      asString(meta.appName) ??
      asString(meta.name) ??
      asString(health?.app) ??
      "NABA Store",
    appVersion: asString(app?.version) ?? asString(health?.version),
    countryCode,
    countryName: asString(country?.name),
    flag: asString(country?.flag) ?? flagFromCode(countryCode),
    currency:
      asString(country?.currency) ??
      asString(meta.currency) ??
      asString(meta.currencyCode),
    locale: asString(country?.locale) ?? asString(meta.locale),
    phonePrefix: asString(country?.phonePrefix),
    postalPattern: asString(country?.postalCode?.pattern),
    postalExample: asString(country?.postalCode?.example),
    taxLabel: asString(country?.tax?.label) ?? "Tax",
    taxRate: asNumber(country?.tax?.rate),
    taxJurisdiction: asString(country?.tax?.jurisdiction),
    moduleCount: moduleNames.length,
    payments: [...paymentMap.values()],
    shipping: [...shippingMap.values()],
    frontend: asString(meta.frontend),
    database: asString(meta.database),
  };
}

/* ------------------------------------------------------------------ */
/* Shape normalization                                                 */
/* ------------------------------------------------------------------ */

function asMoney(value: unknown): Money | null {
  if (!isRecord(value)) return null;
  const amount = asNumber(value.amount);
  const currency = asString(value.currency);
  if (amount === undefined || !currency) return null;
  return { ...value, amount, currency };
}

function normalizeLine(value: unknown): QuoteLine | null {
  if (!isRecord(value)) return null;
  const productId = asString(value.productId);
  const quantity = asNumber(value.quantity);
  const unitPrice = asMoney(value.unitPrice);
  const lineTotal = asMoney(value.lineTotal);
  if (!productId || quantity === undefined || !unitPrice || !lineTotal) {
    return null;
  }
  return {
    ...value,
    productId,
    sku: asString(value.sku) ?? "",
    name: asString(value.name) ?? productId,
    quantity,
    unitPrice,
    lineTotal,
  };
}

export function normalizeQuote(input: unknown): Quote | null {
  if (!isRecord(input)) return null;
  // Accept both `{ ...quote }` and `{ quote: { ...quote } }` envelopes.
  const value =
    isRecord(input.quote) && !isRecord(input.total) ? input.quote : input;

  const subtotal = asMoney(value.subtotal);
  const total = asMoney(value.total);
  if (!subtotal || !total) return null;

  const tax = asMoney(value.tax) ?? { amount: 0, currency: total.currency };
  const shipping = asMoney(value.shipping) ?? {
    amount: 0,
    currency: total.currency,
  };
  const items = asArray(value.items)
    .map(normalizeLine)
    .filter((line): line is QuoteLine => line !== null);

  return {
    ...value,
    items,
    subtotal,
    tax,
    shipping,
    total,
    currency: asString(value.currency) ?? total.currency,
    taxRate: asNumber(value.taxRate),
    taxJurisdiction: asString(value.taxJurisdiction),
  };
}

function quoteFromItems(items: OrderItem[]): Quote {
  const currency = items[0]?.lineTotal.currency ?? "";
  const subtotalAmount = items.reduce(
    (sum, item) => sum + item.lineTotal.amount,
    0,
  );
  return {
    items,
    subtotal: { amount: subtotalAmount, currency },
    tax: { amount: 0, currency },
    shipping: { amount: 0, currency },
    total: { amount: subtotalAmount, currency },
    currency,
  };
}

function normalizeCustomer(value: unknown): Customer {
  const record = isRecord(value) ? value : {};
  return {
    ...record,
    name: asString(record.name) ?? "",
    phone: asString(record.phone) ?? "",
    address: asString(record.address) ?? "",
    postalCode: asString(record.postalCode) ?? "",
  };
}

export function normalizeOrder(input: unknown): Order | null {
  if (!isRecord(input)) return null;
  // Accept both a raw order and `{ order: {...} }` from checkout/verify.
  const value =
    isRecord(input.order) && !asString(input.id) ? input.order : input;
  const id = asString(value.id);
  if (!id) return null;

  const items = asArray(value.items)
    .map(normalizeLine)
    .filter((line): line is QuoteLine => line !== null);
  const totals = normalizeQuote(value.totals) ?? quoteFromItems(items);
  const createdAt = asString(value.createdAt) ?? "";
  const updatedAt = asString(value.updatedAt) ?? createdAt;

  return {
    ...value,
    id,
    status: asString(value.status) ?? "pending_payment",
    customer: normalizeCustomer(value.customer),
    items,
    totals,
    createdAt,
    updatedAt,
  };
}

export function normalizePayment(input: unknown, order?: Order): Payment | null {
  if (!isRecord(input)) return null;
  // Accept both a raw payment and `{ payment: {...} }` from checkout/verify.
  const value =
    isRecord(input.payment) && !asString(input.id) ? input.payment : input;
  const id = asString(value.id);
  if (!id) return null;

  return {
    ...value,
    id,
    orderId: asString(value.orderId) ?? order?.id ?? "",
    provider: asString(value.provider) ?? "",
    amount: asMoney(value.amount) ??
      order?.totals.total ?? { amount: 0, currency: "" },
    status: asString(value.status) ?? "requires_confirmation",
    createdAt: asString(value.createdAt) ?? order?.createdAt ?? "",
    redirectUrl: asString(value.redirectUrl),
    reference: asString(value.reference),
  };
}

function paymentFallback(order: Order, raw: Record<string, unknown>): Payment {
  return {
    id: asString(raw.paymentId) ?? order.paymentId ?? "",
    orderId: order.id,
    provider: asString(raw.paymentProvider) ?? asString(raw.provider) ?? "",
    amount: asMoney(raw.amount) ?? order.totals.total,
    status: asString(raw.paymentStatus) ?? "requires_confirmation",
    createdAt: order.createdAt,
    redirectUrl:
      asString(raw.redirectUrl) ??
      asString(raw.paymentUrl) ??
      asString(raw.paymentRedirectUrl),
    reference:
      asString(raw.paymentReference) ?? asString(raw.reference),
  };
}

function normalizeProduct(value: unknown): Product | null {
  if (!isRecord(value)) return null;
  const id = asString(value.id);
  const price = asMoney(value.price);
  if (!id || !price) return null;

  return {
    ...value,
    id,
    sku: asString(value.sku) ?? "",
    name: asString(value.name) ?? id,
    description: asString(value.description) ?? "",
    price,
    image: asString(value.image),
  };
}

/* ------------------------------------------------------------------ */
/* Public API                                                          */
/* ------------------------------------------------------------------ */

export async function getHealth(signal?: AbortSignal): Promise<Health> {
  return request<Health>("/api/health", {}, signal);
}

export async function getMeta(signal?: AbortSignal): Promise<Meta> {
  return request<Meta>("/api/meta", {}, signal);
}

export async function getCatalog(signal?: AbortSignal): Promise<Product[]> {
  const raw = await request<unknown>("/api/catalog", {}, signal);
  const candidates = Array.isArray(raw)
    ? raw
    : isRecord(raw) && Array.isArray(raw.products)
      ? raw.products
      : null;

  if (!candidates) {
    throw new ApiError(
      "BAD_RESPONSE",
      "The catalog response did not include a products array.",
    );
  }

  return candidates
    .map(normalizeProduct)
    .filter((product): product is Product => product !== null);
}

export async function quoteCart(
  items: CartLineInput[],
  shippingProvider?: string,
  region?: string,
  signal?: AbortSignal,
): Promise<Quote> {
  const raw = await request<unknown>(
    "/api/cart/quote",
    {
      method: "POST",
      body: JSON.stringify({
        items,
        ...(shippingProvider ? { shippingProvider } : {}),
        ...(region ? { region } : {}),
      } satisfies QuoteRequest),
    },
    signal,
  );
  const quote = normalizeQuote(raw);
  if (!quote) {
    throw new ApiError(
      "BAD_RESPONSE",
      "The quote response did not match the expected shape.",
    );
  }
  return quote;
}

export async function checkout(
  payload: CheckoutRequest,
): Promise<CheckoutResponse> {
  const raw = await request<unknown>("/api/checkout", {
    method: "POST",
    body: JSON.stringify(payload),
  });

  const record = isRecord(raw) ? raw : {};
  const order = normalizeOrder(
    isRecord(record.order) ? record.order : record,
  );
  if (!order) {
    throw new ApiError(
      "BAD_RESPONSE",
      "Checkout succeeded but the response did not include an order.",
    );
  }

  const payment =
    normalizePayment(isRecord(record.payment) ? record.payment : null, order) ??
    paymentFallback(order, record);

  return { order, payment };
}

export async function getOrder(orderId: string): Promise<Order> {
  const raw = await request<unknown>(
    `/api/orders/${encodeURIComponent(orderId)}`,
  );
  const record = isRecord(raw) ? raw : {};
  const order = normalizeOrder(
    isRecord(record.order) ? record.order : record,
  );
  if (!order) {
    throw new ApiError(
      "BAD_RESPONSE",
      "The order response did not match the expected shape.",
    );
  }
  return order;
}

export async function verifyPayment(paymentId: string): Promise<VerifyResponse> {
  const raw = await request<unknown>(
    `/api/payments/${encodeURIComponent(paymentId)}/verify`,
    { method: "POST", body: JSON.stringify({}) },
  );

  const record = isRecord(raw) ? raw : {};
  const rawId = asString(record.id);
  const payment =
    normalizePayment(isRecord(record.payment) ? record.payment : null) ??
    (rawId?.startsWith("pay_") ? normalizePayment(record) : null);
  let order = normalizeOrder(
    isRecord(record.order)
      ? record.order
      : rawId?.startsWith("ord_")
        ? record
        : null,
  );

  if (!order) {
    const orderId = payment?.orderId;
    if (orderId) {
      order = await getOrder(orderId);
    }
  }

  if (!order) {
    throw new ApiError(
      "BAD_RESPONSE",
      "The payment was verified but the order could not be loaded.",
    );
  }

  const resolvedPayment: Payment =
    payment ?? {
      id: paymentId,
      orderId: order.id,
      provider: asString(record.provider) ?? "",
      amount: order.totals.total,
      status:
        order.status === "confirmed" ? "succeeded" : "requires_confirmation",
      createdAt: order.updatedAt || order.createdAt,
    };

  const accountingRecord = isRecord(record.accounting) ? record.accounting : null;
  const accounting = accountingRecord
    ? { journalId: asString(accountingRecord.journalId) ?? null }
    : undefined;

  return { order, payment: resolvedPayment, accounting };
}

export async function cancelOrder(orderId: string): Promise<Order> {
  const raw = await request<unknown>(
    `/api/orders/${encodeURIComponent(orderId)}/cancel`,
    { method: "POST", body: JSON.stringify({}) },
  );
  const record = isRecord(raw) ? raw : {};
  const order = normalizeOrder(
    isRecord(record.order) ? record.order : record,
  );
  if (order) return order;
  return getOrder(orderId);
}

/* ------------------------------------------------------------------ */
/* Test helpers (exported for future unit tests)                       */
/* ------------------------------------------------------------------ */

export const __internals = {
  normalizeMeta,
  normalizeOrder,
  normalizeQuote,
  normalizePayment,
  isRecord,
  asMoney,
};
