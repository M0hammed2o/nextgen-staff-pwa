import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/api", () => ({ apiClient: { post: vi.fn(), get: vi.fn() } }));

import type { Order, OrderItem } from "@/types";
import { buildKitchenTicketRules, buildKitchenTickets, type KitchenTicket } from "@/lib/kitchenTickets";
import { drinkLabelElements, drinkLabelJobId, drinkLabelsFromTickets, type DrinkLabel } from "@/lib/pos-printing/drink-labels";
import { DEFAULT_LABEL_PROFILE, loadLabelProfile, saveLabelProfile } from "@/lib/pos-printing/label-profile";
import { printKitchenTicketsViaBridge, resetPosPrintingRuntime, setPosPrintingContext } from "@/lib/pos-printing/runtime";
import { charsAcross, encodeTspl, labelDots, normaliseGeometry, testPatternElements, tsplProgram, wrapText, type LabelElement, type LabelGeometry } from "@/lib/pos-printing/tspl";

const G50: LabelGeometry = { widthMm: 50, heightMm: 30, gapMm: 2, dpi: 203 };
const G40: LabelGeometry = { widthMm: 40, heightMm: 30, gapMm: 2, dpi: 203 };
const dec = (b: Uint8Array) => new TextDecoder().decode(b);

describe("TSPL encoder", () => {
  it("emits the exact command sequence for a 50x30 mm / 2 mm gap / 203 dpi label", () => {
    const els: LabelElement[] = [{ kind: "text", x: 16, y: 16, font: "3", xMul: 1, yMul: 1, text: 'Say "hi"' }];
    expect(dec(encodeTspl(els, G50))).toBe(
      'SIZE 50 mm,30 mm\r\nGAP 2 mm,0 mm\r\nDIRECTION 1\r\nREFERENCE 0,0\r\nCLS\r\nTEXT 16,16,"3",0,1,1,"Say \\"hi\\""\r\nPRINT 1,1\r\n',
    );
  });

  it("is pure ASCII bytes with CRLF line ends; non-ASCII is folded, never emitted raw", () => {
    const bytes = encodeTspl([{ kind: "text", x: 0, y: 0, font: "2", xMul: 1, yMul: 1, text: "Café “x” … \\ 日" }], G50);
    expect(Array.from(bytes).every((b) => b === 10 || b === 13 || (b >= 32 && b < 127))).toBe(true);
    expect(dec(bytes)).toContain('"Cafe \\"x\\" ... / ?"');
  });

  it("dots follow geometry: 50x30 = 400x240 at 203 dpi, 16-dot margin", () => {
    expect(labelDots(G50)).toMatchObject({ width: 400, height: 240, margin: 16, printableWidth: 368 });
    expect(labelDots(G40)).toMatchObject({ width: 320, height: 240, printableWidth: 288 });
  });

  it("clamps junk geometry to safe values", () => {
    expect(normaliseGeometry({ widthMm: "x", heightMm: 9999, gapMm: -3, dpi: 1 })).toEqual({ widthMm: 50, heightMm: 200, gapMm: 0, dpi: 203 });
  });

  it("box/bar commands and copies", () => {
    const p = tsplProgram([{ kind: "box", x1: 0, y1: 0, x2: 399, y2: 239, thickness: 1 }, { kind: "bar", x: 200, y: 1, width: 1, height: 10 }], G50, 2);
    expect(p).toContain("BOX 0,0,399,239,1\r\n");
    expect(p).toContain("BAR 200,1,1,10\r\n");
    expect(p.endsWith("PRINT 1,2\r\n")).toBe(true);
  });

  it("test pattern stays inside the label and has a border", () => {
    const els = testPatternElements(G50);
    expect(els.some((e) => e.kind === "box")).toBe(true);
    for (const e of els) if (e.kind === "box") expect(e.x2).toBeLessThanOrEqual(399);
    expect(dec(encodeTspl(els, G50))).toContain("NOT AN ORDER");
  });
});

describe("wrapping", () => {
  it.each([[G50, 23], [G40, 18]])("no wrapped line is wider than the printable width (%o)", (g, chars) => {
    expect(charsAcross(g, "3")).toBe(chars);
    const lines = wrapText("Strawberry matcha cloud latte with extra pearls Supercalifragilisticexpialidocious", chars, 2);
    expect(lines.length).toBeGreaterThan(3);
    expect(lines.every((l) => l.length <= chars)).toBe(true);
    expect(lines.join(" ").replace(/\s+/g, "")).toContain("Supercalifragilisticexpialidocious".slice(0, 5));
  });
});

