import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, renderHook, screen } from "@testing-library/react";

vi.mock("@/lib/api", () => ({ apiClient: { post: vi.fn(), get: vi.fn() } }));

import { KitchenTicketsDocument, useKitchenTicketPrinter } from "@/components/KitchenTickets";
import { buildKitchenTickets } from "@/lib/kitchenTickets";
import { kitchenTicketToLines } from "@/lib/pos-printing/documents";
import { renderTicketText } from "@/lib/pos-printing/esc-pos";
import { printKitchenTicketsViaBridge, resetPosPrintingRuntime, setPosPrintingContext } from "@/lib/pos-printing/runtime";
import { __resetPrintQueueForTests } from "@/lib/printQueue";
import type { Order } from "@/types";

/**
 * Kitchen tickets follow the same printer-profile logic as the customer receipt:
 * ESC/POS profile -> one print-bridge job per ticket, else the browser flow. Also
 * pins what goes on the ticket: custom item lines, their prep instructions, the
 * location name. Synthetic data; no physical printer was used.
 */
const ESCPOS_LOCATION = { id: "loc-1", printer_profile: { protocol: "escpos", paper_width_mm: 58, printer_name: "Gprinter", bridge_printer: "KITCHEN" } };

const item = (id: string, name: string, extra: Record<string, unknown> = {}) => ({
  id, menu_item_id: null, name_snapshot: name, unit_price_cents: 1000, quantity: 1, line_total_cents: 1000, options_snapshot: null,
  add_ons_snapshot: [], selected_options_snapshot: [], removed_ingredients_snapshot: [], special_instructions: null, ...extra,
});
const ORDER = {
  id: "ord-1", order_number: "BO-000321", status: "NEW", payment_status: "PAID", order_mode: "PICKUP", table_number: null,
  customer_name: null, phone_number: null, delivery_address: null, special_instructions: null, total_cents: 5000,
  created_at: "2026-12-23T10:15:00Z", location_name: "Dubai Souk Stall 4",
  items: [
    item("a", "Bubble tea", { quantity: 2 }),
    item("b", "Special sundae", { is_custom: true, custom_description: "Two scoops, house sauce", special_instructions: "warm the cone first" }),
  ],
} as unknown as Order;

let sent: Array<{ job_id: string }>;
let failNext: number;

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem("ng.printBridge.v1", JSON.stringify({ url: "http://127.0.0.1:9107", token: "0123456789abcdef0123" }));
  sent = [];
  failNext = 0;
  vi.stubGlobal("fetch", vi.fn(async (_u: string, init?: RequestInit) => {
    const body = init?.body ? JSON.parse(String(init.body)) : {};
    if (failNext > 0) {
      failNext -= 1;
      throw new TypeError("offline");
    }
    sent.push(body);
    return new Response(JSON.stringify({ status: "ok" }), { status: 200 });
  }));
  resetPosPrintingRuntime();
  __resetPrintQueueForTests();
  window.print = vi.fn();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("what a kitchen ticket carries", () => {
  it("location name, custom item line (marked), its description and PREP instructions are on the browser ticket", () => {
    const tickets = buildKitchenTickets(ORDER, "CONSOLIDATED");
    render(<KitchenTicketsDocument tickets={tickets} paperWidthMm={80} businessName="Ai-CHA" />);
    expect(screen.getByTestId("kitchen-ticket-location")).toHaveTextContent("Dubai Souk Stall 4");
    const text = screen.getByTestId("kitchen-ticket").textContent ?? "";
    expect(text).toContain("1 x Special sundae (custom item)");
    expect(text).toContain("Two scoops, house sauce");
    expect(text).toContain("PREP: WARM THE CONE FIRST");
    expect(text).toContain("2 x Bubble tea");
  });

  it("the same on the ESC/POS lines, and the till's active location is the fallback when the order has none", () => {
    const noLoc = { ...ORDER, location_name: null } as Order;
    const t = buildKitchenTickets(noLoc, "CONSOLIDATED", null, "Till Location")[0];
    const text = renderTicketText(kitchenTicketToLines(t), 32).join("\n");
    expect(text).toContain("Till Location");
    expect(text).toContain("(custom item)");
    expect(text).toContain("Two scoops, house sauce");
    expect(text).toContain("PREP: warm the cone first");
    expect(buildKitchenTickets(noLoc, "CONSOLIDATED")[0]).not.toHaveProperty("locationName");
  });

  it("a custom line and a menu line with the same name are never merged", () => {
    const o = { ...ORDER, items: [item("a", "Sundae"), item("b", "Sundae", { is_custom: true })] } as unknown as Order;
    expect(buildKitchenTickets(o, "PER_LINE")).toHaveLength(2);
  });
});

