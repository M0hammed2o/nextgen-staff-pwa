import { useState } from "react";
import { apiClient } from "@/lib/api";
import type { Order } from "@/types";
import { formatCurrency } from "@/lib/utils";
import { useCurrentTill } from "@/lib/till";
import { refundErrorMessage, type ExternalRefundMethod } from "@/lib/online-payment";

interface Props {
  order: Order;
  role: string;
  onDone: () => void;
}

const METHODS: { value: ExternalRefundMethod; label: string }[] = [
  { value: "CASH", label: "Cash" },
  { value: "CARD", label: "Card" },
  { value: "EFT", label: "EFT" },
  { value: "OTHER", label: "Other" },
];

function newKey(): string {
  const c = globalThis.crypto;
  return `ext-${c && "randomUUID" in c ? c.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`}`;
}

function parseRands(v: string): number | null {
  const t = v.trim().replace(",", ".");
  if (!/^\d+(\.\d{1,2})?$/.test(t)) return null;
  const cents = Math.round(parseFloat(t) * 100);
  return cents > 0 ? cents : null;
}

/**
 * Record a refund that was made OUTSIDE NextGen (cash handed back, or done in
 * the provider's own dashboard). Accounting only: this never contacts a
 * payment provider, so it works whether or not provider refunds are enabled
 * for the business. The staff app has no provider-refund action at all.
 * Manager/owner only on the backend; cash needs an open register.
 */
export default function ExternalRefundPanel({ order, role, onDone }: Props) {
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [reference, setReference] = useState("");
  const [method, setMethod] = useState<ExternalRefundMethod>("EFT");
  // One idempotency key per opened form: a retry after a dropped response
  // replays the same refund instead of recording it twice.
  const [key, setKey] = useState<string>("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const isManager = role === "OWNER" || role === "MANAGER";
  const refundable = order.payment_status === "PAID" || order.payment_status === "PARTIALLY_REFUNDED";
  const till = useCurrentTill(open && method === "CASH");

  if (order.source === "POS" || !refundable || !isManager) return null;

  const remaining = Math.max(0, order.total_cents - (order.refund_amount_cents ?? 0));

  function start() {
    setAmount((remaining / 100).toFixed(2));
    setKey(newKey());
    setError(null);
    setOpen(true);
  }

  async function submit() {
    const cents = parseRands(amount);
    if (cents == null) return setError("Enter an amount greater than zero.");
    if (reason.trim().length < 3) return setError("Give a reason (at least 3 characters).");
    if (!reference.trim()) return setError("Enter the external reference (for example the provider dashboard reference).");
    if (method === "CASH" && !till.data?.id) {
      return setError("A cash refund needs an open register. Open one first.");
    }
    setBusy(true);
    setError(null);
    try {
      await apiClient.post(`/v1/business/orders/${order.id}/external-refund`, {
        amount_cents: cents,
        reason: reason.trim(),
        external_reference: reference.trim(),
        method,
        idempotency_key: key,
        ...(method === "CASH" ? { till_session_id: till.data?.id } : {}),
      });
      setOpen(false);
      setReason("");
      setReference("");
      onDone();
    } catch (err) {
      setError(refundErrorMessage(err, "Could not record that refund. Try again."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="rounded-xl border border-border bg-card p-4" data-testid="external-refund-panel">
      <p className="text-sm font-semibold text-foreground">Record external refund</p>
      {!open ? (
        <>
          <p className="mt-1 text-xs text-muted-foreground">
            For money already returned outside NextGen. This records it for the books only; nothing is sent to the payment provider.
          </p>
          <button onClick={start} className="mt-3 h-12 w-full rounded-lg border border-border text-sm font-medium text-foreground active:bg-muted">
            Record external refund
          </button>
        </>
      ) : (
        <div className="mt-3 space-y-3">
          <p className="text-xs text-muted-foreground">
            Accounting only. Up to {formatCurrency(remaining)} can still be recorded.
          </p>
          <label className="block text-xs font-medium text-muted-foreground">
            Amount
            <input aria-label="Amount" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)}
              className="mt-1 h-12 w-full rounded-lg border border-border bg-background px-3 text-sm text-foreground" />
          </label>
          <label className="block text-xs font-medium text-muted-foreground">
            Method
            <select aria-label="Method" value={method} onChange={(e) => setMethod(e.target.value as ExternalRefundMethod)}
              className="mt-1 h-12 w-full rounded-lg border border-border bg-background px-3 text-sm text-foreground">
              {METHODS.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
            </select>
          </label>
          {method === "CASH" && (
            <p className="text-xs text-muted-foreground" data-testid="external-refund-cash-note">
              {till.isLoading
                ? "Checking the register..."
                : till.data?.id
                  ? "Taken from the open register's cash."
                  : "No open register. A cash refund cannot be recorded until one is open."}
            </p>
          )}
          <label className="block text-xs font-medium text-muted-foreground">
            Reason
            <input aria-label="Reason" value={reason} maxLength={255} onChange={(e) => setReason(e.target.value)}
              className="mt-1 h-12 w-full rounded-lg border border-border bg-background px-3 text-sm text-foreground" />
          </label>
          <label className="block text-xs font-medium text-muted-foreground">
            External reference
            <input aria-label="External reference" value={reference} maxLength={128} onChange={(e) => setReference(e.target.value)}
              className="mt-1 h-12 w-full rounded-lg border border-border bg-background px-3 text-sm text-foreground" />
          </label>
          {error && <p role="alert" className="text-xs font-medium text-destructive">{error}</p>}
          <div className="grid grid-cols-2 gap-2">
            <button onClick={() => setOpen(false)} disabled={busy}
              className="h-12 rounded-lg border border-border text-sm font-medium text-foreground disabled:opacity-50">Cancel</button>
            <button onClick={submit} disabled={busy}
              className="h-12 rounded-lg bg-primary text-sm font-semibold text-primary-foreground disabled:opacity-50">
              {busy ? "Recording..." : "Record refund"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
