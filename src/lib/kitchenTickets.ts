import type { Order, OrderItem } from "@/types";
import { formatKg } from "@/lib/weighing";

/**
 * Kitchen ticket splitting — pure, no DOM, no storage.
 *
 * The business setting `kitchen_ticket_mode` (GET /v1/business/pos/settings,
 * migration 0096) decides how one order becomes kitchen slips:
 *
 *   CONSOLIDATED  one slip for the whole order (the platform default — every
 *                 tenant that never chose a mode keeps exactly this).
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
 *
 * Per-product / per-category overrides (migration 0097_kitchen_ticket_rules):
 * a menu item and a menu category can each carry their own kitchen_ticket_mode
 * (null = no override). Each order line's EFFECTIVE mode is resolved
 *
 *     item override -> category override -> business mode
 *
 * (resolveKitchenTicketMode). A line whose product is not in the menu the till
 * loaded falls back to the business mode. One order can then mix modes, and is
 * split as follows (one code path, buildKitchenTickets):
 *
 *   - every CONSOLIDATED line goes on ONE combined ticket, each line listed
 *     separately with its own options and quantity (never merged);
 *   - PER_LINE lines: one ticket per distinct product + modifier combination,
 *     identical lines merged first;
 *   - PER_UNIT lines: one ticket per physical unit (weighed piece = one
 *     ticket). If the PER_UNIT lines add up to more than MAX_UNIT_SLIPS units,
 *     those lines fall back to PER_LINE and their tickets say so;
 *   - tickets keep the order the lines were rung up in (the combined ticket sits
 *     where its first line is) and are numbered "n of N" across the whole order.
 *
 * With no override anywhere (every existing tenant: all overrides NULL) every
 * line resolves to the business mode and the result is exactly what this
 * function produced before overrides existed. Overrides never decide WHETHER
 * slips print automatically (shouldAutoPrintKitchenTickets, business settings
 * only), and they are ignored while the business has not chosen a mode
 * (kitchenTicketRulesFor), so a tenant that never opted in prints one combined
 * slip from the order screen, as before.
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
export function shouldAutoPrintKitchenTickets(
  settings: { print_kitchen_receipt?: unknown; kitchen_ticket_mode?: unknown } | null | undefined,
  /**
   * This till prints drink labels (label profile enabled and the receipt profile
   * is ESC/POS via the bridge). Such a till has opted in to ticket splitting on
   * the device, so an unchosen business mode (null) no longer blocks the
   * automatic print; it is treated as CONSOLIDATED and the menu's per-item /
   * per-category overrides decide which lines are drinks.
   */
  labelsActive = false,
): boolean {
  return settings?.print_kitchen_receipt === true && (labelsActive || KITCHEN_TICKET_MODES.includes(settings.kitchen_ticket_mode as KitchenTicketMode));
}

/** True only for exactly one of the three modes (null/absent/unknown = not chosen). */
export function isKitchenTicketMode(value: unknown): value is KitchenTicketMode {
  return KITCHEN_TICKET_MODES.includes(value as KitchenTicketMode);
}

/**
 * Overrides the till read from GET /v1/business/menu/items and /categories (or
 * from its offline copy of those lists). Build it with buildKitchenTicketRules.
 */
export interface KitchenTicketRules {
  /** Menu item id -> its own override (null = none) and its category. */
  items: ReadonlyMap<string, { categoryId: string | null; mode: KitchenTicketMode | null }>;
  /** Category id -> its override (null = none). */
  categories: ReadonlyMap<string, KitchenTicketMode | null>;
}

type MenuItemRuleSource = { id: string; category_id?: string | null; kitchen_ticket_mode?: unknown };
type CategoryRuleSource = { id: string; kitchen_ticket_mode?: unknown };

/**
 * Index the menu's overrides. Anything that is not exactly one of the three
 * modes (null, absent on an older backend or an old offline copy, an unknown
 * value) counts as "no override".
 */
