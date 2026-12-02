# NABA Storefront Template

Standalone **Vite + React 19 + TypeScript** storefront for NABA v0.2. It talks
only to the HTTP API exposed by the NABA runtime — there are no `@nabasolution/*`
imports, no UI library, and no external fonts.

## Requirements

- Node.js **22+**
- A running NABA store API (defaults to `http://localhost:3000`)

## Install and run

```bash
cd templates/apps/web      # or <generated-project>/apps/web
npm install
npm run dev                # http://localhost:5173
```

Production build and tests:

```bash
npm run build              # tsc --noEmit && vite build
npm run preview            # serves dist/ on http://localhost:4173
npm run typecheck          # tsc --noEmit only
npm test                   # vitest run (jsdom)
npm run test:watch         # vitest in watch mode
```

Vitest + jsdom are the only test devDependencies. The suite covers meta/order/
quote/payment normalization, money and tax formatting, stock parsing, cart
quantity math, and checkout validation, plus a server-rendered check that the
State select only appears for US stores.

Start the API separately from the generated project root:

```bash
pnpm dev                   # NABA runtime, port 3000
```

If the API is unreachable, the storefront shows a setup banner with the
expected URL and a retry button.

## API base URL and proxy

| Setup | Behaviour |
| --- | --- |
| `VITE_API_BASE` unset | Requests go to `http://localhost:3000/api/...` |
| `VITE_API_BASE=http://host:port` | Requests go to that absolute base |
| `VITE_API_BASE=` (empty) | Requests use relative `/api/...`; Vite proxies to `http://localhost:3000` |

Copy `.env.example` to `.env.local` to override locally:

```bash
cp .env.example .env.local
# then edit VITE_API_BASE
```

The dev server (`vite.config.ts`) proxies `/api` to `http://localhost:3000` and
the preview server uses the same rule. The proxy only applies when the browser
requests a relative path, so set `VITE_API_BASE=` if you want to use it.

## Expected endpoints

All money values are **integer minor units** (`125000` = BDT 1,250.00) with an
ISO 4217 currency. The UI formats using the currency's own minor unit count, so
BDT/USD (2), JPY (0), and KWD (3) are handled without hardcoding.

| Method | Path | Used for |
| --- | --- | --- |
| `GET` | `/api/health` | App/country/module summary + online badge |
| `GET` | `/api/meta` | Country, currency, tax label, providers |
| `GET` | `/api/catalog` | `{ products: [...] }` with live stock |
| `POST` | `/api/cart/quote` | `{ items: [{ productId, quantity }], shippingProvider?, region? }` → quote |
| `POST` | `/api/checkout` | Creates order, reservation, and payment intent |
| `POST` | `/api/payments/:id/verify` | Verifies sandbox payment, confirms order |
| `POST` | `/api/orders/:id/cancel` | Cancels order, releases stock |
| `GET` | `/api/orders/:id` | Fallback after verify/cancel if absent from response |

Quotes may include the v0.2 additive fields `taxRate` and `taxJurisdiction`
(e.g. `"CA"`); when present they refine the tax row label.

Checkout body sent by the form (Bangladesh):

```json
{
  "items": [{ "productId": "prod_tshirt", "quantity": 1 }],
  "customer": {
    "name": "Ayesha Rahman",
    "phone": "+8801712345678",
    "address": "House 12, Road 5, Dhanmondi, Dhaka 1205",
    "postalCode": "1205"
  },
  "paymentProvider": "bkash",
  "shippingProvider": "pathao"
}
```

For a US store, `customer.region` is added and quote requests get a top-level
`region`:

```json
{
  "items": [{ "productId": "prod_tshirt", "quantity": 1 }],
  "customer": {
    "name": "Sam Lee",
    "phone": "+1 415 555 0132",
    "address": "1 Market Street, San Francisco",
    "postalCode": "94105",
    "region": "CA"
  },
  "paymentProvider": "stripe",
  "shippingProvider": "usps"
}
```

## US state sales tax

When `GET /api/meta` reports `country.code === "US"`:

