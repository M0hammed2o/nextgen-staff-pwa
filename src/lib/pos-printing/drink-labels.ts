/**
 * Individual drink labels (TSPL) from the same KitchenTicket data the ESC/POS
 * and browser kitchen tickets use (documents.ts / lib/kitchenTickets.ts).
 *
 * Which tickets become labels: every ticket that is NOT a CONSOLIDATED slip.
 * With the Ai-CHA rules (cones = CONSOLIDATED, drinks = PER_UNIT) that is
 * exactly the drinks; cones stay on the one consolidated cone ticket and never
 * get a label. A PER_LINE ticket that merged "2 x Bubble tea" is expanded back
 * to one label per physical drink.
 *
 * One label per physical drink, numbered n/N across the whole order's labels
 * ("1/4" ... "4/4"; a single label carries no counter). Job ids are
 * deterministic per base job id + ticket + line + unit, so a retry or a
 * replayed auto-print is dropped by job-dedupe and the bridge; a deliberate
 * reprint passes a new base job id (`...:reprint:<n>`) and prints again.
 *
 * Content, in priority order (what is cut first when the label is full is at
 * the END): order number, product name, size, removed items (allergy-relevant),
 * prep note, other options, add-ons. Overflow is never clipped silently: the
 * last visible row ends in "..." and a "+N more" row says how many rows were
 * left off.
 */
import type { KitchenTicket, KitchenTicketLine } from "@/lib/kitchenTickets";
import {
  type LabelElement,
  type LabelFont,
  type LabelGeometry,
  charsAcross,
  fontMetric,
  fitLine,
  labelDots,
  normaliseGeometry,
  toPrinterAscii,
  withEllipsis,
  wrapText,
} from "./tspl";

export interface DrinkLabel {
  orderNumber: string;
  name: string;
  /** "Cup size: Large" (the first option whose group name mentions size), or null. */
  size: string | null;
  /** Remaining options as "Group: value". */
  options: string[];
  addOns: string[];
  removed: string[];
  note: string | null;
  /** 1-based position among this order's labels, and the order's label count. */
  n: number;
  total: number;
  /** Position in the source ticket list, for stable job ids. */
  ticketIndex: number;
  lineIndex: number;
  unit: number;
}

/** True for tickets that print as individual drink labels (everything but the CONSOLIDATED slip). */
export function isDrinkTicket(t: KitchenTicket): boolean {
  return t.mode !== "CONSOLIDATED";
}

function labelFromLine(t: KitchenTicket, l: KitchenTicketLine): Omit<DrinkLabel, "n" | "total" | "ticketIndex" | "lineIndex" | "unit"> {
  const sizeIdx = l.modifiers.findIndex((m) => /size/i.test(m.label));
  const size = sizeIdx >= 0 ? `${l.modifiers[sizeIdx].label}: ${l.modifiers[sizeIdx].value}` : null;
  const options = l.modifiers.filter((_, i) => i !== sizeIdx).map((m) => `${m.label}: ${m.value}`);
  const name = `${l.name}${l.isCustom ? " (custom item)" : ""}`;
  return {
    orderNumber: t.orderNumber ?? "-",
    name,
    size,
    options,
    addOns: l.addOns.map((a) => `${a.quantity > 1 ? `${a.quantity}x ` : ""}${a.name}`),
    removed: l.removed,
    note: l.note ? `${l.isCustom ? "PREP" : "Note"}: ${l.note}` : null,
  };
}

/** Expands the order's drink tickets into one label per physical drink. Cone (CONSOLIDATED) tickets yield none. */
export function drinkLabelsFromTickets(tickets: KitchenTicket[]): DrinkLabel[] {
  const out: DrinkLabel[] = [];
  tickets.forEach((t, ticketIndex) => {
    if (!isDrinkTicket(t)) return;
    t.lines.forEach((l, lineIndex) => {
      const units = Math.max(1, Math.floor(l.quantity) || 1);
      for (let unit = 1; unit <= units; unit++) {
        out.push({ ...labelFromLine(t, l), n: 0, total: 0, ticketIndex, lineIndex, unit });
      }
    });
  });
  return out.map((l, i) => ({ ...l, n: i + 1, total: out.length }));
}

/** Deterministic bridge job id for one label: same base + same drink = same id. */
export function drinkLabelJobId(baseJobId: string, l: Pick<DrinkLabel, "ticketIndex" | "lineIndex" | "unit">): string {
  return `${baseJobId}:label:${l.ticketIndex + 1}.${l.lineIndex + 1}.${l.unit}`;
}

interface Row {
  text: string;
  font: LabelFont;
}

interface Layout {
  elements: LabelElement[];
  /** Rows (including a cut-off product name) that did not fit and are summarised by "+N more". */
  omitted: number;
}

