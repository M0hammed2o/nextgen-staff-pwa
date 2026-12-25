/**
 * Turns the till's existing print models into ESC/POS ticket lines:
 *  - KitchenTicket (lib/kitchenTickets.ts) — already carries the tenant's
 *    ticket rules (e.g. Ai-CHA: consolidated cone ticket, one drink ticket per
 *    physical drink), so the escpos path prints exactly the slips the browser
 *    path prints, one ESC/POS document (and one cut, if any) per slip.
 *  - ReceiptDocument (types/receipt.ts) — for the printer test page and as a
 *    fallback only. Live customer receipts over ESC/POS should come from the
 *    backend renderer (GET .../receipts/orders/{id}/esc-pos endpoint), which owns the
 *    receipt layout; see TODO in WORKLOG 2026-12-16 about converging the two.
 * Plus the sample documents used by the printer test screen.
 */
import type { KitchenTicket } from "@/lib/kitchenTickets";
import type { ReceiptDocument } from "@/types/receipt";
import type { TicketLine } from "./esc-pos";
import type { CustomItemLineInput } from "./pos-hooks";
import { formatPrintDateTime } from "./time";

/**
 * Currency symbol and amount are ONE right-aligned token with no inner space
 * ("R39.00", "-R5.00"), so pairing/wrapping can never split them.
 */
export function moneyToken(display: string): string {
  return display.trim().replace(/^(-?)R\s+(?=\d)/, "$1R");
}

/** "+ Boba" once: the backend already prefixes add-on labels with "+ ". */
function addOnText(label: string): string {
  return `+ ${label.replace(/^\s*\+\s*/, "")}`;
}

/** Right-hand receipt columns: Qty (3 wide), then Amount (9 wide, right-aligned). */
export function receiptCols(qty: string, amount: string): string {
  return qty.padStart(3) + amount.padStart(9);
}

const MODE_LABEL: Record<string, string> = { DINE_IN: "Dine in", PICKUP: "Takeaway", DELIVERY: "Delivery" };

export function kitchenTicketToLines(t: KitchenTicket, opts: { businessName?: string; reprintNumber?: number } = {}): TicketLine[] {
  const out: TicketLine[] = [];
  if (opts.reprintNumber && opts.reprintNumber > 0) out.push({ kind: "text", text: `*** REPRINT #${opts.reprintNumber} ***`, align: "center", bold: true });
  if (opts.businessName) out.push({ kind: "text", text: opts.businessName, align: "center" });
  if (t.locationName) out.push({ kind: "text", text: t.locationName, align: "center", bold: true });
  out.push({ kind: "text", text: `KITCHEN${t.count > 1 ? ` ${t.index} of ${t.count}` : ""}`, align: "center", bold: true });
  out.push({ kind: "text", text: `#${t.orderNumber ?? "-"}`, align: "center", bold: true, big: true });
  if (t.fallbackNote) out.push({ kind: "text", text: t.fallbackNote, align: "center", bold: true });
  out.push({ kind: "text", text: formatPrintDateTime(t.createdAt) ?? t.createdAt, align: "center" });
  if (t.paid) out.push({ kind: "text", text: "*** PAID ***", align: "center", bold: true });
  const mode = MODE_LABEL[t.orderMode ?? ""] ?? t.orderMode ?? "";
  if (mode || t.tableNumber) out.push({ kind: "text", text: `${mode}${t.tableNumber ? ` - Table ${t.tableNumber}` : ""}` });
  if (t.customerName) out.push({ kind: "text", text: `Name: ${t.customerName}` });
  if (t.phoneNumber) out.push({ kind: "text", text: `Phone: ${t.phoneNumber}` });
  if (t.deliveryAddress) out.push({ kind: "text", text: `Address: ${t.deliveryAddress}` });
  out.push({ kind: "rule", char: "=" });
  if (t.lines.length === 0) out.push({ kind: "text", text: "No items" });
  // One block per item: the item in bold capitals, its options and add-ons
  // indented under it with "+", a thin rule between items.
  t.lines.forEach((line, i) => {
    if (i > 0) out.push({ kind: "rule" });
    // A weighed line's name already carries its weight ("<name> - 0.25 kg").
    out.push({ kind: "text", text: `${line.name.toUpperCase()}${line.isCustom ? " (CUSTOM ITEM)" : ""}`, bold: true });
    out.push({ kind: "text", text: `Qty: ${line.quantity}`, indent: 4, bold: true });
    if (line.isCustom && line.description) out.push({ kind: "text", text: line.description, indent: 4 });
    for (const m of line.modifiers) out.push({ kind: "text", text: `+ ${m.label}: ${m.value}`, indent: 4 });
    for (const a of line.addOns) out.push({ kind: "text", text: `+ ${a.quantity > 1 ? `${a.quantity} x ` : ""}${a.name}`, indent: 4 });
    for (const r of line.removed) out.push({ kind: "text", text: `NO ${r}`, indent: 4, bold: true });
    if (line.note) out.push({ kind: "text", text: `${line.isCustom ? "PREP" : "Note"}: ${line.note}`, indent: 4, bold: true });
  });
  out.push({ kind: "rule", char: "=" });
  if (t.orderNote) {
    out.push({ kind: "text", text: `ORDER NOTE: ${t.orderNote}`, bold: true });
    out.push({ kind: "rule", char: "=" });
  }
  // Kitchen and prep slips never carry prices or totals: the kitchen makes the
  // order, the customer receipt is where money appears.
  return out;
}

