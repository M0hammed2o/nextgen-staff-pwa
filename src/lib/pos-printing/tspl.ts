/**
 * Pure TSPL (TSC Printer Language) encoder for small gap-label printers.
 *
 * TSPL is a text command language: SIZE / GAP / DIRECTION / CLS / TEXT / BOX /
 * BAR / PRINT, each terminated by CRLF. Nothing here talks to a printer; the
 * bytes go through the local print bridge to a printer profile set to raw
 * transport (see label-profile.ts).
 *
 * Geometry is in millimetres (label size, gap) plus the head resolution in dpi
 * (203 is the common 8 dots/mm head; 300 is supported). Everything laid out on
 * the label is in dots, derived from the geometry, and never runs past the
 * printable width: text is wrapped (wrapText) and anything that cannot fit is
 * cut with an explicit "..." marker plus a "+N more" line (drink-labels.ts),
 * never silently clipped by the printer.
 *
 * Built-in fonts: only ASCII is assumed to exist on every printer, so all text
 * is folded to printable ASCII first (toPrinterAscii). The truncation marker is
 * therefore "..." (three dots), not the single "…" glyph.
 *
 * UNVERIFIED on hardware: the built-in font cell sizes below are the TSC
 * documented values for 203 / 300 dpi. A clone printer (Gainscha, Xprinter)
 * may differ slightly; confirm with the "Print test label" screen.
 */

export type LabelDpi = 203 | 300;
export type LabelFont = "1" | "2" | "3" | "4" | "5";

export interface LabelGeometry {
  widthMm: number;
  heightMm: number;
  /** Gap between labels, mm (0 for black-mark/continuous media). */
  gapMm: number;
  dpi: LabelDpi;
  /** Vertical print offset in mm (TSPL SHIFT), negative = up. Optional; 0/absent emits nothing. Set per till after a physical test. */
  offsetMm?: number;
}

export const DEFAULT_LABEL_GEOMETRY: LabelGeometry = { widthMm: 50, heightMm: 30, gapMm: 2, dpi: 203 };

/** Blank border kept on all four sides, mm. */
export const LABEL_MARGIN_MM = 2;
/** Vertical space between printed rows, in dots at 203 dpi (scaled for 300). */
const ROW_SPACING_203 = 8;

export interface FontMetric {
  charW: number;
  charH: number;
}

const FONTS: Record<LabelDpi, Record<LabelFont, FontMetric>> = {
  203: { "1": { charW: 8, charH: 12 }, "2": { charW: 12, charH: 20 }, "3": { charW: 16, charH: 24 }, "4": { charW: 24, charH: 32 }, "5": { charW: 32, charH: 48 } },
  300: { "1": { charW: 12, charH: 20 }, "2": { charW: 18, charH: 30 }, "3": { charW: 24, charH: 36 }, "4": { charW: 36, charH: 48 }, "5": { charW: 48, charH: 72 } },
};

export function fontMetric(font: LabelFont, dpi: LabelDpi): FontMetric {
  return FONTS[dpi][font];
}

export function mmToDots(mm: number, dpi: LabelDpi): number {
  return Math.round((mm * dpi) / 25.4);
}

const clamp = (n: unknown, lo: number, hi: number, fallback: number): number => {
  const v = typeof n === "number" && Number.isFinite(n) ? n : fallback;
  return Math.round(Math.max(lo, Math.min(hi, v)) * 10) / 10;
};

/** Safe geometry from anything (storage, a form): out-of-range values are clamped, junk gets the default. */
export function normaliseGeometry(raw: unknown): LabelGeometry {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const offsetMm = clamp(r.offsetMm, -30, 30, 0);
  return {
    widthMm: clamp(r.widthMm, 20, 104, DEFAULT_LABEL_GEOMETRY.widthMm),
    heightMm: clamp(r.heightMm, 20, 200, DEFAULT_LABEL_GEOMETRY.heightMm),
    gapMm: clamp(r.gapMm, 0, 10, DEFAULT_LABEL_GEOMETRY.gapMm),
    dpi: r.dpi === 300 ? 300 : 203,
    ...(offsetMm !== 0 ? { offsetMm } : {}),
  };
}

export interface LabelDots {
  width: number;
  height: number;
  margin: number;
  printableWidth: number;
  printableHeight: number;
  rowSpacing: number;
}

export function labelDots(g: LabelGeometry): LabelDots {
  const width = mmToDots(g.widthMm, g.dpi);
  const height = mmToDots(g.heightMm, g.dpi);
  const margin = mmToDots(LABEL_MARGIN_MM, g.dpi);
  return {
    width,
    height,
    margin,
    printableWidth: width - 2 * margin,
    printableHeight: height - 2 * margin,
    rowSpacing: Math.round((ROW_SPACING_203 * g.dpi) / 203),
  };
}

/** How many characters of `font` fit across the printable width. */
export function charsAcross(g: LabelGeometry, font: LabelFont): number {
  return Math.max(0, Math.floor(labelDots(g).printableWidth / fontMetric(font, g.dpi).charW));
}

// ── Text handling ────────────────────────────────────────────────────────────

/** Folds text to printable ASCII (what every built-in printer font has); never throws. */
export function toPrinterAscii(input: string): string {
  return input
    .replace(/…/g, "...")
    .replace(/[‘’‚′]/g, "'")
    .replace(/[“”„″]/g, '"')
    .replace(/[–—−]/g, "-")
    .replace(/[\r\n\t]+/g, " ")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^\x20-\x7e]/g, "?");
}

/**
 * Word-wraps to at most `maxChars` per line. A word longer than a line is
 * hard-split; continuation lines are prefixed with `indent` spaces (and wrap
 * `indent` chars earlier, so no line ever exceeds maxChars).
 */
