import { useCallback, useEffect, useRef, useState } from "react";
import { cfdScopeId, createCfdPublisher, type CfdPublisher } from "./channel";
import { buildSnapshot } from "./build";
import { CFD_PAID_HOLD_MS, type CfdBranding, type CfdIdle, type CfdView } from "./types";

/**
 * Till side. Publishes the current view whenever it changes. Does nothing at
 * all (no channel is even opened) while the setting is off.
 */
export function useCfdPublisher(args: {
  enabled: boolean;
  locationId: string | null | undefined;
  branding: CfdBranding;
  idle: CfdIdle;
  view: CfdView;
}): void {
  const { enabled, locationId, branding, idle, view } = args;
  const scopeId = cfdScopeId(locationId);
  const pub = useRef<CfdPublisher | null>(null);
  const seq = useRef(0);
  const latest = useRef({ branding, idle });
  latest.current = { branding, idle };

  useEffect(() => {
    if (!enabled) return;
    const p = createCfdPublisher(scopeId);
    pub.current = p;
    return () => {
      // Leaving the POS page (or switching the feature off / location): the display must not
      // keep showing the last customer's basket.
      p.publish(buildSnapshot({ scopeId, seq: ++seq.current, ...latest.current, view: { mode: "idle" } }));
      p.close();
      pub.current = null;
    };
  }, [enabled, scopeId]);

  const key = JSON.stringify({ branding, idle, view });
  useEffect(() => {
    if (!enabled || !pub.current) return;
    pub.current.publish(buildSnapshot({ scopeId, seq: ++seq.current, branding, idle, view }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, scopeId, key]);
}

/** Holds the "payment confirmed" view for a few seconds after a sale. */
export function usePaidHold(holdMs: number = CFD_PAID_HOLD_MS) {
  const [paid, setPaid] = useState<CfdView | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clearPaid = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    setPaid(null);
  }, []);
  const showPaid = useCallback(
    (view: CfdView) => {
      if (timer.current) clearTimeout(timer.current);
      setPaid(view);
      timer.current = setTimeout(() => {
        timer.current = null;
        setPaid(null);
      }, holdMs);
    },
    [holdMs],
  );
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  return { paid, showPaid, clearPaid };
}