function lab(over: Partial<DrinkLabel> = {}): DrinkLabel {
  return { orderNumber: "BO-000777", name: "Milk tea", size: "Cup size: Large", options: ["Sugar level: 50%"], addOns: ["Pearls"], removed: [], note: null, n: 1, total: 2, ticketIndex: 0, lineIndex: 0, unit: 1, ...over };
}
const texts = (els: LabelElement[]) => els.filter((e): e is Extract<LabelElement, { kind: "text" }> => e.kind === "text");
function withinLabel(els: LabelElement[], g: LabelGeometry) {
  const d = labelDots(g);
  for (const t of texts(els)) {
    const f = { "1": 8, "2": 12, "3": 16, "4": 24, "5": 32 }[t.font];
    expect(t.x + t.text.length * f).toBeLessThanOrEqual(d.margin + d.printableWidth);
    expect(t.y).toBeGreaterThanOrEqual(d.margin);
  }
}

describe("drink label layout", () => {
  it.each([G50, G40])("a normal drink fits with no truncation (%o)", (g) => {
    const els = drinkLabelElements(lab(), g);
    withinLabel(els, g);
    const all = texts(els).map((t) => t.text);
    expect(all).toContain("#BO-000777");
    expect(all).toContain("1/2");
    expect(all).toContain("Milk tea");
    expect(all.join("|")).not.toMatch(/\.\.\.|more/);
  });

  it.each([G50, G40])("overflow is cut with an explicit ... and a +N more row, never past the edge (%o)", (g) => {
    const many = lab({
      name: "Extra long signature strawberry matcha cloud latte with brown sugar pearls and cheese foam",
      options: Array.from({ length: 6 }, (_, i) => `Option ${i}: value number ${i}`),
      addOns: Array.from({ length: 6 }, (_, i) => `Topping ${i}`),
      removed: ["nuts"],
      note: "Customer allergy: please keep separate from the nut station and double check the lid",
    });
    const els = drinkLabelElements(many, g);
    withinLabel(els, g);
    const d = labelDots(g);
    const last = texts(els).at(-1)!;
    expect(last.text).toMatch(/^\+\d+ more$/);
    expect(texts(els).some((t) => t.text.endsWith("..."))).toBe(true);
    expect(last.y + 12).toBeLessThanOrEqual(d.height - d.margin);
    // The safety-relevant rows are kept ahead of the add-ons.
    expect(texts(els).map((t) => t.text).join("|")).toContain("NO nuts");
  });

  it("a very long order number is cut explicitly, not clipped", () => {
    const els = drinkLabelElements(lab({ orderNumber: "AICHA-2026-12-20-VERY-LONG-ORDER-REFERENCE-0042" }), G40);
    withinLabel(els, G40);
    expect(texts(els)[0].text.endsWith("...")).toBe(true);
  });

  it("a single label carries no counter", () => {
    expect(texts(drinkLabelElements(lab({ n: 1, total: 1 }), G50)).map((t) => t.text)).not.toContain("1/1");
  });
});

// ── Order -> labels ──────────────────────────────────────────────────────────

function line(over: Partial<OrderItem>): OrderItem {
  return { id: "li", menu_item_id: null, name_snapshot: "Thing", unit_price_cents: 1000, quantity: 1, line_total_cents: 1000, options_snapshot: null, add_ons_snapshot: null, selected_options_snapshot: null, removed_ingredients_snapshot: null, special_instructions: null, ...over } as OrderItem;
}
const order = (items: OrderItem[]): Order =>
  ({ id: "ord-9", order_number: "BO-000777", status: "NEW", payment_status: "PAID", order_mode: "PICKUP", table_number: null, customer_name: null, phone_number: null, delivery_address: null, items, total_cents: 9000, special_instructions: null, created_at: "2026-12-23T11:00:00Z" }) as unknown as Order;
