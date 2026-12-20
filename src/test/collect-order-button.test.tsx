import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent, waitFor } from "@testing-library/react";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { TouchKeyboardProvider } from "@/lib/touch-keyboard";

const getMock = vi.fn();
const postMock = vi.fn();

vi.mock("@/lib/api", () => ({
  apiClient: {
    get: (...a: unknown[]) => getMock(...a),
    post: (...a: unknown[]) => postMock(...a),
    patch: vi.fn(),
  },
}));

let mockCode = "AI-CHA";
vi.mock("@/lib/auth", () => ({
  useAuth: () => ({
    user: { id: "u1", email: null, staff_name: "T", role: "STAFF", business_id: "b1", business_name: "X" },
    savedBusiness: { business_id: "b1", business_code: mockCode, business_name: "X" },
  }),
}));

import OrderDetail from "@/pages/OrderDetail";
import { collectSteps, usesCollectedOrderButton } from "@/components/CollectOrderButton";

let order: Record<string, unknown>;
function baseOrder(over: Record<string, unknown> = {}) {
  return {
    id: "order-1", order_number: "A-1", status: "ACCEPTED", payment_status: "PAID", payment_required: false,
    payment_method: "CASH", payment_reference: null, payment_link_url: null, paid_at: null,
    order_mode: "PICKUP", table_number: null, source: "POS", cash_tendered_cents: 5000, change_due_cents: 0,
    till_session_id: "t1", created_by_user_id: "u1", refund_reference: null, refund_amount_cents: null,
    refunded_at: null, customer_name: null, phone_number: null, delivery_address: null, items: [],
    subtotal_cents: 5000, delivery_fee_cents: 0, discount_cents: 0, tax_cents: 0, discount_reason: null,
    total_cents: 5000, currency: "ZAR", estimated_ready_at: null, confirmed_at: null, accepted_at: null,
    ready_at: null, completed_at: null, special_instructions: null, cancelled_reason: null,
    created_at: "2026-12-20T09:00:00Z", updated_at: "2026-12-20T09:00:00Z", ...over,
  };
}

const POS_SETTINGS = {
  cash_enabled: true, card_enabled: false, other_payment_enabled: false, table_number_required: false,
  delivery_fee_cents: 0, max_staff_discount_cents: 0, vat_registered: false, vat_rate_basis_points: 0,
  vat_inclusive_pricing: true, receipt_paper_width_mm: 80, receipt_auto_print: true, receipt_copies: 1,
  print_kitchen_receipt: true, inventory_enabled: false, digital_receipts_enabled: false,
  staff_live_orders_tab_enabled: true, staff_wastage_tab_enabled: false, staff_stocktake_tab_enabled: false,
};

function renderIt() {
  getMock.mockImplementation((path: string) => {
    if (path === "/v1/business/orders/order-1") return Promise.resolve(order);
    if (path === "/v1/business/pos/settings") return Promise.resolve(POS_SETTINGS);
    return Promise.reject(new Error(`Unmocked GET ${path}`));
  });
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <MemoryRouter initialEntries={["/orders/order-1"]}>
      <QueryClientProvider client={qc}>
        <TouchKeyboardProvider>
          <Routes><Route path="/orders/:orderId" element={<OrderDetail />} /></Routes>
        </TouchKeyboardProvider>
      </QueryClientProvider>
    </MemoryRouter>,
  );
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  mockCode = "AI-CHA";
});

describe("collectSteps / gating", () => {
  it("steps through the backend transition chain in order", () => {
    expect(collectSteps("ACCEPTED", "PICKUP")).toEqual(["IN_PROGRESS", "READY", "COLLECTED"]);
    expect(collectSteps("READY", "PICKUP")).toEqual(["COLLECTED"]);
    expect(collectSteps("ACCEPTED", "DINE_IN")).toEqual(["IN_PROGRESS", "READY", "COMPLETED"]);
    expect(collectSteps("COMPLETED", "PICKUP")).toBeNull();
  });
  it("applies only to POS orders of the Ai-CHA business", () => {
    expect(usesCollectedOrderButton({ source: "POS" }, "AI-CHA")).toBe(true);
    expect(usesCollectedOrderButton({ source: "WEB" }, "AI-CHA")).toBe(false);
    expect(usesCollectedOrderButton({ source: "POS" }, "MOCHACHOS")).toBe(false);
    expect(usesCollectedOrderButton({ source: "POS" }, null)).toBe(false);
  });
});

describe("OrderDetail — Collected Order button", () => {
  it("replaces Update Status for an Ai-CHA walk-in and steps through statuses", async () => {
    order = baseOrder();
    postMock.mockResolvedValue({});
    renderIt();
    const btn = await screen.findByRole("button", { name: "Collected Order" });
    expect(screen.queryByText("Update Status")).not.toBeInTheDocument();
    fireEvent.click(btn);
    await waitFor(() => expect(postMock).toHaveBeenCalledTimes(3));
    expect(postMock.mock.calls.map((c) => c[1])).toEqual([
      { status: "IN_PROGRESS" }, { status: "READY" }, { status: "COLLECTED" },
    ]);
  });

  it("shows the backend error and stops stepping", async () => {
    order = baseOrder();
    postMock.mockResolvedValueOnce({}).mockRejectedValueOnce({ message: "Invalid transition" });
    renderIt();
    fireEvent.click(await screen.findByRole("button", { name: "Collected Order" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Invalid transition");
    expect(postMock).toHaveBeenCalledTimes(2);
  });

  it("is disabled for an unpaid walk-in", async () => {
    order = baseOrder({ payment_status: "UNPAID" });
    renderIt();
    expect(await screen.findByRole("button", { name: "Collected Order" })).toBeDisabled();
  });

  it("keeps Update Status for online (WEB) orders", async () => {
    order = baseOrder({ source: "WEB", status: "NEW" });
    renderIt();
    expect(await screen.findByText("Update Status")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Collected Order" })).not.toBeInTheDocument();
  });

  it("keeps Update Status for other businesses' POS orders", async () => {
    mockCode = "MOCHACHOS";
    order = baseOrder();
    renderIt();
    expect(await screen.findByText("Update Status")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Collected Order" })).not.toBeInTheDocument();
  });
});