export function wrapText(text: string, maxChars: number, indent = 0): string[] {
  if (maxChars < 1) return [];
  const words = toPrinterAscii(text).split(/ +/).filter(Boolean);
  const lines: string[] = [];
  let cur = "";
  const limit = () => (lines.length === 0 ? maxChars : Math.max(1, maxChars - indent));
  const flush = () => {
    if (cur) lines.push(lines.length === 0 ? cur : " ".repeat(Math.min(indent, maxChars - 1)) + cur);
    cur = "";
  };
  for (let word of words) {
    while (word.length > limit()) {
      // Hard-split an over-long word; start it on a fresh line.
      if (cur) flush();
      const room = limit();
      cur = word.slice(0, room);
      word = word.slice(room);
      flush();
    }
    if (!cur) cur = word;
    else if (cur.length + 1 + word.length <= limit()) cur += ` ${word}`;
    else {
      flush();
      cur = word;
    }
  }
  flush();
  return lines;
}

/** Marks a line as cut: ends it with "..." within maxChars. */
export function withEllipsis(line: string, maxChars: number): string {
  const t = toPrinterAscii(line).replace(/\s+$/, "");
  if (maxChars <= 3) return ".".repeat(Math.max(0, maxChars));
  return t.length + 3 <= maxChars ? `${t}...` : `${t.slice(0, maxChars - 3).replace(/\s+$/, "")}...`;
}

/** One-line fit: the text itself when it fits, else cut with an explicit "...". */
export function fitLine(text: string, maxChars: number): string {
  const t = toPrinterAscii(text);
  return t.length <= maxChars ? t : withEllipsis(t, maxChars);
}

// ── Elements and encoder ─────────────────────────────────────────────────────

export type LabelElement =
  | { kind: "text"; x: number; y: number; font: LabelFont; xMul: number; yMul: number; text: string }
  | { kind: "box"; x1: number; y1: number; x2: number; y2: number; thickness: number }
  | { kind: "bar"; x: number; y: number; width: number; height: number };

function escapeText(s: string): string {
  // TSPL quotes the string; \" is a literal quote. Backslash is not escapable, so it is replaced.
  return toPrinterAscii(s).replace(/\\/g, "/").replace(/"/g, '\\"');
}

const mm = (n: number): string => String(Math.round(n * 10) / 10);

/** The TSPL program for one label (readable text; encodeTspl wraps it in bytes). */
export function tsplProgram(elements: LabelElement[], geometry: LabelGeometry, copies = 1): string {
  const g = normaliseGeometry(geometry);
  const out: string[] = [
    `SIZE ${mm(g.widthMm)} mm,${mm(g.heightMm)} mm`,
    `GAP ${mm(g.gapMm)} mm,0 mm`,
    "DIRECTION 1",
    "REFERENCE 0,0",
  ];
  const shift = Math.round(((g.offsetMm ?? 0) * g.dpi) / 25.4);
  if (shift !== 0) out.push(`SHIFT ${shift}`);
  out.push("CLS");
  for (const e of elements) {
    if (e.kind === "text") out.push(`TEXT ${e.x},${e.y},"${e.font}",0,${e.xMul},${e.yMul},"${escapeText(e.text)}"`);
    else if (e.kind === "box") out.push(`BOX ${e.x1},${e.y1},${e.x2},${e.y2},${e.thickness}`);
    else out.push(`BAR ${e.x},${e.y},${e.width},${e.height}`);
  }
  const n = Math.max(1, Math.min(99, Math.floor(copies)));
  out.push(`PRINT 1,${n}`);
  return out.map((l) => `${l}\r\n`).join("");
}

export function encodeTspl(elements: LabelElement[], geometry: LabelGeometry, copies = 1): Uint8Array {
  // tsplProgram only ever emits printable ASCII + CRLF, so UTF-8 == the bytes sent.
  return new TextEncoder().encode(tsplProgram(elements, geometry, copies));
}

/**
 * Alignment / border test pattern: a frame at the printable edge, a second
 * frame at the label edge, a centre cross and a size caption. If the outer
 * frame is cut off, the media size / gap calibration is wrong.
 */
export function testPatternElements(geometry: LabelGeometry): LabelElement[] {
  const g = normaliseGeometry(geometry);
  const d = labelDots(g);
  const m = d.margin;
  const f1 = fontMetric("1", g.dpi);
  const f2 = fontMetric("2", g.dpi);
  const chars = charsAcross(g, "2");
  const cx = Math.floor(d.width / 2);
  const cy = Math.floor(d.height / 2);
  const lines = [fitLine("TEST LABEL", chars), fitLine(`${mm(g.widthMm)}x${mm(g.heightMm)} mm ${g.dpi} dpi`, charsAcross(g, "1")), fitLine("NOT AN ORDER", charsAcross(g, "1"))];
  return [
    { kind: "box", x1: 0, y1: 0, x2: d.width - 1, y2: d.height - 1, thickness: 1 },
    { kind: "box", x1: m, y1: m, x2: d.width - m - 1, y2: d.height - m - 1, thickness: 2 },
    { kind: "bar", x: cx, y: m + 2, width: 1, height: d.height - 2 * m - 4 },
    { kind: "bar", x: m + 2, y: cy, width: d.width - 2 * m - 4, height: 1 },
    { kind: "text", x: m + 8, y: m + 8, font: "2", xMul: 1, yMul: 1, text: lines[0] },
    { kind: "text", x: m + 8, y: m + 8 + f2.charH + 4, font: "1", xMul: 1, yMul: 1, text: lines[1] },
    { kind: "text", x: m + 8, y: d.height - m - 8 - f1.charH, font: "1", xMul: 1, yMul: 1, text: lines[2] },
  ];
}
