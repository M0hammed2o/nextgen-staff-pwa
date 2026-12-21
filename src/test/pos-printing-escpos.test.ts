import { describe, expect, it } from "vitest";
import { BUILTIN_PROFILES, normaliseProfile, loadProfile, saveProfile, type PrinterProfile } from "@/lib/pos-printing/profiles";
import { drawerPulse, drawerPulseForProfile, encodeTicket, toHex, wrapText, pairLines, renderTicketText } from "@/lib/pos-printing/esc-pos";
import { kitchenTicketToLines, receiptToLines, sampleLongKitchenTicket, sampleReceipt } from "@/lib/pos-printing/documents";

const p = (id: string) => BUILTIN_PROFILES.find((x) => x.id === id)! as PrinterProfile;

describe("ESC/POS byte sequences", () => {
  it("drawer pulse pin 2 = 1B 70 00 19 FA, pin 5 = 1B 70 01 19 FA", () => {
    expect(toHex(drawerPulse(2, 0x19, 0xfa))).toBe("1B 70 00 19 FA");
    expect(toHex(drawerPulse(5, 0x19, 0xfa))).toBe("1B 70 01 19 FA");
  });
  it("rejects out-of-range pulse times instead of sending garbage", () => {
    expect(() => drawerPulse(2, 256, 0)).toThrow(RangeError);
    expect(() => drawerPulse(2, -1, 0)).toThrow(RangeError);
  });
  it("no drawer bytes for a browser profile or a disabled drawer", () => {
    expect(drawerPulseForProfile(p("browser-58"))).toBeNull();
    expect(drawerPulseForProfile({ ...p("escpos-58"), drawer: { ...p("escpos-58").drawer, enabled: false } })).toBeNull();
    expect(toHex(drawerPulseForProfile(p("escpos-58"))!)).toBe("1B 70 00 19 FA");
  });
  it("exact document bytes: init, text, feed, and a cut only with a cutter", () => {
    const lines = [{ kind: "text" as const, text: "Hi" }];
    // init, font A, default line spacing, left margin 0, printing-area width (384 = 0x0180, 576 = 0x0240 dots)
    expect(toHex(encodeTicket(lines, p("escpos-58")))).toBe("1B 40 1B 4D 00 1B 32 1D 4C 00 00 1D 57 80 01 48 69 0A 1B 64 04");
    // a cutter profile: token feed (1 line) then GS V 66 0, which itself feeds to the blade
    expect(toHex(encodeTicket(lines, p("escpos-80")))).toBe("1B 40 1B 4D 00 1B 32 1D 4C 00 00 1D 57 40 02 48 69 0A 1B 64 01 1D 56 42 00");
  });
  it("bold/centre/double are switched back off", () => {
    const hex = toHex(encodeTicket([{ kind: "text", text: "A", align: "center", bold: true, big: true }], { ...p("escpos-58"), feedLinesAfter: 0 }));
    expect(hex).toBe("1B 40 1B 4D 00 1B 32 1D 4C 00 00 1D 57 80 01 1B 61 01 1B 45 01 1D 21 11 41 0A 1D 21 00 1B 45 00 1B 61 00");
  });
  it("refuses to encode for a browser profile", () => {
    expect(() => encodeTicket([], p("browser-80"))).toThrow();
  });
});

describe("wrapping never truncates", () => {
  it("wraps words and hard-breaks an over-long word at 32/48 columns", () => {
    const long = "Supercalifragilisticexpialidocious-and-even-longer-word plus tail";
    for (const w of [32, 48]) {
      const out = wrapText(long, w);
      expect(out.every((l) => l.length <= w)).toBe(true);
      expect(out.join("").replace(/ /g, "")).toBe(long.replace(/ /g, ""));
    }
  });
  it("pair lines keep the amount right-aligned on the last line", () => {
    const out = pairLines("A very long product name that will wrap on 58mm paper", "R123.45", 32);
    expect(out.every((l) => l.length <= 32)).toBe(true);
    expect(out[out.length - 1].endsWith("R123.45")).toBe(true);
  });
  it("a 61-line sample receipt keeps its last line and total at 58 and 80 mm", () => {
    for (const cpl of [32, 48]) {
      const text = renderTicketText(receiptToLines(sampleReceipt(cpl === 32 ? 58 : 80, 60)), cpl);
      expect(text.every((l) => l.length <= cpl)).toBe(true);
      expect(text.join("\n")).toContain("END OF TEST RECEIPT");
      expect(text.join("\n")).toContain("Open-price special");
    }
  });
  it("a long kitchen ticket is one escpos document with every line", () => {
    const bytes = encodeTicket(kitchenTicketToLines(sampleLongKitchenTicket(40)), p("escpos-58"));
    const s = String.fromCharCode(...bytes).replace(/\n/g, " ");
    expect(s).toContain("Ice cream cone 40");
    expect(s).toContain("END OF LONG KITCHEN TICKET");
  });
  it("non-ASCII text is folded, never sent as raw multibyte", () => {
    const bytes = encodeTicket([{ kind: "text", text: "Café – crème 🍦" }], p("escpos-58"));
    // The 15-byte header is control bytes (GS W 384 = 80 01); everything after it is the text.
    expect(Array.from(bytes).slice(15).every((b) => b < 0x80)).toBe(true);
  });
});

describe("profiles", () => {
  it("geometry: 58 mm = 384 dots / 32 chars, 80 mm = 576 dots / 48 chars", () => {
    expect([p("escpos-58").dotsPerLine, p("escpos-58").charsPerLine]).toEqual([384, 32]);
    expect([p("escpos-80").dotsPerLine, p("escpos-80").charsPerLine]).toEqual([576, 48]);
  });
  it("normalise: a browser profile can never carry drawer or cut", () => {
    const n = normaliseProfile({ protocol: "browser-none", cutter: true, drawer: { enabled: true, pin: 5 } })!;
    expect(n.cutter).toBe(false);
    expect(n.drawer.enabled).toBe(false);
  });
  it("per register, falling back to location then business, then tenant paper width", () => {
    localStorage.clear();
    const scope = { businessId: "b1", locationId: "l1", registerId: "r1" };
    expect(loadProfile(scope, 58).id).toBe("browser-58");
    saveProfile({ ...scope, registerId: null }, p("escpos-80"));
    expect(loadProfile(scope).id).toBe("escpos-80");
    saveProfile(scope, p("escpos-58"));
    expect(loadProfile(scope).id).toBe("escpos-58");
    expect(loadProfile({ ...scope, registerId: "r2" }).id).toBe("escpos-80");
  });
});
