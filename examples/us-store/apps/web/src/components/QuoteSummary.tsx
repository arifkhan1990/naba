import type { Quote } from "../types";
import { formatMoney } from "../format";
import { RefreshIcon } from "./Icons";

export type QuoteState = "idle" | "loading" | "ready" | "error";

interface QuoteSummaryProps {
  quote: Quote | null;
  state: QuoteState;
  error: string | null;
  currency?: string;
  locale?: string;
  taxLabel: string;
  onRetry?: () => void;
  compact?: boolean;
}

function SkeletonRows() {
  return (
    <div className="quote-skeleton" aria-hidden="true">
      <div className="skeleton skeleton-line skeleton-line-sm" />
      <div className="skeleton skeleton-line skeleton-line-sm" />
      <div className="skeleton skeleton-line skeleton-line-sm" />
      <div className="skeleton skeleton-line" />
    </div>
  );
}

export function QuoteSummary({
  quote,
  state,
  error,
  currency,
  locale,
  taxLabel,
  onRetry,
  compact = false,
}: QuoteSummaryProps) {
  const format = (value: Parameters<typeof formatMoney>[0]) =>
    formatMoney(value, { currency: currency || value?.currency, locale });

  return (
    <div
      className={`quote${compact ? " quote-compact" : ""}`}
      aria-busy={state === "loading"}
    >
      {state === "error" ? (
        <div className="quote-error" role="alert">
          <p>{error ?? "Could not recalculate the cart quote."}</p>
          {onRetry ? (
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={onRetry}
            >
              <RefreshIcon width={14} height={14} />
              Retry quote
            </button>
          ) : null}
        </div>
      ) : !quote ? (
        state === "loading" ? (
          <>
            <p className="sr-only" role="status">
              Loading cart totals…
            </p>
            <SkeletonRows />
          </>
        ) : (
          <p className="quote-idle">
            Totals appear here once the cart has items.
          </p>
        )
      ) : (
        <>
          <dl className="quote-rows">
            <div className="quote-row">
              <dt>Subtotal</dt>
              <dd>{format(quote.subtotal)}</dd>
            </div>
            <div className="quote-row">
              <dt>{taxLabel}</dt>
              <dd>{format(quote.tax)}</dd>
            </div>
            <div className="quote-row">
              <dt>Shipping</dt>
              <dd>{format(quote.shipping)}</dd>
            </div>
          </dl>
          <div className="quote-total">
            <span>Total</span>
            <strong aria-live="polite">{format(quote.total)}</strong>
          </div>
          {state === "loading" ? (
            <p className="quote-updating">Updating quote…</p>
          ) : null}
        </>
      )}
    </div>
  );
}
