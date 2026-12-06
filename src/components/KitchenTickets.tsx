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

/**
 * Kitchen slips for one order, in the business's chosen kitchen_ticket_mode,
 * refined per product / category by the menu's overrides (see
 * lib/kitchenTickets.ts). Replaces the old single KitchenSlip.
 *
 * Printing: rendered into a portal directly under <body> and printed with
 * window.print(). While printing, every other child of <body> is display:none
 * (not visibility:hidden, which keeps its layout height and can push blank
 * pages out of a roll printer). Each slip is its own page, so a thermal
 * printer whose driver is set to "cut per page" cuts between slips — whether
 * it does depends on the printer/driver, which this app cannot see or control.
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
  const base = widthMm === 58 ? 11 : 12;
  return (
    <div id={KITCHEN_PRINT_ROOT_ID} data-paper-width-mm={widthMm} data-ticket-count={tickets.length}>
      <style>{`
        @media screen {
          #${KITCHEN_PRINT_ROOT_ID} { position: fixed; left: -10000px; top: 0; }
        }
        @media print {
          @page { size: ${widthMm}mm auto; margin: 0; }
          body > *:not(#${KITCHEN_PRINT_ROOT_ID}) { display: none !important; }
          #${KITCHEN_PRINT_ROOT_ID} { position: static !important; left: 0 !important; }
          .kitchen-ticket { break-after: page; page-break-after: always; }
          .kitchen-ticket:last-child { break-after: auto; page-break-after: auto; }
        }
        .kitchen-ticket {
          width: ${widthMm}mm; box-sizing: border-box; padding: 3mm;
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
              </div>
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
                  → {line.note.toUpperCase()}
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
export function useKitchenTicketPrinter({ businessId, businessName, paperWidthMm, mode, rules }: PrinterOptions) {
  const [job, setJob] = useState<Job | null>(null);
  const [failedOrder, setFailedOrder] = useState<Order | null>(null);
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
    (order: Order, kind: "auto" | "manual" = "manual"): Promise<boolean> => {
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
          const tickets = buildKitchenTickets(order, normaliseKitchenTicketMode(mode), kitchenTicketRulesFor(mode, rules));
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
    [businessId, mode, rules],
  );

  const retryKitchenPrint = useCallback(() => {
    if (failedOrder) void printKitchenTickets(failedOrder, "manual");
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