const opt = (g: string, v: string) => ({ group_name: g, option_name: v, price_delta_cents: 0 });
const RULES = buildKitchenTicketRules(
  [{ id: "i-cone", category_id: "c-ice", kitchen_ticket_mode: "CONSOLIDATED" }, { id: "i-tea", category_id: "c-tea", kitchen_ticket_mode: null }, { id: "i-lem", category_id: "c-tea", kitchen_ticket_mode: null }],
  [{ id: "c-ice", kitchen_ticket_mode: null }, { id: "c-tea", kitchen_ticket_mode: "PER_UNIT" }],
);
const ITEMS = [
  line({ id: "a", menu_item_id: "i-tea", name_snapshot: "Milk tea", quantity: 2, selected_options_snapshot: [opt("Cup size", "Large")], removed_ingredients_snapshot: [{ name: "ice" }] as never, special_instructions: "less sweet" }),
  line({ id: "b", menu_item_id: "i-lem", name_snapshot: "Lemonade", quantity: 2 }),
  line({ id: "c", menu_item_id: "i-cone", name_snapshot: "Ice cream cone", quantity: 3 }),
];
const tickets = (): KitchenTicket[] => buildKitchenTickets(order(ITEMS), "CONSOLIDATED", RULES);

describe("labels from an order", () => {
  it("2 drinks x qty 2 + 3 cones -> 4 labels (1/4..4/4) and the cones stay on one consolidated ticket", () => {
    const ts = tickets();
    expect(ts.filter((t) => t.mode === "CONSOLIDATED")).toHaveLength(1);
    const labels = drinkLabelsFromTickets(ts);
    expect(labels).toHaveLength(4);
    expect(labels.map((l) => `${l.n}/${l.total}`)).toEqual(["1/4", "2/4", "3/4", "4/4"]);
    expect(labels.some((l) => /cone/i.test(l.name))).toBe(false);
    expect(labels[0]).toMatchObject({ orderNumber: "BO-000777", name: "Milk tea", size: "Cup size: Large", removed: ["ice"], note: "Note: less sweet" });
  });

  it("a PER_LINE ticket that merged qty 2 is expanded back to 2 labels, 1/2 and 2/2", () => {
    const ts = buildKitchenTickets(order([line({ id: "a", name_snapshot: "Milk tea", quantity: 2 })]), "PER_LINE");
    expect(ts).toHaveLength(1);
    expect(drinkLabelsFromTickets(ts).map((l) => `${l.n}/${l.total}`)).toEqual(["1/2", "2/2"]);
  });

  it("job ids are deterministic per base+ticket+line+unit and unique within an order", () => {
    const ids = drinkLabelsFromTickets(tickets()).map((l) => drinkLabelJobId("kitchen:ord-9", l));
    expect(new Set(ids).size).toBe(4);
    expect(drinkLabelsFromTickets(tickets()).map((l) => drinkLabelJobId("kitchen:ord-9", l))).toEqual(ids);
    expect(drinkLabelJobId("kitchen:ord-9:reprint:5", drinkLabelsFromTickets(tickets())[0])).not.toBe(ids[0]);
  });
});

// ── Runtime routing ──────────────────────────────────────────────────────────

const ESCPOS_LOCATION = { id: "loc-1", printer_profile: { protocol: "escpos", paper_width_mm: 58, printer_name: "Gprinter", bridge_printer: "CUSTOMER_RECEIPT" } };
let sent: Array<{ job_id: string; profile: string; data_base64: string }>;
let failNext: number;
const decode64 = (s: string) => Buffer.from(s, "base64").toString("latin1");

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem("ng.printBridge.v1", JSON.stringify({ url: "http://127.0.0.1:9107", token: "0123456789abcdef0123" }));
  sent = [];
  failNext = 0;
  vi.stubGlobal("fetch", vi.fn(async (_u: string, init?: RequestInit) => {
    if (failNext > 0) {
      failNext -= 1;
      throw new TypeError("offline");
    }
    sent.push(JSON.parse(String(init?.body)));
    return new Response(JSON.stringify({ status: "ok" }), { status: 200 });
  }));
  resetPosPrintingRuntime();
  setPosPrintingContext({ businessId: "b1", locationId: "loc-1", registerName: "Main", locations: [ESCPOS_LOCATION] });
});

const enable = () => saveLabelProfile({ businessId: "b1", locationId: "loc-1" }, { ...DEFAULT_LABEL_PROFILE, enabled: true, bridgePrinter: "LABELS" });

