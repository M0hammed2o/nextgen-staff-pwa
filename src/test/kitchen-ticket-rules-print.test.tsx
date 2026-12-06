import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup, waitFor, act } from "@testing-library/react";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { TouchKeyboardProvider } from "@/lib/touch-keyboard";
import { OfflineContext, countEntries, type OfflineContextValue } from "@/lib/offline/offline-context";
import { OfflineQueue } from "@/lib/offline/queue";
import { MemoryStore } from "@/lib/offline/store";
import { trainingStore } from "@/lib/offline/training";
import type { QueueEntry } from "@/lib/offline/types";
import { __resetPrintQueueForTests } from "@/lib/printQueue";
import { __resetSafeStorageForTests } from "@/lib/safe-storage";
import { useKitchenTicketPrinter } from "@/components/KitchenTickets";
import { buildKitchenTicketRules } from "@/lib/kitchenTickets";
import { getKitchenPrintRecord } from "@/lib/kitchenPrintLog";
import type { Order } from "@/types";

/**
 * Per-product / per-category kitchen ticket rules, end to end in the till:
 * online sale, offline cash sale, order-screen print and REPRINT #n, practice
 * mode. The menu (GET /menu/items, /menu/categories) carries the overrides;
 * the cone item is CONSOLIDATED, both drink categories PER_UNIT. Synthetic data.
 */

const getMock = vi.fn();
const postMock = vi.fn();

vi.mock("@/lib/api", () => ({
  apiClient: {
    get: (...args: unknown[]) => getMock(...args),
    post: (...args: unknown[]) => postMock(...args),
  },
}));

vi.mock("@/lib/auth", () => ({
  useAuth: () => ({
    user: { id: "user-1", email: null, staff_name: "Till 1", role: "STAFF", business_id: "biz-rules", business_name: "Cone & Tea" },
  }),
}));

import Pos from "@/pages/Pos";
import OrderDetail from "@/pages/OrderDetail";

const base = { description: null, currency: "ZAR", options_json: null, add_ons: [], is_active: true, sort_order: 0, image_url: null, requires_preparation: true };
const MENU_ITEMS = [
  { ...base, id: "item-cone", category_id: "cat-ice", name: "Ice cream cone", price_cents: 3000, kitchen_ticket_mode: "CONSOLIDATED" },
  { ...base, id: "item-milktea", category_id: "cat-tea", name: "Milk tea", price_cents: 2500, kitchen_ticket_mode: null },
  { ...base, id: "item-lemonade", category_id: "cat-juice", name: "Lemonade", price_cents: 1500, kitchen_ticket_mode: null },
];
const CATEGORIES = [
  { id: "cat-ice", name: "Ice cream", description: null, sort_order: 0, is_active: true, kitchen_ticket_mode: null },
  { id: "cat-tea", name: "Teas", description: null, sort_order: 1, is_active: true, kitchen_ticket_mode: "PER_UNIT" },
  { id: "cat-juice", name: "Juices", description: null, sort_order: 2, is_active: true, kitchen_ticket_mode: "PER_UNIT" },
];
const TILL_OPEN = {
  id: "till-1", status: "OPEN", opening_float_cents: 0, expected_cash_cents: null, counted_cash_cents: null,
  variance_cents: null, opened_at: "2026-12-23T08:00:00Z", closed_at: null,
};

const opt = (group: string, value: string) => ({ group_name: group, option_name: value, price_delta_cents: 0 });
const orderLine = (id: string, menuItemId: string, name: string, quantity: number, options: ReturnType<typeof opt>[] = []) => ({
  id, menu_item_id: menuItemId, name_snapshot: name, unit_price_cents: 1000, quantity, line_total_cents: 1000 * quantity,
  options_snapshot: null, add_ons_snapshot: null, selected_options_snapshot: options, removed_ingredients_snapshot: null,
  special_instructions: null,
});