- Checkout shows a required **State** select (ZIP and ZIP+4 are validated).
- The chosen two-letter code is sent as `region` both in `POST /api/cart/quote`
  (top level) and in `POST /api/checkout` (`customer.region`).
- The live quote re-fetches whenever the state or shipping provider changes, so
  the tax row follows the selected jurisdiction.
- The tax row shows the engine's label plus rate/jurisdiction when the API
  returns them, e.g. `Sales Tax (7.25%) · CA`.
- Supported states (state base rates used by the backend tax engine):
  AK 0%, AZ 5.6%, CA 7.25%, CO 2.9%, DE 0%, FL 6%, GA 4%, IL 6.25%, MA 6.25%,
  MT 0%, NC 4.75%, NH 0%, NV 6.85%, NY 4%, OH 5.75%, OR 0%, PA 6%, TX 6.25%,
  WA 6.5%. Unknown/unsupported codes are taxed at 0 by the engine.

For every other country (Bangladesh included) the field is not rendered and no
`region` is sent — BD keeps its single 15% VAT.

`/api/meta` is treated tolerantly: app/country may be objects or codes, modules
may be strings or `{ name }` objects, and payment/shipping providers may appear
under `providers`, `integrations`, `payments`/`shipping`, the country definition,
or be derived from installed module names such as `@nabasolution/payment-bkash`.
Explicit provider labels win over generated titles.

Errors are expected as `{ "error": { "code": "...", "message": "..." } }` and
are surfaced through an inline banner and a toast. Common codes handled with
friendly copy include `VALIDATION_ERROR`, `INSUFFICIENT_STOCK`,
`PRODUCT_NOT_FOUND`, `PAYMENT_FAILED`, and `NETWORK_ERROR`.

## Screens and behaviour

- Header: app name, country/flag, currency, module count, API status, cart count.
- Catalog: product grid with live stock, quantity stepper, disabled out-of-stock
  items, loading skeletons, empty and error states, manual stock refresh.
- Cart drawer (dialog): line items, quantity +/−, remove, debounced live quote
  (subtotal, country tax label, shipping, total). `Esc` closes, Tab is trapped,
  focus returns to the trigger, background scroll is locked.
- Checkout: name, phone, address, postal code, payment and shipping selects;
  inline validation, country postal-pattern check, disabled/loading states. US
  stores also get a required State select that drives state sales tax.
- Order result: order id/status/total, sandbox payment link (`target="_blank"`,
  `rel="noreferrer noopener"`), simulate-verification button, success state.
- Recent orders: session-only list (cleared on reload) with details, verify and
  cancel actions.

## Sandbox note

Payment and shipping providers are deterministic sandbox adapters. No real
charge, capture, or shipment is created. The "Open sandbox payment" link goes to
the provider's sandbox page; "Simulate payment verification" calls the runtime
verify endpoint, which commits inventory and posts the accounting entry.

## Project structure

```text
templates/apps/web/
  index.html
  package.json
  tsconfig.json
  vite.config.ts
  .env.example
  src/
    main.tsx          React entry
    App.tsx           state + API orchestration
    api.ts            fetch client, meta/order normalization, errors
    types.ts          API contract types (tolerates unknown fields)
    format.ts         Intl money/date formatting, tax label
    catalog.ts        stock parsing and helpers
    cart.ts           quantity clamping and line totals
    checkout.ts       checkout values + country-aware validation
    tax.ts            US state codes/rates and region gating
    a11y.ts           reduced-motion scroll helpers
    useFocusTrap.ts   dialog focus management
    styles.css        hand-written design tokens and responsive CSS
    *.test.ts(x)      Vitest unit tests (jsdom)
    components/       header, hero, products, drawer, checkout, orders, toast
```

## Notes

- No environment secrets are read by the frontend.
- Long names, SKUs, addresses, and monospace order ids wrap instead of
  overflowing.
- `prefers-reduced-motion` disables draws, shimmer, and smooth scrolling.
- Images are lazy-loaded with an initials fallback if the remote image fails.
