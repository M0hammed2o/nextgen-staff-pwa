import { describe, it, expect } from "vitest";
import type { Order, OrderItem } from "@/types";
import { buildKitchenTickets, normaliseKitchenTicketMode, MAX_UNIT_SLIPS } from "@/lib/kitchenTickets";

/**
 * Kitchen ticket splitting (lib/kitchenTickets.ts). The Ai-CHA example from
 * the onboarding brief: five identical ice creams must print either one slip
 * "5 x" (CONSOLIDATED / PER_LINE) or five slips "1 x" (PER_UNIT), and every
 * slip carries order number, time, product, quantity and only the modifiers
 * that were actually chosen.
 */

function item(over: Partial<OrderItem>): OrderItem {
  return {
    id: over.id ?? "li",
    name_snapshot: "Sund-Ai Strawberry",
    unit_price_cents: 4000,
    quantity: 1,
    line_total_cents: 4000,
    options_snapshot: null,
    add_ons_snapshot: null,
    selected_options_snapshot: null,
    removed_ingredients_snapshot: null,
    special_instructions: null,
    ...over,
  } as OrderItem;
}

function order(items: OrderItem[], over: Partial<Order> = {}): Order {
  return {
    id: "order-1",
    order_number: "BO-000042",
    status: "NEW",
    payment_status: "PAID",
    order_mode: "PICKUP",
    table_number: null,
    customer_name: "Sam",
    phone_number: "+27000000000",
    delivery_address: null,
    items,
    total_cents: 20000,
    special_instructions: null,
    created_at: "2026-12-23T10:15:00Z",
    ...over,
  } as Order;
}

const SUNDAE = item({
  id: "a",
  quantity: 5,
  line_total_cents: 21250,
  selected_options_snapshot: [
    { group_name: "Cup size", option_name: "U (400 ml)", price_delta_cents: 0 },
    { group_name: "Ice cream flavour", option_name: "Vanilla", price_delta_cents: 0 },
  ],
  add_ons_snapshot: [{ name: "Boba", price_cents: 250, quantity: 1 }],
});

const MILK_TEA = item({
  id: "b",
  name_snapshot: "Ai-Milk Tea Pearl",
  quantity: 2,
  selected_options_snapshot: [
    { group_name: "Cup size", option_name: "L (700 ml)", price_delta_cents: 500 },
    { group_name: "Sugar level", option_name: "50%", price_delta_cents: 0 },
    { group_name: "Ice level", option_name: "Less ice", price_delta_cents: 0 },
  ],
  special_instructions: "extra cold",
});

describe("normaliseKitchenTicketMode", () => {
  it("keeps the three known modes and maps anything else to CONSOLIDATED", () => {
    expect(normaliseKitchenTicketMode("PER_LINE")).toBe("PER_LINE");
    expect(normaliseKitchenTicketMode("PER_UNIT")).toBe("PER_UNIT");
    expect(normaliseKitchenTicketMode("CONSOLIDATED")).toBe("CONSOLIDATED");
    expect(normaliseKitchenTicketMode(undefined)).toBe("CONSOLIDATED");
    expect(normaliseKitchenTicketMode("per_unit")).toBe("CONSOLIDATED");
    expect(normaliseKitchenTicketMode(null)).toBe("CONSOLIDATED");
  });
});

describe("buildKitchenTickets — CONSOLIDATED (platform default)", () => {
  it("prints one slip for the whole order, keeping the old slip's customer and total fields", () => {
    const t = buildKitchenTickets(order([SUNDAE, MILK_TEA]), "CONSOLIDATED");
    expect(t).toHaveLength(1);
    expect(t[0].index).toBe(1);
    expect(t[0].count).toBe(1);
    expect(t[0].lines.map((l) => [l.name, l.quantity])).toEqual([
      ["Sund-Ai Strawberry", 5],
      ["Ai-Milk Tea Pearl", 2],
    ]);
    expect(t[0].totalCents).toBe(20000);
    expect(t[0].phoneNumber).toBe("+27000000000");
    expect(t[0].orderNumber).toBe("BO-000042");
    expect(t[0].createdAt).toBe("2026-12-23T10:15:00Z");
  });
});

