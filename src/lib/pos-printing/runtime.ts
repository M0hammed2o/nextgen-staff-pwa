/**
 * Live wiring of the printing/drawer module into the till (multi-location POS).
 *
 *  - Cash drawer: a server-confirmed CASH payment (emitted from Pos.tsx and
 *    StatusActions.tsx via emitCashPaymentCompleted) pulses the drawer once,
 *    through the print bridge, only when the active profile is ESC/POS with a
 *    drawer. Card / manual / unconfirmed payments never reach the drawer.
 *  - Manual "Open Cash Drawer" is audited with POST /v1/business/pos/drawer-events
 *    BEFORE any pulse (DrawerController.manualOpen); audit failure -> no pulse.
 *  - Printer profile: the active location's `printer_profile` (GET
 *    /v1/business/locations) wins; otherwise the device-saved profile
 *    (profiles.ts) applies. Profiles are per location, not per register.
 *  - Receipts: when the active profile is ESC/POS the receipt goes to the
 *    bridge as raw ESC/POS; otherwise the caller uses the browser print flow.
 *
 * A bridge or printer failure never touches a payment: the sale is saved
 * before any of this runs and every failure is reported, never thrown into
 * the payment flow.
 */
import { apiClient } from "@/lib/api";
import type { ReceiptDocument } from "@/types/receipt";
import { loadBridgeConfig, PrintBridgeClient } from "./bridge-client";
import { DrawerController, type DrawerOutcome } from "./drawer";
import { encodeTicket } from "./esc-pos";
import { receiptToLines } from "./documents";
import { JobDedupe } from "./job-dedupe";
import {
  onCashPaymentCompleted,
  setDrawerAuditSink,
  setPrinterProfileSource,
  type DrawerAuditEvent,
} from "./pos-hooks";
import { loadProfile, normaliseProfile, type PrinterProfile, type ProfileScope } from "./profiles";

export interface PosPrintingContext {
  businessId: string | null;
  locationId: string | null;
  /** Register name (X-Register-Name); used as the audit register id when no till session id is known. */
  registerName: string | null;
  locations: Array<{ id: string; printer_profile: unknown }>;
}

let ctx: PosPrintingContext = { businessId: null, locationId: null, registerName: null, locations: [] };
let drawerController: DrawerController | null = null;
let drawerNotice: (message: string) => void = () => {};

export function setPosPrintingContext(next: PosPrintingContext): void {
  ctx = next;
}

export function setDrawerNoticeHandler(fn: (message: string) => void): void {
  drawerNotice = fn;
}

/**
 * Maps a location's `printer_profile` JSON to a PrinterProfile. The backend
 * validates only printer_name/connection/ip_address/paper_width_mm/
 * auto_print_kitchen and stores extra keys as given; ESC/POS behaviour is
 * therefore opt-in through the extra keys `protocol: "escpos"`, `cutter`,
 * `bridge_printer` and `drawer {enabled,pin,on_time,off_time}`. Without
 * `protocol: "escpos"` a server profile can only set the paper width and the
 * till keeps browser printing (it can never open a drawer or send raw bytes).
 * Returns null when the location has nothing usable (device fallback applies).
 */
export function serverProfileToPrinterProfile(raw: unknown, fallback: PrinterProfile): PrinterProfile | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const width = r.paper_width_mm === 58 || r.paper_width_mm === 80 ? r.paper_width_mm : r.paperWidthMm;
  const escpos = r.protocol === "escpos";
  if (!escpos && width !== 58 && width !== 80) return null;
  const d = (r.drawer && typeof r.drawer === "object" ? r.drawer : {}) as Record<string, unknown>;
  const name = typeof r.printer_name === "string" && r.printer_name ? r.printer_name : fallback.name;
  return normaliseProfile({
    id: `location:${name}`,
    name,
    protocol: escpos ? "escpos" : "browser-none",
    paperWidthMm: width === 58 || width === 80 ? width : fallback.paperWidthMm,
    cutter: r.cutter === true,
    feedLinesAfter: typeof r.feed_lines_after === "number" ? r.feed_lines_after : fallback.feedLinesAfter,
    bridgePrinter: typeof r.bridge_printer === "string" ? r.bridge_printer : typeof r.bridgePrinter === "string" ? r.bridgePrinter : fallback.bridgePrinter,
    drawer: { enabled: d.enabled === true, pin: d.pin, onTime: d.on_time ?? d.onTime, offTime: d.off_time ?? d.offTime },
  });
}

