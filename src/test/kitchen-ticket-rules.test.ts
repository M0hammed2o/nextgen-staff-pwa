import { describe, it, expect } from "vitest";
import type { Order, OrderItem } from "@/types";
import {
  buildKitchenTicketRules,
  buildKitchenTickets,
  kitchenTicketRulesFor,
  resolveKitchenTicketMode,
  MAX_UNIT_SLIPS,
  type KitchenTicketMode,
  type KitchenTicket,
} from "@/lib/kitchenTickets";
import { buildKitchenTickets as buildKitchenTicketsBeforeRules } from "./fixtures/kitchenTickets.pre-rules";
import serverOrder from "./fixtures/pos-order-from-server.json";

/**
 * Per-product / per-category kitchen ticket rules (migration 0097, lib/kitchenTickets.ts).
 *
 * Client requirement (Ai-CHA, Dubai Souk): ice cream cones print ONE combined
 * ticket, drinks print one ticket per physical drink, in the same order.
 * Effective mode per line = item override -> category override -> business mode.
 * All data here is synthetic.
 */

const MODES: KitchenTicketMode[] = ["CONSOLIDATED", "PER_LINE", "PER_UNIT"];

function line(over: Partial<OrderItem>): OrderItem {
  return {
    id: over.id ?? "li",
    menu_item_id: null,
    name_snapshot: "Thing",
    unit_price_cents: 1000,
    quantity: 1,
    line_total_cents: 1000,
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
    id: "order-r1",
    order_number: "BO-000777",
    status: "NEW",
    payment_status: "PAID",
    order_mode: "PICKUP",
    table_number: null,
    customer_name: "Lee",
    phone_number: "+971500000000",
    delivery_address: null,
    items,
    total_cents: 26500,
    special_instructions: null,
    created_at: "2026-12-23T11:00:00Z",
    ...over,
  } as Order;
}

const opt = (group: string, value: string) => ({ group_name: group, option_name: value, price_delta_cents: 0 });

// The menu: cones override CONSOLIDATED on the item; both drink categories override PER_UNIT.
const CATEGORIES = [
  { id: "cat-ice", kitchen_ticket_mode: null },
  { id: "cat-tea", kitchen_ticket_mode: "PER_UNIT" },
  { id: "cat-juice", kitchen_ticket_mode: "PER_UNIT" },
];
const ITEMS = [
  { id: "item-cone", category_id: "cat-ice", kitchen_ticket_mode: "CONSOLIDATED" },
  { id: "item-milktea", category_id: "cat-tea", kitchen_ticket_mode: null },
  { id: "item-lemonade", category_id: "cat-juice", kitchen_ticket_mode: null },
];
const RULES = buildKitchenTicketRules(ITEMS, CATEGORIES);

const VANILLA = line({ id: "l1", menu_item_id: "item-cone", name_snapshot: "Ice cream cone", quantity: 3,
  selected_options_snapshot: [opt("Flavour", "Vanilla")] });
const SEA_SALT = line({ id: "l2", menu_item_id: "item-cone", name_snapshot: "Ice cream cone", quantity: 2,
  selected_options_snapshot: [opt("Flavour", "Sea salt")] });
const TEA_50 = line({ id: "l3", menu_item_id: "item-milktea", name_snapshot: "Milk tea", quantity: 1,
  selected_options_snapshot: [opt("Sugar level", "50%")] });
const TEA_0 = line({ id: "l4", menu_item_id: "item-milktea", name_snapshot: "Milk tea", quantity: 1,
  selected_options_snapshot: [opt("Sugar level", "0%")] });
const LEMONADE = line({ id: "l5", menu_item_id: "item-lemonade", name_snapshot: "Lemonade", quantity: 1 });

const summary = (t: KitchenTicket[]) =>
  t.map((x) => ({
    n: `${x.index} of ${x.count}`,
    mode: x.mode,
    lines: x.lines.map((l) => `${l.quantity} x ${l.name}${l.modifiers.map((m) => ` [${m.label}: ${m.value}]`).join("")}`),
  }));

