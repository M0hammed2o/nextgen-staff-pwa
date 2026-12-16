import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { Order } from "@/types";
import { formatCurrency, formatDateTime } from "@/lib/utils";
import {
  buildKitchenTickets,
  kitchenTicketRulesFor,
  normaliseKitchenTicketMode,
  type KitchenTicket,
  type KitchenTicketRules,
} from "@/lib/kitchenTickets";
import { getKitchenPrintRecord, recordKitchenPrint } from "@/lib/kitchenPrintLog";
import { enqueuePrint } from "@/lib/printQueue";
import { KITCHEN_FLOW_RULES, PRINT_PAGE_RULE, PRINT_WRAP_RULES, printableWidthMm } from "@/lib/print-layout";
import { printKitchenTicketsViaBridge } from "@/lib/pos-printing/runtime";

/**
 * Kitchen slips for one order, in the business's chosen kitchen_ticket_mode,
 * refined per product / category by the menu's overrides (see
 * lib/kitchenTickets.ts). Replaces the old single KitchenSlip.
 *
 * Printing, one of two paths chosen by the active printer profile (the same
 * profile logic as the customer receipt, lib/pos-printing/runtime.ts):
 *  - ESC/POS profile: each slip goes to the local print bridge as raw ESC/POS
 *    (one job and one cut per slip).
 *  - Otherwise (browser): rendered into a portal directly under <body> and
 *    printed with window.print() in normal flow (KITCHEN_FLOW_RULES, the same
 *    rules as the receipt: every other element is display:none, nothing is
 *    position:fixed, so a long ticket paginates instead of being cut off).
 *    Each slip is its own page, so a printer whose driver is set to "cut per
 *    page" cuts between slips — whether it does depends on the printer/driver,
 *    which this app cannot see or control.
 *
 * Width (lib/print-layout.ts): each slip is a box of the roll's PRINTABLE width
 * (48 mm on a 58 mm roll, 72 mm on an 80 mm roll), centred, long text wraps.
 */

export const KITCHEN_PRINT_ROOT_ID = "kitchen-ticket-print-root";

const MODE_LABEL: Record<string, string> = { DINE_IN: "Dine in", PICKUP: "Takeaway", DELIVERY: "Delivery" };

interface KitchenTicketsProps {
  tickets: KitchenTicket[];
  paperWidthMm?: number;
  businessName?: string;
  /** 0 for the original print; n for the n-th reprint of this order on this device. */
  reprintNumber?: number;
}

