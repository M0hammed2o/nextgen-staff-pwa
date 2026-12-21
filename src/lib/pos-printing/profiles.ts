/**
 * Printer profiles for NextGen POS tills (reusable for every POS tenant, not
 * Ai-CHA specific).
 *
 * A profile says what the till's printer physically is and how the till may
 * talk to it. Nothing printer-specific is assumed: a command (cut, drawer
 * pulse) is only ever generated when the profile says the hardware supports it
 * AND the protocol can carry it.
 *
 *  - protocol "escpos": raw ESC/POS bytes, sent through the local print bridge
 *    (backend repo `tools/print-bridge/nextgen_print_bridge.py`, loopback only).
 *    The only channel that can cut paper exactly or open a cash drawer.
 *  - protocol "browser-none": window.print() through the OS printer driver.
 *    No raw bytes reach the printer, so NO drawer pulse and NO cut command can
 *    be sent from the till; the driver decides feed/cut. A browser cannot open
 *    a cash drawer.
 *
 * Geometry (203 dpi thermal heads): 58 mm roll = 384 dots printable (48 mm),
 * 32 characters per line in font A; 80 mm roll = 576 dots (72 mm), 48 chars.
 *
 * Scope: a profile is chosen per location AND register. Until the multi-location
 * POS core exposes per-location printer settings (see PrinterProfileSource in
 * pos-hooks.ts), the selection is stored on this device, keyed by
 * business/location/register, so two registers in one shop can differ.
 */

export type PrintProtocol = "escpos" | "browser-none";
export type PaperWidthMm = 58 | 80;
/** ESC p m: m=0 drives connector pin 2, m=1 drives pin 5. */
export type DrawerPin = 2 | 5;

export interface DrawerSettings {
  enabled: boolean;
  pin: DrawerPin;
  /** Pulse ON time, units of 2 ms (ESC p t1). 0x19 = 25 -> 50 ms. */
  onTime: number;
  /** Pulse OFF time, units of 2 ms (ESC p t2). 0xFA = 250 -> 500 ms. */
  offTime: number;
}

export interface PrinterProfile {
  id: string;
  name: string;
  protocol: PrintProtocol;
  paperWidthMm: PaperWidthMm;
  /** Printable dots per line (384 at 58 mm, 576 at 80 mm). */
  dotsPerLine: number;
  /** Font A characters per line (32 at 58 mm, 48 at 80 mm). */
  charsPerLine: number;
  /** Only when true is a cut command (GS V) ever appended. */
  cutter: boolean;
  /** Lines fed after a document so the tear bar / cutter clears the last line. */
  feedLinesAfter: number;
  drawer: DrawerSettings;
  /** Print-bridge printer profile name (bridge config `printers` key). */
  bridgePrinter: string;
}

export const DEFAULT_DRAWER: DrawerSettings = { enabled: false, pin: 2, onTime: 0x19, offTime: 0xfa };

/**
 * Customer RECEIPT geometry only (kitchen slips keep geometryFor). An 80 mm roll's
 * guaranteed printable width on the SNBC BTP-U60 class is 512 dots = 42 Font A columns:
 * at 48 columns (576 dots) Ai-CHA's printer wrapped the divider and split "R" from the
 * amount (physical test 2026-12-22). 42 also fits printers that do print 576 dots.
 */
export const RECEIPT_COLUMNS_80MM = 42;
export function receiptProfile(p: PrinterProfile): PrinterProfile {
  return p.paperWidthMm === 80 ? { ...p, charsPerLine: RECEIPT_COLUMNS_80MM, dotsPerLine: RECEIPT_COLUMNS_80MM * 12 + 8 } : p;
}

export function geometryFor(width: PaperWidthMm): { dotsPerLine: number; charsPerLine: number } {
  return width === 58 ? { dotsPerLine: 384, charsPerLine: 32 } : { dotsPerLine: 576, charsPerLine: 48 };
}

function makeProfile(p: Omit<PrinterProfile, "dotsPerLine" | "charsPerLine">): PrinterProfile {
  return { ...p, ...geometryFor(p.paperWidthMm) };
}

