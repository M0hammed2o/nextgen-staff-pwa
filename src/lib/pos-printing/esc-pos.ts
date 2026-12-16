/**
 * Pure ESC/POS encoder for the till (kitchen tickets, drink tickets, test
 * pages, drawer pulse). Customer receipts sent over ESC/POS use the backend's
 * existing renderer (GET /v1/business/receipts/orders/{id}/esc-pos endpoint), so the
 * receipt layout has one owner; this module only covers what the backend
 * cannot build (client-side ticket rules, test pages) plus the drawer pulse.
 *
 * Every function is deterministic and side-effect free so the exact bytes are
 * unit-tested (src/test/pos-printing-escpos.test.ts).
 *
 * Never truncates: text longer than a line wraps (word boundaries first, hard
 * break for a single over-long word). A roll is continuous, so a document has
 * no page-height cap; it ends with a feed and, only if the profile has a
 * cutter, a cut.
 */
import type { DrawerPin, PrinterProfile } from "./profiles";

export const ESC = 0x1b;
export const GS = 0x1d;
export const LF = 0x0a;

export const CMD_INIT = [ESC, 0x40] as const; // ESC @
export const CMD_ALIGN_LEFT = [ESC, 0x61, 0x00] as const;
export const CMD_ALIGN_CENTER = [ESC, 0x61, 0x01] as const;
export const CMD_BOLD_ON = [ESC, 0x45, 0x01] as const;
export const CMD_BOLD_OFF = [ESC, 0x45, 0x00] as const;
export const CMD_SIZE_NORMAL = [GS, 0x21, 0x00] as const;
export const CMD_SIZE_DOUBLE = [GS, 0x21, 0x11] as const; // double width + height
/** GS V 66 0: feed to the cutter and partial cut. Only when profile.cutter. */
export const CMD_CUT = [GS, 0x56, 0x42, 0x00] as const;

export function feed(lines: number): number[] {
  const n = Math.max(0, Math.min(255, Math.floor(lines)));
  return n === 0 ? [] : [ESC, 0x64, n]; // ESC d n
}

/**
 * ESC p m t1 t2 — generate a drawer pulse. m=0 -> connector pin 2, m=1 -> pin 5.
 * t1/t2 are in 2 ms units. Example: pin 2, 50 ms/500 ms -> 1B 70 00 19 FA.
 */
export function drawerPulse(pin: DrawerPin, onTime: number, offTime: number): number[] {
  const byte = (v: number) => {
    if (!Number.isInteger(v) || v < 0 || v > 255) throw new RangeError(`drawer pulse time out of range: ${v}`);
    return v;
  };
  return [ESC, 0x70, pin === 5 ? 0x01 : 0x00, byte(onTime), byte(offTime)];
}

/**
 * Drawer bytes for a profile, or null when the profile must not receive one
 * (browser protocol, or drawer disabled). Callers treat null as "no drawer on
 * this till" — never as an error to work around.
 */
export function drawerPulseForProfile(profile: PrinterProfile): number[] | null {
  if (profile.protocol !== "escpos" || !profile.drawer.enabled) return null;
  return drawerPulse(profile.drawer.pin, profile.drawer.onTime, profile.drawer.offTime);
}

/** Printer code page 437 covers ASCII; accented Latin letters are folded, anything else becomes '?'. */
export function toPrinterText(text: string): string {
  return text
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[–—]/g, "-")
    .replace(/…/g, "...")
    .replace(/[\t\r\n]+/g, " ")
    .replace(/[^\x20-\x7e]/g, "?");
}

/** Word wrap to `width` columns; never drops a character. */
export function wrapText(text: string, width: number, indent = 0): string[] {
  const w = Math.max(1, width);
  const pad = " ".repeat(Math.min(indent, Math.max(0, w - 1)));
  const out: string[] = [];
  let line = pad;
  const push = () => {
    out.push(line);
    line = pad;
  };
  const words = toPrinterText(text).split(" ").filter((x) => x.length > 0);
  if (words.length === 0) return [""];
  for (let word of words) {
    const sep = line.trim().length > 0 ? " " : "";
    if (line.length + sep.length + word.length <= w) {
      line += sep + word;
      continue;
    }
    if (line.trim().length > 0) push();
    while (line.length + word.length > w) {
      const room = w - line.length;
      line += word.slice(0, room);
      word = word.slice(room);
      push();
    }
    line += word;
  }
  if (line.trim().length > 0) out.push(line);
  return out;
}

export type TicketLine =
  | { kind: "text"; text: string; align?: "left" | "center"; bold?: boolean; big?: boolean; indent?: number }
  | { kind: "pair"; left: string; right: string; bold?: boolean }
  | { kind: "rule" }
  | { kind: "blank" };

/** Left text with a right-aligned amount; the amount never wraps, the left side wraps above it. */
export function pairLines(left: string, right: string, width: number): string[] {
  const r = toPrinterText(right);
  const room = Math.max(1, width - r.length - 1);
  const lefts = wrapText(left, room);
  const last = lefts.pop() ?? "";
  return [...lefts, last + " ".repeat(Math.max(1, width - last.length - r.length)) + r];
}

function ascii(s: string): number[] {
  const out: number[] = [];
  for (const ch of s) out.push(ch.charCodeAt(0) & 0x7f);
  return out;
}

/** Plain-text rendering at the profile's width (also used for on-screen previews). */
export function renderTicketText(lines: TicketLine[], charsPerLine: number): string[] {
  const out: string[] = [];
  for (const l of lines) {
    if (l.kind === "rule") out.push("-".repeat(charsPerLine));
    else if (l.kind === "blank") out.push("");
    else if (l.kind === "pair") out.push(...pairLines(l.left, l.right, charsPerLine));
    else out.push(...wrapText(l.text, l.big ? Math.floor(charsPerLine / 2) : charsPerLine, l.indent ?? 0));
  }
  return out;
}

/** Encodes one document: init, body, feed, then a cut only if the profile has a cutter. */
export function encodeTicket(lines: TicketLine[], profile: PrinterProfile): Uint8Array {
  if (profile.protocol !== "escpos") throw new Error("encodeTicket needs an escpos profile");
  const cpl = profile.charsPerLine;
  const bytes: number[] = [...CMD_INIT];
  for (const l of lines) {
    if (l.kind === "rule") {
      bytes.push(...ascii("-".repeat(cpl)), LF);
    } else if (l.kind === "blank") {
      bytes.push(LF);
    } else if (l.kind === "pair") {
      if (l.bold) bytes.push(...CMD_BOLD_ON);
      for (const s of pairLines(l.left, l.right, cpl)) bytes.push(...ascii(s), LF);
      if (l.bold) bytes.push(...CMD_BOLD_OFF);
    } else {
      if (l.align === "center") bytes.push(...CMD_ALIGN_CENTER);
      if (l.bold) bytes.push(...CMD_BOLD_ON);
      if (l.big) bytes.push(...CMD_SIZE_DOUBLE);
      for (const s of wrapText(l.text, l.big ? Math.floor(cpl / 2) : cpl, l.indent ?? 0)) bytes.push(...ascii(s), LF);
      if (l.big) bytes.push(...CMD_SIZE_NORMAL);
      if (l.bold) bytes.push(...CMD_BOLD_OFF);
      if (l.align === "center") bytes.push(...CMD_ALIGN_LEFT);
    }
  }
  bytes.push(...feed(profile.feedLinesAfter));
  if (profile.cutter) bytes.push(...CMD_CUT);
  return Uint8Array.from(bytes);
}

export function toHex(bytes: ArrayLike<number>): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0").toUpperCase()).join(" ");
}

export function toBase64(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}