export function KitchenTicketsDocument({ tickets, paperWidthMm = 80, businessName, reprintNumber = 0 }: KitchenTicketsProps) {
  const widthMm = paperWidthMm === 58 ? 58 : 80;
  const boxMm = printableWidthMm(widthMm);
  const base = widthMm === 58 ? 11 : 12;
  return (
    <div id={KITCHEN_PRINT_ROOT_ID} data-paper-width-mm={widthMm} data-printable-width-mm={boxMm} data-ticket-count={tickets.length}>
      <style>{`
        @media screen {
          #${KITCHEN_PRINT_ROOT_ID} { position: fixed; left: -10000px; top: 0; }
        }
        @media print {
          ${PRINT_PAGE_RULE}
          ${KITCHEN_FLOW_RULES}
          #${KITCHEN_PRINT_ROOT_ID} { left: 0 !important; }
          .kitchen-ticket { break-after: page; page-break-after: always; }
          .kitchen-ticket:last-child { break-after: auto; page-break-after: auto; }
        }
        .kitchen-ticket {
          width: ${boxMm}mm; max-width: 100%; margin: 0 auto; box-sizing: border-box; padding: 3mm 1mm;
          ${PRINT_WRAP_RULES}
          font-family: 'Courier New', monospace; font-size: ${base}px; line-height: 1.25;
          color: #000; background: #fff;
        }
        .kt-rule { border-top: 1px dashed #000; margin: 4px 0; }
        .kt-big { font-size: ${base + 6}px; font-weight: bold; }
        .kt-line { font-size: ${base + 2}px; font-weight: bold; margin-top: 4px; }
        .kt-sub { padding-left: 8px; }
      `}</style>
      {tickets.map((t) => (
        <div key={`${t.orderId}-${t.index}`} className="kitchen-ticket" data-testid="kitchen-ticket">
          {reprintNumber > 0 && (
            <div style={{ textAlign: "center", fontWeight: "bold", border: "2px solid #000", margin: "0 0 4px" }}>
              REPRINT #{reprintNumber}
            </div>
          )}
          {businessName && <div style={{ textAlign: "center", fontSize: `${base - 1}px` }}>{businessName}</div>}
          {t.locationName && (
            <div data-testid="kitchen-ticket-location" style={{ textAlign: "center", fontWeight: "bold" }}>
              {t.locationName}
            </div>
          )}
          <div style={{ textAlign: "center", fontWeight: "bold" }}>
            KITCHEN{t.count > 1 ? ` ${t.index} of ${t.count}` : ""}
          </div>
          <div className="kt-big" style={{ textAlign: "center" }}>#{t.orderNumber ?? "—"}</div>
          {t.fallbackNote && <div style={{ textAlign: "center", fontWeight: "bold" }}>{t.fallbackNote}</div>}
          <div style={{ textAlign: "center" }}>{formatDateTime(t.createdAt)}</div>
          {t.paid && <div style={{ textAlign: "center", fontWeight: "bold" }}>*** PAID ***</div>}
          <div>
            {MODE_LABEL[t.orderMode ?? ""] ?? t.orderMode ?? ""}
            {t.tableNumber ? ` — Table ${t.tableNumber}` : ""}
          </div>
          {t.customerName && <div>Name: {t.customerName}</div>}
          {t.phoneNumber && <div>Phone: {t.phoneNumber}</div>}
          {t.deliveryAddress && <div>Address: {t.deliveryAddress}</div>}
          <div className="kt-rule" />
          {t.lines.length === 0 && <div>No items</div>}
          {t.lines.map((line, i) => (
            <div key={i} data-testid="kitchen-ticket-line">
              <div className="kt-line">
                {line.quantity} x {line.name}
                {line.isCustom ? " (custom item)" : ""}
              </div>
              {line.isCustom && line.description && <div className="kt-sub">{line.description}</div>}
              {line.modifiers.map((m) => (
                <div key={m.label} className="kt-sub">
                  {m.label}: {m.value}
                </div>
              ))}
              {line.addOns.map((a) => (
                <div key={a.name} className="kt-sub">
                  + {a.name}
                  {a.quantity > 1 ? ` x${a.quantity}` : ""}
                  {a.quantity > 1 && line.quantity > 1 && !line.weightGrams ? " each" : ""}
                </div>
              ))}
              {line.removed.map((r) => (
                <div key={r} className="kt-sub" style={{ fontWeight: "bold" }}>
                  NO {r.toUpperCase()}
                </div>
              ))}
              {line.note && (
                <div className="kt-sub" style={{ fontWeight: "bold", fontStyle: "italic" }}>
                  {line.isCustom ? "PREP: " : "→ "}
                  {line.note.toUpperCase()}
                </div>
              )}
            </div>
          ))}
          {t.orderNote && (
            <>
              <div className="kt-rule" />
              <div style={{ fontWeight: "bold" }}>Order note: {t.orderNote}</div>
            </>
          )}
          {t.totalCents !== null && (
            <>
              <div className="kt-rule" />
              <div style={{ textAlign: "center", fontWeight: "bold" }}>Total: {formatCurrency(t.totalCents)}</div>
            </>
          )}
        </div>
      ))}
    </div>
  );
}

interface PrinterOptions {
  businessId?: string | null;
  businessName?: string;
  paperWidthMm?: number;
  /** posSettings.kitchen_ticket_mode — anything unknown/absent means CONSOLIDATED. */
  mode?: unknown;
  /**
   * Per-item / per-category overrides from the menu the till loaded
   * (buildKitchenTicketRules). Applied only while `mode` is a chosen mode.
   */
  rules?: KitchenTicketRules | null;
  /** The till's active location name; used when the order itself carries none. */
  locationName?: string | null;
}

interface Job {
  tickets: KitchenTicket[];
  reprintNumber: number;
}

/**
 * Print kitchen slips through the shared print queue.
 *
 *  - kind "auto": the automatic print right after a sale. Skipped when this
 *    device already printed the order (duplicate-print prevention).
 *  - kind "manual": a deliberate print/reprint. Always prints; when the order
 *    was printed before on this device the slips carry "REPRINT #n".
 *
 * Render `kitchenPrintElement` anywhere in the page (it portals to <body>).
 */
