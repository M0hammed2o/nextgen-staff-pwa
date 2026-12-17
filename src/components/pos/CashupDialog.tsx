import { useRef, useState } from "react";
import { useQuery, useQueryClient, useMutation } from "@tanstack/react-query";
import { apiClient } from "@/lib/api";
import type { ApiFetchError } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { isPosNotEnabledError } from "@/lib/pos-settings";
import type { TillSession, TillOpenRequest, TillCloseRequest, CashMovement, CashMovementRequest, CashMovementKind } from "@/types";
import { useLocations } from "@/lib/location";
import { tillErrorMessage, useCurrentTill } from "@/lib/till";
import { rememberOpenedByMe } from "@/lib/location-store";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Loader2 } from "lucide-react";
import { formatCurrency } from "@/lib/utils";
import { useTouchField } from "@/hooks/useTouchField";
import { useTouchKeyboardContext } from "@/lib/touch-keyboard";
import { useToast } from "@/hooks/use-toast";

function newKey(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

interface Props {
  open: boolean;
  onClose: () => void;
}

/**
 * Cash-up (till open/close) — a dialog rather than its own bottom-nav tab,
 * since it's a till-adjacent action, not a separate destination (keeps the
 * nav from growing to 5 tabs on a phone-width screen).
 */
function SummaryRow({ label, cents }: { label: string; cents: number }) {
  return (
    <div className="flex justify-between">
      <span>{label}</span>
      <span className="font-medium">{formatCurrency(cents)}</span>
    </div>
  );
}

export default function CashupDialog({ open, onClose }: Props) {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  // Any staff member may close their own till (no manager approval) -- the
  // variance is recorded against the session either way.
  const canClose = !!user;
  const { hasLocations, activeLocationId, activeLocation, registerName, setRegisterName } = useLocations();
  const [mode, setMode] = useState<"MAIN" | "CASH_IN" | "CASH_OUT" | "DRAWER">("MAIN");
  const [moveAmount, setMoveAmount] = useState("");
  const [moveReason, setMoveReason] = useState("");
  const [moveKey, setMoveKey] = useState(() => newKey());
  const [closeNotes, setCloseNotes] = useState("");

  const [openingFloat, setOpeningFloat] = useState("");
  const [countedCash, setCountedCash] = useState("");
  const [result, setResult] = useState<TillSession | null>(null);
  const [error, setError] = useState<string | null>(null);

  const openingFloatTouch = useTouchField({ value: openingFloat, onChange: setOpeningFloat, layout: "CURRENCY" });
  const countedCashTouch = useTouchField({ value: countedCash, onChange: setCountedCash, layout: "CURRENCY" });
  const { close: closeTouchKeyboard } = useTouchKeyboardContext();

  // Synchronous in-flight guard against a fast double-click/double-tap on
  // "Open till" firing two POST /till/open requests. `openMutation.isPending`
  // alone can't do this: it's state, and state updates only land on the next
  // render, leaving a gap a fast double-click can land inside. A ref is
  // mutated immediately, outside the render cycle, closing that gap (same
  // pattern as the manager dashboard's OpeningStockPage `inFlightRef`). The
  // backend's `uq_till_sessions_one_open_per_business` constraint (409
  // TILL_ALREADY_OPEN) is the real backstop, not the first line of defense.
  const openInFlightRef = useRef(false);

  function resetSubForm() {
    setMode("MAIN");
    setMoveAmount("");
    setMoveReason("");
    setMoveKey(newKey());
    setError(null);
  }

  function handleMovementSubmit(kind: CashMovementKind) {
    const cents = Math.round(parseFloat(moveAmount) * 100);
    if (!moveAmount || isNaN(cents) || cents <= 0) {
      setError("Enter an amount greater than zero");
      return;
    }
    if (!moveReason.trim()) {
      setError("Enter a reason");
      return;
    }
    setError(null);
    movementMutation.mutate({ kind, amount_cents: cents, reason: moveReason.trim(), idempotency_key: moveKey });
  }

  function handleDrawerSubmit() {
    if (!moveReason.trim()) {
      setError("Enter a reason");
      return;
    }
    setError(null);
    drawerMutation.mutate(moveReason.trim());
  }

  const { data: current, isLoading } = useCurrentTill(open);

  const { data: movements = [] } = useQuery({
    queryKey: ["till-cash-movements", current?.id],
    queryFn: () => apiClient.get<CashMovement[]>(`/v1/business/pos/till/${current?.id}/cash-movements`),
    enabled: open && !!current?.id,
  });

  const movementMutation = useMutation({
    mutationFn: (body: CashMovementRequest) => apiClient.post<CashMovement>(`/v1/business/pos/till/${current?.id}/cash-movements`, body),
    onSuccess: (_m, vars) => {
      queryClient.invalidateQueries({ queryKey: ["till-cash-movements", current?.id] });
      toast({ title: vars.kind === "CASH_IN" ? "Cash in recorded" : "Cash out recorded", description: formatCurrency(vars.amount_cents) });
      resetSubForm();
    },
    onError: (err) => setError(tillErrorMessage(err, "Could not record the cash movement")),
  });

  const drawerMutation = useMutation({
    mutationFn: (reason: string) => apiClient.post<unknown>(`/v1/business/pos/till/${current?.id}/drawer-open`, { reason }),
    onSuccess: () => {
      toast({ title: "Drawer opening recorded" });
      resetSubForm();
    },
    onError: (err) => setError(tillErrorMessage(err, "Could not record the drawer opening")),
  });

  const openMutation = useMutation({
    mutationFn: (body: TillOpenRequest) => apiClient.post<TillSession>("/v1/business/pos/till/open", body),
    onSuccess: (session) => {
      // The opener has no operator row; remember this device opened it so the
      // user is not asked to "join" their own register.
      if (user?.business_id && session?.id) rememberOpenedByMe(user.business_id, session.id);
      queryClient.invalidateQueries({ queryKey: ["till-current"] });
      queryClient.invalidateQueries({ queryKey: ["till-operators"] });
      setOpeningFloat("");
      setError(null);
      toast({
        title: "Till opened",
        description: `Opening float ${formatCurrency(session.opening_float_cents)}. Ready to ring up.`,
      });
      // The dialog is `open`-prop-controlled and stays mounted across opens
      // (see BUG-0080) — a successful open must dismiss it explicitly via
      // handleDialogClose(), which also closes the on-screen keyboard on
      // this exit path, rather than leaving the cashier to dismiss it by
      // hand over a form there's nothing left to do on.
      handleDialogClose();
    },
    onError: (err) => {
      const apiErr = err as unknown as ApiFetchError;
      // A WhatsApp-only tenant's staff can still reach this dialog by URL
      // despite Till being hidden from the nav (BottomNav.tsx) — show the
      // same honest, cashier-facing message Pos.tsx's own checkout error
      // paths show, rather than the backend's raw 409 text.
      setError(isPosNotEnabledError(apiErr) ? "POS is not available for this restaurant" : tillErrorMessage(apiErr, "Could not open the till"));
    },
    onSettled: () => {
      openInFlightRef.current = false;
    },
  });

  const closeMutation = useMutation({
    mutationFn: (body: TillCloseRequest) =>
      apiClient.post<TillSession>(`/v1/business/pos/till/${current?.id}/close`, body),
    onSuccess: (closed) => {
      queryClient.invalidateQueries({ queryKey: ["till-current"] });
      setCountedCash("");
      setCloseNotes("");
      setError(null);
      setResult(closed);
      closeTouchKeyboard();
    },
    onError: (err) => {
      const apiErr = err as unknown as ApiFetchError;
      setError(isPosNotEnabledError(apiErr) ? "POS is not available for this restaurant" : tillErrorMessage(apiErr, "Could not close the till"));
    },
  });

  function handleOpenSubmit() {
    if (openInFlightRef.current) return; // already submitting — ignore a fast double-click/tap
    const cents = Math.round(parseFloat(openingFloat || "0") * 100);
    if (isNaN(cents) || cents < 0) {
      setError("Enter a valid opening float");
      return;
    }
    setError(null);
    openInFlightRef.current = true;
    openMutation.mutate({
      opening_float_cents: cents,
      ...(activeLocationId ? { location_id: activeLocationId, register_name: registerName } : {}),
    });
  }

  function handleCloseSubmit() {
    const cents = Math.round(parseFloat(countedCash || "0") * 100);
    if (isNaN(cents) || cents < 0) {
      setError("Enter a valid counted amount");
      return;
    }
    setError(null);
    closeMutation.mutate({ counted_cash_cents: cents, ...(closeNotes.trim() ? { notes: closeNotes.trim() } : {}) });
  }

  function handleDialogClose() {
    setResult(null);
    resetSubForm();
    setError(null);
    closeTouchKeyboard();
    onClose();
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !o && handleDialogClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {result ? "Till closed" : current ? "Close the till" : "Open the till"}
          </DialogTitle>
        </DialogHeader>

        {isLoading ? (
          <div className="flex justify-center py-8">
            <Loader2 className="h-6 w-6 animate-spin text-primary" />
          </div>
        ) : result ? (
          <div className="space-y-3">
            <p className="text-sm text-muted-foreground">Till closed.</p>
            <div className="flex justify-between text-sm">
              <span>Opening float</span>
              <span className="font-medium">{formatCurrency(result.opening_float_cents)}</span>
            </div>
            {result.cash_sales_cents != null && (
              <div className="flex justify-between text-sm">
                <span>Cash sales</span>
                <span className="font-medium">+{formatCurrency(result.cash_sales_cents)}</span>
              </div>
            )}
            {!!result.cash_refunds_cents && (
              <div className="flex justify-between text-sm">
                <span>Cash refunds</span>
                <span className="font-medium">-{formatCurrency(result.cash_refunds_cents)}</span>
              </div>
            )}
            <div className="flex justify-between text-sm">
              <span>Expected cash</span>
              <span className="font-medium">{formatCurrency(result.expected_cash_cents)}</span>
            </div>
            <div className="flex justify-between text-sm">
              <span>Counted cash</span>
              <span className="font-medium">{formatCurrency(result.counted_cash_cents)}</span>
            </div>
            <div className="flex justify-between border-t border-border pt-2 text-base font-bold">
              <span>{(result.variance_cents ?? 0) < 0 ? "Short" : (result.variance_cents ?? 0) > 0 ? "Over" : "Variance"}</span>
              <span className={(result.variance_cents ?? 0) < 0 ? "text-destructive" : "text-primary"}>
                {(result.variance_cents ?? 0) >= 0 ? "+" : ""}
                {formatCurrency(result.variance_cents)}
              </span>
            </div>
            {result.closing_summary && (
              <div className="space-y-1 border-t border-border pt-2 text-sm" data-testid="closing-summary">
                <p className="text-xs font-semibold uppercase text-muted-foreground">Shift summary</p>
                <SummaryRow label="Cash sales" cents={result.closing_summary.cash_sales_cents} />
                <SummaryRow label="Card sales" cents={result.closing_summary.card_sales_cents} />
                <SummaryRow label="Other sales" cents={result.closing_summary.other_sales_cents} />
                <SummaryRow label="Cash refunds" cents={result.closing_summary.cash_refunds_cents} />
                <SummaryRow label="Cash in" cents={result.closing_summary.cash_in_cents} />
                <SummaryRow label="Cash out" cents={result.closing_summary.cash_out_cents} />
                <div className="flex justify-between"><span>Drawer opened (no sale)</span><span className="font-medium">{result.closing_summary.drawer_opens}</span></div>
                <div className="flex justify-between"><span>Orders</span><span className="font-medium">{result.closing_summary.order_count}</span></div>
                <div className="flex justify-between"><span>Custom item lines</span><span className="font-medium">{result.closing_summary.custom_line_count}</span></div>
              </div>
            )}
          </div>
        ) : current && mode !== "MAIN" ? (
          <div className="space-y-3">
            <p className="text-sm font-semibold">
              {mode === "CASH_IN" ? "Cash in" : mode === "CASH_OUT" ? "Cash out" : "Drawer opened (no sale)"}
            </p>
            {mode !== "DRAWER" && (
              <div className="space-y-1.5">
                <Label htmlFor="move-amount">Amount (R)</Label>
                <Input id="move-amount" type="number" inputMode="decimal" value={moveAmount} onChange={(e) => setMoveAmount(e.target.value)} placeholder="0.00" autoFocus />
              </div>
            )}
            <div className="space-y-1.5">
              <Label htmlFor="move-reason">Reason</Label>
              <Input id="move-reason" required aria-required="true" value={moveReason} maxLength={200} onChange={(e) => setMoveReason(e.target.value)} placeholder={mode === "DRAWER" ? "e.g. Change for a customer" : "e.g. Float top-up"} />
            </div>
            <div className="flex gap-2">
              <Button variant="outline" className="flex-1" onClick={resetSubForm}>Back</Button>
              <Button
                className="flex-1"
                disabled={movementMutation.isPending || drawerMutation.isPending}
                onClick={() => (mode === "DRAWER" ? handleDrawerSubmit() : handleMovementSubmit(mode))}
              >
                {mode === "DRAWER" ? "Record" : mode === "CASH_IN" ? "Record cash in" : "Record cash out"}
              </Button>
            </div>
          </div>
        ) : current ? (
          <div className="space-y-3">
            <p className="text-sm text-muted-foreground">
              Opened {new Date(current.opened_at).toLocaleString()} with {formatCurrency(current.opening_float_cents)} float.
              {current.location_name ? ` ${current.location_name} · ${current.register_name ?? "Main"}.` : ""}
            </p>
            <div className="grid grid-cols-3 gap-2">
              <Button variant="outline" size="sm" onClick={() => { setError(null); setMode("CASH_IN"); }}>Cash in</Button>
              <Button variant="outline" size="sm" onClick={() => { setError(null); setMode("CASH_OUT"); }}>Cash out</Button>
              <Button variant="outline" size="sm" onClick={() => { setError(null); setMode("DRAWER"); }}>Drawer opened (no sale)</Button>
            </div>
            {movements.length > 0 && (
              <ul className="space-y-1 text-xs text-muted-foreground" data-testid="cash-movements">
                {movements.map((m) => (
                  <li key={m.id} className="flex justify-between gap-2">
                    <span className="truncate">{m.kind === "CASH_IN" ? "In" : "Out"}: {m.reason}</span>
                    <span className="tabular-nums">{m.kind === "CASH_IN" ? "+" : "-"}{formatCurrency(m.amount_cents)}</span>
                  </li>
                ))}
              </ul>
            )}
            <div className="space-y-1.5">
              <Label htmlFor="counted">Counted cash in drawer (R)</Label>
              <Input
                id="counted"
                type="number"
                inputMode={countedCashTouch.touchActive ? undefined : "decimal"}
                value={countedCash}
                onChange={(e) => setCountedCash(e.target.value)}
                placeholder="0.00"
                {...countedCashTouch.fieldProps}
              />
              <p className="text-xs text-muted-foreground">
                Count the drawer first. The expected figure is shown only after you
                submit — a count taken against a number you have already seen is not
                a count.
              </p>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="close-notes">Notes (optional)</Label>
              <Input id="close-notes" value={closeNotes} maxLength={500} onChange={(e) => setCloseNotes(e.target.value)} />
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            <p className="text-sm text-muted-foreground">
              Count the cash already in the drawer and enter it below. Sales are
              blocked until the till is open.
            </p>
            {hasLocations && (
              <div className="space-y-1.5 rounded-md border border-border p-3">
                <p className="text-sm font-medium">{activeLocation?.name ?? "No location chosen"}</p>
                <Label htmlFor="register">Register</Label>
                <Input id="register" value={registerName} maxLength={40} onChange={(e) => setRegisterName(e.target.value)} />
              </div>
            )}
            <div className="space-y-1.5">
              <Label htmlFor="float">Opening float (R)</Label>
              <Input
                id="float"
                type="number"
                inputMode={openingFloatTouch.touchActive ? undefined : "decimal"}
                value={openingFloat}
                onChange={(e) => setOpeningFloat(e.target.value)}
                placeholder="0.00"
                autoFocus
                {...openingFloatTouch.fieldProps}
              />
              <p className="text-xs text-muted-foreground">
                The change float you start the shift with. Every cash-up variance is
                measured from this number, so count it properly.
              </p>
            </div>
          </div>
        )}

        {error && <p className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">{error}</p>}

        <DialogFooter className="sticky bottom-0 -mx-6 -mb-6 flex-row gap-2 border-t border-border bg-background px-6 py-4">
          <Button size="lg" variant="outline" onClick={handleDialogClose} className="flex-1">
            Done
          </Button>
          {!isLoading && !result && mode === "MAIN" && (
            current ? (
              canClose && (
                <Button size="lg" onClick={handleCloseSubmit} disabled={closeMutation.isPending} className="flex-1 gap-1.5">
                  {closeMutation.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
                  Close till
                </Button>
              )
            ) : (
              <Button size="lg" onClick={handleOpenSubmit} disabled={openMutation.isPending} className="flex-1 gap-1.5">
                {openMutation.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
                Open till
              </Button>
            )
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