describe("acceptance example: cones combined, drinks one per drink", () => {
  it.each(MODES)("business mode %s: exactly 4 tickets, one combined cone ticket with both flavours", (businessMode) => {
    const t = buildKitchenTickets(order([VANILLA, SEA_SALT, TEA_50, TEA_0, LEMONADE]), businessMode, RULES);
    expect(summary(t)).toEqual([
      { n: "1 of 4", mode: "CONSOLIDATED", lines: ["3 x Ice cream cone [Flavour: Vanilla]", "2 x Ice cream cone [Flavour: Sea salt]"] },
      { n: "2 of 4", mode: "PER_UNIT", lines: ["1 x Milk tea [Sugar level: 50%]"] },
      { n: "3 of 4", mode: "PER_UNIT", lines: ["1 x Milk tea [Sugar level: 0%]"] },
      { n: "4 of 4", mode: "PER_UNIT", lines: ["1 x Lemonade"] },
    ]);
    // Every slip carries the order number and time.
    expect(t.every((x) => x.orderNumber === "BO-000777" && x.createdAt === "2026-12-23T11:00:00Z")).toBe(true);
  });

  it("the combined ticket keeps the contact fields but not the whole-order total (it lists part of the order)", () => {
    const [combined, ...drinks] = buildKitchenTickets(order([VANILLA, SEA_SALT, TEA_50, TEA_0, LEMONADE]), "PER_LINE", RULES);
    expect(combined.phoneNumber).toBe("+971500000000");
    expect(combined.totalCents).toBeNull();
    expect(drinks.every((d) => d.phoneNumber === null && d.totalCents === null && d.fallbackNote === null)).toBe(true);
  });

  it("a cones-only order is one combined ticket that still shows the order total", () => {
    const t = buildKitchenTickets(order([VANILLA, SEA_SALT]), "PER_UNIT", RULES);
    expect(t).toHaveLength(1);
    expect(t[0].lines.map((l) => l.quantity)).toEqual([3, 2]);
    expect(t[0].totalCents).toBe(26500);
  });

  it("the combined ticket sits where its first line was rung up", () => {
    const t = buildKitchenTickets(order([LEMONADE, VANILLA, TEA_50, SEA_SALT]), "CONSOLIDATED", RULES);
    expect(summary(t).map((x) => [x.n, x.mode, x.lines.length])).toEqual([
      ["1 of 3", "PER_UNIT", 1],
      ["2 of 3", "CONSOLIDATED", 2],
      ["3 of 3", "PER_UNIT", 1],
    ]);
  });
});

describe("drinks", () => {
  it("identical drinks on a per-unit category: one ticket per drink, even when rung up as separate lines", () => {
    const twoInOneLine = { ...TEA_50, quantity: 2 };
    const again = { ...TEA_50, id: "l3b" };
    expect(buildKitchenTickets(order([twoInOneLine]), "CONSOLIDATED", RULES)).toHaveLength(2);
    const t = buildKitchenTickets(order([TEA_50, again]), "CONSOLIDATED", RULES);
    expect(summary(t).map((x) => x.lines[0])).toEqual(["1 x Milk tea [Sugar level: 50%]", "1 x Milk tea [Sugar level: 50%]"]);
  });

  it("identical drinks on a per-line category are merged into one ticket with the quantity", () => {
    const rules = buildKitchenTicketRules(ITEMS, [{ id: "cat-tea", kitchen_ticket_mode: "PER_LINE" }]);
    const t = buildKitchenTickets(order([TEA_50, { ...TEA_50, id: "l3b" }]), "CONSOLIDATED", rules);
    expect(summary(t)).toEqual([{ n: "1 of 1", mode: "PER_LINE", lines: ["2 x Milk tea [Sugar level: 50%]"] }]);
  });

  it("drinks with different modifiers never merge: per-line gives one ticket per variation", () => {
    const rules = buildKitchenTicketRules(ITEMS, [{ id: "cat-tea", kitchen_ticket_mode: "PER_LINE" }]);
    const t = buildKitchenTickets(order([{ ...TEA_50, quantity: 2 }, TEA_0]), "CONSOLIDATED", rules);
    expect(summary(t).map((x) => x.lines[0])).toEqual(["2 x Milk tea [Sugar level: 50%]", "1 x Milk tea [Sugar level: 0%]"]);
  });
});

