import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { act, cleanup, render, renderHook, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import type { CartLine, MenuItemEntry } from "@/types";
import {
  DEFAULT_CFD_SETTINGS, cfdSettingsKey, effectiveOnlineUrl, loadCfdSettings, normaliseHex, onAccent, resolveAccent, saveCfdSettings, suggestOnlineUrl,
} from "@/lib/customer-display/settings";
import { cfdChannelName, cfdScopeId, createCfdPublisher, subscribeCfd } from "@/lib/customer-display/channel";
import { buildPaidView, buildSnapshot, buildTransactionView } from "@/lib/customer-display/build";
import { usePaidHold } from "@/lib/customer-display/publisher";
import { CFD_PAID_HOLD_MS, type CfdSnapshot } from "@/lib/customer-display/types";
import { qrMatrix } from "@/lib/customer-display/qr";
import CustomerDisplay from "@/pages/CustomerDisplay";

const BRAND = { name: "Ai-CHA", branchName: "Dubai Souk", logoUrl: null as string | null, accentColour: "#D6020C" as string | null };

function item(over: Partial<MenuItemEntry> & { id: string; name: string }): MenuItemEntry {
  return {
    category_id: null, description: null, price_cents: 5000, currency: "ZAR", options_json: null, add_ons: [],
    is_active: true, sort_order: 0, image_url: null, requires_preparation: false, ...over,
  };
}

function line(over: Partial<CartLine>): CartLine {
  return {
    key: "k1", menuItemId: "m1", name: "Taro Milk Tea", basePriceCents: 4500, quantity: 2, requiresPreparation: true,
    selectedOptionIds: {}, selectedOptionsDisplay: [], addOnSelections: [], removedIngredientIds: [],
    removedIngredientsDisplay: [], specialInstructions: null, ...over,
  };
}

const ITEMS = [
  item({ id: "m1", name: "Taro Milk Tea", image_url: "https://img/taro.jpg" }),
  item({ id: "m2", name: "Mango Sago", image_url: "https://img/mango.jpg" }),
  item({ id: "m3", name: "Hidden", image_url: "https://img/hidden.jpg", is_active: false }),
  item({ id: "m4", name: "No picture" }),
];

function txView(cart: CartLine[]) {
  const subtotal = cart.reduce((s, l) => s + l.basePriceCents * l.quantity, 0);
  return buildTransactionView({
    cart, items: ITEMS, subtotalCents: subtotal, discountCents: 0, loyaltyDiscountCents: 0, deliveryFeeCents: 0,
    totalCents: subtotal, payment: null,
  });
}

function snap(scopeId: string, view: CfdSnapshot["view"], onlineUrl: string | null = null, seq = 1, branding = BRAND): CfdSnapshot {
  return buildSnapshot({
    scopeId, seq, branding, idle: { onlineUrl }, view,
  });
}

beforeEach(() => localStorage.clear());
afterEach(() => cleanup());

describe("CFD settings", () => {
  it("defaults to OFF so other clients see no change", () => {
    expect(DEFAULT_CFD_SETTINGS.enabled).toBe(false);
    expect(loadCfdSettings("biz-1", "loc-1").enabled).toBe(false);
    expect(loadCfdSettings(null, null).enabled).toBe(false);
  });

  it("is stored per business and location on this device", () => {
    saveCfdSettings("biz-1", "loc-1", { enabled: true, onlineUrl: null });
    expect(localStorage.getItem(cfdSettingsKey("biz-1", "loc-1"))).toContain("true");
    expect(loadCfdSettings("biz-1", "loc-1").enabled).toBe(true);
    expect(loadCfdSettings("biz-1", "loc-2").enabled).toBe(false);
    expect(loadCfdSettings("biz-2", "loc-1").enabled).toBe(false);
  });

  it("survives corrupt stored data by falling back to off", () => {
    localStorage.setItem(cfdSettingsKey("biz-1", null), "{not json");
    expect(loadCfdSettings("biz-1", null)).toEqual(DEFAULT_CFD_SETTINGS);
  });

  it("suggests the Ai-CHA online page per souk, still editable", () => {
    expect(suggestOnlineUrl("AI-CHA", "Dubai Souk")).toBe("https://aicha.africa/dubai-souk");
    expect(suggestOnlineUrl("ai-cha", "Summer Souk")).toBe("https://aicha.africa/summer-souk");
    expect(suggestOnlineUrl("MOCHA1", "Dubai Souk")).toBeNull();
    expect(suggestOnlineUrl("AI-CHA", "Somewhere else")).toBeNull();
    const suggestion = "https://aicha.africa/dubai-souk";
    expect(effectiveOnlineUrl({ enabled: true, onlineUrl: null }, suggestion)).toBe(suggestion);
    expect(effectiveOnlineUrl({ enabled: true, onlineUrl: "https://x.example/menu" }, suggestion)).toBe("https://x.example/menu");
    expect(effectiveOnlineUrl({ enabled: true, onlineUrl: "" }, suggestion)).toBeNull();
  });
});

describe("display colour", () => {
  const off = { enabled: false, onlineUrl: null };
  it("prefers the device colour, then the tenant brand colour, then the Ai-CHA red", () => {
    expect(resolveAccent({ ...off, accentColour: "#123456" }, "#abcdef", "AI-CHA")).toBe("#123456");
    expect(resolveAccent(off, "#ABCDEF", "AI-CHA")).toBe("#abcdef");
    expect(resolveAccent(off, null, "ai-cha")).toBe("#d6020c");
    expect(resolveAccent(off, null, "MOCHA1")).toBeNull();
    expect(resolveAccent(off, "not-a-colour", "MOCHA1")).toBeNull();
  });
  it("normalises hex and picks readable text", () => {
    expect(normaliseHex("#ABC")).toBe("#aabbcc");
    expect(normaliseHex("javascript:x")).toBeNull();
    expect(onAccent("#d6020c")).toBe("#ffffff");
    expect(onAccent("#ffe600")).toBe("#111111");
  });
  it("is persisted per device and never leaks into other locations", () => {
    saveCfdSettings("biz-1", "loc-1", { enabled: true, onlineUrl: null, accentColour: "#336699" });
    expect(loadCfdSettings("biz-1", "loc-1").accentColour).toBe("#336699");
    expect(loadCfdSettings("biz-1", "loc-2").accentColour).toBeNull();
  });
});

describe("QR encoder", () => {
  it("produces a version-appropriate square with finder patterns", () => {
    const m = qrMatrix("https://aicha.africa/dubai-souk");
    expect(m.length).toBe(29); // version 3
    expect(m.every((r) => r.length === 29)).toBe(true);
    for (const [x, y] of [[0, 0], [22, 0], [0, 22]]) {
      expect(m[y][x] && m[y + 6][x + 6] && m[y][x + 6] && m[y + 6][x]).toBe(true);
      expect(m[y + 3][x + 3]).toBe(true);
      expect(m[y + 1][x + 1]).toBe(false);
    }
  });
  it("rejects payloads beyond its capacity", () => {
    expect(() => qrMatrix("x".repeat(300))).toThrow();
  });
});

describe("channel scoping per location", () => {
  it("names the channel after the location id", () => {
    expect(cfdChannelName("loc-1")).toBe("nextgen-cfd:loc-1");
    expect(cfdScopeId("loc-1")).toBe("loc-1");
    expect(cfdScopeId(null)).toBe("default");
    expect(cfdScopeId("ALL")).toBe("default");
  });

  it("delivers to the same location only, never to another location's display", async () => {
    const a: CfdSnapshot[] = [];
    const b: CfdSnapshot[] = [];
    const offA = subscribeCfd("loc-A", (s) => a.push(s));
    const offB = subscribeCfd("loc-B", (s) => b.push(s));
    const pub = createCfdPublisher("loc-A");
    pub.publish(snap("loc-A", txView([line({})])));
    await waitFor(() => expect(a.length).toBe(1));
    await new Promise((r) => setTimeout(r, 60));
    expect(b.length).toBe(0);
    pub.close(); offA(); offB();
  });

  it("ignores a snapshot stamped for a different location even if it arrives", async () => {
    const got: CfdSnapshot[] = [];
    const off = subscribeCfd("loc-A", (s) => got.push(s));
    const raw = new BroadcastChannel(cfdChannelName("loc-A"));
    raw.postMessage({ type: "snapshot", snapshot: snap("loc-B", { mode: "idle" }) });
    raw.postMessage({ type: "snapshot", snapshot: snap("loc-A", { mode: "idle" }) });
    await waitFor(() => expect(got.length).toBe(1));
    expect(got[0].scopeId).toBe("loc-A");
    raw.close(); off();
  });

  it("replays the latest snapshot to a display that opens later", async () => {
    const pub = createCfdPublisher("loc-A");
    pub.publish(snap("loc-A", txView([line({})])));
    const got: CfdSnapshot[] = [];
    const off = subscribeCfd("loc-A", (s) => got.push(s));
    await waitFor(() => expect(got.length).toBeGreaterThan(0));
    expect(got[0].view.mode).toBe("transaction");
    pub.close(); off();
  });
});

describe("cart to display mapping", () => {
  it("maps image, name, quantity, size, add-ons, modifiers and the POS's own line totals", () => {
    const view = txView([
      line({
        quantity: 2,
        selectedOptionsDisplay: [
          { groupName: "Size", optionName: "Large", priceDeltaCents: 500 },
          { groupName: "Sugar", optionName: "50%", priceDeltaCents: 0 },
        ],
        addOnSelections: [{ addOnId: "a1", name: "Boba", priceCents: 800, quantity: 1 }],
        removedIngredientsDisplay: [{ id: "r1", name: "ice" }],
        specialInstructions: "extra straw",
      }),
    ]);
    expect(view.mode).toBe("transaction");
    if (view.mode !== "transaction") return;
    const l = view.lines[0];
    expect(l).toMatchObject({
      name: "Taro Milk Tea", imageUrl: "https://img/taro.jpg", quantity: 2, size: "Large",
      options: ["50%"], addOns: [{ name: "Boba", quantity: 1 }], modifiers: ["No ice", "extra straw"],
    });
    // (4500 + 500 + 800) * 2, the same figure the cart panel shows.
    expect(l.lineTotalCents).toBe(11600);
  });

  it("carries discounts, total and the payment the dialog already computed", () => {
    const view = buildTransactionView({
      cart: [line({})], items: ITEMS, subtotalCents: 9000, discountCents: 500, loyaltyDiscountCents: 100,
      deliveryFeeCents: 0, totalCents: 8400,
      payment: { methodLabel: "Cash", cashReceivedCents: 10000, changeDueCents: 1600 },
    });
    expect(view).toMatchObject({
      discountCents: 500, loyaltyDiscountCents: 100, totalCents: 8400,
      payment: { methodLabel: "Cash", cashReceivedCents: 10000, changeDueCents: 1600 },
    });
  });

  it("an empty cart is idle", () => {
    expect(txView([])).toEqual({ mode: "idle" });
  });

  it("the paid view uses the order's own figures and hides a negative change", () => {
    const paid = buildPaidView({ order_number: "A-102", total_cents: 9000, payment_method: "CASH", cash_tendered_cents: 10000, change_due_cents: 1000 });
    expect(paid).toEqual({ mode: "paid", orderNumber: "A-102", totalCents: 9000, methodLabel: "Cash", cashReceivedCents: 10000, changeDueCents: 1000 });
    const card = buildPaidView({ order_number: "A-103", total_cents: 900, payment_method: "CARD", cash_tendered_cents: null, change_due_cents: null });
    expect(card).toMatchObject({ methodLabel: "Card", cashReceivedCents: null, changeDueCents: null });
  });
});

describe("no staff-only data reaches the display", () => {
  it("cannot carry staff names, PINs, costs, reasons, kitchen notes, phones or other orders", () => {
    const cart = [
      line({
        prepInstructions: "STAFF-PREP-NOTE", customDescription: "STAFF-CUSTOM-DESC",
        // extra runtime fields a future change might add to a cart line must still not leak
        ...({ costCents: 1234, createdByStaff: "Thandi Cashier" } as object),
      }),
    ];
    const view = txView(cart);
    const paid = buildPaidView({
      order_number: "A-1", total_cents: 100, payment_method: "CASH", cash_tendered_cents: 100, change_due_cents: 0,
      ...({ created_by_user_id: "u-77", customer_name: "Pat Customer", phone_number: "+27821234567", discount_reason: "STAFF-REASON" } as object),
    });
    const json = JSON.stringify([snap("loc-1", view), snap("loc-1", paid)]);
    for (const secret of [
      "STAFF-PREP-NOTE", "STAFF-CUSTOM-DESC", "1234", "Thandi", "u-77", "Pat Customer", "27821234567", "STAFF-REASON", "pin", "cost",
    ]) {
      expect(json.toLowerCase()).not.toContain(secret.toLowerCase());
    }
  });
});

function postFrom(scope: string) {
  const ch = new BroadcastChannel(cfdChannelName(scope));
  return { post: (s: CfdSnapshot) => ch.postMessage({ type: "snapshot", snapshot: s }), close: () => ch.close() };
}

function renderDisplay(loc: string, holdMs?: number) {
  return render(
    <MemoryRouter initialEntries={[`/customer-display?loc=${loc}`]}>
      <CustomerDisplay paidHoldMs={holdMs} />
    </MemoryRouter>,
  );
}

describe("customer display page", () => {
  it("is read-only: no links, inputs or staff controls", async () => {
    renderDisplay("loc-1");
    expect(await screen.findByTestId("cfd-idle")).toBeInTheDocument();
    expect(document.querySelectorAll("a, input, select, textarea, nav").length).toBe(0);
    expect(screen.queryByText(/PIN|cost|logout|profile/i)).toBeNull();
  });

  it("welcome screen: logo, welcome message, location, big QR and URL; no product image carousel", async () => {
    const tx = postFrom("loc-1");
    renderDisplay("loc-1");
    act(() => tx.post(snap("loc-1", { mode: "idle" }, "https://aicha.africa/dubai-souk", 1, { ...BRAND, logoUrl: "https://cdn.example/logo.png" })));
    expect(await screen.findByTestId("cfd-welcome")).toHaveTextContent("Welcome to Ai-CHA");
    expect(screen.getByTestId("cfd-location")).toHaveTextContent("Dubai Souk");
    expect(screen.getByTestId("cfd-logo")).toHaveAttribute("src", "https://cdn.example/logo.png");
    expect(screen.getByTestId("cfd-online-url")).toHaveTextContent("Order online at aicha.africa/dubai-souk");
    expect(screen.getByTestId("cfd-qr").getAttribute("class")).toContain("46vh");
    expect(screen.queryByTestId("cfd-idle-image")).toBeNull();
    expect(document.querySelectorAll("img").length).toBe(1); // the logo only
    tx.close();
  });

  it("applies the branding colour (and falls back to neutral when none)", async () => {
    const tx = postFrom("loc-1");
    renderDisplay("loc-1");
    expect(screen.getByTestId("customer-display")).toHaveAttribute("data-accent", "#1c1c1c");
    act(() => tx.post(snap("loc-1", { mode: "idle" }, null, 1)));
    await waitFor(() => expect(screen.getByTestId("customer-display")).toHaveAttribute("data-accent", "#d6020c"));
    expect(screen.getByTestId("customer-display").style.getPropertyValue("--cfd-accent")).toBe("#d6020c");
    expect(screen.getByTestId("customer-display").style.getPropertyValue("--cfd-on-accent")).toBe("#ffffff");
    act(() => tx.post(snap("loc-1", { mode: "idle" }, null, 2, { ...BRAND, accentColour: "#0a7d3b" })));
    await waitFor(() => expect(screen.getByTestId("customer-display")).toHaveAttribute("data-accent", "#0a7d3b"));
    tx.close();
  });

  it("shows large cash received and change due during a cash sale", async () => {
    const tx = postFrom("loc-1");
    renderDisplay("loc-1");
    const view = buildTransactionView({
      cart: [line({})], items: ITEMS, subtotalCents: 9000, discountCents: 0, loyaltyDiscountCents: 0, deliveryFeeCents: 0,
      totalCents: 9000, payment: { methodLabel: "Cash", cashReceivedCents: 10000, changeDueCents: 1000 },
    });
    act(() => tx.post(snap("loc-1", view)));
    expect(await screen.findByTestId("cfd-cash")).toHaveTextContent("R 100.00");
    expect(screen.getByTestId("cfd-change")).toHaveTextContent("R 10.00");
    expect(screen.getByTestId("cfd-total")).toHaveTextContent("R 90.00");
    tx.close();
  });

  it("shows the idle QR and URL only when configured", async () => {
    const tx = postFrom("loc-1");
    renderDisplay("loc-1");
    act(() => tx.post(snap("loc-1", { mode: "idle" }, "https://aicha.africa/dubai-souk")));
    expect(await screen.findByTestId("cfd-qr")).toBeInTheDocument();
    expect(screen.getByTestId("cfd-online-url")).toHaveTextContent("aicha.africa/dubai-souk");
    act(() => tx.post(snap("loc-1", { mode: "idle" }, null, 2)));
    await waitFor(() => expect(screen.queryByTestId("cfd-qr")).toBeNull());
    tx.close();
  });

  it("follows the cart live, then confirms payment with the order number", async () => {
    const tx = postFrom("loc-1");
    renderDisplay("loc-1");
    act(() => tx.post(snap("loc-1", txView([line({ quantity: 1 })]), null, 1)));
    expect(await screen.findByTestId("cfd-transaction")).toBeInTheDocument();
    expect(screen.getByTestId("cfd-total")).toHaveTextContent("R 45.00");
    act(() => tx.post(snap("loc-1", txView([line({ quantity: 2 })]), null, 2)));
    await waitFor(() => expect(screen.getByTestId("cfd-total")).toHaveTextContent("R 90.00"));
    act(() => tx.post(snap("loc-1", buildPaidView({ order_number: "A-102", total_cents: 9000, payment_method: "CASH", cash_tendered_cents: 10000, change_due_cents: 1000 }), null, 3)));
    expect(await screen.findByTestId("cfd-order-number")).toHaveTextContent("A-102");
    expect(screen.getByTestId("cfd-thanks")).toHaveTextContent("Thank you for your order!");
    expect(screen.getByTestId("cfd-collect")).toHaveTextContent(/collect at the counter when your number is called/i);
    tx.close();
  });

  it("returns to idle automatically after a completed transaction", async () => {
    const tx = postFrom("loc-1");
    renderDisplay("loc-1", 80);
    act(() => tx.post(snap("loc-1", buildPaidView({ order_number: "A-9", total_cents: 100, payment_method: "CARD", cash_tendered_cents: null, change_due_cents: null }))));
    expect(await screen.findByTestId("cfd-paid")).toBeInTheDocument();
    expect(await screen.findByTestId("cfd-idle")).toBeInTheDocument();
    tx.close();
  });

  it("returns to idle immediately on cancel or clear", async () => {
    const tx = postFrom("loc-1");
    renderDisplay("loc-1");
    act(() => tx.post(snap("loc-1", txView([line({})]), null, 1)));
    expect(await screen.findByTestId("cfd-transaction")).toBeInTheDocument();
    act(() => tx.post(snap("loc-1", { mode: "idle" }, null, 2)));
    expect(await screen.findByTestId("cfd-idle")).toBeInTheDocument();
    tx.close();
  });

  it("never shows another location's till", async () => {
    const other = postFrom("loc-2");
    renderDisplay("loc-1");
    act(() => other.post(snap("loc-2", txView([line({})]))));
    await new Promise((r) => setTimeout(r, 80));
    expect(screen.queryByTestId("cfd-transaction")).toBeNull();
    expect(screen.getByTestId("cfd-idle")).toBeInTheDocument();
    other.close();
  });
});

describe("till-side paid hold", () => {
  it("holds the confirmation for 8 seconds, then clears", () => {
    expect(CFD_PAID_HOLD_MS).toBe(8000);
    vi.useFakeTimers();
    try {
      const { result } = renderHook(() => usePaidHold());
      act(() => result.current.showPaid({ mode: "paid", orderNumber: "A-1", totalCents: 1, methodLabel: null, cashReceivedCents: null, changeDueCents: null }));
      expect(result.current.paid?.mode).toBe("paid");
      act(() => { vi.advanceTimersByTime(7900); });
      expect(result.current.paid).not.toBeNull();
      act(() => { vi.advanceTimersByTime(200); });
      expect(result.current.paid).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});
