/**
 * Print geometry shared by everything the till prints with window.print():
 * kitchen tickets (KitchenTickets.tsx), the customer receipt
 * (CustomerReceipt.tsx) and the offline provisional slip (LocalSaleOverlay.tsx).
 *
 * A thermal head does not print edge to edge. A 58 mm receipt printer typically
 * prints 48 mm (384 dots at 203 dpi; the Gprinter GP-2120TU in receipt/ESC-POS
 * mode prints exactly 48 mm), an 80 mm printer typically 72 mm (576 dots).
 * Content wider than that is clipped at the edges, so 58 mm documents keep
 * every line inside a 48 mm box, centred on the roll, and wrap long text.
 *
 * Page rule: `@page { margin: 0 }` only. The previous `size: 58mm auto` is not
 * valid CSS (`size` takes one or two lengths OR `auto`, never a mix), so
 * browsers dropped the whole declaration and the driver's paper size governed
 * anyway. A fixed two-value size would be worse on a continuous roll: a short
 * ticket would feed a full page of blank paper, a long receipt would be split.
 * So the printer driver's paper size (58 or 80 mm roll, variable length) sets
 * the page, `margin: 0` stops the browser adding its own margins (Chrome also
 * then has no room for its header/footer), and the content box is centred
 * with `margin: 0 auto`, which works whether the driver's page is the full roll
 * width or only the printable width. Not verified on a physical printer.
 */

/** Width (mm) printed content is kept within, centred, for a roll width; anything but 58 is treated as 80. */
export function printableWidthMm(paperWidthMm: number | null | undefined): 48 | 72 {
  return paperWidthMm === 58 ? 48 : 72;
}

/** The one page rule for every till print (see above). */
export const PRINT_PAGE_RULE = "@page { margin: 0; }";

/** Long product names, options, toppings and notes wrap instead of running off the paper. */
export const PRINT_WRAP_RULES = "overflow-wrap: anywhere; word-break: break-word;";

/**
 * Print flow (fix for "the slip is cut off halfway", 2026-12-16).
 *
 * Root cause: the receipt used to print as `position: fixed; top: 0` while the
 * rest of the page was only `visibility: hidden`. Chromium (Chrome/Edge, the
 * till browsers) paints a fixed element once per page and never splits it
 * across pages, so everything below the first page was clipped; and because
 * the hidden POS shell (a viewport-tall `h-[var(--app-height)]` layout, inside
 * which Pos.tsx/OrderDetail.tsx also wrap the receipt in a `fixed top-0
 * left-0` div) still set the document height, the browser produced exactly one
 * page. A roll printer driver still reports a finite page (e.g. 58x297 mm),
 * so any receipt longer than that page printed halfway and stopped.
 * Reproduced in headless Chromium: 61-line receipt -> 1 page, totals missing
 * (client kit screenshots print_before_receipt_*.png).
 *
 * Fix: the receipt prints in normal flow. Every ancestor of the receipt is
 * flattened (static, no transform, no overflow clip, no height cap) and every
 * element that is not the receipt or one of its ancestors is display:none, so
 * the page is exactly as long as the receipt and Chromium paginates it across
 * as many pages as it needs; on a continuous roll the driver joins them.
 * Works wherever the receipt is mounted (till wrapper, order screen, print
 * station portal, a dialog) without each caller changing. Needs CSS :has()
 * (Chrome/Edge 105+, Safari 15.4+, Firefox 121+).
 */
export function printFlowRules(root: string): string {
  return [
    "html, body { height: auto !important; min-height: 0 !important; overflow: visible !important; background: #fff !important; }",
    `body *:has(${root}) { display: block !important; position: static !important; transform: none !important; overflow: visible !important; height: auto !important; min-height: 0 !important; max-height: none !important; margin: 0 !important; padding: 0 !important; border: 0 !important; box-shadow: none !important; }`,
    `body > :not(:has(${root})):not(${root}), body *:has(${root}) > :not(:has(${root})):not(${root}) { display: none !important; }`,
    `${root} { position: static !important; break-inside: auto; }`,
  ].join("\n          ");
}

/** Flow rules for the customer receipt. */
export const RECEIPT_FLOW_RULES = printFlowRules(".customer-receipt");

/**
 * Flow rules for kitchen tickets (same fix, same rules: the tickets print in
 * normal flow, so a long ticket is paginated, never clipped at the first page).
 * The tickets' own `break-after: page` still gives each ticket its own page.
 */
export const KITCHEN_FLOW_RULES = printFlowRules("#kitchen-ticket-print-root");
