import type { ApiFetchError } from "@/lib/api";
import type { Order } from "@/types";

/**
 * Display helpers for online-payment state on a staff order (backend
 * docs/AICHA_MANAGER_API.md section 7). Display only: nothing here changes
 * money state, and POS checkout never offers an online option.
 */
export type OnlinePaymentTone = "success" | "warning" | "danger" | "muted";

export interface OnlinePaymentBadge {
  label: string;
  tone: OnlinePaymentTone;
}

export function onlinePaymentBadge(order: Order): OnlinePaymentBadge | null {
  const op = order.online_payment;
  if (op) {
    if (op.flag_reason) return { label: "Payment flagged — needs manager", tone: "danger" };
    switch (op.status) {
      case "PAID":
        return { label: "Paid online", tone: "success" };
      case "PENDING":
        return { label: "Awaiting payment", tone: "warning" };
      case "FAILED":
        return { label: "Payment failed", tone: "danger" };
      case "EXPIRED":
        return { label: "Payment expired", tone: "muted" };
      case "CANCELLED":
        return { label: "Payment cancelled", tone: "muted" };
      default:
        // An unknown/flagged provider status must never read as paid.
        return { label: "Payment flagged — needs manager", tone: "danger" };
    }
  }
  if (order.source === "WEB" && order.payment_status !== "PAID") {
    const how = order.payment_method === "CARD" ? "card" : "cash";
    return { label: `Not paid yet · pays at collection (${how})`, tone: "warning" };
  }
  return null;
}

export const ONLINE_BADGE_CLASS: Record<OnlinePaymentTone, string> = {
  success: "bg-success/15 text-success",
  warning: "bg-warning/15 text-warning",
  danger: "bg-destructive/15 text-destructive",
  muted: "bg-secondary text-secondary-foreground",
};

/** An unpaid online order awaiting the provider: not for the kitchen, never advanced. */
export function isPendingPayment(order: Pick<Order, "status">): boolean {
  return order.status === "PENDING_PAYMENT";
}

export type ExternalRefundMethod = "CASH" | "CARD" | "EFT" | "OTHER";

/** Plain-language message for the refund errors in docs section 8. */
export function refundErrorMessage(err: unknown, fallback: string): string {
  const e = err as ApiFetchError | undefined;
  switch (e?.code) {
    case "PROVIDER_REFUNDS_DISABLED":
      return "Refunds through the payment provider are switched off for this business. Refund in the provider's dashboard, then record it here.";
    case "REFUND_EXCEEDS_REMAINING": {
      const rem = e.details?.remaining_cents;
      return typeof rem === "number"
        ? `That is more than what is left to refund (${(rem / 100).toFixed(2)}).`
        : "That is more than what is left to refund.";
    }
    case "TILL_NOT_OPEN":
      return "That register is not open. Open a register to record a cash refund.";
    case "REGISTER_REQUIRED_FOR_CASH_REFUND":
      return "A cash refund needs an open register.";
    case "REGISTER_LOCATION_MISMATCH":
      return "This order belongs to a different location than the open register.";
    case "IDEMPOTENCY_KEY_REUSED":
      return "This refund was already submitted with different details. Close and start again.";
    default:
      return e?.message || fallback;
  }
}