/** Built-in starting points. The Gprinter GP-2120TU is 58 mm, USB, with no auto-cutter. */
export const BUILTIN_PROFILES: readonly PrinterProfile[] = [
  makeProfile({ id: "browser-58", name: "Browser print, 58 mm roll (no drawer)", protocol: "browser-none", paperWidthMm: 58, cutter: false, feedLinesAfter: 0, drawer: { ...DEFAULT_DRAWER }, bridgePrinter: "" }),
  makeProfile({ id: "browser-80", name: "Browser print, 80 mm roll (no drawer)", protocol: "browser-none", paperWidthMm: 80, cutter: false, feedLinesAfter: 0, drawer: { ...DEFAULT_DRAWER }, bridgePrinter: "" }),
  makeProfile({ id: "escpos-58", name: "ESC/POS 58 mm via print bridge (e.g. Gprinter GP-2120TU, no cutter)", protocol: "escpos", paperWidthMm: 58, cutter: false, feedLinesAfter: 4, drawer: { ...DEFAULT_DRAWER, enabled: true }, bridgePrinter: "CUSTOMER_RECEIPT" }),
  makeProfile({ id: "escpos-80", name: "ESC/POS 80 mm via print bridge (with cutter)", protocol: "escpos", paperWidthMm: 80, cutter: true, feedLinesAfter: 4, drawer: { ...DEFAULT_DRAWER, enabled: true }, bridgePrinter: "CUSTOMER_RECEIPT" }),
];

export interface ProfileScope {
  businessId: string;
  /** Null until the multi-location core supplies a location id. */
  locationId: string | null;
  /** Null until the multi-location core supplies a register id. */
  registerId: string | null;
}

const KEY_PREFIX = "ng.printerProfile.v1";

export function profileStorageKey(scope: ProfileScope): string {
  return `${KEY_PREFIX}:${scope.businessId}:${scope.locationId ?? "-"}:${scope.registerId ?? "-"}`;
}

function clampByte(n: unknown, fallback: number): number {
  const v = typeof n === "number" && Number.isInteger(n) ? n : fallback;
  return Math.max(0, Math.min(255, v));
}

/** Validates anything read from storage or a server; unknown/invalid input falls back safely (no drawer, no cut). */
export function normaliseProfile(raw: unknown): PrinterProfile | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const protocol: PrintProtocol = r.protocol === "escpos" ? "escpos" : "browser-none";
  const paperWidthMm: PaperWidthMm = r.paperWidthMm === 58 ? 58 : 80;
  const d = (r.drawer && typeof r.drawer === "object" ? r.drawer : {}) as Record<string, unknown>;
  const drawer: DrawerSettings = {
    // A drawer can only ever be driven over ESC/POS.
    enabled: protocol === "escpos" && d.enabled === true,
    pin: d.pin === 5 ? 5 : 2,
    onTime: clampByte(d.onTime, DEFAULT_DRAWER.onTime),
    offTime: clampByte(d.offTime, DEFAULT_DRAWER.offTime),
  };
  return {
    id: typeof r.id === "string" && r.id ? r.id : "custom",
    name: typeof r.name === "string" && r.name ? r.name : "Custom printer",
    protocol,
    paperWidthMm,
    ...geometryFor(paperWidthMm),
    cutter: protocol === "escpos" && r.cutter === true,
    feedLinesAfter: Math.max(0, Math.min(10, typeof r.feedLinesAfter === "number" ? Math.floor(r.feedLinesAfter) : 4)),
    drawer,
    bridgePrinter: typeof r.bridgePrinter === "string" ? r.bridgePrinter.slice(0, 64) : "",
  };
}

/**
 * Resolution order: per-location setting from the core (when wired) ->
 * this device's saved choice for the exact register -> the location -> the
 * business -> a browser profile matching the tenant's receipt paper width.
 */
export function loadProfile(scope: ProfileScope, tenantPaperWidthMm?: number | null, storage: Storage | undefined = globalThis.localStorage): PrinterProfile {
  const candidates: ProfileScope[] = [
    scope,
    { ...scope, registerId: null },
    { ...scope, locationId: null, registerId: null },
  ];
  for (const s of candidates) {
    try {
      const raw = storage?.getItem(profileStorageKey(s));
      const p = raw ? normaliseProfile(JSON.parse(raw)) : null;
      if (p) return p;
    } catch {
      /* corrupt entry: ignore */
    }
  }
  return BUILTIN_PROFILES.find((p) => p.id === (tenantPaperWidthMm === 58 ? "browser-58" : "browser-80"))!;
}

export function saveProfile(scope: ProfileScope, profile: PrinterProfile, storage: Storage | undefined = globalThis.localStorage): void {
  const clean = normaliseProfile(profile);
  if (clean) storage?.setItem(profileStorageKey(scope), JSON.stringify(clean));
}