// 3 x vanilla cone + 2 x sea-salt cone, 2 milk teas with different sugar, 1 lemonade (the client's example).
const ACCEPTANCE_ORDER = {
  id: "order-acc", order_number: "BO-000500", status: "NEW", payment_status: "PAID", payment_required: false,
  payment_method: "CASH", payment_reference: null, payment_link_url: null, paid_at: "2026-12-23T10:00:00Z",
  order_mode: "PICKUP", table_number: null, source: "POS", cash_tendered_cents: 21500, change_due_cents: 0,
  till_session_id: "till-1", created_by_user_id: "user-1", refund_reference: null, refund_amount_cents: null,
  refunded_at: null, customer_name: null, phone_number: null, delivery_address: null,
  items: [
    orderLine("l1", "item-cone", "Ice cream cone", 3, [opt("Flavour", "Vanilla")]),
    orderLine("l2", "item-cone", "Ice cream cone", 2, [opt("Flavour", "Sea salt")]),
    orderLine("l3", "item-milktea", "Milk tea", 1, [opt("Sugar level", "50%")]),
    orderLine("l4", "item-milktea", "Milk tea", 1, [opt("Sugar level", "0%")]),
    orderLine("l5", "item-lemonade", "Lemonade", 1),
  ],
  subtotal_cents: 8000, delivery_fee_cents: 0, discount_cents: 0, tax_cents: 0, discount_reason: null,
  total_cents: 8000, currency: "ZAR", estimated_ready_at: null, confirmed_at: null, accepted_at: null,
  ready_at: null, completed_at: null, special_instructions: null, cancelled_reason: null,
  created_at: "2026-12-23T10:00:00Z", updated_at: "2026-12-23T10:00:00Z",
};

const RECEIPT_DOC = {
  document_type: "CUSTOMER_RECEIPT", paper_width_mm: 80, columns: 48, currency: "ZAR", copies: 1,
  header: { trading_name: "Cone & Tea", franchise_name: null, branch_name: null, address: null, phone: null, vat_number: null,
    registration_number: null, logo_url: null, extra_lines: [] },
  meta: { order_number: "BO-000500", issued_at: "2026-12-23T10:00:00+00:00", issued_at_local: "2026-12-23 12:00",
    cashier_name: "Till 1", order_type: "Takeaway", table_number: null, customer_name: null, till_session_reference: null,
    reprint_count: 0, last_reprinted_at: null },
  lines: [{ quantity: 5, name: "Ice cream cone", unit_amount_cents: 1000, unit_amount_display: "R10.00", amount_cents: 5000,
    amount_display: "R50.00", modifiers: [], note: null }],
  totals: { subtotal_cents: 8000, subtotal_display: "R80.00", discount_cents: 0, discount_display: null, discount_reason: null,
    loyalty_discount_cents: 0, loyalty_discount_display: null, loyalty_reward_name: null, loyalty_points_redeemed: 0,
    delivery_fee_cents: 0, delivery_fee_display: null, vat_cents: 0, vat_display: null, vat_rate_basis_points: 0,
    vat_inclusive: true, total_cents: 8000, total_display: "R80.00" },
  payment: { method: "CASH", status: "PAID", cash_tendered_cents: 8000, cash_tendered_display: "R80.00", change_due_cents: 0,
    change_due_display: "R0.00", reference: null, refund_amount_cents: null, refund_amount_display: null },
  footer: { message: null, qr_data: null, show_vat_invoice_label: false },
  banner: null,
};

