import { safeGetItem, safeSetItem, safeRemoveItem } from "@/lib/safe-storage";

/**
 * Multi-location POS: the till's active location + register, remembered per
 * device (and per business, so a shared tablet that switches tenant never
 * inherits another tenant's location id).
 *
 * The in-memory `activeLocationId` is what the central api client reads to
 * stamp `X-Location-Id` on every request. It has no imports from api.ts, so
 * api.ts can depend on it without a cycle.
 */

/** Stored value meaning "no single location" (OWNER/MANAGER only). */
export const ALL_LOCATIONS = "ALL";
export const DEFAULT_REGISTER_NAME = "Main";

let activeLocationId: string | null = null;

export function setActiveLocationHeader(id: string | null): void {
  activeLocationId = id;
}

export function getActiveLocationHeader(): string | null {
  return activeLocationId;
}

// Register name sent as X-Register-Name so the server attaches a sale to the
// right drawer when one location has several registers open.
let activeRegisterName: string | null = null;

export function setActiveRegisterHeader(name: string | null): void {
  activeRegisterName = name;
}

export function getActiveRegisterHeader(): string | null {
  return activeRegisterName;
}

export function locationStorageKey(businessId: string): string {
  return `ng.pos.location.${businessId}`;
}

export function registerStorageKey(businessId: string): string {
  return `ng.pos.register.${businessId}`;
}

export function loadStoredLocation(businessId: string): string | null {
  return safeGetItem(locationStorageKey(businessId));
}

export function storeLocation(businessId: string, value: string | null): void {
  if (value) safeSetItem(locationStorageKey(businessId), value);
  else safeRemoveItem(locationStorageKey(businessId));
}

export function loadStoredRegister(businessId: string): string {
  return safeGetItem(registerStorageKey(businessId))?.trim() || DEFAULT_REGISTER_NAME;
}

export function storeRegister(businessId: string, name: string): void {
  const trimmed = name.trim();
  if (trimmed) safeSetItem(registerStorageKey(businessId), trimmed);
  else safeRemoveItem(registerStorageKey(businessId));
}