describe("label printer routing", () => {
  it("defaults to disabled, and disabled output is exactly the old ESC/POS drink tickets (no TSPL, no label printer)", async () => {
    expect(loadLabelProfile({ businessId: "b1", locationId: "loc-1" }).enabled).toBe(false);
    expect(await printKitchenTicketsViaBridge(tickets(), "kitchen:ord-9")).toEqual({ handled: true, ok: true });
    expect(sent.map((s) => s.job_id)).toEqual(["kitchen:ord-9:1", "kitchen:ord-9:2", "kitchen:ord-9:3", "kitchen:ord-9:4", "kitchen:ord-9:5"]);
    expect(sent.every((s) => s.profile === "CUSTOMER_RECEIPT" && !decode64(s.data_base64).includes("SIZE 50"))).toBe(true);
  });

  it("enabled: 4 TSPL labels to the label printer + 1 consolidated cone ticket to the receipt printer", async () => {
    enable();
    expect(await printKitchenTicketsViaBridge(tickets(), "kitchen:ord-9")).toEqual({ handled: true, ok: true });
    const receipt = sent.filter((s) => s.profile === "CUSTOMER_RECEIPT");
    const labels = sent.filter((s) => s.profile === "LABELS");
    expect(receipt).toHaveLength(1);
    expect(labels).toHaveLength(4);
    expect(decode64(receipt[0].data_base64)).toContain("ICE CREAM CONE");
    for (const l of labels) {
      const t = decode64(l.data_base64);
      expect(t.startsWith("SIZE 50 mm,30 mm\r\nGAP 2 mm,0 mm\r\n")).toBe(true);
      expect(t.endsWith("PRINT 1,1\r\n")).toBe(true);
      expect(t.toUpperCase()).not.toContain("ICE CREAM CONE");
    }
    expect(decode64(labels[0].data_base64)).toContain('"1/4"');
    expect(decode64(labels[3].data_base64)).toContain('"4/4"');
  });

  it("replaying the same job sends nothing twice; a failed label is retried alone; an explicit reprint prints again", async () => {
    enable();
    await printKitchenTicketsViaBridge(tickets(), "kitchen:ord-9");
    sent = [];
    await printKitchenTicketsViaBridge(tickets(), "kitchen:ord-9");
    expect(sent).toHaveLength(0);

    failNext = 2; // cone ticket (first sent) and label 1 fail
    const bad = await printKitchenTicketsViaBridge(tickets(), "kitchen:ord-10");
    expect(bad).toMatchObject({ handled: true, ok: false, failed: 2 });
    sent = [];
    expect(await printKitchenTicketsViaBridge(tickets(), "kitchen:ord-10")).toMatchObject({ ok: true });
    expect(sent).toHaveLength(2); // only the two that failed

    sent = [];
    await printKitchenTicketsViaBridge(tickets(), "kitchen:ord-9:reprint:123");
    expect(sent).toHaveLength(5);
  });

  it("a browser (non-ESC/POS) receipt profile is unaffected: still handled:false, nothing sent", async () => {
    enable();
    setPosPrintingContext({ businessId: "b1", locationId: null, registerName: null, locations: [] });
    expect(await printKitchenTicketsViaBridge(tickets(), "kitchen:ord-11")).toEqual({ handled: false });
    expect(sent).toHaveLength(0);
  });
});

import { tsplProgram as _tp, normaliseGeometry as _ng } from "@/lib/pos-printing/tspl";
describe("label vertical offset (physical calibration)", () => {
  it("emits no SHIFT when the offset is zero or absent", () => {
    expect(_tp([], { widthMm: 40, heightMm: 30, gapMm: 2, dpi: 203 })).not.toContain("SHIFT");
  });
  it("emits SHIFT in dots before CLS (-10.5 mm at 203 dpi = -84)", () => {
    const p = _tp([], { widthMm: 40, heightMm: 30, gapMm: 2, dpi: 203, offsetMm: -10.5 });
    expect(p).toContain("SHIFT -84\r\nCLS");
  });
  it("clamps the offset to +/-30 mm", () => {
    expect(_ng({ offsetMm: -99 }).offsetMm).toBe(-30);
  });
});
