/**
 * Cash drawer control. The drawer is wired to the receipt printer (RJ11/RJ12
 * "DK" port); the printer opens it when it receives ESC p m t1 t2. So:
 *
 *  - Only an "escpos" profile with drawer.enabled can open it, and only through
 *    the local print bridge. A "browser-none" profile can never open a drawer:
 *    window.print() goes through the OS driver and cannot send the pulse.
 *  - Automatic open happens only for a server-confirmed CASH payment
 *    (CashPaymentCompletedEvent.serverConfirmed && method === "cash"), never
 *    for card or any other method.
 *  - Exactly one pulse per payment: the payment id is the idempotency key,
 *    claimed on this device (JobDedupe) and re-checked by the bridge.
 *  - A failure never touches the payment: the sale is already saved. An
 *    unreachable bridge/printer is reported via onNotice and the pulse is kept
 *    in a short pending list for a staff-initiated retry. It is never retried
 *    automatically — a drawer popping open minutes later is a cash risk.
 *  - Manual open ("Open Cash Drawer") must be audited first through the core's
 *    endpoint (DrawerAuditSink). No sink, or the audit fails -> no pulse.
 */
import type { BridgeResult, PrintBridgeClient } from "./bridge-client";
import { drawerPulseForProfile } from "./esc-pos";
import { JobDedupe } from "./job-dedupe";
import { getDrawerAuditSink, type CashPaymentCompletedEvent } from "./pos-hooks";
import type { PrinterProfile } from "./profiles";

export type DrawerOutcome =
  | { status: "opened" }
  | { status: "duplicate" }
  | { status: "skipped"; reason: "not_cash" | "not_confirmed" | "no_drawer" }
  | { status: "refused"; reason: "no_audit_endpoint" | "audit_failed"; message: string }
  | { status: "pending"; message: string };

export interface DrawerNotice {
  kind: "drawer_unavailable";
  key: string;
  message: string;
}

export interface PendingPulse {
  key: string;
  at: number;
  message: string;
}

const PENDING_TTL_MS = 10 * 60 * 1000;

export class DrawerController {
  private pending = new Map<string, PendingPulse>();

  constructor(
    private readonly getProfile: () => PrinterProfile,
    private readonly bridge: PrintBridgeClient,
    private readonly dedupe: JobDedupe = new JobDedupe(),
    private readonly onNotice: (n: DrawerNotice) => void = () => {},
    private readonly now: () => number = Date.now,
  ) {}

  /** Automatic open after a cash sale. Safe to call for every payment; it decides. */
  async onCashPayment(e: CashPaymentCompletedEvent): Promise<DrawerOutcome> {
    if (e.method.toLowerCase() !== "cash") return { status: "skipped", reason: "not_cash" };
    if (!e.serverConfirmed) return { status: "skipped", reason: "not_confirmed" };
    return this.pulse(`drawer:payment:${e.paymentId}`);
  }

  /** Manual open: audit through the core endpoint first, then pulse. */
  async manualOpen(reason: string, locationId: string | null, registerId: string | null, clientEventId: string): Promise<DrawerOutcome> {
    if (!drawerPulseForProfile(this.getProfile())) return { status: "skipped", reason: "no_drawer" };
    const sink = getDrawerAuditSink();
    if (!sink) return { status: "refused", reason: "no_audit_endpoint", message: "Manual drawer open is not available until the drawer audit endpoint is connected" };
    try {
      await sink.record({ reason, locationId, registerId, clientEventId });
    } catch {
      return { status: "refused", reason: "audit_failed", message: "The drawer open could not be recorded, so the drawer was not opened" };
    }
    return this.pulse(`drawer:manual:${clientEventId}`);
  }

  /** Staff-initiated retry of a pulse that could not reach the printer. */
  async retry(key: string): Promise<DrawerOutcome> {
    const p = this.pendingPulses().find((x) => x.key === key);
    if (!p) return { status: "duplicate" };
    this.pending.delete(key);
    return this.pulse(key);
  }

  pendingPulses(): PendingPulse[] {
    const t = this.now();
    for (const [k, p] of this.pending) if (t - p.at > PENDING_TTL_MS) this.pending.delete(k);
    return [...this.pending.values()];
  }

  private async pulse(key: string): Promise<DrawerOutcome> {
    const profile = this.getProfile();
    if (!drawerPulseForProfile(profile)) return { status: "skipped", reason: "no_drawer" };
    if (!this.dedupe.claim(key)) return { status: "duplicate" };
    let r: BridgeResult;
    try {
      r = await this.bridge.drawer(key, profile.bridgePrinter, profile.drawer.pin, profile.drawer.onTime, profile.drawer.offTime);
    } catch {
      r = { ok: false, reason: "unreachable", message: "The print bridge could not be reached" };
    }
    if (r.ok) return r.duplicate ? { status: "duplicate" } : { status: "opened" };
    // Nothing was pulsed (bridge unreachable/refused/printer error): release so a staff retry can go through.
    this.dedupe.release(key);
    const message = `Cash drawer did not open: ${(r as { message: string }).message}. The payment is saved. Open the drawer with the key or retry.`;
    this.pending.set(key, { key, at: this.now(), message });
    this.onNotice({ kind: "drawer_unavailable", key, message });
    return { status: "pending", message };
  }
}
