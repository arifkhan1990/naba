import type { SessionOrder } from "../types";
import { formatDateTime, formatMoney } from "../format";
import { OrderStatusBadge } from "./StatusBadge";
import { ChevronDownIcon, ReceiptIcon } from "./Icons";

interface RecentOrdersProps {
  entries: SessionOrder[];
  currency?: string;
  locale?: string;
  busyKey: string | null;
  onVerify: (orderId: string) => void;
  onCancel: (orderId: string) => void;
}

export function RecentOrders({
  entries,
  currency,
  locale,
  busyKey,
  onVerify,
  onCancel,
}: RecentOrdersProps) {
  return (
    <section
      className="section container"
      id="orders"
      aria-labelledby="orders-title"
    >
      <div className="section-head">
        <div>
          <h2 id="orders-title">Recent orders</h2>
          <p>
            Created in this browser session. Reloading the page clears this
            list.
          </p>
        </div>
      </div>

      {entries.length === 0 ? (
        <div className="orders-empty">
          <ReceiptIcon width={20} height={20} />
          <p>No orders yet. Checkout creates an order and lists it here.</p>
        </div>
      ) : (
        <ul className="orders-list">
          {entries.map(({ order, payment }) => {
            const pending = order.status === "pending_payment";
            const paymentId = payment?.id || order.paymentId || "";
            const verifying = busyKey === `verify:${order.id}`;
            const cancelling = busyKey === `cancel:${order.id}`;
            const itemCount = order.items.reduce(
              (sum, item) => sum + item.quantity,
              0,
            );
            const money = (value: Parameters<typeof formatMoney>[0]) =>
              formatMoney(value, {
                currency: currency || value?.currency,
                locale,
              });

            return (
              <li className="order-row" key={order.id}>
                <details>
                  <summary>
                    <span className="order-row-id mono">{order.id}</span>
                    <span className="order-row-meta">
                      {itemCount} item{itemCount === 1 ? "" : "s"} ·{" "}
                      {money(order.totals.total)}
                    </span>
                    <span className="order-row-date">
                      {formatDateTime(order.createdAt, locale)}
                    </span>
                    <OrderStatusBadge status={order.status} />
                    <span className="chevron" aria-hidden="true">
                      <ChevronDownIcon width={16} height={16} />
                    </span>
                  </summary>

                  <div className="order-details">
                    <p>
                      {order.customer.name || "Guest"} ·{" "}
                      {order.customer.phone || "No phone"} ·{" "}
                      {order.customer.address || "No address"}
                    </p>

                    <ul className="order-detail-items">
                      {order.items.map((item, index) => (
                        <li key={`${item.productId}-${index}`}>
                          <span>
                            <strong>{item.name}</strong> × {item.quantity}
                          </span>
                          <span>{money(item.lineTotal)}</span>
                        </li>
                      ))}
                    </ul>

                    <div className="button-row">
                      {pending ? (
                        <>
                          <button
                            type="button"
                            className="btn btn-primary btn-sm"
                            onClick={() => onVerify(order.id)}
                            disabled={verifying || cancelling || !paymentId}
                          >
                            {verifying ? "Verifying…" : "Verify payment"}
                          </button>
                          <button
                            type="button"
                            className="btn btn-danger btn-sm"
                            onClick={() => onCancel(order.id)}
                            disabled={cancelling || verifying}
                          >
                            {cancelling ? "Cancelling…" : "Cancel order"}
                          </button>
                        </>
                      ) : order.status === "confirmed" ? (
                        <span className="fineprint">
                          Payment verified. Inventory committed.
                        </span>
                      ) : (
                        <span className="fineprint">
                          Reservation released. This order is closed.
                        </span>
                      )}
                    </div>
                  </div>
                </details>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