export function useKitchenTicketPrinter({ businessId, businessName, paperWidthMm, mode, rules, locationName }: PrinterOptions) {
  const [job, setJob] = useState<Job | null>(null);
  const [failedOrder, setFailedOrder] = useState<Order | null>(null);
  // Bridge job id of the failed attempt: a retry reuses it so slips already sent are not printed twice.
  const failedJobIdRef = useRef<string | null>(null);
  const autoRequested = useRef(new Set<string>());
  // False once the component that owns this hook has unmounted: jobs still
  // waiting in the print queue must not print (their slips would never be in the DOM).
  const aliveRef = useRef(true);
  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  /** Resolves true only when the print dialog was opened without an error; never rejects. */
  const printKitchenTickets = useCallback(
    (order: Order, kind: "auto" | "manual" = "manual", retryJobId?: string): Promise<boolean> => {
      let printed = false;
      return enqueuePrint(async (ctx) => {
        if (!aliveRef.current || ctx.cancelled()) {
          setFailedOrder(order);
          return;
        }
        const prior = businessId ? getKitchenPrintRecord(businessId, order.id) : null;
        if (kind === "auto") {
          if (prior || autoRequested.current.has(order.id)) return;
          autoRequested.current.add(order.id);
        }
        try {
          const tickets = buildKitchenTickets(order, normaliseKitchenTicketMode(mode), kitchenTicketRulesFor(mode, rules), locationName);
          // ESC/POS profile: raw bytes through the print bridge, one job per slip.
          const jobId = retryJobId ?? (kind === "auto" ? `kitchen:${order.id}` : `kitchen:${order.id}:reprint:${Date.now()}`);
          const bridged = await printKitchenTicketsViaBridge(
            tickets,
            jobId,
            { businessName, reprintNumber: prior ? prior.prints : 0, paperWidthMm },
          );
          if (bridged.handled) {
            if (!bridged.ok) {
              if (kind === "auto") autoRequested.current.delete(order.id);
              failedJobIdRef.current = jobId;
              setFailedOrder(order);
              return;
            }
            if (businessId) recordKitchenPrint(businessId, order.id);
            printed = true;
            failedJobIdRef.current = null;
            setFailedOrder(null);
            return;
          }
          failedJobIdRef.current = null;
          setJob({ tickets, reprintNumber: prior ? prior.prints : 0 });
          // One frame for the portal to mount before window.print().
          await new Promise<void>((resolve) => setTimeout(resolve, 100));
          // Verify, right before printing, that these slips are really on the
          // page: otherwise window.print() would print whatever else is on
          // screen and the order would wrongly be recorded as printed.
          const root = typeof document !== "undefined" ? document.getElementById(KITCHEN_PRINT_ROOT_ID) : null;
          if (
            !aliveRef.current ||
            ctx.cancelled() ||
            !root ||
            root.querySelectorAll('[data-testid="kitchen-ticket"]').length !== tickets.length
          ) {
            if (kind === "auto") autoRequested.current.delete(order.id);
            setFailedOrder(order);
            return;
          }
          window.print();
          if (businessId) recordKitchenPrint(businessId, order.id);
          printed = true;
          setFailedOrder(null);
        } catch {
          setFailedOrder(order);
        } finally {
          setJob(null);
        }
      }).then(
        () => printed,
        () => {
          setFailedOrder(order); // timed out in the queue
          return false;
        },
      );
    },
    [businessId, businessName, paperWidthMm, mode, rules, locationName],
  );

  const retryKitchenPrint = useCallback(() => {
    if (failedOrder) void printKitchenTickets(failedOrder, "manual", failedJobIdRef.current ?? undefined);
  }, [failedOrder, printKitchenTickets]);

  const kitchenPrintElement =
    job && typeof document !== "undefined"
      ? createPortal(
          <KitchenTicketsDocument
            tickets={job.tickets}
            paperWidthMm={paperWidthMm}
            businessName={businessName}
            reprintNumber={job.reprintNumber}
          />,
          document.body,
        )
      : null;

  return { printKitchenTickets, retryKitchenPrint, kitchenPrintFailed: failedOrder !== null, kitchenPrintElement };
}