function scopeFor(locationId: string | null): ProfileScope {
  return { businessId: ctx.businessId ?? "unknown", locationId, registerId: null };
}

/** Active profile: per-location server setting, else this device's saved/default profile. */
export function resolveActiveProfile(tenantPaperWidthMm?: number | null, locationId: string | null = ctx.locationId): PrinterProfile {
  const device = loadProfile(scopeFor(locationId), tenantPaperWidthMm);
  const loc = locationId ? ctx.locations.find((l) => l.id === locationId) : null;
  return (loc && serverProfileToPrinterProfile(loc.printer_profile, device)) || device;
}

function bridge(): PrintBridgeClient {
  return new PrintBridgeClient(loadBridgeConfig());
}

export function getDrawerController(): DrawerController {
  if (!drawerController) {
    drawerController = new DrawerController(() => resolveActiveProfile(), bridge(), new JobDedupe(), (n) => drawerNotice(n.message));
  }
  return drawerController;
}

/** Test seam: drop the cached controller (it captures a bridge config). */
export function resetPosPrintingRuntime(): void {
  drawerController = null;
}

/** Posts the manual-open audit record. Throws on any failure so the drawer stays shut. */
export async function postDrawerAudit(e: DrawerAuditEvent): Promise<void> {
  await apiClient.post("/v1/business/pos/drawer-events", {
    reason: e.reason,
    location_id: e.locationId,
    register_id: e.registerId,
    client_event_id: e.clientEventId,
  });
}

/** Staff pressed "Open Cash Drawer". Audit first, pulse second. */
export function openCashDrawerManually(reason = "Manual open"): Promise<DrawerOutcome> {
  // A fresh controller per call would lose pending-retry state, so reuse the shared one.
  return getDrawerController().manualOpen(reason, ctx.locationId, ctx.registerName, crypto.randomUUID());
}

export interface ReceiptBridgeResult {
  /** False: not an ESC/POS profile, caller uses the browser print flow. */
  handled: boolean;
  ok?: boolean;
  message?: string;
}

/**
 * Sends a receipt to the print bridge when the active profile is ESC/POS.
 * `jobId` is the idempotency key (bridge + device dedupe): pass a stable id
 * for the automatic after-sale print and a unique one for a manual reprint.
 */
export async function printReceiptViaBridge(doc: ReceiptDocument, jobId: string, dedupe: JobDedupe = new JobDedupe()): Promise<ReceiptBridgeResult> {
  const profile = resolveActiveProfile(doc.paper_width_mm);
  if (profile.protocol !== "escpos") return { handled: false };
  if (!dedupe.claim(jobId)) return { handled: true, ok: true, message: "Already sent" };
  let r;
  try {
    r = await bridge().print(jobId, profile.bridgePrinter, encodeTicket(receiptToLines(doc), profile));
  } catch {
    r = { ok: false as const, reason: "unreachable" as const, message: "The print bridge could not be reached" };
  }
  if (r.ok) return { handled: true, ok: true };
  dedupe.release(jobId);
  return { handled: true, ok: false, message: (r as { message: string }).message };
}

let started = false;
let stop: (() => void) | null = null;

/** Registers the audit sink, the profile source and the cash-payment listener. Idempotent. */
export function startPosPrinting(): () => void {
  if (started) return stop!;
  started = true;
  setDrawerAuditSink({ record: postDrawerAudit });
  setPrinterProfileSource({
    profileFor: (scope) => {
      const loc = scope.locationId ? ctx.locations.find((l) => l.id === scope.locationId) : null;
      if (!loc) return null;
      return serverProfileToPrinterProfile(loc.printer_profile, loadProfile(scope));
    },
  });
  const off = onCashPaymentCompleted((e) => {
    // Fire and forget: the payment is already saved; failures surface as a notice.
    void getDrawerController().onCashPayment(e).catch(() => {});
  });
  stop = () => {
    off();
    setDrawerAuditSink(null);
    setPrinterProfileSource(null);
    started = false;
    stop = null;
  };
  return stop;
}
