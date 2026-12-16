import type { CartLine, POSCustomItemRequest } from "@/types";

/** Limits mirror the backend's POSCustomItem validation. */
export const CUSTOM_NAME_MAX = 120;
export const CUSTOM_TEXT_MAX = 500;
export const CUSTOM_QTY_MIN = 1;
export const CUSTOM_QTY_MAX = 999;

export interface CustomItemInput {
  name: string;
  description: string;
  /** Rands as typed, e.g. "45.50". */
  unitPriceRand: string;
  quantity: string;
  prepInstructions: string;
}

export type CustomItemResult =
  | { ok: true; value: { name: string; description: string | null; unitPriceCents: number; quantity: number; prepInstructions: string | null } }
  | { ok: false; error: string };

/** Rands string -> integer cents, or null when it is not a clean amount. */
export function randsToCents(rand: string): number | null {
  const t = rand.trim().replace(",", ".");
  if (!/^\d+(\.\d{1,2})?$/.test(t)) return null;
  return Math.round(parseFloat(t) * 100);
}

export function validateCustomItem(input: CustomItemInput, maxUnitPriceCents: number | undefined): CustomItemResult {
  const name = input.name.trim();
  if (name.length < 1) return { ok: false, error: "Enter an item name" };
  if (name.length > CUSTOM_NAME_MAX) return { ok: false, error: `Name must be ${CUSTOM_NAME_MAX} characters or fewer` };
  const description = input.description.trim();
  if (description.length > CUSTOM_TEXT_MAX) return { ok: false, error: `Description must be ${CUSTOM_TEXT_MAX} characters or fewer` };
  const prep = input.prepInstructions.trim();
  if (prep.length > CUSTOM_TEXT_MAX) return { ok: false, error: `Prep instructions must be ${CUSTOM_TEXT_MAX} characters or fewer` };
  const cents = randsToCents(input.unitPriceRand);
  if (cents === null) return { ok: false, error: "Enter a valid price, e.g. 45.50" };
  if (cents <= 0) return { ok: false, error: "Price must be more than R0.00" };
  if (maxUnitPriceCents != null && cents > maxUnitPriceCents) {
    return { ok: false, error: `Price can be at most R${(maxUnitPriceCents / 100).toFixed(2)}` };
  }
  const qtyText = input.quantity.trim();
  if (!/^\d+$/.test(qtyText)) return { ok: false, error: "Quantity must be a whole number" };
  const quantity = parseInt(qtyText, 10);
  if (quantity < CUSTOM_QTY_MIN || quantity > CUSTOM_QTY_MAX) {
    return { ok: false, error: `Quantity must be between ${CUSTOM_QTY_MIN} and ${CUSTOM_QTY_MAX}` };
  }
  return {
    ok: true,
    value: { name, description: description || null, unitPriceCents: cents, quantity, prepInstructions: prep || null },
  };
}

let customSeq = 0;
/** Stable, one-time key generated at creation (never derived from editable fields). */
export function newCustomLineKey(): string {
  customSeq += 1;
  return `custom::${Date.now()}::${customSeq}`;
}

export function makeCustomCartLine(v: Extract<CustomItemResult, { ok: true }>["value"]): CartLine {
  return {
    key: newCustomLineKey(),
    menuItemId: "",
    name: v.name,
    basePriceCents: v.unitPriceCents,
    quantity: v.quantity,
    requiresPreparation: true,
    selectedOptionIds: {},
    selectedOptionsDisplay: [],
    addOnSelections: [],
    removedIngredientIds: [],
    removedIngredientsDisplay: [],
    specialInstructions: null,
    isCustom: true,
    customDescription: v.description,
    prepInstructions: v.prepInstructions,
  };
}

/** Splits a cart into the checkout payload's `items` and `custom_items`. */
export function customItemsPayload(cart: CartLine[]): POSCustomItemRequest[] {
  return cart
    .filter((l) => l.isCustom)
    .map((l) => ({
      name: l.name,
      description: l.customDescription ?? null,
      unit_price_cents: l.basePriceCents,
      quantity: l.quantity,
      prep_instructions: l.prepInstructions ?? null,
    }));
}
