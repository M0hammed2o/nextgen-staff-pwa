/**
 * Integration contract between POS printing/drawer (this module, branch
 * feat/pos-printing-drawer-pwa) and the multi-location POS core (branch
 * feat/multi-location-pos, owned by another stream). When this was written
 * the core branch had no drawer, register or printer-profile hooks yet, so
 * the contract is defined here and the core wires to it:
 *
 *  1. emitCashPaymentCompleted(e) — the core calls this ONLY after the server
 *     has confirmed a CASH payment (HTTP 2xx with the payment recorded). Never
 *     for card/other, never optimistically, never from an offline queue before
 *     the sync is confirmed.
 *  2. DrawerAuditSink — the core supplies the manual drawer-open audit
 *     endpoint (proposed: POST /v1/business/pos/drawer-events
 *     {reason, location_id, register_id, client_event_id} -> 201; staff and
 *     time are taken server-side from the JWT and clock, business_id from the
 *     JWT only). Register it with setDrawerAuditSink().
 *  3. PrinterProfileSource — per-location/register printer settings from the
 *     core (proposed: a `printer_profile` JSON on the location or register,
 *     same shape as PrinterProfile). Until registered, profiles are stored on
 *     the device (profiles.ts).
 *  4. Custom item lines — the core's custom (open-price) item lines are
 *     printed via toTicketItem(): name, quantity, unit price, note. No extra
 *     field is required from the core beyond `is_custom` for the label.
 */
import type { PrinterProfile, ProfileScope } from "./profiles";

export interface CashPaymentCompletedEvent {
  /** Server payment id — the drawer idempotency key. */
  paymentId: string;
  orderId: string;
  method: string;
  amountCents: number;
  locationId: string | null;
  registerId: string | null;
  /** Must be true: the server acknowledged the payment. */
  serverConfirmed: boolean;
}

type Listener = (e: CashPaymentCompletedEvent) => void;
const listeners = new Set<Listener>();

export function onCashPaymentCompleted(fn: Listener): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function emitCashPaymentCompleted(e: CashPaymentCompletedEvent): void {
  for (const fn of [...listeners]) {
    try {
      fn(e);
    } catch {
      // A printing/drawer listener must never break the payment flow.
    }
  }
}

export interface DrawerAuditEvent {
  reason: string;
  locationId: string | null;
  registerId: string | null;
  /** Client-generated id so a retried audit POST is not recorded twice. */
  clientEventId: string;
}

export interface DrawerAuditSink {
  record(e: DrawerAuditEvent): Promise<void>;
}

let auditSink: DrawerAuditSink | null = null;
export function setDrawerAuditSink(s: DrawerAuditSink | null): void {
  auditSink = s;
}
export function getDrawerAuditSink(): DrawerAuditSink | null {
  return auditSink;
}

export interface PrinterProfileSource {
  profileFor(scope: ProfileScope): PrinterProfile | null;
}

let profileSource: PrinterProfileSource | null = null;
export function setPrinterProfileSource(s: PrinterProfileSource | null): void {
  profileSource = s;
}
export function getPrinterProfileSource(): PrinterProfileSource | null {
  return profileSource;
}

export interface CustomItemLineInput {
  name: string;
  quantity: number;
  unitPriceCents?: number | null;
  note?: string | null;
  isCustom?: boolean;
}
