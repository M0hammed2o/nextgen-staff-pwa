import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { TouchKeyboardProvider } from "@/lib/touch-keyboard";
import type { Order, POSSettings } from "@/types";

const postMock = vi.fn();
const tillMock = vi.fn();
vi.mock("@/lib/api", () => ({
  apiClient: { get: vi.fn(), post: (...a: unknown[]) => postMock(...a) },
}));
vi.mock("@/lib/till", () => ({
  useCurrentTill: () => tillMock(),
}));

import OrderCard from "@/components/OrderCard";
import StatusActions from "@/components/StatusActions";
import ExternalRefundPanel from "@/components/ExternalRefundPanel";
import PaymentDialog from "@/components/pos/PaymentDialog";
import { onlinePaymentBadge, refundErrorMessage } from "@/lib/online-payment";

function order(over: Partial<Order> = {}): Order {
  return {
    id: "o1", order_number: "BO-000012", status: "NEW", payment_status: "PAID", payment_required: false,
    payment_method: null, payment_reference: null, payment_link_url: null, paid_at: null, order_mode: "PICKUP",
    table_number: null, source: "WEB", cash_tendered_cents: null, change_due_cents: null, till_session_id: null,
    created_by_user_id: null, refund_reference: null, refund_amount_cents: null, refunded_at: null,
    customer_name: "Thandi", phone_number: null, delivery_address: null, items: [], subtotal_cents: 4100,
    delivery_fee_cents: 0, discount_cents: 0, tax_cents: 0, discount_reason: null, total_cents: 4100, currency: "ZAR",
    estimated_ready_at: null, confirmed_at: null, accepted_at: null, ready_at: null, completed_at: null,
    special_instructions: null, cancelled_reason: null,
    created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
    ...over,
  } as Order;
}
const op = (over: Record<string, unknown> = {}) => ({
  provider: "YOCO", status: "PAID", reference: "NG-1", provider_reference: "P1", amount_cents: 4100,
  flag_reason: null, expires_at: null, paid_at: null, ...over,
});

beforeEach(() => { postMock.mockReset(); tillMock.mockReset(); tillMock.mockReturnValue({ data: null, isLoading: false }); });
afterEach(cleanup);

describe("online payment badge", () => {
  it("paid online", () => {
    expect(onlinePaymentBadge(order({ online_payment: op() }))).toEqual({ label: "Paid online", tone: "success" });
  });
  it("pay at collection cash / card", () => {
    expect(onlinePaymentBadge(order({ payment_status: "UNPAID", payment_method: "CASH" }))?.label).toBe("Not paid yet · pays at collection (cash)");
    expect(onlinePaymentBadge(order({ payment_status: "UNPAID", payment_method: "CARD" }))?.label).toBe("Not paid yet · pays at collection (card)");
  });
  it("flagged needs manager, and an unknown status never reads as paid", () => {
    expect(onlinePaymentBadge(order({ online_payment: op({ flag_reason: "DUPLICATE_PAYMENT" }) }))?.label).toBe("Payment flagged — needs manager");
    expect(onlinePaymentBadge(order({ online_payment: op({ status: "WEIRD" }) }))?.label).toBe("Payment flagged — needs manager");
  });
  it("POS sale has no badge", () => {
    expect(onlinePaymentBadge(order({ source: "POS" }))).toBeNull();
  });
  it("renders on the card", () => {
    render(<MemoryRouter><OrderCard order={order({ online_payment: op() })} /></MemoryRouter>);
    expect(screen.getByTestId("online-payment-badge")).toHaveTextContent("Paid online");
  });
});

describe("PENDING_PAYMENT orders", () => {
  it("offer only Cancel, never accept/advance", () => {
    render(<MemoryRouter><TouchKeyboardProvider><StatusActions order={order({ status: "PENDING_PAYMENT", payment_status: "PENDING" })} onUpdated={vi.fn()} /></TouchKeyboardProvider></MemoryRouter>);
    expect(screen.getByRole("button", { name: "Cancel" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /accept/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /preparing|ready|collected/i })).toBeNull();
  });
});

describe("POS checkout stays cash + external card only", () => {
  it("offers no online / pay-by-link-to-provider option even if settings carry online fields", () => {
    const settings = {
      cash_enabled: true, card_enabled: true, other_payment_enabled: false, table_number_required: false,
      delivery_fee_cents: 0, max_staff_discount_cents: 0, vat_registered: false, vat_rate_basis_points: 0,
      vat_inclusive_pricing: false, receipt_paper_width_mm: 80, receipt_auto_print: true, receipt_copies: 1,
      print_kitchen_receipt: true, inventory_enabled: false, digital_receipts_enabled: false, loyalty_enabled: false,
      staff_live_orders_tab_enabled: true, staff_wastage_tab_enabled: false, staff_stocktake_tab_enabled: false,
      pay_by_link_enabled: false, online_payment_enabled: true, online_payment_provider: "YOCO",
    } as unknown as POSSettings;
    render(
      <MemoryRouter><TouchKeyboardProvider>
        <PaymentDialog open onClose={vi.fn()} totalCents={5000} posSettings={settings} onConfirm={vi.fn()}
          isSubmitting={false} errorMessage={null} customerPhone={null} />
      </TouchKeyboardProvider></MemoryRouter>
    );
    expect(screen.getByRole("button", { name: /cash/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /card/i })).toBeInTheDocument();
    expect(screen.queryByText(/online|yoco|payfast|ikhoka|stitch|capitec/i)).toBeNull();
  });
});

