import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import OrderCard from "@/components/OrderCard";
import type { Order } from "@/types";

function order(over: Partial<Order>): Order {
  return {
    id: "o1", order_number: "BO-000007", status: "NEW", payment_status: "UNPAID", payment_required: false,
    payment_method: "CASH", payment_reference: null, payment_link_url: null, paid_at: null, order_mode: "PICKUP",
    table_number: null, source: "WEB", cash_tendered_cents: null, change_due_cents: null, till_session_id: null,
    created_by_user_id: null, refund_reference: null, refund_amount_cents: null, refunded_at: null,
    customer_name: "Thandi", phone_number: null, delivery_address: null,
    items: [], subtotal_cents: 5100, delivery_fee_cents: 0, discount_cents: 0, tax_cents: 0, discount_reason: null,
    total_cents: 5100, currency: "ZAR", estimated_ready_at: null, confirmed_at: null, accepted_at: null, ready_at: null,
    completed_at: null, special_instructions: null, cancelled_reason: null,
    created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
    ...over,
  } as Order;
}

const renderCard = (o: Order) => render(<MemoryRouter><OrderCard order={o} /></MemoryRouter>);

describe("OrderCard online (WEB) orders", () => {
  it("marks a web order and shows it is unpaid with the chosen method", () => {
    renderCard(order({ payment_method: "CARD" }));
    expect(screen.getByTestId("web-order-badge")).toHaveTextContent("ONLINE");
    expect(screen.getByTestId("web-order-payment")).toHaveTextContent("pays at collection (card)");
  });
  it("hides the unpaid line once paid", () => {
    renderCard(order({ payment_status: "PAID" }));
    expect(screen.getByTestId("web-order-badge")).toBeInTheDocument();
    expect(screen.queryByTestId("web-order-payment")).toBeNull();
  });
  it("shows the collection location when the order has one", () => {
    renderCard(order({ location_name: "Summer Souk" }));
    expect(screen.getByTestId("order-location")).toHaveTextContent("Collect at: Summer Souk");
  });
  it("shows no location line for a single-site order", () => {
    renderCard(order({ location_name: null }));
    expect(screen.queryByTestId("order-location")).toBeNull();
  });
  it("does not badge POS or WhatsApp orders", () => {
    renderCard(order({ source: "WHATSAPP" }));
    expect(screen.queryByTestId("web-order-badge")).toBeNull();
    expect(screen.queryByTestId("web-order-payment")).toBeNull();
  });
});
