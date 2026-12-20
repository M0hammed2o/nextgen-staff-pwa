/**
 * Pure mapping from the till's own state to the customer display's snapshot.
 * No money maths lives here: every amount is a value the POS already computed
 * (lineTotalCents, estimatedTotalCents, the backend's own order totals).
 */
import type { CartLine, MenuItemEntry, Order } from "@/types";
import { lineTotalCents } from "@/components/pos/CartPanel";
import type { CfdBranding, CfdIdle, CfdLine, CfdPayment, CfdSnapshot, CfdView } from "./types";

const MAX_IDLE_IMAGES = 24;

export function paymentMethodLabel(method: string | null | undefined): string | null {
  if (!method) return null;
  switch (method.toUpperCase()) {
    case "CASH": return "Cash";
    case "CARD": return "Card";
    case "PAY_BY_LINK": return "Pay by link";
    case "OTHER": return "Other";
    case "SPLIT": return "Split payment";
    default: {
      const s = method.replace(/_/g, " ").toLowerCase();
      return s.charAt(0).toUpperCase() + s.slice(1);
    }
  }
}

export function buildCfdLines(cart: CartLine[], items: MenuItemEntry[]): CfdLine[] {
  const imageById = new Map(items.map((i) => [i.id, i.image_url]));
  return cart.map((line) => {
    let size: string | null = null;
    const options: string[] = [];
    for (const o of line.selectedOptionsDisplay) {
      if (size === null && /size/i.test(o.groupName)) size = o.optionName;
      else options.push(o.optionName);
    }
    const modifiers = line.removedIngredientsDisplay.map((r) => `No ${r.name}`);
    if (line.specialInstructions?.trim()) modifiers.push(line.specialInstructions.trim());
    return {
      key: line.key,
      name: line.name,
      imageUrl: line.isCustom ? null : (imageById.get(line.menuItemId) ?? null),
      quantity: line.quantity,
      size,
      options,
      addOns: line.addOnSelections.map((a) => ({ name: a.name, quantity: a.quantity })),
      modifiers,
      lineTotalCents: lineTotalCents(line),
    };
  });
}

export function buildTransactionView(args: {
  cart: CartLine[];
  items: MenuItemEntry[];
  subtotalCents: number;
  discountCents: number;
  loyaltyDiscountCents: number;
  deliveryFeeCents: number;
  totalCents: number;
  payment: CfdPayment | null;
}): CfdView {
  if (args.cart.length === 0) return { mode: "idle" };
  return {
    mode: "transaction",
    lines: buildCfdLines(args.cart, args.items),
    subtotalCents: args.subtotalCents,
    discountCents: args.discountCents,
    loyaltyDiscountCents: args.loyaltyDiscountCents,
    deliveryFeeCents: args.deliveryFeeCents,
    totalCents: args.totalCents,
    payment: args.payment,
  };
}

/** Confirmation view: the backend's own order figures, never recomputed. */
export function buildPaidView(order: Pick<Order, "order_number" | "total_cents" | "payment_method" | "cash_tendered_cents" | "change_due_cents">): CfdView {
  const change = order.change_due_cents;
  return {
    mode: "paid",
    orderNumber: order.order_number,
    totalCents: order.total_cents,
    methodLabel: paymentMethodLabel(order.payment_method),
    cashReceivedCents: order.cash_tendered_cents ?? null,
    changeDueCents: change != null && change >= 0 ? change : null,
  };
}

export function buildIdleImages(items: MenuItemEntry[]): CfdIdle["images"] {
  const seen = new Set<string>();
  const out: CfdIdle["images"] = [];
  for (const i of items) {
    if (!i.is_active || !i.image_url || seen.has(i.image_url)) continue;
    seen.add(i.image_url);
    out.push({ url: i.image_url, name: i.name });
    if (out.length >= MAX_IDLE_IMAGES) break;
  }
  return out;
}

export function buildSnapshot(args: {
  scopeId: string;
  seq: number;
  branding: CfdBranding;
  idle: CfdIdle;
  view: CfdView;
}): CfdSnapshot {
  return { v: 1, ...args };
}
