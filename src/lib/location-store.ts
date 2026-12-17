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

// A STAFF mutation with no open/joined register is `409 REGISTER_REQUIRED`.
// api.ts raises this event (it cannot import React) and a mounted prompt
// offers open/join. Same no-import pattern as the active-location header.
type Listener = () => void;
const registerRequiredListeners = new Set<Listener>();

export function onRegisterRequired(fn: Listener): () => void {
  registerRequiredListeners.add(fn);
  return () => {
    registerRequiredListeners.delete(fn);
  };
}

export function emitRegisterRequired(): void {
  registerRequiredListeners.forEach((fn) => fn());
}

// Registers this device opened itself (the session response may not say who
// opened it, and an opener has no operator row -- they are authorised by having
// opened it, so they must not be asked to "join" their own register).
export function openedByMeKey(businessId: string): string {
  return `ng.pos.opened.${businessId}`;
}

export function loadOpenedByMe(businessId: string): string[] {
  try {
    const raw = safeGetItem(openedByMeKey(businessId));
    const v = raw ? JSON.parse(raw) : [];
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

export function rememberOpenedByMe(businessId: string, tillId: string): void {
  const next = [tillId, ...loadOpenedByMe(businessId).filter((x) => x !== tillId)].slice(0, 20);
  safeSetItem(openedByMeKey(businessId), JSON.stringify(next));
}
