import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { TouchKeyboardProvider } from "@/lib/touch-keyboard";
import { __resetPrintQueueForTests } from "@/lib/printQueue";
import { __resetSafeStorageForTests } from "@/lib/safe-storage";

/**
 * Pos.tsx: after a saved sale, kitchen slips are printed automatically when
 * posSettings.print_kitchen_receipt is on, split per kitchen_ticket_mode,
 * AFTER the customer receipt (one shared print queue), exactly once per order.
 * When the setting is off, nothing extra prints (existing tenants unchanged).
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
    user: { id: "user-1", email: null, staff_name: "Till 1", role: "STAFF", business_id: "biz-aicha", business_name: "Ai-CHA" },
  }),
}));

import Pos from "@/pages/Pos";

const MENU_ITEM = {
  id: "item-1", category_id: null, name: "Ai-Scream", description: null, price_cents: 1200, currency: "ZAR",
  options_json: null, add_ons: [], is_active: true, sort_order: 0, image_url: null, requires_preparation: true,
};
const TILL_OPEN = {
  id: "till-1", status: "OPEN", opening_float_cents: 0, expected_cash_cents: null, counted_cash_cents: null,
  variance_cents: null, opened_at: "2026-12-23T08:00:00Z", closed_at: null,
};

let settings: Record<string, unknown>;

const CREATED_ORDER = {
  id: "order-k1", order_number: "BO-000101", status: "NEW", payment_status: "PAID", payment_required: false,
  payment_method: "CASH", payment_reference: null, payment_link_url: null, paid_at: "2026-12-23T10:00:00Z",
  order_mode: "PICKUP", table_number: null, source: "POS", cash_tendered_cents: 6000, change_due_cents: 0,
  till_session_id: "till-1", created_by_user_id: "user-1", refund_reference: null, refund_amount_cents: null,
  refunded_at: null, customer_name: null, phone_number: null, delivery_address: null,
  items: [{
    id: "li-1", name_snapshot: "Ai-Scream", unit_price_cents: 1200, quantity: 5, line_total_cents: 6000,
    options_snapshot: null, add_ons_snapshot: null,
    selected_options_snapshot: [{ group_name: "Ice cream flavour", option_name: "Vanilla", price_delta_cents: 0 }],
    removed_ingredients_snapshot: null, special_instructions: null,
  }],
  subtotal_cents: 6000, delivery_fee_cents: 0, discount_cents: 0, tax_cents: 0, discount_reason: null,
  total_cents: 6000, currency: "ZAR", estimated_ready_at: null, confirmed_at: null, accepted_at: null,
  ready_at: null, completed_at: null, special_instructions: null, cancelled_reason: null,
  created_at: "2026-12-23T10:00:00Z", updated_at: "2026-12-23T10:00:00Z",
};

const RECEIPT_DOC = {
  document_type: "CUSTOMER_RECEIPT", paper_width_mm: 58, columns: 32, currency: "ZAR", copies: 1,
  header: { trading_name: "Ai-CHA Ice Cream & Tea", franchise_name: null, branch_name: "Dubai Souk - Stall 5", address: null,
    phone: null, vat_number: null, registration_number: null, logo_url: null, extra_lines: [] },
  meta: { order_number: "BO-000101", issued_at: "2026-12-23T10:00:00+00:00", issued_at_local: "2026-12-23 12:00",
    cashier_name: "Till 1", order_type: "Takeaway", table_number: null, customer_name: null, till_session_reference: null,
    reprint_count: 0, last_reprinted_at: null },
  lines: [{ quantity: 5, name: "Ai-Scream", unit_amount_cents: 1200, unit_amount_display: "R12.00", amount_cents: 6000,
    amount_display: "R60.00", modifiers: [{ label: "Vanilla", amount_cents: null, amount_display: null }], note: null }],
  totals: { subtotal_cents: 6000, subtotal_display: "R60.00", discount_cents: 0, discount_display: null, discount_reason: null,
    loyalty_discount_cents: 0, loyalty_discount_display: null, loyalty_reward_name: null, loyalty_points_redeemed: 0,
    delivery_fee_cents: 0, delivery_fee_display: null, vat_cents: 0, vat_display: null, vat_rate_basis_points: 0,
    vat_inclusive: true, total_cents: 6000, total_display: "R60.00" },
  payment: { method: "CASH", status: "PAID", cash_tendered_cents: 6000, cash_tendered_display: "R60.00", change_due_cents: 0,
    change_due_display: "R0.00", reference: null, refund_amount_cents: null, refund_amount_display: null },
  footer: { message: "Thanks! Please come again!", qr_data: null, show_vat_invoice_label: false },
  banner: null,
};

type PrintSnapshot = { receipt: boolean; kitchenSlips: number; texts: string[] };
let prints: PrintSnapshot[];

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  __resetSafeStorageForTests();
  __resetPrintQueueForTests();
  prints = [];
  settings = {
    cash_enabled: true, card_enabled: false, other_payment_enabled: false, table_number_required: false,
    delivery_fee_cents: 0, max_staff_discount_cents: 0, vat_registered: false, vat_rate_basis_points: 0,
    vat_inclusive_pricing: true, receipt_paper_width_mm: 58, receipt_auto_print: true, receipt_copies: 1,
    print_kitchen_receipt: true, kitchen_ticket_mode: "PER_UNIT", inventory_enabled: false,
    digital_receipts_enabled: false, staff_live_orders_tab_enabled: true, staff_wastage_tab_enabled: false,
    staff_stocktake_tab_enabled: false,
  };
  getMock.mockImplementation((path: string) => {
    if (path === "/v1/business/menu/categories") return Promise.resolve([]);
    if (path === "/v1/business/menu/items") return Promise.resolve([MENU_ITEM]);
    if (path === "/v1/business/pos/till/current") return Promise.resolve(TILL_OPEN);
    if (path === "/v1/business/pos/settings") return Promise.resolve(settings);
    // The receipt arrives AFTER a delay, so a naive implementation would print the kitchen slips first / overlapping.
    if (path.startsWith("/v1/business/receipts/orders/")) return new Promise((r) => setTimeout(() => r(RECEIPT_DOC), 60));
    if (String(path).endsWith("/variants")) return Promise.resolve([]);
    return Promise.reject(new Error(`Unmocked GET ${path}`));
  });
  postMock.mockImplementation((path: string) =>
    path === "/v1/business/pos/orders" ? Promise.resolve(CREATED_ORDER) : Promise.reject(new Error(`Unmocked POST ${path}`)),
  );
  window.print = vi.fn(() => {
    const slips = Array.from(document.querySelectorAll('[data-testid="kitchen-ticket"]'));
    prints.push({
      receipt: !!document.querySelector(".customer-receipt"),
      kitchenSlips: slips.length,
      texts: slips.map((s) => s.textContent ?? ""),
    });
  });
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

async function ringUpAndPay() {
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
  fireEvent.click(await screen.findByText("Ai-Scream"));
  fireEvent.click(await screen.findByRole("button", { name: /Checkout/ }));
  fireEvent.click(await screen.findByRole("button", { name: /Cash/ }));
  fireEvent.click(await screen.findByRole("button", { name: "Exact" }));
  fireEvent.click(await screen.findByRole("button", { name: "Complete sale" }));
  await screen.findByText("Sale complete");
}

describe("POS kitchen slips after a sale", () => {
  it("prints the receipt first, then the kitchen slips (PER_UNIT: 5 units = 5 slips) — never on the same page", async () => {
    await ringUpAndPay();
    await waitFor(() => expect(prints).toHaveLength(2), { timeout: 3000 });
    expect(prints[0]).toMatchObject({ receipt: true, kitchenSlips: 0 });
    expect(prints[1].receipt).toBe(false);
    expect(prints[1].kitchenSlips).toBe(5);
    expect(prints[1].texts[0]).toContain("KITCHEN 1 of 5");
    expect(prints[1].texts[4]).toContain("KITCHEN 5 of 5");
    expect(prints[1].texts[0]).toContain("#BO-000101");
    expect(prints[1].texts[0]).toContain("1 x Ai-Scream");
    expect(prints[1].texts[0]).toContain("Ice cream flavour: Vanilla");
    expect(prints[1].texts[0]).not.toContain("REPRINT");
    expect(postMock).toHaveBeenCalledTimes(1);
  });

  it("PER_LINE prints the five identical cones as one slip with quantity 5", async () => {
    settings.kitchen_ticket_mode = "PER_LINE";
    await ringUpAndPay();
    await waitFor(() => expect(prints).toHaveLength(2), { timeout: 3000 });
    expect(prints[1].kitchenSlips).toBe(1);
    expect(prints[1].texts[0]).toContain("5 x Ai-Scream");
  });

  it("CONSOLIDATED mode chosen: one slip, and the kitchen slip carries no prices", async () => {
    settings.kitchen_ticket_mode = "CONSOLIDATED";
    await ringUpAndPay();
    await waitFor(() => expect(prints).toHaveLength(2), { timeout: 3000 });
    expect(prints[1].kitchenSlips).toBe(1);
    expect(prints[1].texts[0]).not.toMatch(/Total|R\s?\d|60\.00/);
  });

  it.each([
    ["an older backend without kitchen_ticket_mode", undefined],
    ["a tenant that has not chosen a mode (null)", null],
  ])("%s: printing on but no automatic kitchen slip (opt-in)", async (_label, mode) => {
    if (mode === undefined) delete settings.kitchen_ticket_mode;
    else settings.kitchen_ticket_mode = mode;
    await ringUpAndPay();
    await waitFor(() => expect(prints).toHaveLength(1), { timeout: 3000 });
    await new Promise((r) => setTimeout(r, 400));
    expect(prints).toHaveLength(1);
    expect(prints[0]).toMatchObject({ receipt: true, kitchenSlips: 0 });
  });

  it("with print_kitchen_receipt off, only the receipt prints (existing tenants unchanged)", async () => {
    settings.print_kitchen_receipt = false;
    await ringUpAndPay();
    await waitFor(() => expect(prints).toHaveLength(1), { timeout: 3000 });
    await new Promise((r) => setTimeout(r, 300));
    expect(prints).toHaveLength(1);
    expect(prints[0].receipt).toBe(true);
  });

  it("a kitchen printer error shows a retry that never re-submits the sale", async () => {
    let calls = 0;
    window.print = vi.fn(() => {
      calls += 1;
      if (document.querySelector('[data-testid="kitchen-ticket"]') && calls === 2) throw new Error("printer offline");
    });
    await ringUpAndPay();
    await screen.findByText("Kitchen tickets did not print");
    fireEvent.click(screen.getByRole("button", { name: "Print kitchen tickets" }));
    await waitFor(() => expect(calls).toBe(3), { timeout: 3000 });
    await waitFor(() => expect(screen.queryByText("Kitchen tickets did not print")).toBeNull());
    expect(postMock).toHaveBeenCalledTimes(1);
  });
});
