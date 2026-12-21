import { safeGetItem, safeSetItem } from "@/lib/safe-storage";
import type { Order } from "@/types";

/**
 * Automatic printing of incoming ONLINE orders (source "WEB") at one till.
 *
 * Device-local, per business + location, DEFAULT OFF. Only ever takes effect in
 * ESC/POS-bridge mode (never opens a browser print dialogue by itself).
 *
 * "Exactly once" rests on three layers:
 *  1. this module's persisted set of auto-printed order ids (per business +
 *     location, pruned to 48 h / 500 ids);
 *  2. the till's own kitchen print log (an order already printed by hand or by
 *     the walk-in flow is never auto-printed);
 *  3. the bridge's dedupe on the stable job id `kitchen:<orderId>` (same id as
 *     the walk-in auto print), which also protects against a second tab.
 */

export const ONLINE_AUTOPRINT_EVENT = "ng-online-autoprint-changed";
const SETTING_PREFIX = "ng.onlineAutoPrint.v1";
const PRINTED_PREFIX = "ng.onlineAutoPrinted.v1";
export const PRINTED_MAX_AGE_MS = 48 * 60 * 60 * 1000;
export const PRINTED_MAX_IDS = 500;

export interface OnlineAutoPrintScope {
  businessId: string;
  locationId: string | null;
}

const suffix = (s: OnlineAutoPrintScope) => `${s.businessId}:${s.locationId ?? "-"}`;
export const onlineAutoPrintSettingKey = (s: OnlineAutoPrintScope) => `${SETTING_PREFIX}:${suffix(s)}`;
export const onlineAutoPrintedKey = (s: OnlineAutoPrintScope) => `${PRINTED_PREFIX}:${suffix(s)}`;

/** Default OFF: anything but an explicit stored `true` is off. */
export function loadOnlineAutoPrintEnabled(scope: OnlineAutoPrintScope): boolean {
  return safeGetItem(onlineAutoPrintSettingKey(scope)) === "true";
}

export function saveOnlineAutoPrintEnabled(scope: OnlineAutoPrintScope, enabled: boolean): void {
  safeSetItem(onlineAutoPrintSettingKey(scope), enabled ? "true" : "false");
  if (typeof window !== "undefined") window.dispatchEvent(new Event(ONLINE_AUTOPRINT_EVENT));
}

type PrintedMap = Record<string, number>;

function readPrinted(scope: OnlineAutoPrintScope): PrintedMap {
  const raw = safeGetItem(onlineAutoPrintedKey(scope));
  if (!raw) return {};
  try {
    const v = JSON.parse(raw) as unknown;
    if (!v || typeof v !== "object" || Array.isArray(v)) return {};
    const out: PrintedMap = {};
    for (const [k, t] of Object.entries(v)) if (typeof t === "number") out[k] = t;
    return out;
  } catch {
    return {};
  }
}

export function pruneAutoPrinted(map: PrintedMap, now = Date.now()): PrintedMap {
  const recent = Object.entries(map).filter(([, t]) => now - t <= PRINTED_MAX_AGE_MS);
  recent.sort((a, b) => b[1] - a[1]);
  return Object.fromEntries(recent.slice(0, PRINTED_MAX_IDS));
}

export function loadAutoPrintedIds(scope: OnlineAutoPrintScope, now = Date.now()): Set<string> {
  return new Set(Object.keys(pruneAutoPrinted(readPrinted(scope), now)));
}

export function markAutoPrinted(scope: OnlineAutoPrintScope, orderId: string, now = Date.now()): void {
  const next = pruneAutoPrinted({ ...readPrinted(scope), [orderId]: now }, now);
  safeSetItem(onlineAutoPrintedKey(scope), JSON.stringify(next));
}

/** Statuses a kitchen still has to make: not unpaid, not cancelled, not past preparing. */
const PRINTABLE_STATUSES = new Set(["NEW", "ACCEPTED", "IN_PROGRESS"]);

export type SkipReason = "not-web" | "status" | "other-location" | "no-location";

/**
 * Whether this till should auto-print `order`. `locationCount` is the number of
 * active locations the business has (0 = single-location business). Returns
 * null when it should print, otherwise why not.
 */
export function onlineOrderSkipReason(order: Order, tillLocationId: string | null, locationCount: number): SkipReason | null {
  if (String(order.source ?? "").toUpperCase() !== "WEB") return "not-web";
  if (!PRINTABLE_STATUSES.has(order.status)) return "status";
  if (order.location_id) {
    return order.location_id === tillLocationId ? null : "other-location";
  }
  // No location on the order: only safe when the business has at most one location.
  return locationCount > 1 ? "no-location" : null;
}
