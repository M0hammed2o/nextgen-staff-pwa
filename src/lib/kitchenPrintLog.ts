import { safeGetItem, safeSetItem } from "@/lib/safe-storage";

/**
 * Per-device record of which orders' kitchen slips this till has already
 * printed. It exists to stop the one failure that costs real stock: the same
 * order reaching the kitchen twice as if it were new.
 *
 *  - The automatic print after checkout happens at most ONCE per order on
 *    this device (a re-render, a recovered "outcome unknown" sale or a second
 *    finishSuccessfulSale call cannot print it again).
 *  - Every later print of the same order is labelled REPRINT #n on the slip.
 *
 * Honest limits (recorded in docs/KITCHEN_TICKETS.md):
 *  - This is per device. A second till that prints the same order does not
 *    know about the first one.
 *  - window.print() gives no success signal; "printed" here means the print
 *    dialog was opened without an error, not that paper came out.
 *
 * Storage goes through safe-storage (localStorage → sessionStorage → memory),
 * so a Safari storage failure degrades to "remember for this session" and can
 * never throw into the sale flow.
 */

const PREFIX = "nextgen.kitchenPrintLog.v1.";
const MAX_ORDERS = 300;

export interface KitchenPrintRecord {
  /** Times this device has opened the print dialog for this order's slips. */
  prints: number;
  firstPrintedAt: string;
  lastPrintedAt: string;
}

type Log = Record<string, KitchenPrintRecord>;

function read(businessId: string): Log {
  const raw = safeGetItem(PREFIX + businessId);
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Log) : {};
  } catch {
    return {};
  }
}

function write(businessId: string, log: Log): void {
  const entries = Object.entries(log);
  const kept =
    entries.length > MAX_ORDERS
      ? entries.sort((a, b) => b[1].lastPrintedAt.localeCompare(a[1].lastPrintedAt)).slice(0, MAX_ORDERS)
      : entries;
  try {
    safeSetItem(PREFIX + businessId, JSON.stringify(Object.fromEntries(kept)));
  } catch {
    /* every tier failed — printing must still never break the sale flow */
  }
}

export function getKitchenPrintRecord(businessId: string, orderId: string): KitchenPrintRecord | null {
  return read(businessId)[orderId] ?? null;
}

/** Records one print and returns the updated record (prints === 1 means it was the original). */
export function recordKitchenPrint(businessId: string, orderId: string, now: Date = new Date()): KitchenPrintRecord {
  const log = read(businessId);
  const at = now.toISOString();
  const prev = log[orderId];
  const next: KitchenPrintRecord = prev
    ? { prints: prev.prints + 1, firstPrintedAt: prev.firstPrintedAt, lastPrintedAt: at }
    : { prints: 1, firstPrintedAt: at, lastPrintedAt: at };
  log[orderId] = next;
  write(businessId, log);
  return next;
}