let settings: Record<string, unknown>;
type PrintSnapshot = { receipts: number; kitchen: string[] };
let prints: PrintSnapshot[];

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  __resetSafeStorageForTests();
  __resetPrintQueueForTests();
  trainingStore.reset();
  prints = [];
  settings = {
    cash_enabled: true, card_enabled: false, other_payment_enabled: false, table_number_required: false,
    delivery_fee_cents: 0, max_staff_discount_cents: 0, vat_registered: false, vat_rate_basis_points: 0,
    vat_inclusive_pricing: true, receipt_paper_width_mm: 80, receipt_auto_print: true, receipt_copies: 1,
    print_kitchen_receipt: true, kitchen_ticket_mode: "PER_LINE", inventory_enabled: false,
    digital_receipts_enabled: false, staff_live_orders_tab_enabled: true, staff_wastage_tab_enabled: false,
    staff_stocktake_tab_enabled: false,
  };
  getMock.mockImplementation((path: string) => {
    if (path === "/v1/business/menu/categories") return Promise.resolve(CATEGORIES);
    if (path === "/v1/business/menu/items" || path === "/v1/business/menu/items?include_inactive=true") return Promise.resolve(MENU_ITEMS);
    if (path === "/v1/business/pos/till/current") return Promise.resolve(TILL_OPEN);
    if (path === "/v1/business/pos/settings") return Promise.resolve(settings);
    if (path === "/v1/business/orders/order-acc") return Promise.resolve(ACCEPTANCE_ORDER);
    if (path.startsWith("/v1/business/receipts/orders/")) return new Promise((r) => setTimeout(() => r(RECEIPT_DOC), 40));
    if (path === "/v1/business/event-access") return Promise.reject({ status: 404, message: "Not found" });
    if (String(path).endsWith("/variants")) return Promise.resolve([]);
    return Promise.reject(new Error(`Unmocked GET ${path}`));
  });
  postMock.mockImplementation((path: string) =>
    path === "/v1/business/pos/orders" ? Promise.resolve(ACCEPTANCE_ORDER) : Promise.reject(new Error(`Unmocked POST ${path}`)),
  );
  window.print = vi.fn(() => {
    prints.push({
      receipts: document.querySelectorAll(".customer-receipt").length,
      kitchen: Array.from(document.querySelectorAll('[data-testid="kitchen-ticket"]')).map((s) => s.textContent ?? ""),
    });
  });
});

afterEach(() => {
  cleanup();
  trainingStore.reset();
  vi.clearAllMocks();
});

function heading(slip: string) {
  return slip.match(/KITCHEN( \d+ of \d+)?/)?.[0] ?? "";
}

function expectAcceptanceSlips(kitchen: string[]) {
  expect(kitchen).toHaveLength(4);
  expect(kitchen.map(heading)).toEqual(["KITCHEN 1 of 4", "KITCHEN 2 of 4", "KITCHEN 3 of 4", "KITCHEN 4 of 4"]);
  // 1: the combined cone ticket lists both flavours with their own quantities
  expect(kitchen[0]).toContain("3 x Ice cream cone");
  expect(kitchen[0]).toContain("Flavour: Vanilla");
  expect(kitchen[0]).toContain("2 x Ice cream cone");
  expect(kitchen[0]).toContain("Flavour: Sea salt");
  expect(kitchen[0]).not.toContain("Milk tea");
  // 2, 3: one ticket per milk tea, each with its own sugar level; 4: the lemonade
  expect(kitchen[1]).toContain("1 x Milk tea");
  expect(kitchen[1]).toContain("Sugar level: 50%");
  expect(kitchen[2]).toContain("Sugar level: 0%");
  expect(kitchen[3]).toContain("1 x Lemonade");
  expect(kitchen[3]).not.toContain("cone");
}

function renderPos(offline?: OfflineContextValue) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const tree = (
    <MemoryRouter initialEntries={["/pos"]}>
      <QueryClientProvider client={qc}>
        <TouchKeyboardProvider>
          <Pos />
        </TouchKeyboardProvider>
      </QueryClientProvider>
    </MemoryRouter>
  );
  render(offline ? <OfflineContext.Provider value={offline}>{tree}</OfflineContext.Provider> : tree);
}

async function payCash(taps: string[]) {
  for (const name of taps) fireEvent.click(await screen.findByText(name));
  fireEvent.click(await screen.findByRole("button", { name: /Checkout/ }));
  fireEvent.click(await screen.findByRole("button", { name: /Cash/ }));
  fireEvent.click(await screen.findByRole("button", { name: "Exact" }));
  fireEvent.click(await screen.findByRole("button", { name: "Complete sale" }));
}

function offlineValue(online: boolean, queue: OfflineQueue): OfflineContextValue {
  return {
    available: true, online, entries: [] as QueueEntry[], counts: countEntries([]), authRequired: false,
    syncNow: async () => undefined,
    enqueueSale: (payload) => queue.enqueueSale({ businessId: "biz-rules", staffId: "user-1", payload }),
    retry: async () => undefined, discard: async () => undefined,
  };
}

