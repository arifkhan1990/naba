import { useEffect, useRef } from "react";
import type { Product, Quote } from "../types";
import { formatMoney } from "../format";
import { stockInfo } from "../catalog";
import { lineTotal as computeLineTotal } from "../cart";
import { useFocusTrap } from "../useFocusTrap";
import { QuoteSummary, type QuoteState } from "./QuoteSummary";
import { QuantityStepper } from "./QuantityStepper";
import { BagIcon, CloseIcon, TrashIcon } from "./Icons";

export interface CartLineView {
  product: Product;
  quantity: number;
}

interface CartDrawerProps {
  open: boolean;
  onClose: () => void;
  onBrowse: () => void;
  lines: CartLineView[];
  quote: Quote | null;
  quoteState: QuoteState;
  quoteError: string | null;
  currency?: string;
  locale?: string;
  taxLabel: string;
  onQuantityChange: (productId: string, quantity: number) => void;
  onRemove: (productId: string) => void;
  onCheckout: () => void;
  onRetryQuote: () => void;
}

function CartDrawerPanel({
  onClose,
  onBrowse,
  lines,
  quote,
  quoteState,
  quoteError,
  currency,
  locale,
  taxLabel,
  onQuantityChange,
  onRemove,
  onCheckout,
  onRetryQuote,
}: Omit<CartDrawerProps, "open">) {
  const ref = useFocusTrap(true, onClose);
  const browseRef = useRef<HTMLButtonElement>(null);
  const previousLineCount = useRef(lines.length);
  const totalQuantity = lines.reduce((sum, line) => sum + line.quantity, 0);
  const canCheckout =
    lines.length > 0 && quoteState === "ready" && quote !== null;

  // If the last line is removed, the footer disappears. Move focus to the
  // empty-state action so keyboard users are not dropped outside the dialog.
  useEffect(() => {
    if (lines.length === 0 && previousLineCount.current > 0) {
      browseRef.current?.focus();
    }
    previousLineCount.current = lines.length;
  }, [lines.length]);

  const format = (money: Product["price"], fallbackCurrency: string) =>
    formatMoney(money, {
      currency: currency || fallbackCurrency,
      locale,
    });

  return (
    <div className="drawer-layer">
      <div className="drawer-backdrop" aria-hidden="true" onClick={onClose} />
      <div
        ref={ref}
        className="drawer"
        role="dialog"
        aria-modal="true"
        aria-labelledby="cart-title"
        tabIndex={-1}
      >
        <header className="drawer-header">
          <div>
            <h2 id="cart-title">Your cart</h2>
            <p>
              {totalQuantity} item{totalQuantity === 1 ? "" : "s"} ·{" "}
              {lines.length} line{lines.length === 1 ? "" : "s"}
            </p>
          </div>
          <button
            type="button"
            className="icon-button"
            onClick={onClose}
            aria-label="Close cart"
            data-autofocus
          >
            <CloseIcon />
          </button>
        </header>

        {lines.length === 0 ? (
          <div className="drawer-empty">
            <div className="state-icon" aria-hidden="true">
              <BagIcon width={24} height={24} />
            </div>
            <h3>Your cart is empty</h3>
            <p>Add a product from the catalog to start a sandbox checkout.</p>
            <button
              ref={browseRef}
              type="button"
              className="btn btn-primary"
              onClick={onBrowse}
            >
              Browse products
            </button>
          </div>
        ) : (
          <>
            <div className="drawer-body">
              <ul className="cart-lines">
                {lines.map(({ product, quantity }) => {
                  const info = stockInfo(product);
                  const quoteLine = quote?.items.find(
                    (item) => item.productId === product.id,
                  );
                  const unitPrice = quoteLine?.unitPrice ?? product.price;
                  const lineTotal =
                    quoteLine?.lineTotal ?? computeLineTotal(unitPrice, quantity);

                  return (
                    <li className="cart-line" key={product.id}>
                      <div className="cart-line-main">
                        <div>
                          <p className="cart-line-name">{product.name}</p>
                          <p className="cart-line-meta">
                            {product.sku || product.id} ·{" "}
                            {format(unitPrice, unitPrice.currency)} each
                          </p>
                        </div>
                        <button
                          type="button"
                          className="icon-button icon-button-sm"
                          onClick={() => onRemove(product.id)}
                          aria-label={`Remove ${product.name} from cart`}
                        >
                          <TrashIcon width={16} height={16} />
                        </button>
                      </div>

                      <div className="cart-line-actions">
                        <QuantityStepper
                          value={quantity}
                          max={Math.max(info.max, 1)}
                          onChange={(next) =>
                            onQuantityChange(product.id, next)
                          }
                          label={product.name}
                          size="sm"
                          disabled={info.max === 0}
                        />
                        <span className="cart-line-total">
                          {format(lineTotal, lineTotal.currency)}
                        </span>
                      </div>

                      {info.max === 0 ? (
                        <p className="cart-line-warning" role="alert">
                          Out of stock — remove this line to continue.
                        </p>
                      ) : quantity > info.max ? (
                        <p className="cart-line-warning" role="alert">
                          Only {info.max} left. Reduce the quantity to continue.
                        </p>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            </div>

            <footer className="drawer-footer">
              <QuoteSummary
                quote={quote}
                state={quoteState}
                error={quoteError}
                currency={currency}
                locale={locale}
                taxLabel={taxLabel}
                onRetry={onRetryQuote}
                compact
              />
              <button
                type="button"
                className="btn btn-primary btn-block"
                onClick={onCheckout}
                disabled={!canCheckout}
              >
                Continue to checkout
              </button>
              <p className="drawer-note">
                Taxes and shipping are recalculated by the API on every change.
                Sandbox payments only.
              </p>
            </footer>
          </>
        )}
      </div>
    </div>
  );
}

export function CartDrawer({ open, ...props }: CartDrawerProps) {
  if (!open) return null;
  return <CartDrawerPanel {...props} />;
}
