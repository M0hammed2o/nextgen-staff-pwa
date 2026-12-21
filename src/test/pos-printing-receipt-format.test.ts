import { describe, expect, it } from "vitest";
import { BUILTIN_PROFILES, type PrinterProfile } from "@/lib/pos-printing/profiles";
import { CUTTER_TAIL_FEED_LINES, encodeTicket, renderTicketText, toHex } from "@/lib/pos-printing/esc-pos";
import { kitchenTicketToLines, moneyToken, receiptToLines, sampleReceipt } from "@/lib/pos-printing/documents";
import { formatPrintDateTime } from "@/lib/pos-printing/time";
import { buildKitchenTickets } from "@/lib/kitchenTickets";
import type { Order } from "@/types";

const p = (id: string) => BUILTIN_PROFILES.find((x) => x.id === id)! as PrinterProfile;

describe("receipt layout at 48 (80 mm) and 32 (58 mm) columns", () => {
  it("currency symbol and amount are one token, right-aligned, on every priced line", () => {
    expect(moneyToken("R35.00")).toBe("R 35.00");
    expect(moneyToken("-R5.00")).toBe("-R 5.00");
    expect(moneyToken("R0.00")).toBe("R 0.00");
    for (const [mm, cpl] of [[80, 48], [58, 32]] as const) {
      const rows = renderTicketText(receiptToLines(sampleReceipt(mm, 6)), cpl);
      for (const r of rows) {
        expect(r.length).toBeLessThanOrEqual(cpl);
        // a lone "R" is never separated from its digits
        expect(r).not.toMatch(/R\s{2,}\d/);
        expect(r).not.toMatch(/\bR$/);
      }
      expect(rows.some((r) => r.length === cpl && /R \d+\.\d\d$/.test(r))).toBe(true);
    }
  });

  it("separators are exactly the line width", () => {
    for (const [id, cpl] of [["escpos-80", 48], ["escpos-58", 32]] as const) {
      const text = String.fromCharCode(...encodeTicket([{ kind: "rule" }], p(id)));
      expect(text).toContain("-".repeat(cpl) + "\n");
      expect(text).not.toContain("-".repeat(cpl + 1));
    }
  });

  it("the printer is told its font, margin and printing-area width, so the column count holds", () => {
    expect(toHex(encodeTicket([], p("escpos-80"))).startsWith("1B 40 1B 4D 00 1B 32 1D 4C 00 00 1D 57 40 02")).toBe(true); // 576 dots
    expect(toHex(encodeTicket([], p("escpos-58"))).startsWith("1B 40 1B 4D 00 1B 32 1D 4C 00 00 1D 57 80 01")).toBe(true); // 384 dots
  });

  it("minimal feed before the cut: one token line, never the old stacked 4 lines, whatever the profile says", () => {
    const tail = (feedLinesAfter: number) => toHex(encodeTicket([], { ...p("escpos-80"), feedLinesAfter })).split(" ").slice(-7).join(" ");
    expect(CUTTER_TAIL_FEED_LINES).toBe(1);
    expect(tail(4)).toBe("1B 64 01 1D 56 42 00"); // ESC d 1, then GS V 66 0 (which itself feeds to the blade)
    expect(tail(10)).toBe("1B 64 01 1D 56 42 00");
    expect(toHex(encodeTicket([], { ...p("escpos-80"), feedLinesAfter: 0 })).endsWith("1D 56 42 00")).toBe(true);
    // a profile without a cutter keeps its tear-bar feed
    expect(toHex(encodeTicket([], { ...p("escpos-58"), feedLinesAfter: 4 })).endsWith("1B 64 04")).toBe(true);
  });
});

describe("printed timestamps are Africa/Johannesburg, not the device zone", () => {
  it("formats the instant in SAST (UTC+2)", () => {
    expect(formatPrintDateTime("2026-12-21T22:30:00Z")).toBe("2026-12-22 00:30");
    expect(formatPrintDateTime("2026-06-30T10:05:00+00:00")).toBe("2026-06-30 12:05");
    expect(formatPrintDateTime(null)).toBeNull();
    expect(formatPrintDateTime("not a date")).toBeNull();
  });
  it("the receipt prefers the instant over the backend's local string", () => {
    const d = sampleReceipt(80, 1);
    d.meta.issued_at = "2026-12-21T22:30:00+00:00";
    d.meta.issued_at_local = "2026-12-21 22:30";
    const rows = renderTicketText(receiptToLines(d), 48);
    expect(rows).toContain("2026-12-22 00:30");
    expect(rows).not.toContain("2026-12-21 22:30");
  });
});

describe("kitchen slips carry no prices", () => {
  const order = {
    id: "o1", order_number: "BO-000010", created_at: "2026-12-21T22:30:00Z", order_mode: "PICKUP", table_number: null, customer_name: null,
    phone_number: "0820000000", delivery_address: null, special_instructions: null, payment_status: "PAID", total_cents: 13500,
    items: [{ id: "l1", menu_item_id: "i1", name_snapshot: "Cone", quantity: 1, selected_options_snapshot: [], add_ons_snapshot: [], removed_ingredients_snapshot: [], special_instructions: null }],
  } as unknown as Order;
  it("a lone consolidated slip (which used to print TOTAL R135.00) has no total or amount", () => {
    const tickets = buildKitchenTickets(order, "CONSOLIDATED");
    expect(tickets).toHaveLength(1);
    const rows = renderTicketText(kitchenTicketToLines(tickets[0]), 48).join("\n");
    expect(rows).not.toMatch(/TOTAL|R ?\d/i);
    expect(rows).toContain("1x Cone");
    expect(rows).toContain("2026-12-22 00:30");
  });
});