describe("online sale (acceptance example)", () => {
  it("prints ONE customer receipt, then exactly 4 kitchen tickets: 1 combined cone ticket, 2 milk teas, 1 lemonade", async () => {
    renderPos();
    await payCash(["Lemonade"]);
    await screen.findByText("Sale complete");
    await waitFor(() => expect(prints).toHaveLength(2), { timeout: 3000 });
    expect(prints[0]).toEqual({ receipts: 1, kitchen: [] });
    expect(prints[1].receipts).toBe(0);
    expectAcceptanceSlips(prints[1].kitchen);
    expect(getMock.mock.calls.filter(([p]) => String(p).startsWith("/v1/business/receipts/orders/"))).toHaveLength(1);
    expect(getKitchenPrintRecord("biz-rules", "order-acc")?.prints).toBe(1);
  });

  it("a business that has not chosen a mode prints no kitchen ticket automatically, overrides or not", async () => {
    settings.kitchen_ticket_mode = null;
    renderPos();
    await payCash(["Lemonade"]);
    await screen.findByText("Sale complete");
    await waitFor(() => expect(prints).toHaveLength(1), { timeout: 3000 });
    await new Promise((r) => setTimeout(r, 300));
    expect(prints).toEqual([{ receipts: 1, kitchen: [] }]);
  });
});

describe("offline cash sale", () => {
  it("resolves the same overrides from the cached menu: 2 cones on one ticket, 2 lemonades on one ticket each", async () => {
    const queue = new OfflineQueue(new MemoryStore());
    renderPos(offlineValue(false, queue));
    await payCash(["Ice cream cone", "Ice cream cone", "Lemonade", "Lemonade"]);
    await screen.findByTestId("local-sale-overlay");
    await waitFor(() => expect(prints).toHaveLength(1), { timeout: 3000 });
    const entry = (await queue.list())[0];
    const kitchen = prints[0].kitchen;
    expect(kitchen.map(heading)).toEqual(["KITCHEN 1 of 3", "KITCHEN 2 of 3", "KITCHEN 3 of 3"]);
    expect(kitchen.every((s) => s.includes("OFFLINE SALE") && s.includes(`#${entry.local_ref}`))).toBe(true);
    expect(kitchen[0]).toContain("2 x Ice cream cone");
    expect(kitchen[1]).toContain("1 x Lemonade");
    expect(kitchen[2]).toContain("1 x Lemonade");
    expect(postMock).not.toHaveBeenCalled();
  });
});

describe("practice mode", () => {
  for (const online of [true, false]) {
    it(`a practice sale (${online ? "online" : "offline"}) prints no kitchen ticket, whatever the overrides`, async () => {
      trainingStore.setActive(true);
      const queue = new OfflineQueue(new MemoryStore());
      renderPos(offlineValue(online, queue));
      await payCash(["Ice cream cone", "Lemonade"]);
      await screen.findByText("Practice sale — not real");
      await new Promise((r) => setTimeout(r, 400));
      expect(window.print).not.toHaveBeenCalled();
      expect(prints).toHaveLength(0);
      expect(postMock).not.toHaveBeenCalled();
      expect(await queue.list()).toHaveLength(0);
    });
  }
});