export function receiptToLines(d: ReceiptDocument): TicketLine[] {
  const out: TicketLine[] = [];
  const h = d.header;
  out.push({ kind: "text", text: h.trading_name, align: "center", bold: true });
  for (const s of [h.branch_name, h.address, h.phone, h.vat_number ? `VAT No: ${h.vat_number}` : null, ...h.extra_lines]) if (s) out.push({ kind: "text", text: s, align: "center" });
  if (d.footer.show_vat_invoice_label) out.push({ kind: "text", text: "TAX INVOICE", align: "center", bold: true });
  if (d.banner) out.push({ kind: "text", text: `*** ${d.banner} ***`, align: "center", bold: true });
  out.push({ kind: "rule", char: "=" });
  out.push({ kind: "text", text: `Order #${d.meta.order_number}` });
  // The instant is rendered in Africa/Johannesburg here; the backend's own local string is only the fallback.
  const issued = formatPrintDateTime(d.meta.issued_at) ?? d.meta.issued_at_local;
  if (issued) out.push({ kind: "text", text: issued });
  if (d.meta.cashier_name) out.push({ kind: "text", text: `Cashier: ${d.meta.cashier_name}` });
  if (d.meta.customers_today) out.push({ kind: "text", text: `Customers today: ${d.meta.customers_today}` });
  out.push({ kind: "rule", char: "=" });
  // Item | Qty | Amount columns. The amount is the item's full amount (the
  // backend line total already includes every add-on and option); add-ons show
  // their quantity in the Qty column and never a price of their own; options
  // (e.g. "Less ice") show neither. One block per item, "-" between items.
  out.push({ kind: "pair", left: "Item", right: receiptCols("Qty", "Amount") });
  out.push({ kind: "rule" });
  d.lines.forEach((l, i) => {
    if (i > 0) out.push({ kind: "rule" });
    out.push({ kind: "pair", left: l.name, right: receiptCols(String(l.quantity), moneyToken(l.amount_display)) });
    for (const m of l.modifiers) {
      const addOn = /^\s*\+/.test(m.label);
      const qty = addOn ? (/\sx(\d+)\s*$/.exec(m.label)?.[1] ?? "1") : "";
      const label = addOnText(m.label.replace(/\sx\d+\s*$/, ""));
      out.push(addOn ? { kind: "pair", left: label, right: receiptCols(qty, ""), indent: 4 } : { kind: "text", text: label, indent: 4 });
    }
    if (l.note) out.push({ kind: "text", text: `Note: ${l.note}`, indent: 4 });
  });
  out.push({ kind: "rule", char: "=" });
  out.push({ kind: "pair", left: "Subtotal", right: moneyToken(d.totals.subtotal_display) });
  if (d.totals.discount_display) out.push({ kind: "pair", left: "Discount", right: moneyToken(d.totals.discount_display) });
  if (d.totals.vat_display) out.push({ kind: "pair", left: "VAT", right: moneyToken(d.totals.vat_display) });
  out.push({ kind: "pair", left: "TOTAL", right: moneyToken(d.totals.total_display), bold: true });
  if (d.payment.method) out.push({ kind: "pair", left: `Paid (${d.payment.method})`, right: moneyToken(d.totals.total_display) });
  if (d.payment.cash_tendered_display) out.push({ kind: "pair", left: "Tendered", right: moneyToken(d.payment.cash_tendered_display) });
  if (d.payment.change_due_display) out.push({ kind: "pair", left: "Change", right: moneyToken(d.payment.change_due_display) });
  out.push({ kind: "rule", char: "=" });
  if (d.footer.message) {
    out.push({ kind: "blank" });
    out.push({ kind: "text", text: d.footer.message, align: "center" });
  }
  return out;
}

/** A custom (open-price) item as a receipt line; the core's custom item lines map onto this. */
export function customItemToReceiptLine(c: CustomItemLineInput): ReceiptDocument["lines"][number] {
  const unit = c.unitPriceCents ?? 0;
  const r = (cents: number) => `R${(cents / 100).toFixed(2)}`;
  return {
    quantity: c.quantity,
    name: c.isCustom ? `${c.name} (custom item)` : c.name,
    unit_amount_cents: unit,
    unit_amount_display: r(unit),
    amount_cents: unit * c.quantity,
    amount_display: r(unit * c.quantity),
    modifiers: [],
    note: c.note ?? null,
  };
}