describe("buildKitchenTickets — PER_LINE", () => {
  it("prints five identical ice creams as ONE slip with quantity five", () => {
    const t = buildKitchenTickets(order([SUNDAE]), "PER_LINE");
    expect(t).toHaveLength(1);
    expect(t[0].lines).toHaveLength(1);
    expect(t[0].lines[0].quantity).toBe(5);
  });

  it("gives each different product/modifier combination its own slip", () => {
    const t = buildKitchenTickets(order([SUNDAE, MILK_TEA]), "PER_LINE");
    expect(t.map((x) => [x.index, x.count, x.lines[0].name, x.lines[0].quantity])).toEqual([
      [1, 2, "Sund-Ai Strawberry", 5],
      [2, 2, "Ai-Milk Tea Pearl", 2],
    ]);
  });

  it("merges the same drink rung up as two separate lines into one slip", () => {
    const again = { ...SUNDAE, id: "c", quantity: 2 };
    const t = buildKitchenTickets(order([SUNDAE, again]), "PER_LINE");
    expect(t).toHaveLength(1);
    expect(t[0].lines[0].quantity).toBe(7);
  });

  it("does NOT merge lines that differ in any modifier, topping or note", () => {
    const chocolate = { ...SUNDAE, id: "d", quantity: 1, selected_options_snapshot: [
      { group_name: "Cup size", option_name: "U (400 ml)", price_delta_cents: 0 },
      { group_name: "Ice cream flavour", option_name: "Matcha", price_delta_cents: 0 },
    ] };
    const noBoba = { ...SUNDAE, id: "e", quantity: 1, add_ons_snapshot: null };
    const noted = { ...SUNDAE, id: "f", quantity: 1, special_instructions: "no spoon" };
    expect(buildKitchenTickets(order([SUNDAE, chocolate, noBoba, noted]), "PER_LINE")).toHaveLength(4);
  });
});

