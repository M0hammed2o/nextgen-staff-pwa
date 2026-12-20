/**
 * Label printer profile: device-local, separate from the receipt printer
 * profile (profiles.ts), with its own print-bridge printer target.
 *
 * DEFAULT DISABLED. While `enabled` is false nothing changes for any client:
 * drink tickets keep going out as ESC/POS (or browser) kitchen tickets. When
 * enabled, drink tickets go to this printer as TSPL labels instead (see
 * runtime.printKitchenTicketsViaBridge), and cone/consolidated tickets stay on
 * the receipt printer.
 *
 * The label printer is a second entry in the print bridge's `printers` config
 * (a different bridge printer name than the receipt printer). Bridge job-id
 * dedupe is per (printer name, job id), so receipt and label jobs never
 * collide.
 */
import { DEFAULT_LABEL_GEOMETRY, normaliseGeometry, type LabelGeometry } from "./tspl";
import type { ProfileScope } from "./profiles";

export interface LabelPrinterProfile {
  enabled: boolean;
  /** Print-bridge printer name (bridge config `printers` key) of the label printer. */
  bridgePrinter: string;
  geometry: LabelGeometry;
}

export const DEFAULT_LABEL_BRIDGE_PRINTER = "LABELS";

export const DEFAULT_LABEL_PROFILE: LabelPrinterProfile = {
  enabled: false,
  bridgePrinter: DEFAULT_LABEL_BRIDGE_PRINTER,
  geometry: DEFAULT_LABEL_GEOMETRY,
};

const KEY_PREFIX = "ng.labelPrinter.v1";

export function labelProfileStorageKey(scope: Pick<ProfileScope, "businessId" | "locationId">): string {
  return `${KEY_PREFIX}:${scope.businessId}:${scope.locationId ?? "-"}`;
}

export function normaliseLabelProfile(raw: unknown): LabelPrinterProfile {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const name = typeof r.bridgePrinter === "string" ? r.bridgePrinter.trim().slice(0, 64) : "";
  return {
    // Only an explicit `true` enables it; anything else (missing, corrupt) is off.
    enabled: r.enabled === true,
    bridgePrinter: name || DEFAULT_LABEL_BRIDGE_PRINTER,
    geometry: normaliseGeometry(r.geometry),
  };
}

/** This device's label printer settings for the location, falling back to the business-wide entry; default disabled. */
export function loadLabelProfile(scope: Pick<ProfileScope, "businessId" | "locationId">, storage: Storage | undefined = globalThis.localStorage): LabelPrinterProfile {
  for (const s of [scope, { ...scope, locationId: null }]) {
    try {
      const raw = storage?.getItem(labelProfileStorageKey(s));
      if (raw) return normaliseLabelProfile(JSON.parse(raw));
    } catch {
      /* corrupt entry: ignore */
    }
  }
  return DEFAULT_LABEL_PROFILE;
}

export function saveLabelProfile(scope: Pick<ProfileScope, "businessId" | "locationId">, profile: LabelPrinterProfile, storage: Storage | undefined = globalThis.localStorage): void {
  storage?.setItem(labelProfileStorageKey(scope), JSON.stringify(normaliseLabelProfile(profile)));
}
