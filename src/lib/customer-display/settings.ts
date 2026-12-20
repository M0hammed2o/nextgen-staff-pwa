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
}

export const DEFAULT_CFD_SETTINGS: CfdSettings = { enabled: false, onlineUrl: null };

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
