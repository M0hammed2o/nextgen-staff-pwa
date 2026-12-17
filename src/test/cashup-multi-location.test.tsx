import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { TouchKeyboardProvider } from "@/lib/touch-keyboard";

const getMock = vi.fn();
const postMock = vi.fn();
let role = "STAFF";

vi.mock("@/lib/api", () => ({
  apiClient: { get: (...a: unknown[]) => getMock(...a), post: (...a: unknown[]) => postMock(...a) },
}));
vi.mock("@/lib/auth", () => ({
  useAuth: () => ({ user: { id: "u1", role, business_id: "biz-1", business_name: "B", staff_name: "S", email: null } }),
}));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock("@/lib/location", () => ({
  useLocations: () => ({
    hasLocations: true,
    activeLocationId: "loc-a",
    activeLocation: { id: "loc-a", name: "Sandton" },
    registerName: "Bar",
    setRegisterName: vi.fn(),
  }),
}));

import CashupDialog from "@/components/pos/CashupDialog";

const OPEN_TILL = { id: "till-1", status: "OPEN", opening_float_cents: 50000, opened_at: new Date().toISOString(), location_name: "Sandton", register_name: "Bar" };

function setup(till: unknown, movements: unknown[] = []) {
  getMock.mockImplementation(async (path: string) => (path.includes("cash-movements") ? movements : till));
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <TouchKeyboardProvider>
          <CashupDialog open onClose={vi.fn()} />
        </TouchKeyboardProvider>
      </MemoryRouter>
    </QueryClientProvider>
  );
}

beforeEach(() => {
  getMock.mockReset();
  postMock.mockReset();
  role = "STAFF";
  localStorage.clear();
});
afterEach(() => cleanup());

