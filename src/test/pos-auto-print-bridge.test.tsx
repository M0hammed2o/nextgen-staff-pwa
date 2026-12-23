import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { TouchKeyboardProvider } from "@/lib/touch-keyboard";
import { __resetPrintQueueForTests } from "@/lib/printQueue";
import { __resetSafeStorageForTests } from "@/lib/safe-storage";

/**
 * The till, end to end through the real print bridge client (fetch stubbed):
 * what physically leaves for the receipt printer, the label printer and the
 * cash drawer after a sale. Shape taken from the Ai-CHA acceptance order
 * BO-000010: cash, R135.00, 1 ice cream + 3 drinks.
 */

const getMock = vi.fn();
const postMock = vi.fn();
vi.mock("@/lib/api", () => ({ apiClient: { get: (...a: unknown[]) => getMock(...a), post: (...a: unknown[]) => postMock(...a) } }));
vi.mock("@/lib/auth", () => ({
  useAuth: () => ({ user: { id: "user-1", email: null, staff_name: "Till 1", role: "STAFF", business_id: "biz-aicha", business_name: "Ai-CHA" } }),
}));

import Pos from "@/pages/Pos";
import { resetPosPrintingRuntime, setPosPrintingContext, startPosPrinting } from "@/lib/pos-printing/runtime";
import { saveLabelProfile, DEFAULT_LABEL_PROFILE } from "@/lib/pos-printing/label-profile";

const ICE = "item-ice";
const DRINKS = ["item-d1", "item-d2", "item-d3"];
const mkItem = (id: string, name: string, category_id: string, price_cents: number) => ({
  id, category_id, name, description: null, price_cents, currency: "ZAR", options_json: null, add_ons: [], is_active: true,
  sort_order: 0, image_url: null, requires_preparation: true,
});
const ITEMS = [
  mkItem(ICE, "Ai-Scream Cone", "cat-ice", 3500),
  mkItem("item-d1", "Milk Tea", "cat-drinks", 3500),
  mkItem("item-d2", "Iced Coffee", "cat-drinks", 3000),
  mkItem("item-d3", "Real Fruit Tea", "cat-drinks", 3500),
];
const catRow = (id: string, name: string, mode: string | null) => ({ id, name, description: null, sort_order: 0, is_active: true, kitchen_ticket_mode: mode });
const TILL_OPEN = {
  id: "till-1", status: "OPEN", opening_float_cents: 0, expected_cash_cents: null, counted_cash_cents: null,
  variance_cents: null, opened_at: "2026-12-21T06:00:00Z", closed_at: null,
};

const line = (id: string, menuItemId: string, name: string, cents: number, group: string | null, option: string | null) => ({
  id, menu_item_id: menuItemId, name_snapshot: name, unit_price_cents: cents, quantity: 1, line_total_cents: cents,
  options_snapshot: null, add_ons_snapshot: null,
  selected_options_snapshot: group ? [{ group_name: group, option_name: option, price_delta_cents: 0 }] : [],
  removed_ingredients_snapshot: null, special_instructions: null,
});
const orderFor = (method: "CASH" | "CARD") => ({
  id: "order-bo10", order_number: "BO-000010", status: "NEW", payment_status: "PAID", payment_required: false,
  payment_method: method, payment_reference: null, payment_link_url: null, paid_at: "2026-12-21T22:30:00Z",
  order_mode: "PICKUP", table_number: null, source: "POS", cash_tendered_cents: method === "CASH" ? 13500 : null, change_due_cents: 0,
  till_session_id: "till-1", created_by_user_id: "user-1", refund_reference: null, refund_amount_cents: null, refunded_at: null,
  customer_name: null, phone_number: null, delivery_address: null,
  items: [
    line("li-1", ICE, "Ai-Scream Cone", 3500, "Cone flavour", "Vanilla"),
    line("li-2", "item-d1", "Milk Tea", 3500, "Cup size", "Large"),
    line("li-3", "item-d2", "Iced Coffee", 3000, "Cup size", "Medium"),
    line("li-4", "item-d3", "Real Fruit Tea", 3500, "Cup size", "Large"),
  ],
  subtotal_cents: 13500, delivery_fee_cents: 0, discount_cents: 0, tax_cents: 0, discount_reason: null, total_cents: 13500, currency: "ZAR",
  estimated_ready_at: null, confirmed_at: null, accepted_at: null, ready_at: null, completed_at: null, special_instructions: null,
  cancelled_reason: null, created_at: "2026-12-21T22:30:00Z", updated_at: "2026-12-21T22:30:00Z",
});

