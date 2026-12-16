/**
 * Tiny typed event hook for the till.
 *
 * `emitCashPaymentCompleted` is called by Pos.tsx after a successful checkout
 * that included any CASH payment. The printing/cash-drawer code (owned
 * separately) subscribes with `onCashPaymentCompleted`. Nothing here prints
 * or kicks a drawer. A throwing listener never affects the sale or the other
 * listeners.
 */
export interface CashPaymentCompletedEvent {
  orderId: string;
  locationId: string | null;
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
