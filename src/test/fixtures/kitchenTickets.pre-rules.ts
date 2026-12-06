// FROZEN COPY of src/lib/kitchenTickets.ts as it was before per-item / per-category overrides
// (release/souk-2026 4aba5a4). Test oracle only: kitchen-ticket-rules.test.ts checks that, with every override
// NULL (every existing tenant), the current buildKitchenTickets returns exactly what this one returned.
// Never import it from application code; never edit it to make a test pass.

import type { Order, OrderItem } from "@/types";
import { formatKg } from "@/lib/weighing";

/**
 * Kitchen ticket splitting — pure, no DOM, no storage.
 *
 * The business setting `kitchen_ticket_mode` (GET /v1/business/pos/settings,
 * migration 0096) decides how one order becomes kitchen slips:
 *
 *   CONSOLIDATED  one slip for the whole order. A tenant that never chose a
 *                 mode (null) gets NO automatic kitchen printing; the order
 *                 screen's manual button treats null as CONSOLIDATED.
 *   PER_LINE      one slip per distinct product + modifier combination, with
 *                 its quantity. Identical lines are merged first, so a drink
 *                 rung up twice as two separate lines still prints ONE slip
 *                 "2 x ...".
 *   PER_UNIT      one slip per physical unit: a line of 5 prints 5 slips,
 *                 each "1 x ...", numbered across the whole order.
 *
 * Add-on quantities are PER UNIT (shared/pricing/engine.py: the unit price
 * includes the add-ons and the line total is unit price x quantity), so a
 * per-unit slip repeats the line's add-ons unchanged.
 *
 * Only what was actually selected is printed: a product with no sugar level
 * simply has no "Sugar level" row — nothing is invented or defaulted here.
 */

export type KitchenTicketMode = "CONSOLIDATED" | "PER_LINE" | "PER_UNIT";

export const KITCHEN_TICKET_MODES: readonly KitchenTicketMode[] = ["CONSOLIDATED", "PER_LINE", "PER_UNIT"];

/** Unknown/absent (an older backend) always means the platform default. */
export function normaliseKitchenTicketMode(value: unknown): KitchenTicketMode {
  return KITCHEN_TICKET_MODES.includes(value as KitchenTicketMode) ? (value as KitchenTicketMode) : "CONSOLIDATED";
}

/**
 * Automatic kitchen printing after a sale is strictly opt-in: the business must
 * have the printing switch on AND must have chosen a mode. An absent mode (older
 * backend) or null ("not chosen") means legacy behaviour: no automatic slips.
 * The order screen's manual button is unaffected (it treats null as CONSOLIDATED).
 */
export function shouldAutoPrintKitchenTickets(settings: { print_kitchen_receipt?: unknown; kitchen_ticket_mode?: unknown } | null | undefined): boolean {
  return settings?.print_kitchen_receipt === true && KITCHEN_TICKET_MODES.includes(settings.kitchen_ticket_mode as KitchenTicketMode);
}

export interface KitchenTicketModifier {
  /** The option group's own name, e.g. "Cup size", "Sugar level". */
  label: string;
  /** Selected option(s); several selections in one group are joined with ", ". */
  value: string;
}

export interface KitchenTicketLine {
  name: string;
  quantity: number;
  /** Net weight of a weighed (sold-by-weight) line; such a line is never merged or split. */
  weightGrams: number | null;
  modifiers: KitchenTicketModifier[];
  addOns: Array<{ name: string; quantity: number }>;
  removed: string[];
  note: string | null;
}

export interface KitchenTicket {
  orderId: string;
  orderNumber: string;
  createdAt: string;
  /** The mode actually used (PER_UNIT falls back to PER_LINE above MAX_UNIT_SLIPS). */
  mode: KitchenTicketMode;
  /** Printed on every slip when the requested mode was not used, else null. */
  fallbackNote: string | null;
  /** 1-based position of this slip in the order's set of slips. */
  index: number;
  count: number;
  lines: KitchenTicketLine[];
  orderNote: string | null;
  orderMode: string | null;
  tableNumber: string | null;
  customerName: string | null;
  /** Only on CONSOLIDATED, which keeps every field the old single slip printed. */
  phoneNumber: string | null;
  deliveryAddress: string | null;
  paid: boolean;
  totalCents: number | null;
}

