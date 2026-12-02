import type { SessionOrder } from "../types";
import { formatDateTime, formatMoney } from "../format";
import { OrderStatusBadge } from "./StatusBadge";
import {
  AlertIcon,
  CheckIcon,
  ExternalLinkIcon,
  ReceiptIcon,
} from "./Icons";

interface OrderPanelProps {
  entry: SessionOrder;
  currency?: string;
  locale?: string;
  verifying: boolean;
  cancelling: boolean;
  onVerify: () => void;
  onCancel: () => void;
}

function safeExternalUrl(url: string | undefined): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url, window.location.origin);
    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
      return parsed.toString();
    }
  } catch {
    // Ignore malformed URLs from a provider.
  }
  return null;
}

export function OrderPanel({
  entry,
  currency,
  locale,
  verifying,
  cancelling,
  onVerify,
  onCancel,
}: OrderPanelProps) {
  const { order, payment } = entry;
  const status = order.status;
  const pending = status === "pending_payment";
  const confirmed = status === "confirmed";
  const cancelled = status === "cancelled";

  const paymentId = payment?.id || order.paymentId || "";
  const redirectUrl = safeExternalUrl(payment?.redirectUrl);
  const money = (value: Parameters<typeof formatMoney>[0]) =>
    formatMoney(value, { currency: currency || value?.currency, locale });

  const heading = confirmed
    ? "Payment confirmed"
    : cancelled
      ? "Order cancelled"
      : pending
        ? "Order created — payment pending"
        : `Order status: ${status}`;

  const description = confirmed
    ? "Payment verification succeeded. The order is confirmed and inventory is committed."
    : cancelled
      ? "The stock reservation was released and this order is closed."
      : pending
        ? "The order and stock reservation exist. Complete the sandbox payment, then simulate verification."
        : "The runtime returned a status this storefront does not recognise.";

  return (
    <section
      id="order-result"
      className="section container order-section"
      aria-labelledby="order-result-title"
    >
      <div
        className={`order-panel${confirmed ? " is-confirmed" : ""}${
          cancelled ? " is-cancelled" : ""
        }`}
      >
        <div className="order-panel-head">
          <span className="order-icon" aria-hidden="true">
            {confirmed ? <CheckIcon width={22} height={22} /> : <ReceiptIcon width={22} height={22} />}
          </span>
          <div className="order-panel-title">
            <p className="eyebrow">Checkout result</p>
            <h2 id="order-result-title" tabIndex={-1}>
              {heading}
            </h2>
            <p className="muted">{description}</p>
            <p className="order-id">
              Order <span className="mono">{order.id}</span>
            </p>
          </div>
          <OrderStatusBadge status={status} />
        </div>

        <dl className="order-facts">
          <div>
            <dt>Total</dt>
            <dd>{money(order.totals.total)}</dd>
          </div>
          <div>
            <dt>Items</dt>
            <dd>
              {order.items.reduce((sum, item) => sum + item.quantity, 0)} item
              {order.items.reduce((sum, item) => sum + item.quantity, 0) === 1
                ? ""
                : "s"}
            </dd>
          </div>
          <div>
            <dt>Payment</dt>
            <dd>
              {payment?.provider || "—"}
              {payment?.status && !cancelled ? (
                <span className="fact-sub">
                  {" "}
                  · {payment.status.replace(/_/g, " ")}
                </span>
              ) : null}
            </dd>
          </div>
          <div>
            <dt>Created</dt>
            <dd>{formatDateTime(order.createdAt, locale)}</dd>
          </div>
          {entry.accountingJournalId ? (
            <div>
              <dt>Accounting</dt>
              <dd>
                <span className="mono">{entry.accountingJournalId}</span>
                <span className="fact-sub"> · posted & balanced</span>
              </dd>
            </div>
          ) : null}
        </dl>

        {pending ? (
          <div className="sandbox-card">
            <p>
              {redirectUrl
                ? "The provider returned a sandbox payment page. Open it in a new tab, then simulate verification here."
                : "The provider did not return a sandbox redirect URL. You can still simulate verification against the runtime."}
            </p>
            <div className="button-row">
              {redirectUrl ? (
                <a
                  className="btn btn-secondary"
                  href={redirectUrl}
                  target="_blank"
                  rel="noreferrer noopener"
                >
                  Open sandbox payment
                  <ExternalLinkIcon width={16} height={16} />
                </a>
              ) : null}
              <button
                type="button"
                className="btn btn-primary"
                onClick={onVerify}
                disabled={verifying || cancelling || !paymentId}
              >
                {verifying ? "Verifying payment…" : "Simulate payment verification"}
              </button>
            </div>
            {!paymentId ? (
              <p className="fineprint" role="alert">
                No payment id was returned, so verification cannot run from this
                screen.
              </p>
            ) : (
              <p className="fineprint">
                Sandbox only — no real money moves. Verification commits
                inventory and posts the accounting entry.
              </p>
            )}
          </div>
        ) : null}

        {confirmed ? (
          <div className="success-strip" role="status">
            <CheckIcon width={18} height={18} />
            Payment verified, order confirmed, and inventory committed.
          </div>
        ) : null}

        {cancelled ? (
          <div className="cancelled-strip" role="status">
            <AlertIcon width={18} height={18} />
            Order cancelled. The stock reservation has been released.
          </div>
        ) : null}

        {pending ? (
          <div className="order-actions">
            <button
              type="button"
              className="btn btn-danger btn-sm"
              onClick={onCancel}
              disabled={cancelling || verifying}
            >
              {cancelling ? "Cancelling…" : "Cancel order"}
            </button>
            <p className="fineprint">
              Cancelling releases the stock reservation immediately.
            </p>
          </div>
        ) : null}
      </div>
    </section>
  );
}
