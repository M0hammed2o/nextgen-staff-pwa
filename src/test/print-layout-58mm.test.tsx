import { describe, it, expect, afterEach } from "vitest";
import { render, cleanup } from "@testing-library/react";
import CustomerReceipt from "@/components/CustomerReceipt";
import { PRINT_PAGE_RULE, RECEIPT_FLOW_RULES, printableWidthMm } from "@/lib/print-layout";
import type { ReceiptDocument } from "@/types/receipt";

/**
 * Receipt print geometry and flow (fix for receipts cut off halfway). jsdom does
 * no layout, so these pin the print CSS itself. Ported subset: the kitchen-ticket
 * and offline-slip cases of the source branch are not here because those
 * components are not on this line. No physical printer was used.
 */
afterEach(() => cleanup());

const LONG = "Supercalifragilisticexpialidocious-Double-Chocolate-Fudge-Brownie-Sundae-With-Extra-Everything";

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