describe("CashupDialog multi-location register flows", () => {
  it("looks up the till for this location + register and opens it with both", async () => {
    setup(null);
    postMock.mockResolvedValue({ ...OPEN_TILL });
    fireEvent.change(await screen.findByLabelText("Opening float (R)"), { target: { value: "500" } });
    fireEvent.click(screen.getByRole("button", { name: "Open till" }));
    await waitFor(() => expect(postMock).toHaveBeenCalled());
    expect(getMock).toHaveBeenCalledWith("/v1/business/pos/till/current?location_id=loc-a&register_name=Bar");
    expect(postMock).toHaveBeenCalledWith("/v1/business/pos/till/open", { opening_float_cents: 50000, location_id: "loc-a", register_name: "Bar" });
  });

  it("records cash in with reason and an idempotency key", async () => {
    setup(OPEN_TILL);
    fireEvent.click(await screen.findByRole("button", { name: "Cash in" }));
    fireEvent.change(screen.getByLabelText("Amount (R)"), { target: { value: "100" } });
    postMock.mockResolvedValue({});
    // reason is required
    fireEvent.click(screen.getByRole("button", { name: "Record cash in" }));
    expect(await screen.findByText("Enter a reason")).toBeInTheDocument();
    expect(postMock).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText("Reason"), { target: { value: "Float top-up" } });
    fireEvent.click(screen.getByRole("button", { name: "Record cash in" }));
    await waitFor(() => expect(postMock).toHaveBeenCalledTimes(1));
    const [path, body] = postMock.mock.calls[0];
    expect(path).toBe("/v1/business/pos/till/till-1/cash-movements");
    expect(body).toMatchObject({ kind: "CASH_IN", amount_cents: 10000, reason: "Float top-up" });
    expect(typeof body.idempotency_key).toBe("string");
  });

  it("records cash out and rejects a zero amount", async () => {
    setup(OPEN_TILL);
    fireEvent.click(await screen.findByRole("button", { name: "Cash out" }));
    fireEvent.change(screen.getByLabelText("Reason"), { target: { value: "Supplier" } });
    fireEvent.click(screen.getByRole("button", { name: "Record cash out" }));
    expect(await screen.findByText("Enter an amount greater than zero")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Amount (R)"), { target: { value: "25.5" } });
    postMock.mockResolvedValue({});
    fireEvent.click(screen.getByRole("button", { name: "Record cash out" }));
    await waitFor(() => expect(postMock).toHaveBeenCalledTimes(1));
    expect(postMock.mock.calls[0][1]).toMatchObject({ kind: "CASH_OUT", amount_cents: 2550, reason: "Supplier" });
  });

  it("audits a manual drawer opening via drawer-open", async () => {
    setup(OPEN_TILL);
    fireEvent.click(await screen.findByRole("button", { name: "Drawer opened (no sale)" }));
    fireEvent.change(screen.getByLabelText("Reason"), { target: { value: "Change for customer" } });
    postMock.mockResolvedValue({});
    fireEvent.click(screen.getByRole("button", { name: "Record" }));
    await waitFor(() => expect(postMock).toHaveBeenCalledWith("/v1/business/pos/till/till-1/drawer-open", { reason: "Change for customer" }));
  });

  it("lets plain STAFF close the till (counted cash + notes) and shows expected, short and the summary", async () => {
    setup(OPEN_TILL, [{ id: "m1", kind: "CASH_IN", amount_cents: 1000, reason: "Top-up", created_at: "" }]);
    expect(await screen.findByTestId("cash-movements")).toHaveTextContent("Top-up");
    fireEvent.change(screen.getByLabelText("Counted cash in drawer (R)"), { target: { value: "590" } });
    fireEvent.change(screen.getByLabelText("Notes (optional)"), { target: { value: "End of shift" } });
    postMock.mockResolvedValue({
      ...OPEN_TILL, status: "CLOSED", expected_cash_cents: 60000, counted_cash_cents: 59000, variance_cents: -1000, cash_sales_cents: 10000, cash_refunds_cents: 0,
      closing_summary: { cash_sales_cents: 10000, card_sales_cents: 20000, other_sales_cents: 0, cash_refunds_cents: 0, cash_in_cents: 1000, cash_out_cents: 0, drawer_opens: 2, order_count: 7, custom_line_count: 3 },
    });
    fireEvent.click(screen.getByRole("button", { name: "Close till" }));
    await waitFor(() => expect(postMock).toHaveBeenCalledWith("/v1/business/pos/till/till-1/close", { counted_cash_cents: 59000, notes: "End of shift" }));
    expect(await screen.findByText("Short")).toBeInTheDocument();
    const summary = screen.getByTestId("closing-summary");
    expect(summary).toHaveTextContent("Card sales");
    expect(summary).toHaveTextContent("Custom item lines");
    expect(summary).toHaveTextContent("7");
  });
  it("explains a CASH_OUT_LIMIT_EXCEEDED rejection with the limit", async () => {
    setup(OPEN_TILL);
    fireEvent.click(await screen.findByRole("button", { name: "Cash out" }));
    fireEvent.change(screen.getByLabelText("Amount (R)"), { target: { value: "900" } });
    fireEvent.change(screen.getByLabelText("Reason"), { target: { value: "Supplier" } });
    postMock.mockRejectedValue({ status: 422, code: "CASH_OUT_LIMIT_EXCEEDED", message: "raw", details: { limit_cents: 50000, amount_cents: 90000 } });
    fireEvent.click(screen.getByRole("button", { name: "Record cash out" }));
    expect(await screen.findByText(/limited to R\s?500/)).toBeInTheDocument();
  });

  it("refuses a whitespace-only reason for a drawer opening without calling the backend", async () => {
    setup(OPEN_TILL);
    fireEvent.click(await screen.findByRole("button", { name: "Drawer opened (no sale)" }));
    fireEvent.change(screen.getByLabelText("Reason"), { target: { value: "   " } });
    fireEvent.click(screen.getByRole("button", { name: "Record" }));
    expect(await screen.findByText("Enter a reason")).toBeInTheDocument();
    expect(postMock).not.toHaveBeenCalled();
  });
});