describe("printKitchenTicketsViaBridge", () => {
  const drinks = () => buildKitchenTickets({ ...ORDER, items: [item("a", "Bubble tea", { quantity: 3 })] } as unknown as Order, "PER_UNIT");

  it("ESC/POS profile: one bridge job per physical drink; a browser profile is left to the browser flow", async () => {
    setPosPrintingContext({ businessId: "b1", locationId: "loc-1", registerName: "Main", locations: [ESCPOS_LOCATION] });
    expect(await printKitchenTicketsViaBridge(drinks(), "kitchen:ord-1")).toEqual({ handled: true, ok: true });
    expect(sent.map((s) => s.job_id)).toEqual(["kitchen:ord-1:1", "kitchen:ord-1:2", "kitchen:ord-1:3"]);
    sent = [];
    setPosPrintingContext({ businessId: "b1", locationId: null, registerName: null, locations: [] });
    expect(await printKitchenTicketsViaBridge(drinks(), "kitchen:ord-2")).toEqual({ handled: false });
    expect(sent).toHaveLength(0);
  });

  it("a failed slip is retried with the same job id and only that slip is sent again", async () => {
    setPosPrintingContext({ businessId: "b1", locationId: "loc-1", registerName: "Main", locations: [ESCPOS_LOCATION] });
    const first = await printKitchenTicketsViaBridge(drinks(), "kitchen:ord-3");
    expect(first.ok).toBe(true);
    sent = [];
    const r = await printKitchenTicketsViaBridge(drinks(), "kitchen:ord-3"); // double finish: nothing again
    expect(r.ok).toBe(true);
    expect(sent).toHaveLength(0);
    failNext = 1; // slip 1 of a new order fails
    const bad = await printKitchenTicketsViaBridge(drinks(), "kitchen:ord-4");
    expect(bad).toMatchObject({ handled: true, ok: false, failed: 1 });
    expect(sent.map((s) => s.job_id)).toEqual(["kitchen:ord-4:2", "kitchen:ord-4:3"]);
    sent = [];
    expect(await printKitchenTicketsViaBridge(drinks(), "kitchen:ord-4")).toMatchObject({ ok: true });
    expect(sent.map((s) => s.job_id)).toEqual(["kitchen:ord-4:1"]);
  });
});

describe("useKitchenTicketPrinter follows the profile", () => {
  it("ESC/POS: prints through the bridge, never opens the browser print dialog", async () => {
    setPosPrintingContext({ businessId: "b1", locationId: "loc-1", registerName: "Main", locations: [ESCPOS_LOCATION] });
    const { result } = renderHook(() => useKitchenTicketPrinter({ businessId: "b1", businessName: "Ai-CHA", paperWidthMm: 58, mode: "PER_UNIT" }));
    let ok = false;
    await act(async () => {
      ok = await result.current.printKitchenTickets({ ...ORDER, items: [item("a", "Bubble tea", { quantity: 2 })] } as unknown as Order, "auto");
    });
    expect(ok).toBe(true);
    expect(sent).toHaveLength(2);
    expect(window.print).not.toHaveBeenCalled();
    expect(result.current.kitchenPrintFailed).toBe(false);
  });

  it("ESC/POS with the bridge down: reports failure (retry offered), the browser dialog is NOT used as a fallback", async () => {
    setPosPrintingContext({ businessId: "b1", locationId: "loc-1", registerName: "Main", locations: [ESCPOS_LOCATION] });
    const { result } = renderHook(() => useKitchenTicketPrinter({ businessId: "b1", paperWidthMm: 58, mode: "CONSOLIDATED" }));
    failNext = 5;
    let ok = true;
    await act(async () => {
      ok = await result.current.printKitchenTickets(ORDER, "manual");
    });
    expect(ok).toBe(false);
    expect(result.current.kitchenPrintFailed).toBe(true);
    expect(window.print).not.toHaveBeenCalled();
    failNext = 0;
    await act(async () => {
      result.current.retryKitchenPrint();
      await new Promise((r) => setTimeout(r, 50));
    });
    expect(result.current.kitchenPrintFailed).toBe(false);
    expect(sent).toHaveLength(1);
  });

  it("browser profile: the ticket is mounted and window.print is called, no bridge traffic", async () => {
    setPosPrintingContext({ businessId: "b1", locationId: null, registerName: null, locations: [] });
    let print!: (o: Order) => Promise<boolean>;
    function Host() {
      const k = useKitchenTicketPrinter({ businessId: "b1", paperWidthMm: 80, mode: "CONSOLIDATED", locationName: "Stall 4" });
      print = (o) => k.printKitchenTickets(o, "manual");
      return <>{k.kitchenPrintElement}</>;
    }
    render(<Host />);
    let printedTexts: string[] = [];
    (window.print as ReturnType<typeof vi.fn>).mockImplementation(() => {
      printedTexts = Array.from(document.querySelectorAll('[data-testid="kitchen-ticket"]')).map((e) => e.textContent ?? "");
    });
    // Not inside act(): the slips must really mount (state flushes) during the hook's wait.
    const ok = await print(ORDER);
    expect(ok).toBe(true);
    expect(window.print).toHaveBeenCalledTimes(1);
    expect(printedTexts).toHaveLength(1);
    expect(printedTexts[0]).toContain("Dubai Souk Stall 4");
    expect(sent).toHaveLength(0);
  });
});