function renderPanel(o: Order, role = "MANAGER") {
  const qc = new QueryClient();
  return render(<QueryClientProvider client={qc}><ExternalRefundPanel order={o} role={role} onDone={vi.fn()} /></QueryClientProvider>);
}

describe("ExternalRefundPanel", () => {
  it("is hidden for non-managers, POS sales and unpaid orders", () => {
    renderPanel(order(), "STAFF");
    expect(screen.queryByTestId("external-refund-panel")).toBeNull();
    cleanup();
    renderPanel(order({ source: "POS" }));
    expect(screen.queryByTestId("external-refund-panel")).toBeNull();
    cleanup();
    renderPanel(order({ payment_status: "UNPAID" }));
    expect(screen.queryByTestId("external-refund-panel")).toBeNull();
  });

  it("records an EFT refund with an idempotency key and never touches the provider refund endpoint", async () => {
    postMock.mockResolvedValue({});
    renderPanel(order());
    fireEvent.click(screen.getByRole("button", { name: "Record external refund" }));
    fireEvent.change(screen.getByLabelText("Amount"), { target: { value: "7.00" } });
    fireEvent.change(screen.getByLabelText("Reason"), { target: { value: "item unavailable" } });
    fireEvent.change(screen.getByLabelText("External reference"), { target: { value: "YOCO-DASH-8841" } });
    fireEvent.click(screen.getByRole("button", { name: "Record refund" }));
    await waitFor(() => expect(postMock).toHaveBeenCalledTimes(1));
    const [url, body] = postMock.mock.calls[0];
    expect(url).toBe("/v1/business/orders/o1/external-refund");
    expect(url).not.toMatch(/\/refund$/);
    expect(body).toMatchObject({ amount_cents: 700, method: "EFT", reason: "item unavailable", external_reference: "YOCO-DASH-8841" });
    expect(String(body.idempotency_key).length).toBeGreaterThanOrEqual(8);
    expect(body.till_session_id).toBeUndefined();
  });

  it("cash needs an open register; with one it sends till_session_id", async () => {
    postMock.mockResolvedValue({});
    renderPanel(order());
    fireEvent.click(screen.getByRole("button", { name: "Record external refund" }));
    fireEvent.change(screen.getByLabelText("Method"), { target: { value: "CASH" } });
    fireEvent.change(screen.getByLabelText("Reason"), { target: { value: "wrong item" } });
    fireEvent.change(screen.getByLabelText("External reference"), { target: { value: "CASH-1" } });
    expect(screen.getByTestId("external-refund-cash-note")).toHaveTextContent("No open register");
    fireEvent.click(screen.getByRole("button", { name: "Record refund" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("open register");
    expect(postMock).not.toHaveBeenCalled();
    cleanup();
    tillMock.mockReturnValue({ data: { id: "till-9" }, isLoading: false });
    renderPanel(order());
    fireEvent.click(screen.getByRole("button", { name: "Record external refund" }));
    fireEvent.change(screen.getByLabelText("Method"), { target: { value: "CASH" } });
    fireEvent.change(screen.getByLabelText("Reason"), { target: { value: "wrong item" } });
    fireEvent.change(screen.getByLabelText("External reference"), { target: { value: "CASH-1" } });
    fireEvent.click(screen.getByRole("button", { name: "Record refund" }));
    await waitFor(() => expect(postMock).toHaveBeenCalled());
    expect(postMock.mock.calls[0][1].till_session_id).toBe("till-9");
  });

  it("shows a clear message when the backend refuses", async () => {
    postMock.mockRejectedValue({ status: 422, code: "REFUND_EXCEEDS_REMAINING", message: "x", details: { remaining_cents: 300 } });
    renderPanel(order());
    fireEvent.click(screen.getByRole("button", { name: "Record external refund" }));
    fireEvent.change(screen.getByLabelText("Reason"), { target: { value: "because" } });
    fireEvent.change(screen.getByLabelText("External reference"), { target: { value: "R1" } });
    fireEvent.click(screen.getByRole("button", { name: "Record refund" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("3.00");
  });
});

describe("refundErrorMessage", () => {
  it("explains PROVIDER_REFUNDS_DISABLED and points at external recording", () => {
    expect(refundErrorMessage({ code: "PROVIDER_REFUNDS_DISABLED", message: "m" }, "f")).toMatch(/switched off.*record it here/i);
  });
});
