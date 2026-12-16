import { describe, it, expect, afterEach } from "vitest";
import { render, cleanup } from "@testing-library/react";
import CustomerReceipt from "@/components/CustomerReceipt";
import { KitchenTicketsDocument, KITCHEN_PRINT_ROOT_ID } from "@/components/KitchenTickets";
import { buildKitchenTickets } from "@/lib/kitchenTickets";
import { KITCHEN_FLOW_RULES, PRINT_PAGE_RULE, RECEIPT_FLOW_RULES, printableWidthMm } from "@/lib/print-layout";
import type { Order } from "@/types";
import type { ReceiptDocument } from "@/types/receipt";

/**
 * Receipt print geometry and flow (fix for receipts cut off halfway). jsdom does
 * no layout, so these pin the print CSS itself. Ported from release/souk-2026
 * including its kitchen-ticket cases; only the offline provisional slip cases are
 * not here, because that component is not on this line. No physical printer was used.
 */
afterEach(() => cleanup());

const LONG = "Supercalifragilisticexpialidocious-Double-Chocolate-Fudge-Brownie-Sundae-With-Extra-Everything";

const ORDER = {
  id: "order-w", order_number: "BO-000900", status: "NEW", payment_status: "PAID", order_mode: "PICKUP",
  table_number: null, customer_name: null, phone_number: null, delivery_address: null, special_instructions: null,
  total_cents: 9900, created_at: "2026-12-23T10:15:00Z",
  items: [{
    id: "l1", name_snapshot: LONG, unit_price_cents: 9900, quantity: 1, line_total_cents: 9900, options_snapshot: null,
    add_ons_snapshot: [{ name: "Extra-large-rainbow-sprinkles-and-caramel-drizzle-topping", price_cents: 0, quantity: 2 }],
    selected_options_snapshot: [{ group_name: "Flavour", option_name: "Madagascar-bourbon-vanilla-with-sea-salt-caramel-swirl", price_delta_cents: 0 }],
    removed_ingredients_snapshot: null, special_instructions: "please-put-the-cone-in-a-cup-because-it-is-for-a-small-child",
  }],
} as unknown as Order;

function styleText(root: Element | null): string {
  return Array.from(root?.querySelectorAll("style") ?? []).map((s) => s.textContent ?? "").join("\n");
}
function printBlock(css: string): string {
  const start = css.indexOf("@media print");
  expect(start).toBeGreaterThanOrEqual(0);
  return css.slice(start);
}

function receipt(paper: number): ReceiptDocument {
  return {
    document_type: "CUSTOMER_RECEIPT", paper_width_mm: paper, columns: paper === 58 ? 32 : 48, currency: "ZAR", copies: 1,
    header: { trading_name: "Cone & Tea", franchise_name: null, branch_name: null, address: null, phone: null, vat_number: null,
      registration_number: null, logo_url: null, extra_lines: [] },
    meta: { order_number: "BO-000900", issued_at: "2026-12-23T10:00:00+00:00", issued_at_local: "2026-12-23 12:00",
      cashier_name: "Till 1", order_type: "Takeaway", table_number: null, customer_name: null, till_session_reference: null,
      reprint_count: 0, last_reprinted_at: null },
    lines: [{ quantity: 1, name: LONG, unit_amount_cents: 9900, unit_amount_display: "R99.00", amount_cents: 9900,
      amount_display: "R99.00", modifiers: [], note: null }],
    totals: { subtotal_cents: 9900, subtotal_display: "R99.00", discount_cents: 0, discount_display: null, discount_reason: null,
      loyalty_discount_cents: 0, loyalty_discount_display: null, loyalty_reward_name: null, loyalty_points_redeemed: 0,
      delivery_fee_cents: 0, delivery_fee_display: null, vat_cents: 0, vat_display: null, vat_rate_basis_points: 0,
      vat_inclusive: true, total_cents: 9900, total_display: "R99.00" },
    payment: { method: "CASH", status: "PAID", cash_tendered_cents: 10000, cash_tendered_display: "R100.00", change_due_cents: 100,
      change_due_display: "R1.00", reference: null, refund_amount_cents: null, refund_amount_display: null },
    footer: { message: null, qr_data: null, show_vat_invoice_label: false },
    banner: null,
  } as unknown as ReceiptDocument;
}

describe("print geometry helper", () => {
  it("58 mm roll -> 48 mm printable; anything else -> 72 mm; the page rule is margin only", () => {
    expect(printableWidthMm(58)).toBe(48);
    expect(printableWidthMm(80)).toBe(72);
    expect(printableWidthMm(undefined)).toBe(72);
    expect(PRINT_PAGE_RULE).toBe("@page { margin: 0; }");
  });
});

