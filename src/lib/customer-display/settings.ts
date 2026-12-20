/**
 * Customer-facing display (CFD) settings. Reusable for every POS tenant; only
 * the online-ordering URL suggestion is Ai-CHA specific.
 *
 * Device-local on purpose (like the printer profile in pos-printing/profiles.ts):
 * the second screen is physically attached to THIS till, so the setting lives
 * on this device, keyed by business + location. No backend involvement.
 *
 * Default is OFF so every other NextGen client (e.g. Mochachos) sees no change.
 */
import { safeGetItem, safeSetItem } from "@/lib/safe-storage";

export interface CfdSettings {
  enabled: boolean;
  /**
   * Online-ordering URL shown (with a QR code) on the idle screen.
   * null  = never edited on this device -> the suggestion (if any) applies.
   * ""    = the operator deliberately cleared it -> nothing is shown.
   */
  onlineUrl: string | null;
  /** Optional device-local display colour (#rrggbb). null/absent = use the tenant brand colour. */
  accentColour?: string | null;
}

export const DEFAULT_CFD_SETTINGS: CfdSettings = { enabled: false, onlineUrl: null, accentColour: null };

export function cfdSettingsKey(businessId: string, locationId: string | null | undefined): string {
  return `ng.pos.cfd.v1.${businessId}.${locationId || "default"}`;
}

export function loadCfdSettings(businessId: string | null | undefined, locationId: string | null | undefined): CfdSettings {
  if (!businessId) return { ...DEFAULT_CFD_SETTINGS };
  try {
    const raw = safeGetItem(cfdSettingsKey(businessId, locationId));
    if (!raw) return { ...DEFAULT_CFD_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<CfdSettings>;
    return {
      enabled: parsed.enabled === true,
      onlineUrl: typeof parsed.onlineUrl === "string" ? parsed.onlineUrl : null,
      accentColour: normaliseHex(parsed.accentColour),
    };
  } catch {
    return { ...DEFAULT_CFD_SETTINGS };
  }
}

export function saveCfdSettings(
  businessId: string | null | undefined,
  locationId: string | null | undefined,
  settings: CfdSettings,
): void {
  if (!businessId) return;
  safeSetItem(cfdSettingsKey(businessId, locationId), JSON.stringify(settings));
}

/** Ai-CHA online-ordering pages per souk location. Suggestion only: always editable. */
export function suggestOnlineUrl(
  businessCode: string | null | undefined,
  locationName: string | null | undefined,
): string | null {
  if ((businessCode ?? "").trim().toUpperCase() !== "AI-CHA") return null;
  const name = (locationName ?? "").toLowerCase();
  if (name.includes("dubai")) return "https://aicha.africa/dubai-souk";
  if (name.includes("summer")) return "https://aicha.africa/summer-souk";
  return null;
}

/** The URL actually shown: the operator's own value if they set one, else the suggestion. */
export function effectiveOnlineUrl(settings: CfdSettings, suggestion: string | null): string | null {
  const v = settings.onlineUrl === null ? suggestion : settings.onlineUrl;
  const trimmed = (v ?? "").trim();
  return trimmed.length > 0 ? trimmed : null;
}

/** Premium Ai-CHA red, sampled from the logo's red disc. Only a default: tenant brand/device setting win. */
export const AICHA_DEFAULT_ACCENT = "#D6020C";

/** "#abc" / "#aabbcc" -> "#aabbcc" (lower case); anything else -> null. */
export function normaliseHex(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(v.trim());
  if (!m) return null;
  const h = m[1].length === 3 ? m[1].split("").map((c) => c + c).join("") : m[1];
  return `#${h.toLowerCase()}`;
}

/**
 * Display colour precedence: this device's own choice, then the tenant's brand
 * colour (/v1/business/branding), then the Ai-CHA default red, else null (neutral).
 */
export function resolveAccent(
  settings: CfdSettings,
  brandPrimary: string | null | undefined,
  businessCode: string | null | undefined,
): string | null {
  return (
    normaliseHex(settings.accentColour) ??
    normaliseHex(brandPrimary) ??
    ((businessCode ?? "").trim().toUpperCase() === "AI-CHA" ? AICHA_DEFAULT_ACCENT.toLowerCase() : null)
  );
}

/** Readable text colour (white or near-black) on top of `hex`, by WCAG relative luminance. */
export function onAccent(hex: string): string {
  const h = normaliseHex(hex) ?? "#1c1c1c";
  const ch = [1, 3, 5].map((i) => {
    const c = parseInt(h.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  const lum = 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
  return lum > 0.4 ? "#111111" : "#ffffff";
}
