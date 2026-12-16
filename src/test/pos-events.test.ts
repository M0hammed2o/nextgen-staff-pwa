import { describe, it, expect, vi } from "vitest";
import {
  cashEventFromOrder,
  emitCashPaymentCompleted,
  onCashPaymentCompleted,
  requestIncludesCash,
  type CashPaymentCompletedEvent,
} from "@/lib/pos-events";

const ev = (orderId: string, locationId: string | null): CashPaymentCompletedEvent => ({
  paymentId: `${orderId}:cash`, orderId, method: "CASH", amountCents: 100,
  locationId, registerId: "till-1", serverConfirmed: true,
});

describe("pos-events", () => {
  it("delivers a cash payment event to subscribers and stops after unsubscribe", () => {
    const cb = vi.fn();
    const off = onCashPaymentCompleted(cb);
    emitCashPaymentCompleted(ev("o1", "loc-1"));
    expect(cb).toHaveBeenCalledWith(ev("o1", "loc-1"));
    off();
    emitCashPaymentCompleted(ev("o2", null));
    expect(cb).toHaveBeenCalledTimes(1);
  });

  it("a throwing listener does not stop other listeners or the emitter", () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const good = vi.fn();
    const off1 = onCashPaymentCompleted(() => { throw new Error("boom"); });
    const off2 = onCashPaymentCompleted(good);
    expect(() => emitCashPaymentCompleted(ev("o", null))).not.toThrow();
    expect(good).toHaveBeenCalledTimes(1);
    off1(); off2(); err.mockRestore();
  });

  it("requestIncludesCash detects CASH in single and split payments only", () => {
    expect(requestIncludesCash({ payment_method: "CASH" })).toBe(true);
    expect(requestIncludesCash({ payment_method: "CARD" })).toBe(false);
    expect(requestIncludesCash({ payments: [{ payment_method: "CARD" }, { payment_method: "CASH" }] })).toBe(true);
    expect(requestIncludesCash({ payments: [{ payment_method: "CARD" }, { payment_method: "OTHER" }] })).toBe(false);
  });

  it("cashEventFromOrder matches the printing contract and ignores card-only sales", () => {
    const base = { id: "o9", total_cents: 4500, location_id: "L1", till_session_id: "T1" };
    expect(cashEventFromOrder({ ...base, payment_method: "CASH" }, null)).toEqual({
      paymentId: "o9:cash", orderId: "o9", method: "CASH", amountCents: 4500,
      locationId: "L1", registerId: "T1", serverConfirmed: true,
    });
    expect(cashEventFromOrder({ ...base, payment_method: "CARD" }, null)).toBeNull();
    const split = cashEventFromOrder({
      ...base, payment_method: "SPLIT",
      payment_allocations: [{ payment_method: "CARD", amount_cents: 3000 }, { payment_method: "CASH", amount_cents: 1500 }],
    }, null);
    expect(split?.amountCents).toBe(1500);
    expect(cashEventFromOrder({ ...base, location_id: null, payment_method: "CASH" }, "L2")?.locationId).toBe("L2");
  });
});