describe("resolution: item -> category -> business", () => {
  it("an item override beats its category's", () => {
    const rules = buildKitchenTicketRules(
      [{ id: "i", category_id: "c", kitchen_ticket_mode: "PER_LINE" }],
      [{ id: "c", kitchen_ticket_mode: "PER_UNIT" }],
    );
    expect(resolveKitchenTicketMode("i", "CONSOLIDATED", rules)).toBe("PER_LINE");
  });

  it("an item without an override uses its category's; without either, the business mode", () => {
    expect(resolveKitchenTicketMode("item-milktea", "CONSOLIDATED", RULES)).toBe("PER_UNIT");
    const rules = buildKitchenTicketRules([{ id: "i", category_id: "c" }, { id: "j", category_id: null }], [{ id: "c" }]);
    expect(resolveKitchenTicketMode("i", "PER_LINE", rules)).toBe("PER_LINE");
    expect(resolveKitchenTicketMode("j", "PER_UNIT", rules)).toBe("PER_UNIT");
  });

  it("a product missing from the menu, or an ad hoc line, falls back to the business default", () => {
    expect(resolveKitchenTicketMode("item-deleted", "PER_LINE", RULES)).toBe("PER_LINE");
    expect(resolveKitchenTicketMode(null, "PER_LINE", RULES)).toBe("PER_LINE");
    expect(resolveKitchenTicketMode(undefined, "PER_UNIT", RULES)).toBe("PER_UNIT");
    // an item whose category is not in the category list uses the business mode too
    const rules = buildKitchenTicketRules([{ id: "i", category_id: "gone" }], []);
    expect(resolveKitchenTicketMode("i", "CONSOLIDATED", rules)).toBe("CONSOLIDATED");
    const t = buildKitchenTickets(order([line({ id: "x", menu_item_id: "item-deleted", quantity: 2 }), VANILLA]), "PER_UNIT", RULES);
    expect(summary(t).map((x) => x.mode)).toEqual(["PER_UNIT", "PER_UNIT", "CONSOLIDATED"]);
  });

  it("anything other than the three modes is no override (null, absent, unknown, wrong case)", () => {
    const rules = buildKitchenTicketRules(
      [{ id: "a", category_id: "c", kitchen_ticket_mode: "per_unit" }, { id: "b", category_id: "c" }, { id: "d", kitchen_ticket_mode: 7 }],
      [{ id: "c", kitchen_ticket_mode: "SOMETHING" }],
    );
    for (const id of ["a", "b", "d"]) expect(resolveKitchenTicketMode(id, "PER_LINE", rules)).toBe("PER_LINE");
  });

  it("overrides are ignored while the business has not chosen a mode (null / absent / unknown)", () => {
    expect(kitchenTicketRulesFor(null, RULES)).toBeNull();
    expect(kitchenTicketRulesFor(undefined, RULES)).toBeNull();
    expect(kitchenTicketRulesFor("per_line", RULES)).toBeNull();
    expect(kitchenTicketRulesFor("PER_LINE", null)).toBeNull();
    for (const m of MODES) expect(kitchenTicketRulesFor(m, RULES)).toBe(RULES);
  });
});

describe("per-unit cap and weighed lines in a mixed order", () => {
  it(`only the per-unit lines count towards the ${MAX_UNIT_SLIPS}-unit cap, and only their tickets carry the note`, () => {
    const lots = { ...LEMONADE, quantity: MAX_UNIT_SLIPS + 1 };
    const t = buildKitchenTickets(order([VANILLA, lots, TEA_50]), "CONSOLIDATED", RULES);
    expect(summary(t).map((x) => [x.mode, x.lines[0]])).toEqual([
      ["CONSOLIDATED", "3 x Ice cream cone [Flavour: Vanilla]"],
      ["PER_LINE", `${MAX_UNIT_SLIPS + 1} x Lemonade`],
      ["PER_LINE", "1 x Milk tea [Sugar level: 50%]"],
    ]);
    expect(t[0].fallbackNote).toBeNull();
    expect(t[1].fallbackNote).toBe(`Large order (${MAX_UNIT_SLIPS + 2} units): one ticket per item`);
    expect(t[2].fallbackNote).toBe(t[1].fallbackNote);
  });

  it(`a big combined ticket never triggers the cap: ${MAX_UNIT_SLIPS} cones + 2 drinks = 3 tickets`, () => {
    const t = buildKitchenTickets(order([{ ...VANILLA, quantity: MAX_UNIT_SLIPS * 2 }, TEA_50, TEA_0]), "PER_LINE", RULES);
    expect(summary(t).map((x) => x.mode)).toEqual(["CONSOLIDATED", "PER_UNIT", "PER_UNIT"]);
    expect(t.every((x) => x.fallbackNote === null)).toBe(true);
  });

  it("weighed lines keep their own rules: one ticket per piece when per unit, on the combined ticket when consolidated", () => {
    const rules = buildKitchenTicketRules(
      [{ id: "item-biltong", category_id: "cat-meat" }, ...ITEMS],
      [{ id: "cat-meat", kitchen_ticket_mode: "PER_UNIT" }, ...CATEGORIES],
    );
    const piece = (id: string, grams: number) =>
      line({ id, menu_item_id: "item-biltong", name_snapshot: "Biltong", weight_grams: grams } as Partial<OrderItem>);
    const t = buildKitchenTickets(order([piece("w1", 500), piece("w2", 500), VANILLA]), "PER_LINE", rules);
    expect(t.map((x) => [x.mode, x.lines.length, x.lines[0].weightGrams])).toEqual([
      ["PER_UNIT", 1, 500],
      ["PER_UNIT", 1, 500],
      ["CONSOLIDATED", 1, null],
    ]);
  });
});