const rl = (qty: number, name: string, cents: number, mods: string[] = []) => ({
  quantity: qty, name, unit_amount_cents: cents, unit_amount_display: `R${(cents / 100).toFixed(2)}`, amount_cents: cents * qty,
  amount_display: `R${((cents * qty) / 100).toFixed(2)}`, modifiers: mods.map((label) => ({ label, amount_cents: null, amount_display: null })), note: null,
});
const RECEIPT_DOC = {
  document_type: "CUSTOMER_RECEIPT", paper_width_mm: 80, columns: 48, currency: "ZAR", copies: 1,
  header: { trading_name: "Ai-CHA Ice Cream & Tea", franchise_name: null, branch_name: "Dubai Souk", address: null, phone: null, vat_number: null, registration_number: null, logo_url: null, extra_lines: [] },
  meta: { order_number: "BO-000010", issued_at: "2026-12-21T22:30:00+00:00", issued_at_local: "2026-12-21 22:30", cashier_name: "Till 1", order_type: "Takeaway", table_number: null, customer_name: null, till_session_reference: null, reprint_count: 0, last_reprinted_at: null },
  lines: [rl(1, "Ai-Scream Cone", 3500, ["Vanilla"]), rl(1, "Milk Tea", 3500, ["Large"]), rl(1, "Iced Coffee", 3000, ["Medium"]), rl(1, "Real Fruit Tea", 3500, ["Large"])],
  totals: { subtotal_cents: 13500, subtotal_display: "R135.00", discount_cents: 0, discount_display: null, discount_reason: null, loyalty_discount_cents: 0, loyalty_discount_display: null, loyalty_reward_name: null, loyalty_points_redeemed: 0, delivery_fee_cents: 0, delivery_fee_display: null, vat_cents: 0, vat_display: null, vat_rate_basis_points: 0, vat_inclusive: true, total_cents: 13500, total_display: "R135.00" },
  payment: { method: "CASH", status: "PAID", cash_tendered_cents: 13500, cash_tendered_display: "R135.00", change_due_cents: 0, change_due_display: "R0.00", reference: null, refund_amount_cents: null, refund_amount_display: null },
  footer: { message: "Thank you", qr_data: null, show_vat_invoice_label: false },
  banner: null,
};

let settings: Record<string, unknown>;
let categories: unknown[];
let payMethod: "CASH" | "CARD";
let bridgeCalls: Array<{ path: string; body: Record<string, string | number> }>;

const decode = (b64: unknown) => Buffer.from(String(b64), "base64").toString("latin1");
const printsTo = (profile: string) => bridgeCalls.filter((c) => c.path === "/print" && c.body.profile === profile);
const drawerCalls = () => bridgeCalls.filter((c) => c.path === "/drawer");
const receiptJobs = () => printsTo("CUSTOMER_RECEIPT").filter((c) => String(c.body.job_id).startsWith("receipt:"));
const kitchenJobs = () => printsTo("CUSTOMER_RECEIPT").filter((c) => String(c.body.job_id).startsWith("kitchen:"));
const labelJobs = () => printsTo("LABELS");
const settle = () => new Promise((r) => setTimeout(r, 400));

let stop: () => void;

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  __resetSafeStorageForTests();
  __resetPrintQueueForTests();
  localStorage.setItem("ng.printBridge.v1", JSON.stringify({ url: "http://127.0.0.1:9107", token: "0123456789abcdef0123" }));
  bridgeCalls = [];
  payMethod = "CASH";
  categories = [catRow("cat-ice", "Ai-Scream Series", null), catRow("cat-drinks", "Milk Tea", "PER_UNIT")];
  settings = {
    cash_enabled: true, card_enabled: true, other_payment_enabled: false, table_number_required: false, delivery_fee_cents: 0,
    max_staff_discount_cents: 0, vat_registered: false, vat_rate_basis_points: 0, vat_inclusive_pricing: true,
    receipt_paper_width_mm: 80, receipt_auto_print: true, receipt_copies: 1, print_kitchen_receipt: true,
    kitchen_ticket_mode: "CONSOLIDATED", inventory_enabled: false, digital_receipts_enabled: false,
    staff_live_orders_tab_enabled: true, staff_wastage_tab_enabled: false, staff_stocktake_tab_enabled: false,
  };
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    bridgeCalls.push({ path: new URL(url).pathname, body: init?.body ? JSON.parse(String(init.body)) : {} });
    return new Response(JSON.stringify({ status: "ok" }), { status: 200 });
  }));
  // ESC/POS 80 mm via bridge, cutter, drawer pin 2; label printer on.
  setPosPrintingContext({
    businessId: "biz-aicha", locationId: "loc-1", registerName: "Till 1",
    locations: [{ id: "loc-1", printer_profile: { protocol: "escpos", paper_width_mm: 80, cutter: true, bridge_printer: "CUSTOMER_RECEIPT", drawer: { enabled: true, pin: 2 } } }],
  });
  resetPosPrintingRuntime();
  saveLabelProfile({ businessId: "biz-aicha", locationId: "loc-1" }, { ...DEFAULT_LABEL_PROFILE, enabled: true });
  stop = startPosPrinting();
  getMock.mockImplementation((path: string) => {
    if (path === "/v1/business/menu/categories") return Promise.resolve(categories);
    if (path === "/v1/business/menu/items") return Promise.resolve(ITEMS);
    if (path === "/v1/business/pos/till/current") return Promise.resolve(TILL_OPEN);
    if (path === "/v1/business/pos/settings") return Promise.resolve(settings);
    if (path.startsWith("/v1/business/receipts/orders/")) return Promise.resolve(RECEIPT_DOC);
    if (String(path).endsWith("/variants")) return Promise.resolve([]);
    return Promise.reject(new Error(`Unmocked GET ${path}`));
  });
  postMock.mockImplementation((path: string) =>
    path === "/v1/business/pos/orders" ? Promise.resolve(orderFor(payMethod)) : Promise.reject(new Error(`Unmocked POST ${path}`)),
  );
  window.print = vi.fn();
});

