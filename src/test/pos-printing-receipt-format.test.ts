import { describe, expect, it } from "vitest";
import { BUILTIN_PROFILES, type PrinterProfile } from "@/lib/pos-printing/profiles";
import { CUTTER_TAIL_FEED_LINES, encodeTicket, renderTicketText, toHex } from "@/lib/pos-printing/esc-pos";
import { kitchenTicketToLines, moneyToken, receiptToLines, sampleLongKitchenTicket, sampleReceipt } from "@/lib/pos-printing/documents";
import { formatPrintDateTime } from "@/lib/pos-printing/time";
import { buildKitchenTickets } from "@/lib/kitchenTickets";
import type { Order } from "@/types";

const p = (id: string) => BUILTIN_PROFILES.find((x) => x.id === id)! as PrinterProfile;

describe("receipt layout at 42 (80 mm) and 32 (58 mm) columns", () => {
  it("currency symbol and amount are one token, right-aligned, on every priced line", () => {
    expect(moneyToken("R35.00")).toBe("R35.00");
    expect(moneyToken("R 39.00")).toBe("R39.00");
    expect(moneyToken("-R5.00")).toBe("-R5.00");
    expect(moneyToken("R0.00")).toBe("R0.00");
    for (const [mm, cpl] of [[80, 42], [58, 32]] as const) {
      const rows = renderTicketText(receiptToLines(sampleReceipt(mm, 6)), cpl);
      for (const r of rows) {
        expect(r.length).toBeLessThanOrEqual(cpl);
        // a lone "R" is never separated from its digits
        expect(r).not.toMatch(/R\s{2,}\d/);
        expect(r).not.toMatch(/\bR$/);
      }
      expect(rows.some((r) => r.length === cpl && /R\d+\.\d\d$/.test(r))).toBe(true);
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
    expect(rows).toContain("CONE");
    expect(rows).toContain("Qty: 1");
    expect(rows).toContain("2026-12-22 00:30");
  });
});


import { receiptProfile, BUILTIN_PROFILES as _BP, RECEIPT_COLUMNS_80MM } from "@/lib/pos-printing/profiles";
import { encodeTicket as _enc } from "@/lib/pos-printing/esc-pos";
describe("80 mm customer receipt fits the BTP-U60 (42 columns, receipt only)", () => {
  const p80 = _BP.find((p) => p.protocol === "escpos" && p.paperWidthMm === 80)!;
  const doc = () => {
    const d = sampleReceipt(80, 3);
    d.lines = [
      { quantity: 1, name: "Brown Sugar Boba Milk Tea Large With Extra Pearls", amount_display: "R39.00", modifiers: [{ label: "Size: Large", amount_cents: 500, amount_display: "R5.00" }] },
      { quantity: 2, name: "Mango Sago", amount_display: "R110.00", modifiers: [] },
    ] as any;
    d.totals = { ...d.totals, subtotal_display: "R154.00", discount_display: "-R10.00", total_display: "R144.00" } as any;
    d.payment = { ...d.payment, method: "CASH", cash_tendered_display: "R200.00", change_due_display: "R56.00" } as any;
    return d;
  };
  it("uses 42 columns / 512 dots at 80 mm and leaves 58 mm and kitchen profiles alone", () => {
    expect(RECEIPT_COLUMNS_80MM).toBe(42);
    expect(receiptProfile(p80).charsPerLine).toBe(42);
    expect(receiptProfile(p80).dotsPerLine).toBe(512);
    expect(p80.charsPerLine).toBe(48);
    const p58 = _BP.find((p) => p.protocol === "escpos" && p.paperWidthMm === 58)!;
    expect(receiptProfile(p58)).toEqual(p58);
  });
  it("no line exceeds 42, dividers are exactly 42, prices stay whole at the right edge", () => {
    const rows = renderTicketText(receiptToLines(doc()), 42);
    for (const r of rows) expect(r.length).toBeLessThanOrEqual(42);
    expect(rows.filter((r) => /^-+$/.test(r)).every((r) => r.length === 42)).toBe(true);
    for (const amt of ["R39.00", "R110.00", "R154.00", "-R10.00", "R144.00", "R200.00", "R56.00"]) {
      const row = rows.find((r) => r.endsWith(amt));
      expect(row, amt).toBeDefined();
      expect(row!.length).toBe(42);
    }
    // add-on/option prices are folded into the item amount, never printed on their own
    expect(rows.some((r) => r.endsWith("R5.00"))).toBe(false);
    expect(rows.some((r) => /R\s+\d/.test(r))).toBe(false);
    expect(rows.some((r) => /^\s*R$/.test(r.trim()) || r.trim() === "R")).toBe(false);
  });
  it("subtotal, total, paid, tendered and change are right-aligned to the same column", () => {
    const rows = renderTicketText(receiptToLines(doc()), 42);
    for (const label of ["Subtotal", "TOTAL", "Paid (CASH)", "Tendered", "Change"]) {
      const row = rows.find((r) => r.startsWith(label));
      expect(row, label).toBeDefined();
      expect(row!.length).toBe(42);
    }
  });
  it("the encoded receipt sets a 512-dot print area (GS W 0x00 0x02)", () => {
    const bytes = Array.from(_enc(receiptToLines(doc()), receiptProfile(p80)));
    const i = bytes.findIndex((b, k) => b === 0x1d && bytes[k + 1] === 0x57);
    expect(bytes.slice(i, i + 4)).toEqual([0x1d, 0x57, 0x00, 0x02]);
  });
});

describe("slips are laid out in blocks, one per item, add-ons under their item", () => {
  const doc = sampleReceipt(80, 3);
  doc.lines = [
    { quantity: 1, name: "Ai-Milk Tea Pearl (L 700 ml)", unit_amount_cents: 4800, unit_amount_display: "R48.00", amount_cents: 4800, amount_display: "R48.00", modifiers: [{ label: "+ Extra pearls", amount_cents: 600, amount_display: "R6.00" }, { label: "Less ice", amount_cents: 0, amount_display: null }], note: null },
    { quantity: 2, name: "Ai-KA Americano (M 500 ml)", unit_amount_cents: 3600, unit_amount_display: "R36.00", amount_cents: 7200, amount_display: "R72.00", modifiers: [], note: null },
  ] as typeof doc.lines;
  const text = renderTicketText(receiptToLines(doc), 42);

  it("receipt: Item | Qty | Amount columns, add-ons show quantity only, blocks framed by rules", () => {
    const head = text.findIndex((l) => l.startsWith("Item "));
    expect(text[head - 1]).toBe("=".repeat(42));
    expect(text[head]).toMatch(/^Item +Qty   Amount$/);
    expect(text[head]).toHaveLength(42);
    expect(text[head + 1]).toBe("-".repeat(42));
    const item1 = head + 2;
    expect(text[item1]).toMatch(/^Ai-Milk Tea Pearl \(L 700 ml\) +1   R48\.00$/);
    expect(text[item1]).toHaveLength(42);
    // the Qty digits line up under "Qty"
    expect(text[item1].lastIndexOf("1 ")).toBe(text[head].indexOf("Qty") + 2);
    expect(text[item1 + 1]).toMatch(/^ {4}\+ Extra pearls +1 {9}$/);
    expect(text[item1 + 1]).toHaveLength(42);
    expect(text[item1 + 2]).toBe("    + Less ice");
    expect(text[item1 + 3]).toBe("-".repeat(42));
    expect(text[item1 + 4]).toMatch(/^Ai-KA Americano .* 2   R72\.00$/);
    expect(text[item1 + 5]).toBe("=".repeat(42));
    expect(text[item1 + 6]).toMatch(/^Subtotal/);
    const paid = text.findIndex((l) => l.startsWith("Paid ("));
    expect(text[paid + 1]).toBe("=".repeat(42));
    expect(text.every((l) => l.length <= 42)).toBe(true);
    expect(text.join("\n")).not.toContain("R6.00");
    expect(text.join("\n")).not.toContain("Qty:");
  });

  it("an add-on bought twice shows 2 in the Qty column, not in its name", () => {
    const d3 = sampleReceipt(80, 1);
    d3.lines = [{ ...doc.lines[0], modifiers: [{ label: "+ Boba x2", amount_cents: 1200, amount_display: "R12.00" }] }];
    const t3 = renderTicketText(receiptToLines(d3), 42);
    const row = t3.find((l) => l.includes("+ Boba"))!;
    expect(row).toMatch(/^ {4}\+ Boba +2 {9}$/);
    expect(row).not.toContain("x2");
  });

  it("the backend's own '+ ' prefix on add-on labels is not doubled", () => {
    const d2 = sampleReceipt(80, 1);
    d2.lines = [{ ...doc.lines[0], modifiers: [{ label: "+ Boba", amount_cents: 600, amount_display: "R6.00" }] }];
    const t2 = renderTicketText(receiptToLines(d2), 42);
    expect(t2.some((l) => /^ {4}\+ Boba +1 +$/.test(l))).toBe(true);
    expect(t2.join("\n")).not.toContain("+ +");
  });

  it("kitchen slip: item in capitals, + options/add-ons indented, - between items, no prices", () => {
    const t = sampleLongKitchenTicket(2);
    const k = renderTicketText(kitchenTicketToLines(t), 48);
    const first = k.indexOf("ICE CREAM CONE 1");
    expect(k[first - 1]).toBe("=".repeat(48));
    expect(k[first + 1]).toBe("    Qty: 1");
    expect(k[first + 2]).toBe("    + Flavour: Vanilla, Chocolate");
    expect(k[first + 3]).toBe("    + Topping: Sprinkles");
    expect(k[first + 4]).toBe("-".repeat(48));
    expect(k[first + 5]).toBe("ICE CREAM CONE 2");
    expect(k.join("\n")).not.toMatch(/R ?\d/);
    expect(k.filter((l) => l === "=".repeat(48)).length).toBeGreaterThanOrEqual(2);
  });
});

describe("customers today on the customer receipt", () => {
  it("prints the day's customer count under the cashier when the backend sends it", () => {
    const d = sampleReceipt(80, 1);
    d.meta = { ...d.meta, cashier_name: "Till 1", customers_today: 14 };
    const t = renderTicketText(receiptToLines(d), 42);
    expect(t[t.indexOf("Cashier: Till 1") + 1]).toBe("Customers today: 14");
  });
  it("prints nothing when the backend does not send it (older backend)", () => {
    const d = sampleReceipt(80, 1);
    expect(renderTicketText(receiptToLines(d), 42).join("\n")).not.toContain("Customers today");
  });
});