describe("existing tenants: every override NULL prints exactly what it printed before", () => {
  const biltong = (id: string, grams: number) =>
    line({ id, menu_item_id: "item-milktea", name_snapshot: "Biltong", weight_grams: grams } as Partial<OrderItem>);
  const ORDERS: Array<[string, Order]> = [
    ["the acceptance order", order([VANILLA, SEA_SALT, TEA_50, TEA_0, LEMONADE])],
    ["identical lines rung up twice", order([TEA_50, { ...TEA_50, id: "dup" }, { ...TEA_50, id: "dup2", quantity: 3 }])],
    ["weighed pieces", order([biltong("w1", 500), biltong("w2", 2000), VANILLA])],
    ["over the per-unit cap", order([{ ...LEMONADE, quantity: MAX_UNIT_SLIPS + 1 }, TEA_0])],
    ["exactly at the cap", order([{ ...LEMONADE, quantity: MAX_UNIT_SLIPS }])],
    ["an empty order", order([])],
    ["a zero-quantity line", order([{ ...VANILLA, quantity: 0 }, TEA_50])],
    ["ad hoc lines without a product", order([line({ id: "adhoc", quantity: 2 }), line({ id: "adhoc2", quantity: 2 })])],
    ["a real server POS order", serverOrder as unknown as Order],
  ];
  const NULL_RULES = buildKitchenTicketRules(
    ITEMS.map((i) => ({ ...i, kitchen_ticket_mode: null })),
    CATEGORIES.map((c) => ({ ...c, kitchen_ticket_mode: null })),
  );
  // An older backend (or an offline copy saved before the deploy) has no kitchen_ticket_mode keys at all.
  const ABSENT_RULES = buildKitchenTicketRules(
    ITEMS.map(({ id, category_id }) => ({ id, category_id })),
    CATEGORIES.map(({ id }) => ({ id })),
  );

  for (const [label, o] of ORDERS) {
    it.each(MODES)(`${label}, business mode %s: identical to the pre-override splitter`, (mode) => {
      const before = buildKitchenTicketsBeforeRules(o, mode);
      expect(buildKitchenTickets(o, mode)).toEqual(before);
      expect(buildKitchenTickets(o, mode, null)).toEqual(before);
      expect(buildKitchenTickets(o, mode, NULL_RULES)).toEqual(before);
      expect(buildKitchenTickets(o, mode, ABSENT_RULES)).toEqual(before);
      expect(buildKitchenTickets(o, mode, buildKitchenTicketRules([], []))).toEqual(before);
    });
  }

  it("a business that never chose a mode prints the one combined slip it printed before, whatever the menu says", () => {
    const o = order([VANILLA, TEA_50, TEA_0, LEMONADE]);
    const t = buildKitchenTickets(o, "CONSOLIDATED", kitchenTicketRulesFor(null, RULES));
    expect(t).toEqual(buildKitchenTicketsBeforeRules(o, "CONSOLIDATED"));
    expect(t).toHaveLength(1);
  });
});