function lineFromItem(item: OrderItem): KitchenTicketLine {
  const groups = new Map<string, string[]>();
  for (const opt of item.selected_options_snapshot ?? []) {
    const label = (opt.group_name || "Option").trim();
    const list = groups.get(label) ?? [];
    list.push(opt.option_name);
    groups.set(label, list);
  }
  const modifiers: KitchenTicketModifier[] = [];
  if (item.variant_label_snapshot) modifiers.push({ label: "Variant", value: item.variant_label_snapshot });
  for (const [label, values] of groups) modifiers.push({ label, value: values.join(", ") });
  const weighed = item.weight_grams != null && item.weight_grams > 0 ? item.weight_grams : null;
  return {
    // Same "<name> - <kg>" wording as the order screen (lib/weighing.ts orderLineLabel), without the price.
    name: weighed ? `${item.name_snapshot} - ${formatKg(weighed)}` : item.name_snapshot,
    quantity: item.quantity,
    weightGrams: weighed,
    modifiers,
    addOns: (item.add_ons_snapshot ?? []).map((a) => ({ name: a.name, quantity: a.quantity ?? 1 })),
    removed: (item.removed_ingredients_snapshot ?? []).map((r) => r.name),
    note: item.special_instructions?.trim() || null,
  };
}

/** Two lines with the same signature are the same product made the same way. */
export function lineSignature(line: KitchenTicketLine): string {
  return JSON.stringify([
    line.name,
    line.weightGrams,
    line.modifiers.map((m) => [m.label, m.value]),
    [...line.addOns].sort((a, b) => a.name.localeCompare(b.name)).map((a) => [a.name, a.quantity]),
    [...line.removed].sort(),
    line.note,
  ]);
}

/**
 * PER_UNIT never prints more than this many slips for one order; a larger
 * order (a catering run, a mistyped quantity) falls back to PER_LINE and every
 * slip says so, instead of emptying the paper roll.
 */
export const MAX_UNIT_SLIPS = 50;

function mergeIdentical(lines: KitchenTicketLine[]): KitchenTicketLine[] {
  const merged = new Map<string, KitchenTicketLine>();
  lines.forEach((line, i) => {
    // Two weighed lines are two different pieces of meat, never "2 x".
    const key = line.weightGrams ? `weighed:${i}` : lineSignature(line);
    const existing = merged.get(key);
    if (existing) existing.quantity += line.quantity;
    else merged.set(key, { ...line });
  });
  return [...merged.values()];
}

export function buildKitchenTickets(order: Order, mode: KitchenTicketMode): KitchenTicket[] {
  const lines = (order.items ?? []).filter((i) => i.quantity > 0).map(lineFromItem);

  let effective = mode;
  let fallbackNote: string | null = null;
  if (mode === "PER_UNIT") {
    const units = lines.reduce((n, l) => n + (l.weightGrams ? 1 : l.quantity), 0);
    if (units > MAX_UNIT_SLIPS) {
      effective = "PER_LINE";
      fallbackNote = `Large order (${units} units): one ticket per item`;
    }
  }

  let groups: KitchenTicketLine[][];
  if (effective === "PER_LINE") {
    groups = mergeIdentical(lines).map((l) => [l]);
  } else if (effective === "PER_UNIT") {
    groups = [];
    for (const line of lines) {
      if (line.weightGrams) {
        groups.push([line]); // one weighed piece = one slip, weight kept
        continue;
      }
      for (let u = 0; u < line.quantity; u += 1) groups.push([{ ...line, quantity: 1 }]);
    }
  } else {
    groups = [lines];
  }
  if (groups.length === 0) groups = [[]];

  const consolidated = effective === "CONSOLIDATED";
  return groups.map((g, i) => ({
    orderId: order.id,
    orderNumber: order.order_number,
    createdAt: order.created_at,
    mode: effective,
    fallbackNote,
    index: i + 1,
    count: groups.length,
    lines: g,
    orderNote: order.special_instructions?.trim() || null,
    orderMode: order.order_mode || null,
    tableNumber: order.table_number,
    customerName: order.customer_name,
    phoneNumber: consolidated ? order.phone_number : null,
    deliveryAddress: consolidated ? order.delivery_address : null,
    paid: order.payment_status === "PAID",
    totalCents: consolidated ? order.total_cents : null,
  }));
}
