/**
 * Tiny typed event hook for the till.
 *
 * `emitCashPaymentCompleted` is called by Pos.tsx after a successful checkout
 * that included any CASH payment. The printing/cash-drawer code (owned
 * separately) subscribes with `onCashPaymentCompleted`. Nothing here prints
 * or kicks a drawer. A throwing listener never affects the sale or the other
 * listeners.
 */
/**
 * Same shape as the printing module's contract
 * (feat/pos-printing-drawer-pwa: src/lib/pos-printing/pos-hooks.ts), so the
 * two branches wire together without an adapter.
 */
export interface CashPaymentCompletedEvent {
  /** Drawer idempotency key. The API exposes no allocation id, so this is
   * `${orderId}:cash` - one cash event per server-confirmed order. */
  paymentId: string;
  orderId: string;
  method: string;
  /** Cash portion of the sale (sale amount, not the amount tendered). */
  amountCents: number;
  locationId: string | null;
  /** The till session (register) the server attached the sale to. */
  registerId: string | null;
  /** Always true: only emitted after the server returned the saved order. */
  serverConfirmed: boolean;
}

/** Build the event from a server-confirmed order; null when no cash was taken. */
export function cashEventFromOrder(
  order: {
    id: string;
    total_cents: number;
    payment_method: string | null;
    location_id?: string | null;
    till_session_id?: string | null;
    payment_allocations?: Array<{ payment_method: string; amount_cents: number }>;
  },
  fallbackLocationId: string | null,
): CashPaymentCompletedEvent | null {
  let amount = 0;
  if (order.payment_allocations && order.payment_allocations.length > 0) {
    amount = order.payment_allocations
      .filter((a) => a.payment_method === "CASH")
      .reduce((sum, a) => sum + a.amount_cents, 0);
  } else if (order.payment_method === "CASH") {
    amount = order.total_cents;
  }
  if (amount <= 0) return null;
  return {
    paymentId: `${order.id}:cash`,
    orderId: order.id,
    method: "CASH",
    amountCents: amount,
    locationId: order.location_id ?? fallbackLocationId ?? null,
    registerId: order.till_session_id ?? null,
    serverConfirmed: true,
  };
}

type Listener = (e: CashPaymentCompletedEvent) => void;

const cashListeners = new Set<Listener>();

export function onCashPaymentCompleted(cb: Listener): () => void {
  cashListeners.add(cb);
  return () => {
    cashListeners.delete(cb);
  };
}

export function emitCashPaymentCompleted(e: CashPaymentCompletedEvent): void {
  for (const cb of Array.from(cashListeners)) {
    try {
      cb(e);
    } catch (err) {
      console.error("pos-events: cash payment listener failed", err);
    }
  }
}

/** True when a checkout request paid any part of the sale in cash (single or split). */
export function requestIncludesCash(body: {
  payment_method?: string;
  payments?: Array<{ payment_method: string }>;
}): boolean {
  if (body.payments?.length) return body.payments.some((p) => p.payment_method === "CASH");
  return body.payment_method === "CASH";
}
