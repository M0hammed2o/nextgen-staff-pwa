/**
 * Wire format for the customer display. Deliberately a closed list of
 * customer-safe fields: there is no place in these types for staff names, PINs,
 * costs/margins, discount reasons, kitchen/prep notes, customer phone/name, or
 * any order other than the one in progress.
 */
export interface CfdBranding {
  name: string;
  branchName: string | null;
  logoUrl: string | null;
  /** Resolved display colour (#rrggbb) or null for the neutral default. Not sensitive. */
  accentColour?: string | null;
}

export interface CfdIdle {
  /** Online-ordering URL (also rendered as a QR code), if configured. */
  onlineUrl: string | null;
}

export interface CfdLine {
  key: string;
  name: string;
  imageUrl: string | null;
  quantity: number;
  /** Value of the option group named like "Size", if the line has one. */
  size: string | null;
  /** Other chosen options, e.g. "Oat milk". */
  options: string[];
  addOns: { name: string; quantity: number }[];
  /** "No onion" style removals and the customer's own note. */
  modifiers: string[];
  lineTotalCents: number;
}

export interface CfdPayment {
  /** Cashier's current choice, e.g. "Cash", "Card". Null while still choosing. */
  methodLabel: string | null;
  cashReceivedCents: number | null;
  /** Only set when the till has already computed it and it is not negative. */
  changeDueCents: number | null;
}

export type CfdView =
  | { mode: "idle" }
  | {
      mode: "transaction";
      lines: CfdLine[];
      subtotalCents: number;
      discountCents: number;
      loyaltyDiscountCents: number;
      deliveryFeeCents: number;
      totalCents: number;
      payment: CfdPayment | null;
    }
  | {
      mode: "paid";
      orderNumber: string;
      totalCents: number;
      methodLabel: string | null;
      cashReceivedCents: number | null;
      changeDueCents: number | null;
    };

export interface CfdSnapshot {
  v: 1;
  scopeId: string;
  seq: number;
  branding: CfdBranding;
  idle: CfdIdle;
  view: CfdView;
}

export type CfdMessage = { type: "hello" } | { type: "snapshot"; snapshot: CfdSnapshot };

/** The display returns to idle this long after a payment confirmation. */
export const CFD_PAID_HOLD_MS = 8000;
