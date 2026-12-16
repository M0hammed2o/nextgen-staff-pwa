import { describe, it, expect, vi } from "vitest";
import { onCashPaymentCompleted, emitCashPaymentCompleted, requestIncludesCash } from "@/lib/pos-events";

describe("pos-events", () => {
  it("delivers a cash payment event to subscribers and stops after unsubscribe", () => {
    const cb = vi.fn();
    const off = onCashPaymentCompleted(cb);
    emitCashPaymentCompleted({ orderId: "o1", locationId: "loc-1" });
    expect(cb).toHaveBeenCalledWith({ orderId: "o1", locationId: "loc-1" });
    off();
    emitCashPaymentCompleted({ orderId: "o2", locationId: null });
    expect(cb).toHaveBeenCalledTimes(1);
  });

  it("a throwing listener does not stop other listeners or the emitter", () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const good = vi.fn();
    const off1 = onCashPaymentCompleted(() => { throw new Error("boom"); });
    const off2 = onCashPaymentCompleted(good);
    expect(() => emitCashPaymentCompleted({ orderId: "o", locationId: null })).not.toThrow();
    expect(good).toHaveBeenCalledTimes(1);
    off1(); off2(); err.mockRestore();
  });

  it("requestIncludesCash detects CASH in single and split payments only", () => {
    expect(requestIncludesCash({ payment_method: "CASH" })).toBe(true);
    expect(requestIncludesCash({ payment_method: "CARD" })).toBe(false);
    expect(requestIncludesCash({ payments: [{ payment_method: "CARD" }, { payment_method: "CASH" }] })).toBe(true);
    expect(requestIncludesCash({ payments: [{ payment_method: "CARD" }, { payment_method: "OTHER" }] })).toBe(false);
  });
});