describe("kitchen tickets", () => {
  it("58 mm: each slip is a 48 mm box, centred, wrapping long text; still one page per slip", () => {
    render(<KitchenTicketsDocument tickets={buildKitchenTickets(ORDER, "PER_UNIT")} paperWidthMm={58} />);
    const root = document.getElementById(KITCHEN_PRINT_ROOT_ID);
    expect(root).toHaveAttribute("data-paper-width-mm", "58");
    expect(root).toHaveAttribute("data-printable-width-mm", "48");
    const css = styleText(root);
    expect(css).toMatch(/\.kitchen-ticket \{\s*width: 48mm; max-width: 100%; margin: 0 auto; box-sizing: border-box; padding: 3mm 1mm;/);
    expect(css).toContain("overflow-wrap: anywhere; word-break: break-word;");
    const print = printBlock(css);
    expect(print).toContain("@page { margin: 0; }");
    expect(print).toContain(".kitchen-ticket { break-after: page; page-break-after: always; }");
    // the long texts are all printed (wrapped, not dropped)
    const slip = root!.textContent ?? "";
    for (const t of [LONG, "Madagascar-bourbon-vanilla", "Extra-large-rainbow", "PLEASE-PUT-THE-CONE"]) expect(slip).toContain(t);
  });

  it("80 mm: a 72 mm box (the old 74 mm of content exceeded a typical 72 mm printable width)", () => {
    render(<KitchenTicketsDocument tickets={buildKitchenTickets(ORDER, "CONSOLIDATED")} paperWidthMm={80} />);
    const root = document.getElementById(KITCHEN_PRINT_ROOT_ID);
    expect(root).toHaveAttribute("data-printable-width-mm", "72");
    expect(styleText(root)).toMatch(/\.kitchen-ticket \{\s*width: 72mm; max-width: 100%; margin: 0 auto;/);
  });

  it.each([58, 80])("%i mm: no invalid `size: <length> auto` page rule remains", (w) => {
    render(<KitchenTicketsDocument tickets={buildKitchenTickets(ORDER, "CONSOLIDATED")} paperWidthMm={w} />);
    const css = styleText(document.getElementById(KITCHEN_PRINT_ROOT_ID));
    expect(css).not.toMatch(/size:\s*\d+mm\s+auto/);
    expect(css).not.toMatch(/@page[^}]*size/);
  });

  it.each([58, 80])("%i mm: prints in normal flow with the same flow rules as the receipt (never position: fixed), so a long ticket is not cut off", (w) => {
    render(<KitchenTicketsDocument tickets={buildKitchenTickets(ORDER, "CONSOLIDATED")} paperWidthMm={w} />);
    const print = printBlock(styleText(document.getElementById(KITCHEN_PRINT_ROOT_ID)));
    expect(print).toContain(KITCHEN_FLOW_RULES);
    expect(KITCHEN_FLOW_RULES).toBe(RECEIPT_FLOW_RULES.split(".customer-receipt").join("#kitchen-ticket-print-root"));
    expect(print).not.toContain("position: fixed");
    expect(print).not.toContain("visibility: hidden");
  });
});

describe("customer receipt print layout", () => {
  it("58 mm: 48 mm centred box, printed in normal flow (not position: fixed)", () => {
    const { container } = render(<CustomerReceipt document={receipt(58)} />);
    const print = printBlock(styleText(container.querySelector(".customer-receipt")));
    expect(print).toContain("@page { margin: 0; }");
    expect(print).toContain("margin: 0 auto; width: 48mm; max-width: 100%; padding: 4mm 1mm;");
    expect(print).toContain(RECEIPT_FLOW_RULES);
    expect(print).not.toContain("position: fixed");
    expect(container.textContent).toContain(LONG);
  });

  it("80 mm: 72 mm box, never wider than the head", () => {
    const { container } = render(<CustomerReceipt document={receipt(80)} />);
    const print = printBlock(styleText(container.querySelector(".customer-receipt")));
    expect(print).toContain("margin: 0 auto; width: 72mm; max-width: 100%; padding: 4mm 1mm;");
    expect(print).not.toContain("width: 80mm");
  });

  it.each([58, 80])("%i mm: no invalid `size: <length> auto` page rule", (w) => {
    const { container } = render(<CustomerReceipt document={receipt(w)} />);
    expect(styleText(container.querySelector(".customer-receipt"))).not.toMatch(/@page[^}]*size/);
  });
});

describe("no cutter commands from the browser path", () => {
  it("printed browser documents carry no ESC/POS control bytes (ESC, GS): that path only feeds paper", () => {
    const { container: k } = render(<KitchenTicketsDocument tickets={buildKitchenTickets(ORDER, "PER_UNIT")} paperWidthMm={58} />);
    const { container: r } = render(<CustomerReceipt document={receipt(58)} />);
    for (const html of [k.innerHTML, r.innerHTML, document.body.innerHTML]) expect(html).not.toMatch(/[\x1b\x1d]/);
  });
});
