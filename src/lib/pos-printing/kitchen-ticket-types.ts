/**
 * Types only. Copied from `src/lib/kitchenTickets.ts` on release/souk-2026
 * (kitchen tickets per order/line/unit), which is NOT on the multi-location
 * POS line this branch is built from. documents.ts needs the shape to turn a
 * kitchen slip into ESC/POS lines; nothing in the till builds these tickets
 * here (only the printer-test samples do). When the kitchen-ticket work is
 * merged, delete this file and import from "@/lib/kitchenTickets" instead.
 */
export type KitchenTicketMode = "CONSOLIDATED" | "PER_LINE" | "PER_UNIT";

export interface KitchenTicketModifier {
  label: string;
  value: string;
}

export interface KitchenTicketLine {
  name: string;
  quantity: number;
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
  mode: KitchenTicketMode;
  fallbackNote: string | null;
  index: number;
  count: number;
  lines: KitchenTicketLine[];
  orderNote: string | null;
  orderMode: string | null;
  tableNumber: string | null;
  customerName: string | null;
  phoneNumber: string | null;
  deliveryAddress: string | null;
  paid: boolean;
  totalCents: number | null;
}
