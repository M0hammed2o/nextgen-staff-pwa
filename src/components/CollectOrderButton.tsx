import { useState } from "react";
import type { Order, OrderStatus } from "@/types";
import { apiClient } from "@/lib/api";

/**
 * TECHNICAL DEBT: no existing per-business setting fits "walk-in POS orders
 * are collected with one button", so this is gated on the business code
 * (SavedBusiness.business_code from the session). Replace with a real
 * business setting when a second client wants the same behaviour.
 */
export const COLLECT_BUTTON_BUSINESS_CODES: readonly string[] = ["AI-CHA"];

export function usesCollectedOrderButton(
  order: Pick<Order, "source">,
  businessCode: string | null | undefined,
): boolean {
  if (order.source !== "POS" || !businessCode) return false;
  return COLLECT_BUTTON_BUSINESS_CODES.includes(businessCode.trim().toUpperCase());
}

// Backend ORDER_STATUS_TRANSITIONS (shared/enums.py): the only forward path.
const FORWARD_PATH: OrderStatus[] = ["NEW", "ACCEPTED", "IN_PROGRESS", "READY"];

function terminalFor(orderMode: string): OrderStatus {
  if (orderMode === "DELIVERY") return "DELIVERED";
  if (orderMode === "DINE_IN") return "COMPLETED";
  return "COLLECTED";
}

/** Statuses to POST, in order, to take the order from `status` to its final state. */
export function collectSteps(status: string, orderMode: string): OrderStatus[] | null {
  const idx = FORWARD_PATH.indexOf(status as OrderStatus);
  if (idx === -1) return null;
  return [...FORWARD_PATH.slice(idx + 1), terminalFor(orderMode)];
}

interface Props {
  order: Order;
  onUpdated: () => void;
}

export default function CollectOrderButton({ order, onUpdated }: Props) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const steps = collectSteps(order.status, order.order_mode);
  if (!steps) {
    return (
      <p className="py-2 text-center text-sm text-muted-foreground">
        No further actions — order is {order.status.toLowerCase()}.
      </p>
    );
  }

  const unpaid = order.payment_status !== "PAID";

  const handleCollect = async () => {
    setLoading(true);
    setError("");
    let done = 0;
    try {
      for (const status of steps) {
        await apiClient.post(`/v1/business/orders/${order.id}/status`, { status });
        done += 1;
      }
    } catch (err: unknown) {
      const msg =
        err && typeof err === "object" && "message" in err
          ? (err as { message: string }).message
          : "Status update failed";
      setError(done > 0 ? `${msg} (order was moved forward but not collected — try again)` : msg);
    } finally {
      setLoading(false);
      onUpdated();
    }
  };

  return (
    <div className="space-y-3">
      {unpaid && (
        <p className="text-sm text-destructive">Payment must be recorded before this order can be collected.</p>
      )}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <button
        onClick={handleCollect}
        disabled={loading || unpaid}
        className="flex h-14 w-full items-center justify-center rounded-lg bg-success text-sm font-semibold text-success-foreground transition-colors disabled:opacity-50"
      >
        {loading ? (
          <div className="h-5 w-5 animate-spin rounded-full border-2 border-current border-t-transparent" />
        ) : (
          "Collected Order"
        )}
      </button>
    </div>
  );
}
