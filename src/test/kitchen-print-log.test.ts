import { describe, it, expect, beforeEach } from "vitest";
import { getKitchenPrintRecord, recordKitchenPrint } from "@/lib/kitchenPrintLog";
import { __resetSafeStorageForTests } from "@/lib/safe-storage";

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  __resetSafeStorageForTests();
});

describe("kitchenPrintLog", () => {
  it("counts prints per order and keeps the first print time", () => {
    expect(getKitchenPrintRecord("biz-1", "o1")).toBeNull();
    const first = recordKitchenPrint("biz-1", "o1", new Date("2026-12-23T10:00:00Z"));
    expect(first).toEqual({ prints: 1, firstPrintedAt: "2026-12-23T10:00:00.000Z", lastPrintedAt: "2026-12-23T10:00:00.000Z" });
    const second = recordKitchenPrint("biz-1", "o1", new Date("2026-12-23T10:05:00Z"));
    expect(second.prints).toBe(2);
    expect(second.firstPrintedAt).toBe("2026-12-23T10:00:00.000Z");
    expect(getKitchenPrintRecord("biz-1", "o1")?.lastPrintedAt).toBe("2026-12-23T10:05:00.000Z");
  });

  it("is kept separately per business (no cross-tenant bleed on a shared device)", () => {
    recordKitchenPrint("biz-1", "o1");
    expect(getKitchenPrintRecord("biz-2", "o1")).toBeNull();
  });

  it("survives corrupt stored data by starting fresh", () => {
    localStorage.setItem("nextgen.kitchenPrintLog.v1.biz-1", "{not json");
    expect(getKitchenPrintRecord("biz-1", "o1")).toBeNull();
    expect(recordKitchenPrint("biz-1", "o1").prints).toBe(1);
  });

  it("keeps only the 300 most recently printed orders", () => {
    const t0 = Date.parse("2026-12-23T00:00:00Z");
    for (let i = 0; i < 305; i += 1) recordKitchenPrint("biz-1", `o${i}`, new Date(t0 + i * 1000));
    expect(getKitchenPrintRecord("biz-1", "o0")).toBeNull();
    expect(getKitchenPrintRecord("biz-1", "o4")).toBeNull();
    expect(getKitchenPrintRecord("biz-1", "o5")?.prints).toBe(1);
    expect(getKitchenPrintRecord("biz-1", "o304")?.prints).toBe(1);
  });
});
