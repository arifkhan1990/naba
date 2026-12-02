import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  apiBaseLabel,
  cancelOrder,
  checkout,
  errorMessage,
  getCatalog,
  getHealth,
  getMeta,
  isRequestAborted,
  normalizeMeta,
  quoteCart,
  verifyPayment,
} from "./api";
import type {
  CartLineInput,
  NormalizedMeta,
  Product,
  Quote,
  SessionOrder,
} from "./types";
import { stockInfo } from "./catalog";
import { cartQuantity, clampQuantity } from "./cart";
import { formatTaxLabel } from "./format";
import { isUSStore, regionForRequest } from "./tax";
import { scrollIntoView } from "./a11y";
import { Header, type ApiState } from "./components/Header";
import { Hero } from "./components/Hero";
import { ProductGrid, type CatalogState } from "./components/ProductGrid";
import { CartDrawer, type CartLineView } from "./components/CartDrawer";
import {
  CheckoutForm,
  type CheckoutValues,
} from "./components/CheckoutForm";
import { QuoteSummary, type QuoteState } from "./components/QuoteSummary";
import { OrderPanel } from "./components/OrderPanel";
import { RecentOrders } from "./components/RecentOrders";
import {
  Toast,
  type ToastMessage,
  type ToastTone,
} from "./components/Toast";
import {
  AlertIcon,
  BagIcon,
  RefreshIcon,
} from "./components/Icons";

function upsertSessionOrder(
  list: SessionOrder[],
  entry: SessionOrder,
): SessionOrder[] {
  const index = list.findIndex((item) => item.order.id === entry.order.id);
  if (index === -1) return [entry, ...list];

  const next = [...list];
  const existing = next[index];
  next[index] = {
    order: entry.order,
    payment: entry.payment ?? existing?.payment,
  };
  return next;
}

