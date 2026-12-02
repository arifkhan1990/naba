import type { OrderStatus } from "../types";

const LABELS: Record<string, string> = {
  pending_payment: "Awaiting payment",
  confirmed: "Confirmed",
  cancelled: "Cancelled",
};

const TONES: Record<string, "warning" | "success" | "danger" | "neutral"> = {
  pending_payment: "warning",
  confirmed: "success",
  cancelled: "danger",
};

export function statusLabel(status: OrderStatus | string): string {
  return LABELS[status] ?? status.replace(/_/g, " ");
}

export function OrderStatusBadge({ status }: { status: OrderStatus | string }) {
  const tone = TONES[status] ?? "neutral";
  return (
    <span className={`badge badge-${tone}`}>
      <span className="badge-dot" aria-hidden="true" />
      {statusLabel(status)}
    </span>
  );
}