describe("buildKitchenTickets — PER_UNIT", () => {
  it("prints five identical ice creams as five slips, 1 x each, numbered across the order", () => {
    const t = buildKitchenTickets(order([SUNDAE, MILK_TEA]), "PER_UNIT");
    expect(t).toHaveLength(7);
    expect(t.every((x) => x.lines.length === 1 && x.lines[0].quantity === 1)).toBe(true);
    expect(t.map((x) => x.index)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(t.every((x) => x.count === 7)).toBe(true);
    expect(t.slice(0, 5).every((x) => x.lines[0].name === "Sund-Ai Strawberry")).toBe(true);
  });

  it("repeats the per-unit add-ons and modifiers on every unit slip", () => {
    const t = buildKitchenTickets(order([SUNDAE]), "PER_UNIT");
    for (const slip of t) {
      expect(slip.lines[0].addOns).toEqual([{ name: "Boba", quantity: 1 }]);
      expect(slip.lines[0].modifiers).toEqual([
        { label: "Cup size", value: "U (400 ml)" },
        { label: "Ice cream flavour", value: "Vanilla" },
      ]);
    }
  });

  it("leaves the total and contact details off split slips (they are prep tickets)", () => {
    const t = buildKitchenTickets(order([SUNDAE]), "PER_UNIT");
    expect(t[0].totalCents).toBeNull();
    expect(t[0].phoneNumber).toBeNull();
    expect(t[0].customerName).toBe("Sam");
    expect(t[0].orderNumber).toBe("BO-000042");
  });
});

describe("modifier rows", () => {
  it("shows only what was chosen, labelled by the option group", () => {
    const [slip] = buildKitchenTickets(order([MILK_TEA]), "CONSOLIDATED");
    expect(slip.lines[0].modifiers).toEqual([
      { label: "Cup size", value: "L (700 ml)" },
      { label: "Sugar level", value: "50%" },
      { label: "Ice level", value: "Less ice" },
    ]);
    expect(slip.lines[0].note).toBe("extra cold");
  });

  it("joins several selections from one group and prints removed ingredients", () => {
    const multi = item({
      selected_options_snapshot: [
        { group_name: "Sauces", option_name: "Garlic", price_delta_cents: 0 },
        { group_name: "Sauces", option_name: "Peri-peri", price_delta_cents: 0 },
      ],
      removed_ingredients_snapshot: [{ id: "r1", name: "Onion" }],
    });
    const [slip] = buildKitchenTickets(order([multi]), "CONSOLIDATED");
    expect(slip.lines[0].modifiers).toEqual([{ label: "Sauces", value: "Garlic, Peri-peri" }]);
    expect(slip.lines[0].removed).toEqual(["Onion"]);
  });

  it("a product without modifiers gets no modifier rows at all", () => {
    const [slip] = buildKitchenTickets(order([item({ name_snapshot: "Ai-Scream" })]), "CONSOLIDATED");
    expect(slip.lines[0].modifiers).toEqual([]);
    expect(slip.lines[0].addOns).toEqual([]);
  });
});

describe("edge cases", () => {
  it("an order with no items still yields exactly one (empty) consolidated slip", () => {
    for (const mode of ["CONSOLIDATED", "PER_LINE", "PER_UNIT"] as const) {
      const t = buildKitchenTickets(order([]), mode);
      expect(t).toHaveLength(1);
      expect(t[0].lines).toEqual([]);
    }
  });

  it("skips zero-quantity lines", () => {
    const t = buildKitchenTickets(order([item({ quantity: 0 }), SUNDAE]), "PER_UNIT");
    expect(t).toHaveLength(5);
  });
});

// A REAL order: GET /v1/business/orders/{id} captured from the production
// backend code (origin/main 0b3bfdc) on a throwaway local database during the
// Ai-CHA onboarding rehearsal (2026-12-05). Proves the splitter against the
// exact snapshot shape the server writes, not a hand-made guess at it.
import serverOrder from "./fixtures/pos-order-from-server.json";

describe("a real server POS order (captured from the production code)", () => {
  const real = serverOrder as unknown as Order;

  it("PER_UNIT: 2 milk teas + 1 sundae = 3 slips with group-labelled modifiers and per-unit toppings", () => {
    const t = buildKitchenTickets(real, "PER_UNIT");
    expect(t).toHaveLength(3);
    expect(t[0].orderNumber).toBe("BO-000002");
    expect(t[0].lines[0]).toEqual({
      name: "Ai-Milk Tea Pearl",
      quantity: 1,
      weightGrams: null,
      modifiers: [
        { label: "Cup size", value: "L (700 ml)" },
        { label: "Sugar level", value: "50%" },
        { label: "Ice level", value: "Less ice" },
      ],
      addOns: [{ name: "Boba", quantity: 2 }],
      removed: [],
      note: "extra cold",
    });
    expect(t[2].lines[0].modifiers).toEqual([
      { label: "Cup size", value: "U (400 ml)" },
      { label: "Ice cream flavour", value: "Mix Vanilla + Wild Berry" },
    ]);
    expect(t[2].lines[0].addOns).toEqual([{ name: "Strawberry Jam", quantity: 1 }]);
  });

  it("PER_LINE: two slips (2 x milk tea, 1 x sundae); CONSOLIDATED: one slip with the R137.00 total", () => {
    expect(buildKitchenTickets(real, "PER_LINE").map((x) => [x.lines[0].name, x.lines[0].quantity])).toEqual([
      ["Ai-Milk Tea Pearl", 2],
      ["Sund-Ai Strawberry", 1],
    ]);
    const [c] = buildKitchenTickets(real, "CONSOLIDATED");
    expect(c.lines).toHaveLength(2);
    expect(c.totalCents).toBe(13700);
  });
});


// Regressions from the independent review (2026-12-05).
describe("weighed (sold-by-weight) lines", () => {
  const biltong = (id: string, grams: number) =>
    item({ id, name_snapshot: "Biltong", quantity: 1, weight_grams: grams, price_per_kg_cents: 45000 } as Partial<OrderItem>);

  it("keep their weight on the slip and never show a price", () => {
    const [slip] = buildKitchenTickets(order([biltong("w1", 500)]), "CONSOLIDATED");
    expect(slip.lines[0].name).toMatch(/^Biltong - 0[.,]5/);
    expect(slip.lines[0].name).not.toContain("R");
    expect(slip.lines[0].weightGrams).toBe(500);
  });

  it("PER_LINE never merges two weighed pieces into '2 x'", () => {
    const t = buildKitchenTickets(order([biltong("w1", 500), biltong("w2", 2000)]), "PER_LINE");
    expect(t).toHaveLength(2);
    expect(t.map((x) => x.lines[0].quantity)).toEqual([1, 1]);
    expect(t.map((x) => x.lines[0].weightGrams)).toEqual([500, 2000]);
  });

  it("PER_UNIT prints one slip per weighed piece", () => {
    expect(buildKitchenTickets(order([biltong("w1", 500), biltong("w2", 2000)]), "PER_UNIT")).toHaveLength(2);
  });
});

describe("PER_UNIT cap", () => {
  it(`falls back to one ticket per item above ${MAX_UNIT_SLIPS} units, and says so on every slip`, () => {
    const big = item({ quantity: MAX_UNIT_SLIPS + 1 });
    const t = buildKitchenTickets(order([big, MILK_TEA]), "PER_UNIT");
    expect(t).toHaveLength(2);
    expect(t[0].mode).toBe("PER_LINE");
    expect(t[0].lines[0].quantity).toBe(MAX_UNIT_SLIPS + 1);
    expect(t.every((x) => x.fallbackNote?.includes(`${MAX_UNIT_SLIPS + 3} units`))).toBe(true);
  });

  it(`still splits per unit at exactly ${MAX_UNIT_SLIPS} units`, () => {
    const t = buildKitchenTickets(order([item({ quantity: MAX_UNIT_SLIPS })]), "PER_UNIT");
    expect(t).toHaveLength(MAX_UNIT_SLIPS);
    expect(t[0].fallbackNote).toBeNull();
  });
});