afterEach(() => {
  stop();
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

async function sell(method: "CASH" | "CARD") {
  payMethod = method;
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <MemoryRouter initialEntries={["/pos"]}>
      <QueryClientProvider client={queryClient}>
        <TouchKeyboardProvider>
          <Pos />
        </TouchKeyboardProvider>
      </QueryClientProvider>
    </MemoryRouter>,
  );
  fireEvent.click(await screen.findByText("Ai-Scream Cone"));
  fireEvent.click(await screen.findByRole("button", { name: /Checkout/ }));
  if (method === "CASH") {
    fireEvent.click(await screen.findByRole("button", { name: /Cash/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Exact" }));
    fireEvent.click(await screen.findByRole("button", { name: "Complete sale" }));
  } else {
    fireEvent.click(await screen.findByRole("button", { name: /Card/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Confirm approved" }));
  }
  await screen.findByText("Sale complete");
}

describe("automatic printing after a sale: BO-000010 (1 ice cream + 3 drinks), label printer on", () => {
  it("cash: 1 receipt with 4 lines, 3 labels 1/3..3/3, 1 consolidated slip with only the ice cream and no prices, 1 drawer pulse", async () => {
    await sell("CASH");
    await waitFor(() => expect(receiptJobs().length + kitchenJobs().length + labelJobs().length).toBe(5), { timeout: 4000 });
    await waitFor(() => expect(drawerCalls()).toHaveLength(1));
    await settle();

    // 1 customer receipt, all four products, order number and amounts together as "R35.00"
    expect(receiptJobs()).toHaveLength(1);
    const receipt = decode(receiptJobs()[0].body.data_base64);
    for (const n of ["Ai-Scream Cone", "Milk Tea", "Iced Coffee", "Real Fruit Tea", "BO-000010"]) expect(receipt).toContain(n);
    expect(receipt.match(/ 1 +R\d+\.\d\d$/gm)).toHaveLength(4);
    expect(receipt).toMatch(/R135\.00\n/);
    // every printed line is at most 48 columns; separators are exactly 48
    const rows = receipt.split("\n").map((r) => r.replace(/[\x00-\x1f\x7f-\xff]+/g, (m) => (m.includes("\x1b") || m.includes("\x1d") ? "" : m)));
    expect(receipt).toContain("-".repeat(42) + "\n");
    expect(receipt).not.toContain("-".repeat(43));
    expect(receipt).not.toContain("-".repeat(49));
    expect(rows.length).toBeGreaterThan(8);
    // time in Africa/Johannesburg (22:30 UTC = 00:30 next day), not the device zone
    expect(receipt).toContain("2026-12-22 00:30");
    expect(receipt).not.toContain("22:30");

    // 1 consolidated kitchen slip: ice cream only, no drinks, no prices, not "1 of 4"
    expect(kitchenJobs()).toHaveLength(1);
    const slip = decode(kitchenJobs()[0].body.data_base64);
    expect(slip).toMatch(/AI-SCREAM CONE\n[^\n]{0,8} {4}Qty: 1\n/);
    for (const n of ["Milk Tea", "Iced Coffee", "Real Fruit Tea"]) expect(slip.toUpperCase()).not.toContain(n.toUpperCase());
    expect(slip).not.toMatch(/R ?\d|TOTAL/);
    expect(slip).toContain("KITCHEN\n");
    expect(slip).toContain("2026-12-22 00:30");

    // 3 drink labels to the label printer, numbered 1/3, 2/3, 3/3
    expect(labelJobs()).toHaveLength(3);
    const labels = labelJobs().map((c) => decode(c.body.data_base64));
    for (const [i, l] of labels.entries()) {
      expect(l).toContain(`${i + 1}/3`);
      expect(l).toContain("#BO-000010");
    }
    expect(labels.join("")).toContain("Milk Tea");
    expect(labels.join("")).toContain("Iced Coffee");
    expect(labels.join("")).toContain("Real Fruit Tea");
    expect(labels.join("")).not.toContain("Ai-Scream");

    // drawer: exactly one pulse, after the confirmed cash payment
    expect(drawerCalls()).toHaveLength(1);
    expect(drawerCalls()[0].body).toMatchObject({ profile: "CUSTOMER_RECEIPT", pin: 2 });
    expect(postMock).toHaveBeenCalledTimes(1);
  });

  it("card: the same documents print automatically and the drawer is not pulsed", async () => {
    await sell("CARD");
    await waitFor(() => expect(receiptJobs().length + kitchenJobs().length + labelJobs().length).toBe(5), { timeout: 4000 });
    await settle();
    expect(receiptJobs()).toHaveLength(1);
    expect(kitchenJobs()).toHaveLength(1);
    expect(labelJobs()).toHaveLength(3);
    expect(drawerCalls()).toHaveLength(0);
  });

  it("a receipt reprint (staff taps Print) prints the receipt only and never pulses the drawer again", async () => {
    await sell("CASH");
    await waitFor(() => expect(receiptJobs().length + kitchenJobs().length + labelJobs().length).toBe(5), { timeout: 4000 });
    await waitFor(() => expect(drawerCalls()).toHaveLength(1));
    fireEvent.click(await screen.findByRole("button", { name: "Print" }));
    await waitFor(() => expect(receiptJobs()).toHaveLength(2), { timeout: 4000 });
    await settle();
    expect(drawerCalls()).toHaveLength(1);
    expect(kitchenJobs()).toHaveLength(1);
    expect(labelJobs()).toHaveLength(3);
    expect(postMock).toHaveBeenCalledTimes(1);
  });

  it("the business mode not chosen (null) does not stop a label till: drink categories still become labels", async () => {
    settings.kitchen_ticket_mode = null;
    await sell("CASH");
    await waitFor(() => expect(receiptJobs().length + kitchenJobs().length + labelJobs().length).toBe(5), { timeout: 4000 });
    expect(labelJobs()).toHaveLength(3);
    expect(kitchenJobs()).toHaveLength(1);
  });

  it("print_kitchen_receipt off: only the receipt (and the drawer) go out, no slip and no labels", async () => {
    settings.print_kitchen_receipt = false;
    await sell("CASH");
    await waitFor(() => expect(receiptJobs()).toHaveLength(1), { timeout: 4000 });
    await settle();
    expect(kitchenJobs()).toHaveLength(0);
    expect(labelJobs()).toHaveLength(0);
  });
});

describe("clients WITHOUT a label printer keep today's kitchen ticket behaviour", () => {
  beforeEach(() => {
    saveLabelProfile({ businessId: "biz-aicha", locationId: "loc-1" }, { ...DEFAULT_LABEL_PROFILE, enabled: false });
  });

  it("label profile off: drinks stay per-drink ESC/POS slips (1 consolidated + 3), no labels", async () => {
    await sell("CASH");
    await waitFor(() => expect(kitchenJobs()).toHaveLength(4), { timeout: 4000 });
    await settle();
    expect(labelJobs()).toHaveLength(0);
    const texts = kitchenJobs().map((c) => decode(c.body.data_base64));
    expect(texts[0]).toContain("KITCHEN 1 of 4");
    expect(texts.filter((t) => /MILK TEA|ICED COFFEE|REAL FRUIT TEA/i.test(t))).toHaveLength(3);
    expect(texts.join("")).not.toMatch(/R ?\d|TOTAL/);
  });

  it("label profile off and no business mode chosen: no automatic kitchen print (unchanged opt-in)", async () => {
    settings.kitchen_ticket_mode = null;
    await sell("CASH");
    await waitFor(() => expect(receiptJobs()).toHaveLength(1), { timeout: 4000 });
    await settle();
    expect(kitchenJobs()).toHaveLength(0);
    expect(labelJobs()).toHaveLength(0);
  });
});

void DRINKS;