export function buildKitchenTicketRules(
  items: readonly MenuItemRuleSource[] | null | undefined,
  categories: readonly CategoryRuleSource[] | null | undefined,
): KitchenTicketRules {
  return {
    items: new Map(
      (items ?? []).map((i) => [
        i.id,
        { categoryId: i.category_id ?? null, mode: isKitchenTicketMode(i.kitchen_ticket_mode) ? i.kitchen_ticket_mode : null },
      ]),
    ),
    categories: new Map(
      (categories ?? []).map((c) => [c.id, isKitchenTicketMode(c.kitchen_ticket_mode) ? c.kitchen_ticket_mode : null]),
    ),
  };
}

/**
 * The rules to apply for this business's settings: none while the business has
 * not chosen a mode (null/absent/unknown). The order screen's manual print then
 * stays the legacy single combined slip, whatever the menu says; overrides take
 * effect once a business-wide mode is chosen (as the manager screen explains).
 */
export function kitchenTicketRulesFor(
  businessMode: unknown,
  rules: KitchenTicketRules | null | undefined,
  /** See shouldAutoPrintKitchenTickets: a label-printing till honours the overrides even with no business mode chosen. */
  labelsActive = false,
): KitchenTicketRules | null {
  return (labelsActive || isKitchenTicketMode(businessMode)) && rules ? rules : null;
}

/** Effective mode of one order line: item override -> category override -> business mode. */
export function resolveKitchenTicketMode(
  menuItemId: string | null | undefined,
  businessMode: KitchenTicketMode,
  rules: KitchenTicketRules | null | undefined,
): KitchenTicketMode {
  if (!rules || !menuItemId) return businessMode;
  const entry = rules.items.get(menuItemId);
  // Not in the menu the till loaded (deleted, inactive, an older offline copy): business default.
  if (!entry) return businessMode;
  if (entry.mode) return entry.mode;
  const categoryMode = entry.categoryId ? rules.categories.get(entry.categoryId) : null;
  return categoryMode ?? businessMode;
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
  /** The line's special instructions; for a custom item line these are the PREP instructions. */
  note: string | null;
  /** Multi-location POS: a free-text custom item (not a catalogue product). Absent on normal lines. */
  isCustom?: boolean;
  /** A custom item's description (what the cashier typed); absent on normal lines. */
  description?: string | null;
}

export interface KitchenTicket {
  orderId: string;
  orderNumber: string;
  createdAt: string;
  /**
   * The mode this slip was made with (PER_UNIT falls back to PER_LINE above
   * MAX_UNIT_SLIPS). In a mixed order each slip carries its own lines' mode.
   */
  mode: KitchenTicketMode;
  /** Printed on every slip whose lines fell back from PER_UNIT, else null. */
  fallbackNote: string | null;
  /** 1-based position of this slip in the order's set of slips. */
  index: number;
  count: number;
  lines: KitchenTicketLine[];
  orderNote: string | null;
  orderMode: string | null;
  tableNumber: string | null;
  /** Location (branch/stall) the order was taken at; absent for a single-location business (key omitted so their tickets stay byte-identical). */
  locationName?: string | null;
  customerName: string | null;
  /**
   * Phone and address only on the combined (CONSOLIDATED) slip, which keeps every
   * field the old single slip printed. The total only when that slip is the
   * order's only slip: in a mixed order it lists part of the order, and a
   * whole-order total next to part of the items would mislead.
   */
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
    // Custom item lines (multi-location POS) are marked so the kitchen can tell a
    // free-text item from a menu item; their prep instructions travel in `note`.
    ...(item.is_custom ? { isCustom: true, description: item.custom_description?.trim() || null } : {}),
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
    line.isCustom ?? false,
    line.description ?? null,
  ]);
}

/**
 * PER_UNIT never prints more than this many slips for one order; a larger
 * order (a catering run, a mistyped quantity) falls back to PER_LINE and every
 * slip says so, instead of emptying the paper roll.
 */