export function App() {
  const [apiState, setApiState] = useState<ApiState>("loading");
  const [meta, setMeta] = useState<NormalizedMeta | null>(null);

  const [products, setProducts] = useState<Product[]>([]);
  const [catalogState, setCatalogState] = useState<CatalogState>("loading");
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [catalogRefreshing, setCatalogRefreshing] = useState(false);

  const [cart, setCart] = useState<Record<string, number>>({});
  const [quote, setQuote] = useState<Quote | null>(null);
  const [quoteState, setQuoteState] = useState<QuoteState>("idle");
  const [quoteError, setQuoteError] = useState<string | null>(null);
  const [quoteNonce, setQuoteNonce] = useState(0);
  const [selectedShipping, setSelectedShipping] = useState("");
  const [selectedRegion, setSelectedRegion] = useState("");

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [checkoutError, setCheckoutError] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [activeOrder, setActiveOrder] = useState<SessionOrder | null>(null);
  const [sessionOrders, setSessionOrders] = useState<SessionOrder[]>([]);

  const [toast, setToast] = useState<ToastMessage | null>(null);
  const toastId = useRef(0);

  const showToast = useCallback((tone: ToastTone, message: string) => {
    toastId.current += 1;
    setToast({ id: toastId.current, tone, message });
  }, []);

  const dismissToast = useCallback(() => setToast(null), []);

  /* ---------------------------------------------------------------- */
  /* Bootstrap: health, meta, catalog                                  */
  /* ---------------------------------------------------------------- */

  const bootstrap = useCallback(async (signal?: AbortSignal) => {
    setApiState("loading");
    const [healthResult, metaResult] = await Promise.allSettled([
      getHealth(signal),
      getMeta(signal),
    ]);
    if (signal?.aborted) return;

    const health =
      healthResult.status === "fulfilled" ? healthResult.value : null;
    const metaValue =
      metaResult.status === "fulfilled" ? metaResult.value : null;

    const normalized = normalizeMeta(metaValue, health);
    setMeta(normalized);
    setApiState(health || metaValue ? "online" : "offline");
    const firstShipping = normalized.shipping[0]?.id ?? "";
    setSelectedShipping((previous) => previous || firstShipping);
    // State-level tax only applies to US stores; clear selected state when the
    // runtime reports another country (for example after a config change).
    if (normalized.countryCode?.toUpperCase() !== "US") setSelectedRegion("");
  }, []);

  const loadCatalog = useCallback(async (signal?: AbortSignal) => {
    setCatalogState("loading");
    setCatalogError(null);
    try {
      const list = await getCatalog(signal);
      if (signal?.aborted) return;
      setProducts(list);
      setCatalogState("ready");
    } catch (error) {
      if (signal?.aborted || isRequestAborted(error)) return;
      setCatalogError(errorMessage(error));
      setCatalogState("error");
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void bootstrap(controller.signal);
    void loadCatalog(controller.signal);
    return () => controller.abort();
  }, [bootstrap, loadCatalog]);

  const refreshCatalog = useCallback(
    async (announce = false) => {
      setCatalogRefreshing(true);
      try {
        const list = await getCatalog();
        setProducts(list);
        setCatalogError(null);
        setCatalogState("ready");
        if (announce) {
          showToast("info", "Catalog and live stock refreshed.");
        }
      } catch (error) {
        showToast(
          "error",
          `Could not refresh stock: ${errorMessage(error)}`,
        );
      } finally {
        setCatalogRefreshing(false);
      }
    },
    [showToast],
  );

  const retryConnection = useCallback(() => {
    void bootstrap();
    void loadCatalog();
  }, [bootstrap, loadCatalog]);

  /* ---------------------------------------------------------------- */
  /* Derived storefront data                                           */
  /* ---------------------------------------------------------------- */

  const productsById = useMemo(
    () => new Map(products.map((product) => [product.id, product])),
    [products],
  );

  const cartLines = useMemo<CartLineView[]>(
    () =>
      Object.entries(cart).flatMap(([productId, quantity]) => {
        const product = productsById.get(productId);
        return product && quantity > 0 ? [{ product, quantity }] : [];
      }),
    [cart, productsById],
  );

  const cartItems = useMemo<CartLineInput[]>(
    () =>
      cartLines.map(({ product, quantity }) => ({
        productId: product.id,
        quantity,
      })),
    [cartLines],
  );

  const cartCount = useMemo(() => cartQuantity(cartLines), [cartLines]);

  const currency =
    meta?.currency ?? quote?.currency ?? products[0]?.price.currency;
  const locale = meta?.locale;
  const taxName = formatTaxLabel(
    meta?.taxLabel,
    quote?.taxRate ?? meta?.taxRate,
    quote?.taxJurisdiction ?? meta?.taxJurisdiction,
  );

  /* ---------------------------------------------------------------- */
  /* Live quote (debounced, aborts stale requests)                     */
  /* ---------------------------------------------------------------- */

  const itemsKey = useMemo(() => JSON.stringify(cartItems), [cartItems]);

  useEffect(() => {
    const items = JSON.parse(itemsKey) as CartLineInput[];

    if (items.length === 0) {
      setQuote(null);
      setQuoteState("idle");
      setQuoteError(null);
      return;
    }

    const controller = new AbortController();
    setQuoteState("loading");
    setQuoteError(null);

    const region = regionForRequest(meta, selectedRegion);
    const timer = window.setTimeout(() => {
      quoteCart(items, selectedShipping || undefined, region, controller.signal)
        .then((nextQuote) => {
          if (controller.signal.aborted) return;
          setQuote(nextQuote);
          setQuoteState("ready");
        })
        .catch((error: unknown) => {
          if (controller.signal.aborted || isRequestAborted(error)) return;
          setQuote(null);
          setQuoteState("error");
          setQuoteError(errorMessage(error));
        });
    }, 220);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [itemsKey, quoteNonce, selectedShipping, selectedRegion, meta]);

  const retryQuote = useCallback(() => {
    setQuoteNonce((value) => value + 1);
  }, []);

  /* ---------------------------------------------------------------- */
  /* Cart actions                                                      */
  /* ---------------------------------------------------------------- */

  const handleAdd = useCallback((product: Product, quantity: number) => {
    const info = stockInfo(product);
    if (info.out) return;
    const safeQuantity = clampQuantity(quantity, info.max);

    setCart((previous) => {
      const current = previous[product.id] ?? 0;
      const next = clampQuantity(current + safeQuantity, info.max);
      if (next === current) return previous;
      return { ...previous, [product.id]: next };
    });
    setDrawerOpen(true);
  }, []);

  const handleQuantityChange = useCallback(
    (productId: string, quantity: number) => {
      setCart((previous) => {
        const product = productsById.get(productId);
        if (!product) return previous;
        const max = Math.max(stockInfo(product).max, 1);
        const next = clampQuantity(quantity, max);
        if (next === previous[productId]) return previous;
        return { ...previous, [productId]: next };
      });
    },
    [productsById],
  );

  const handleRemove = useCallback((productId: string) => {
    setCart((previous) => {
      if (!(productId in previous)) return previous;
      const next = { ...previous };
      delete next[productId];
      return next;
    });
  }, []);

  const openCart = useCallback(() => setDrawerOpen(true), []);
  const closeCart = useCallback(() => setDrawerOpen(false), []);

  const browseProducts = useCallback(() => {
    setDrawerOpen(false);
    window.setTimeout(() => scrollIntoView("catalog"), 60);
  }, []);

  const goToCheckout = useCallback(() => {
    setDrawerOpen(false);
    window.setTimeout(() => {
      scrollIntoView("checkout");
      const firstField = document.getElementById("customer-name");
      if (firstField instanceof HTMLElement) {
        firstField.focus({ preventScroll: true });
      }
    }, 60);
  }, []);

  /* ---------------------------------------------------------------- */
  /* Checkout, verify, cancel                                          */
  /* ---------------------------------------------------------------- */

  const handleCheckout = useCallback(
    async (values: CheckoutValues) => {
      if (cartItems.length === 0) return;

      setBusyKey("checkout");
      setCheckoutError(null);

      try {
        const result = await checkout({
          items: cartItems,
          customer: {
            name: values.name,
            phone: values.phone,
            address: values.address,
            postalCode: values.postalCode,
            ...(isUSStore(meta) && values.region ? { region: values.region } : {}),
          },
          paymentProvider: values.paymentProvider,
          shippingProvider: values.shippingProvider,
        });

        const entry: SessionOrder = {
          order: result.order,
          payment: result.payment,
        };

        setSessionOrders((previous) => upsertSessionOrder(previous, entry));
        setActiveOrder(entry);
        setCart({});
        setQuote(null);
        setQuoteState("idle");
        setQuoteError(null);
        showToast(
          "success",
          `Order ${result.order.id} created. Simulate payment verification to confirm it.`,
        );
        void refreshCatalog();
      } catch (error) {
        const message = errorMessage(
          error,
          "Checkout failed. Check the cart and try again.",
        );
        setCheckoutError(message);
        showToast("error", message);
      } finally {
        setBusyKey(null);
      }
    },
    [cartItems, meta, refreshCatalog, showToast],
  );

  const handleVerify = useCallback(
    async (orderId: string) => {
      const entry =
        sessionOrders.find((item) => item.order.id === orderId) ??
        (activeOrder?.order.id === orderId ? activeOrder : null);
      const paymentId = entry?.payment?.id || entry?.order.paymentId;

      if (!paymentId) {
        showToast(
          "error",
          "No payment id is available for this order, so verification cannot run.",
        );
        return;
      }

      const key = `verify:${orderId}`;
      setBusyKey(key);

      try {
        const result = await verifyPayment(paymentId);
        const nextEntry: SessionOrder = {
          order: result.order,
          payment: result.payment,
          accountingJournalId: result.accounting?.journalId ?? undefined,
        };
        setSessionOrders((previous) =>
          upsertSessionOrder(previous, nextEntry),
        );
        setActiveOrder((previous) =>
          previous?.order.id === orderId ? nextEntry : previous,
        );
        showToast(
          "success",
          `Payment verified. Order ${result.order.id} is confirmed.`,
        );
        await refreshCatalog();
      } catch (error) {
        showToast(
          "error",
          errorMessage(error, "Payment verification failed."),
        );
      } finally {
        setBusyKey((current) => (current === key ? null : current));
      }
    },
    [activeOrder, sessionOrders, refreshCatalog, showToast],
  );

  const handleCancel = useCallback(
    async (orderId: string) => {
      const key = `cancel:${orderId}`;
      setBusyKey(key);

      try {
        const order = await cancelOrder(orderId);
        const existing =
          sessionOrders.find((item) => item.order.id === orderId) ?? null;

        setSessionOrders((previous) =>
          upsertSessionOrder(previous, {
            order,
            payment: existing?.payment,
          }),
        );
        setActiveOrder((previous) =>
          previous?.order.id === orderId
            ? { order, payment: previous.payment }
            : previous,
        );
        showToast("info", `Order ${order.id} cancelled. Stock released.`);
        await refreshCatalog();
      } catch (error) {
        showToast("error", errorMessage(error, "Cancellation failed."));
      } finally {
        setBusyKey((current) => (current === key ? null : current));
      }
    },
    [sessionOrders, refreshCatalog, showToast],
  );

  const activeOrderId = activeOrder?.order.id;

  useEffect(() => {
    if (!activeOrderId) return;
    const timer = window.setTimeout(() => {
      scrollIntoView("order-result");
      const heading = document.getElementById("order-result-title");
      if (heading instanceof HTMLElement) {
        heading.focus({ preventScroll: true });
      }
    }, 80);
    return () => window.clearTimeout(timer);
  }, [activeOrderId]);

  /* ---------------------------------------------------------------- */
  /* Render                                                           */
  /* ---------------------------------------------------------------- */

  const checkoutSubmitting = busyKey === "checkout";

  return (
    <div className="app-shell">
      <a className="skip-link" href="#catalog">
        Skip to products
      </a>

      <Header
        appName={meta?.appName ?? "NABA Store"}
        countryCode={meta?.countryCode}
        flag={meta?.flag}
        currency={currency}
        moduleCount={meta?.moduleCount ?? 0}
        apiState={apiState}
        cartCount={cartCount}
        onOpenCart={openCart}
      />

      <main>
        {apiState === "offline" ? (
          <section className="container" aria-labelledby="setup-title">
            <div className="setup-banner" role="alert">
              <span className="setup-icon" aria-hidden="true">
                <AlertIcon width={22} height={22} />
              </span>
              <div className="setup-body">
                <h2 id="setup-title">The store API is unreachable</h2>
                <p>
                  Expected at <code>{apiBaseLabel}</code>. Start the runtime
                  from the project root:
                </p>
                <pre>
                  <code>pnpm dev</code>
                </pre>
                <p className="fineprint">
                  Using a different host? Set <code>VITE_API_BASE</code>. Leave
                  it empty to call the relative <code>/api</code> path through
                  the Vite proxy.
                </p>
              </div>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={retryConnection}
              >
                Retry connection
              </button>
            </div>
          </section>
        ) : null}

        <Hero
          countryCode={meta?.countryCode}
          countryName={meta?.countryName}
          flag={meta?.flag}
          currency={currency}
          taxName={meta?.taxLabel}
          taxRate={meta?.taxRate}
          moduleCount={meta?.moduleCount ?? 0}
          apiState={apiState}
        />

        <section
          id="catalog"
          className="section container"
          aria-labelledby="catalog-title"
          aria-busy={catalogState === "loading"}
        >
          <div className="section-head">
            <div>
              <h2 id="catalog-title">Catalog</h2>
              <p>
                {catalogState === "ready"
                  ? `${products.length} product${
                      products.length === 1 ? "" : "s"
                    } · prices in ${currency ?? "store currency"}`
                  : "Live products from /api/catalog"}
              </p>
            </div>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => void refreshCatalog(true)}
              disabled={catalogRefreshing || catalogState === "loading"}
            >
              <RefreshIcon
                width={15}
                height={15}
                className={catalogRefreshing ? "spin" : undefined}
              />
              {catalogRefreshing ? "Refreshing…" : "Refresh stock"}
            </button>
          </div>

          <ProductGrid
            products={products}
            state={catalogState}
            error={catalogError}
            currency={meta?.currency}
            locale={locale}
            onAdd={handleAdd}
            onRetry={() => void loadCatalog()}
          />
        </section>

        {activeOrder ? (
          <OrderPanel
            entry={activeOrder}
            currency={meta?.currency}
            locale={locale}
            verifying={busyKey === `verify:${activeOrder.order.id}`}
            cancelling={busyKey === `cancel:${activeOrder.order.id}`}
            onVerify={() => void handleVerify(activeOrder.order.id)}
            onCancel={() => void handleCancel(activeOrder.order.id)}
          />
        ) : null}

        <section
          id="checkout"
          className="section container"
          aria-labelledby="checkout-title"
        >
          <div className="section-head">
            <div>
              <h2 id="checkout-title">Checkout</h2>
              <p>
                Delivery details and provider selection. Totals come from the
                API quote, not the browser.
              </p>
            </div>
          </div>

          <div className="checkout-layout">
            <div className="panel">
              {cartLines.length === 0 ? (
                <div className="checkout-empty">
                  <div className="state-icon" aria-hidden="true">
                    <BagIcon width={24} height={24} />
                  </div>
                  <h3>Nothing to check out yet</h3>
                  <p>
                    Add a product from the catalog. The form and provider
                    selectors appear as soon as the cart has a line item.
                  </p>
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={browseProducts}
                  >
                    Browse products
                  </button>
                </div>
              ) : (
                <CheckoutForm
                  meta={meta}
                  submitting={checkoutSubmitting}
                  submitError={checkoutError}
                  onSubmit={(values) => void handleCheckout(values)}
                  onShippingChange={setSelectedShipping}
                  onRegionChange={setSelectedRegion}
                />
              )}
            </div>

            <aside className="panel summary-card" aria-label="Order summary">
              <div className="summary-head">
                <h3>Order summary</h3>
                <p>Live quote from /api/cart/quote</p>
              </div>
              <QuoteSummary
                quote={quote}
                state={quoteState}
                error={quoteError}
                currency={meta?.currency}
                locale={locale}
                taxLabel={taxName}
                onRetry={retryQuote}
              />
              <p className="fineprint summary-note">
                Tax and shipping are calculated server-side with the configured
                country rules. Shipping is finalized at checkout with the
                selected provider. Payment providers are sandbox adapters.
              </p>
            </aside>
          </div>
        </section>

        <RecentOrders
          entries={sessionOrders}
          currency={meta?.currency}
          locale={locale}
          busyKey={busyKey}
          onVerify={(orderId) => void handleVerify(orderId)}
          onCancel={(orderId) => void handleCancel(orderId)}
        />
      </main>

      <footer className="site-footer">
        <div className="container footer-inner">
          <p>NABA v0.2 · country-aware commerce template</p>
          <p>Sandbox environment. No real payments or shipments.</p>
        </div>
      </footer>

      <CartDrawer
        open={drawerOpen}
        onClose={closeCart}
        onBrowse={browseProducts}
        lines={cartLines}
        quote={quote}
        quoteState={quoteState}
        quoteError={quoteError}
        currency={meta?.currency}
        locale={locale}
        taxLabel={taxName}
        onQuantityChange={handleQuantityChange}
        onRemove={handleRemove}
        onCheckout={goToCheckout}
        onRetryQuote={retryQuote}
      />

      {toast ? (
        <Toast key={toast.id} toast={toast} onDismiss={dismissToast} />
      ) : null}
    </div>
  );
}