describe("order screen: manual print and REPRINT #n", () => {
  function renderOrderDetail() {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <MemoryRouter initialEntries={["/orders/order-acc"]}>
        <QueryClientProvider client={qc}>
          <TouchKeyboardProvider>
            <Routes>
              <Route path="/orders/:orderId" element={<OrderDetail />} />
            </Routes>
          </TouchKeyboardProvider>
        </QueryClientProvider>
      </MemoryRouter>,
    );
  }

  it("prints the 4 tickets, then reprints all 4 labelled REPRINT #1 with the same split", async () => {
    renderOrderDetail();
    const button = await screen.findByRole("button", { name: "Print Kitchen Tickets" });
    await waitFor(() => expect(button).not.toBeDisabled());
    fireEvent.click(button);
    await waitFor(() => expect(prints).toHaveLength(1), { timeout: 3000 });
    expectAcceptanceSlips(prints[0].kitchen);
    expect(prints[0].kitchen.some((s) => s.includes("REPRINT"))).toBe(false);

    fireEvent.click(await screen.findByRole("button", { name: "Reprint Kitchen Tickets" }));
    await waitFor(() => expect(prints).toHaveLength(2), { timeout: 3000 });
    expectAcceptanceSlips(prints[1].kitchen);
    expect(prints[1].kitchen.every((s) => s.includes("REPRINT #1"))).toBe(true);
    // The order screen asks for inactive products too, so a product switched off since still resolves.
    expect(getMock).toHaveBeenCalledWith("/v1/business/menu/items?include_inactive=true");
  });

  it("without a chosen business mode it does not even load the menu and prints the one combined slip, as before", async () => {
    settings.kitchen_ticket_mode = null;
    renderOrderDetail();
    const button = await screen.findByRole("button", { name: "Print Kitchen Tickets" });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 50));
    });
    fireEvent.click(button);
    await waitFor(() => expect(prints).toHaveLength(1), { timeout: 3000 });
    expect(prints[0].kitchen).toHaveLength(1);
    expect(heading(prints[0].kitchen[0])).toBe("KITCHEN");
    expect(prints[0].kitchen[0]).toContain("1 x Lemonade");
    expect(getMock.mock.calls.some(([p]) => String(p).startsWith("/v1/business/menu/"))).toBe(false);
  });

  it("if the menu cannot be loaded it still prints (business mode only) and says the product settings were not applied", async () => {
    const original = getMock.getMockImplementation()!;
    getMock.mockImplementation((path: string) =>
      String(path).startsWith("/v1/business/menu/") ? Promise.reject({ status: 500, message: "boom" }) : original(path),
    );
    renderOrderDetail();
    expect(await screen.findByTestId("kitchen-rules-unavailable")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Print Kitchen Tickets" }));
    await waitFor(() => expect(prints).toHaveLength(1), { timeout: 3000 });
    // business mode PER_LINE for every line: 5 distinct lines = 5 tickets
    expect(prints[0].kitchen).toHaveLength(5);
  });
});

describe("useKitchenTicketPrinter with rules", () => {
  const rules = buildKitchenTicketRules(MENU_ITEMS, CATEGORIES);

  function Harness({ mode }: { mode: unknown }) {
    const p = useKitchenTicketPrinter({ businessId: "biz-rules", paperWidthMm: 80, mode, rules });
    return (
      <div>
        <button onClick={() => void p.printKitchenTickets(ACCEPTANCE_ORDER as unknown as Order, "auto")}>auto</button>
        <button onClick={() => void p.printKitchenTickets(ACCEPTANCE_ORDER as unknown as Order, "manual")}>manual</button>
        {p.kitchenPrintElement}
      </div>
    );
  }

  async function flush() {
    await new Promise((r) => setTimeout(r, 150));
    await act(async () => {});
  }

  it("auto, then two manual prints: the same 4 tickets, then REPRINT #1, then REPRINT #2 on every ticket", async () => {
    render(<Harness mode="PER_UNIT" />);
    fireEvent.click(screen.getByText("auto"));
    await flush();
    fireEvent.click(screen.getByText("auto")); // duplicate auto request: ignored
    await flush();
    fireEvent.click(screen.getByText("manual"));
    await flush();
    fireEvent.click(screen.getByText("manual"));
    await flush();
    expect(prints).toHaveLength(3);
    prints.forEach((p) => expectAcceptanceSlips(p.kitchen));
    expect(prints[0].kitchen.some((s) => s.includes("REPRINT"))).toBe(false);
    expect(prints[1].kitchen.every((s) => s.includes("REPRINT #1"))).toBe(true);
    expect(prints[2].kitchen.every((s) => s.includes("REPRINT #2"))).toBe(true);
  });

  it.each([[null], [undefined], ["per_unit"]])("business mode %s: overrides ignored, one combined slip", async (mode) => {
    render(<Harness mode={mode} />);
    fireEvent.click(screen.getByText("manual"));
    await flush();
    expect(prints).toHaveLength(1);
    expect(prints[0].kitchen).toHaveLength(1);
  });
});