function layoutWith(label: DrinkLabel, g: LabelGeometry, detailFont: LabelFont): Layout {
  const d = labelDots(g);
  const x = d.margin;
  const bottom = d.margin + d.printableHeight;
  const elements: LabelElement[] = [];
  let y = d.margin;

  // Header: order number (largest font that fits beside the counter) and "n/N".
  const counter = label.total > 1 ? `${label.n}/${label.total}` : "";
  const cFont: LabelFont = "3";
  const cW = counter ? counter.length * fontMetric(cFont, g.dpi).charW : 0;
  const orderText = `#${toPrinterAscii(label.orderNumber)}`;
  const room = d.printableWidth - (counter ? cW + fontMetric("1", g.dpi).charW : 0);
  let hFont: LabelFont = "1";
  for (const f of ["4", "3", "2", "1"] as LabelFont[]) {
    if (orderText.length * fontMetric(f, g.dpi).charW <= room) {
      hFont = f;
      break;
    }
  }
  const hMetric = fontMetric(hFont, g.dpi);
  const hText = fitLine(orderText, Math.max(1, Math.floor(room / hMetric.charW)));
  elements.push({ kind: "text", x, y, font: hFont, xMul: 1, yMul: 1, text: hText });
  if (counter) {
    const cm = fontMetric(cFont, g.dpi);
    elements.push({ kind: "text", x: x + d.printableWidth - cW, y: y + Math.max(0, Math.floor((hMetric.charH - cm.charH) / 2)), font: cFont, xMul: 1, yMul: 1, text: counter });
  }
  y += hMetric.charH + d.rowSpacing;

  let omitted = 0;

  // Product name: font 3, at most two rows, a third row onwards is cut with "...".
  const nameFont: LabelFont = "3";
  const nameChars = charsAcross(g, nameFont);
  let nameRows = wrapText(label.name, nameChars);
  if (nameRows.length > 2) {
    omitted += nameRows.length - 2;
    nameRows = [nameRows[0], withEllipsis(nameRows[1], nameChars)];
  }
  const rows: Row[] = nameRows.map((text) => ({ text, font: nameFont }));

  // Detail rows, highest priority first.
  const dChars = charsAcross(g, detailFont);
  const detail: string[] = [];
  if (label.size) detail.push(...wrapText(label.size, dChars, 2));
  for (const r of label.removed) detail.push(...wrapText(`NO ${r}`, dChars, 2));
  if (label.note) detail.push(...wrapText(label.note, dChars, 2));
  for (const o of label.options) detail.push(...wrapText(o, dChars, 2));
  for (const a of label.addOns) detail.push(...wrapText(`+ ${a}`, dChars, 2));
  for (const text of detail) rows.push({ text, font: detailFont });

  // Fit rows into the remaining height; reserve one row for "+N more" when cutting.
  const heightOf = (r: Row) => fontMetric(r.font, g.dpi).charH + d.rowSpacing;
  const moreFont: LabelFont = detailFont;
  const moreH = fontMetric(moreFont, g.dpi).charH + d.rowSpacing;
  const fits = (list: Row[], extra: number) => y + list.reduce((s, r) => s + heightOf(r), 0) + extra - d.rowSpacing <= bottom;

  let shown = rows.slice();
  if (!fits(shown, omitted > 0 ? moreH : 0)) {
    // Drop rows from the end until the rest plus the "+N more" row fit.
    shown = rows.slice();
    while (shown.length > 0 && !fits(shown, moreH)) shown.pop();
    const cut = rows.length - shown.length;
    omitted += cut;
    if (shown.length > 0) {
      const last = shown[shown.length - 1];
      shown[shown.length - 1] = { ...last, text: withEllipsis(last.text, charsAcross(g, last.font)) };
    }
    shown.push({ text: `+${omitted} more`, font: moreFont });
  } else if (omitted > 0) {
    // Only the product name was cut: still say so.
    shown.push({ text: `+${omitted} more`, font: moreFont });
  }

  for (const r of shown) {
    elements.push({ kind: "text", x, y, font: r.font, xMul: 1, yMul: 1, text: fitLine(r.text, charsAcross(g, r.font)) });
    y += heightOf(r);
  }
  return { elements, omitted };
}

/** Positions every row of one drink label (the same elements the encoder prints and the preview draws). */
export function drinkLabelElements(label: DrinkLabel, geometry: LabelGeometry): LabelElement[] {
  const g = normaliseGeometry(geometry);
  // Prefer the more legible detail font; fall back to the smaller one before cutting anything.
  const big = layoutWith(label, g, "2");
  if (big.omitted === 0) return big.elements;
  const small = layoutWith(label, g, "1");
  return small.omitted < big.omitted ? small.elements : big.elements;
}