// ── Samples for the printer test screen and render tests ─────────────────────

export function sampleReceipt(paperWidthMm: 58 | 80, lineCount = 30): ReceiptDocument {
  const lines: ReceiptDocument["lines"] = [];
  for (let i = 1; i <= lineCount; i++) {
    lines.push({
      quantity: (i % 3) + 1,
      name: i % 5 === 0 ? `Extra-long product name number ${i} with toppings, sauces and a very long description that must wrap` : `Sample item ${i}`,
      unit_amount_cents: 2500 + i * 10,
      unit_amount_display: `R${((2500 + i * 10) / 100).toFixed(2)}`,
      amount_cents: (2500 + i * 10) * ((i % 3) + 1),
      amount_display: `R${(((2500 + i * 10) * ((i % 3) + 1)) / 100).toFixed(2)}`,
      modifiers: i % 4 === 0 ? [{ label: "Size: Large", amount_cents: 500, amount_display: "R5.00" }] : [],
      note: i % 7 === 0 ? "No ice, please - customer allergy note that is quite long" : null,
    });
  }
  lines.push(customItemToReceiptLine({ name: "Open-price special", quantity: 1, unitPriceCents: 4200, note: "Custom item entered at the till", isCustom: true }));
  const total = lines.reduce((s, l) => s + l.amount_cents, 0);
  const rd = (c: number) => `R${(c / 100).toFixed(2)}`;
  return {
    document_type: "CUSTOMER_RECEIPT",
    paper_width_mm: paperWidthMm,
    columns: paperWidthMm === 58 ? 32 : 48,
    currency: "ZAR",
    copies: 1,
    header: { trading_name: "PRINTER TEST - NOT A SALE", franchise_name: null, branch_name: "Test location", address: "1 Test Street", phone: null, vat_number: null, registration_number: null, logo_url: null, extra_lines: [] },
    meta: { order_number: "TEST-0001", issued_at: null, issued_at_local: "2026-12-16 12:00", cashier_name: "Test", order_type: "TAKEAWAY", table_number: null, customer_name: null, till_session_reference: null, reprint_count: 0, last_reprinted_at: null },
    lines,
    totals: { subtotal_cents: total, subtotal_display: rd(total), discount_cents: 0, discount_display: null, discount_reason: null, loyalty_discount_cents: 0, loyalty_discount_display: null, loyalty_reward_name: null, loyalty_points_redeemed: 0, delivery_fee_cents: 0, delivery_fee_display: null, vat_cents: 0, vat_display: null, vat_rate_basis_points: null, vat_inclusive: null, total_cents: total, total_display: rd(total) },
    payment: { method: "Cash", status: "PAID", cash_tendered_cents: null, cash_tendered_display: null, change_due_cents: null, change_due_display: null, reference: null, refund_amount_cents: null, refund_amount_display: null },
    footer: { message: `END OF TEST RECEIPT - ${lineCount + 1} lines`, qr_data: null, show_vat_invoice_label: false },
    banner: null,
  };
}

function baseTicket(index: number, count: number): KitchenTicket {
  return { orderId: "test-order", orderNumber: "TEST-0001", createdAt: "2026-12-16T10:00:00Z", mode: "CONSOLIDATED", fallbackNote: null, index, count, lines: [], orderNote: null, orderMode: "PICKUP", tableNumber: null, locationName: "Test location", customerName: "Test", phoneNumber: null, deliveryAddress: null, paid: true, totalCents: null } as KitchenTicket;
}

export function sampleLongKitchenTicket(lineCount = 25): KitchenTicket {
  const t = baseTicket(1, 1);
  for (let i = 1; i <= lineCount; i++) {
    t.lines.push({ name: `Ice cream cone ${i}`, quantity: 1, weightGrams: null, modifiers: [{ label: "Flavour", value: i % 2 ? "Vanilla, Chocolate" : "Strawberry" }, { label: "Topping", value: "Sprinkles" }], addOns: i % 3 === 0 ? [{ name: "Extra scoop", quantity: 1 }] : [], removed: i % 4 === 0 ? ["nuts"] : [], note: i % 6 === 0 ? "Allergy: nuts - keep separate" : null });
  }
  t.lines.push({ name: "Open-price special", quantity: 2, weightGrams: null, modifiers: [], addOns: [], removed: [], note: "warm, cut in half, no packaging", isCustom: true, description: "Custom item entered at the till" });
  t.orderNote = `END OF LONG KITCHEN TICKET - ${lineCount} lines`;
  return t;
}

export function sampleDrinkTickets(count = 3): KitchenTicket[] {
  return Array.from({ length: count }, (_, i) => {
    const t = baseTicket(i + 1, count);
    t.lines.push({ name: ["Bubble tea", "Iced latte", "Fresh juice"][i % 3], quantity: 1, weightGrams: null, modifiers: [{ label: "Cup size", value: "Large" }, { label: "Sugar level", value: "50%" }], addOns: [], removed: [], note: null });
    return t;
  });
}