export const MAX_UNIT_SLIPS = 50;

interface TicketGroup {
  mode: KitchenTicketMode;
  lines: KitchenTicketLine[];
  /** PER_UNIT lines printed PER_LINE because of the MAX_UNIT_SLIPS cap. */
  fellBack: boolean;
}

/**
 * Kitchen slips for one order. `mode` is the business mode; `rules` (optional)
 * are the menu's per-item / per-category overrides, already filtered by
 * kitchenTicketRulesFor. Without rules every line uses `mode`, exactly as before
 * overrides existed.
 */
export function buildKitchenTickets(
  order: Order,
  mode: KitchenTicketMode,
  rules?: KitchenTicketRules | null,
  /** Fallback location name when the order itself carries none (the till's active location). */
  locationName?: string | null,
): KitchenTicket[] {
  const lines = (order.items ?? [])
    .filter((i) => i.quantity > 0)
    .map((i) => ({ line: lineFromItem(i), mode: resolveKitchenTicketMode(i.menu_item_id, mode, rules) }));

  // The cap counts only the units that would print one slip each.
  const units = lines.reduce((n, l) => (l.mode === "PER_UNIT" ? n + (l.line.weightGrams ? 1 : l.line.quantity) : n), 0);
  const capped = units > MAX_UNIT_SLIPS;
  const fallbackNote = capped ? `Large order (${units} units): one ticket per item` : null;

  const groups: TicketGroup[] = [];
  let combined: TicketGroup | null = null;
  const merged = new Map<string, TicketGroup>();
  lines.forEach(({ line, mode: lineMode }, i) => {
    if (lineMode === "CONSOLIDATED") {
      // ONE combined slip for every consolidated line, each listed separately.
      if (!combined) {
        combined = { mode: "CONSOLIDATED", lines: [], fellBack: false };
        groups.push(combined);
      }
      combined.lines.push(line);
    } else if (lineMode === "PER_LINE" || capped) {
      const fellBack = lineMode === "PER_UNIT";
      // Identical lines merge into one slip; two weighed lines are two different pieces, never "2 x".
      const key = line.weightGrams ? `weighed:${i}` : `${fellBack ? "capped" : "line"}:${lineSignature(line)}`;
      const existing = merged.get(key);
      if (existing) existing.lines[0].quantity += line.quantity;
      else {
        const group: TicketGroup = { mode: "PER_LINE", lines: [{ ...line }], fellBack };
        merged.set(key, group);
        groups.push(group);
      }
    } else if (line.weightGrams) {
      groups.push({ mode: "PER_UNIT", lines: [line], fellBack: false }); // one weighed piece = one slip, weight kept
    } else {
      for (let u = 0; u < line.quantity; u += 1) groups.push({ mode: "PER_UNIT", lines: [{ ...line, quantity: 1 }], fellBack: false });
    }
  });
  if (groups.length === 0) groups.push({ mode, lines: [], fellBack: false });

  return groups.map((g, i) => {
    const consolidated = g.mode === "CONSOLIDATED";
    const location = order.location_name?.trim() || locationName?.trim() || null;
    return {
      ...(location ? { locationName: location } : {}),
      orderId: order.id,
      orderNumber: order.order_number,
      createdAt: order.created_at,
      mode: g.mode,
      fallbackNote: g.fellBack ? fallbackNote : null,
      index: i + 1,
      count: groups.length,
      lines: g.lines,
      orderNote: order.special_instructions?.trim() || null,
      orderMode: order.order_mode || null,
      tableNumber: order.table_number,
      customerName: order.customer_name,
      phoneNumber: consolidated ? order.phone_number : null,
      deliveryAddress: consolidated ? order.delivery_address : null,
      paid: order.payment_status === "PAID",
      totalCents: consolidated && groups.length === 1 ? order.total_cents : null,
    };
  });
}
