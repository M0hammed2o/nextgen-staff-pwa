import { describe, it, expect } from "vitest";
import { validateCustomItem, randsToCents, makeCustomCartLine, customItemsPayload, newCustomLineKey } from "@/lib/custom-items";

const ok = { name: "Birthday cake", description: "", unitPriceRand: "45.50", quantity: "2", prepInstructions: "" };

describe("custom item validation (mirrors server)", () => {
  it("converts rands to integer cents", () => {
    expect(randsToCents("45.50")).toBe(4550);
    expect(randsToCents("45,5")).toBe(4550);
    expect(randsToCents("0.1")).toBe(10);
    expect(randsToCents("abc")).toBeNull();
    expect(randsToCents("1.234")).toBeNull();
    expect(randsToCents("-3")).toBeNull();
  });

  it("accepts a valid item and trims/nulls optional fields", () => {
    const r = validateCustomItem({ ...ok, name: "  Cake  " }, 100000);
    expect(r).toEqual({ ok: true, value: { name: "Cake", description: null, unitPriceCents: 4550, quantity: 2, prepInstructions: null } });
  });

  it.each([
    ["empty name", { name: "  " }],
    ["name > 120", { name: "x".repeat(121) }],
    ["description > 500", { description: "x".repeat(501) }],
    ["prep > 500", { prepInstructions: "x".repeat(501) }],
    ["zero price", { unitPriceRand: "0" }],
    ["bad price", { unitPriceRand: "free" }],
    ["qty 0", { quantity: "0" }],
    ["qty 1000", { quantity: "1000" }],
    ["fractional qty", { quantity: "1.5" }],
  ])("rejects %s", (_n, patch) => {
    expect(validateCustomItem({ ...ok, ...patch }, 100000).ok).toBe(false);
  });

  it("enforces the server-provided max unit price", () => {
    expect(validateCustomItem({ ...ok, unitPriceRand: "1000.00" }, 100000).ok).toBe(true);
    expect(validateCustomItem({ ...ok, unitPriceRand: "1000.01" }, 100000).ok).toBe(false);
  });

  it("builds a cart line with a stable generated key and the checkout custom_items payload", () => {
    const r = validateCustomItem({ ...ok, description: "Choc", prepInstructions: "Write Happy Birthday" }, 100000);
    if (r.ok !== true) throw new Error("expected ok");
    const line = makeCustomCartLine(r.value);
    expect(line.isCustom).toBe(true);
    expect(line.key).not.toBe(newCustomLineKey());
    const catalogue = { ...line, key: "m1", isCustom: false, menuItemId: "m1" };
    expect(customItemsPayload([catalogue, line])).toEqual([
      { name: "Birthday cake", description: "Choc", unit_price_cents: 4550, quantity: 2, prep_instructions: "Write Happy Birthday" },
    ]);
  });
});
