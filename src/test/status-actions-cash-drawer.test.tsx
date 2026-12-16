import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, cleanup } from "@testing-library/react";

const patch = vi.fn();
vi.mock("@/lib/api", () => ({ apiClient: { patch: (...a: unknown[]) => patch(...a), post: vi.fn(), get: vi.fn() } }));
vi.mock("@/hooks/useTouchField", () => ({ useTouchField: () => ({}) }));

import StatusActions from "@/components/StatusActions";
import { onCashPaymentCompleted, type CashPaymentCompletedEvent } from "@/lib/pos-printing/pos-hooks";
import type { Order } from "@/types";

const order = { id: "web-1", status: "COLLECTED", order_mode: "PICKUP", payment_status: "PENDING", payment_method: null, total_cents: 8800, location_id: "loc-1", till_session_id: null } as unknown as Order;

afterEach(() => { cleanup(); patch.mockReset(); });

async function pay(label: RegExp) {
  const events: CashPaymentCompletedEvent[] = [];
  const off = onCashPaymentCompleted((e) => events.push(e));
  render(<StatusActions order={order} onUpdated={() => {}} />);
  fireEvent.click(screen.getByText(label));
  fireEvent.click(screen.getByText(/Mark as Paid/));
  await waitFor(() => expect(patch).toHaveBeenCalled());
  off();
  return events;
}

describe("online order payment recorded at collection", () => {
  it("cash: emits one server-confirmed cash event after the PATCH resolves", async () => {
    patch.mockResolvedValue({});
    const events = await pay(/Cash/);
    await waitFor(() => expect(events).toHaveLength(1));
    expect(events[0]).toEqual({ paymentId: "web-1:cash", orderId: "web-1", method: "CASH", amountCents: 8800, locationId: "loc-1", registerId: null, serverConfirmed: true });
  });

  it("card: emits nothing", async () => {
    patch.mockResolvedValue({});
    const events = await pay(/Card/);
    await new Promise((r) => setTimeout(r, 20));
    expect(events).toHaveLength(0);
  });

  it("cash PATCH rejected: emits nothing (never optimistic)", async () => {
    patch.mockRejectedValue({ message: "nope" });
    const events = await pay(/Cash/);
    await new Promise((r) => setTimeout(r, 20));
    expect(events).toHaveLength(0);
  });
});
