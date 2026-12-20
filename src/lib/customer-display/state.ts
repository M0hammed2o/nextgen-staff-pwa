import { useEffect, useRef, useState } from "react";
import { subscribeCfd } from "./channel";
import { CFD_PAID_HOLD_MS, type CfdSnapshot } from "./types";

/**
 * Display-side state. Follows the till's snapshots; a "paid" confirmation falls
 * back to idle after CFD_PAID_HOLD_MS on its own (so a till that was closed
 * right after the sale cannot leave the previous customer's total on screen).
 * A cancelled or cleared cart arrives as an idle snapshot and shows at once.
 */
export function useCfdSnapshot(scopeId: string, holdMs: number = CFD_PAID_HOLD_MS): CfdSnapshot | null {
  const [snap, setSnap] = useState<CfdSnapshot | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const clear = () => {
      if (timer.current) clearTimeout(timer.current);
      timer.current = null;
    };
    const unsub = subscribeCfd(scopeId, (next) => {
      clear();
      setSnap(next); // BroadcastChannel preserves order from one sender; the latest always wins.
      if (next.view.mode === "paid") {
        timer.current = setTimeout(() => {
          setSnap((cur) => (cur ? { ...cur, view: { mode: "idle" } } : cur));
        }, holdMs);
      }
    });
    return () => {
      clear();
      unsub();
    };
  }, [scopeId, holdMs]);

  return snap;
}
