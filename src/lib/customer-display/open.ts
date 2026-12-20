/**
 * Opening the display window from the till.
 *
 * The window is opened synchronously (inside the click, so popup blockers
 * allow it); only afterwards is it moved to the secondary monitor with the
 * Window Management API (`getScreenDetails`, Chromium: Chrome/Edge desktop).
 * Without that API (Safari, Firefox, iPad, most Android) it simply stays a
 * normal window the cashier drags to the second screen; the display page then
 * offers a "click to go fullscreen" overlay.
 */
import { cfdScopeId } from "./channel";

interface ScreenLike {
  isPrimary: boolean;
  availLeft: number;
  availTop: number;
  availWidth: number;
  availHeight: number;
}
interface ScreenDetailsLike {
  screens: ScreenLike[];
  currentScreen: ScreenLike;
}
type WindowWithScreens = Window & { getScreenDetails?: () => Promise<ScreenDetailsLike> };

let displayWindow: Window | null = null;

export function isCustomerDisplayOpen(): boolean {
  return !!displayWindow && !displayWindow.closed;
}

export function customerDisplayUrl(locationId: string | null | undefined): string {
  return `/customer-display?loc=${encodeURIComponent(cfdScopeId(locationId))}`;
}

/** Returns false when the browser blocked the popup (the caller then shows a button). */
export function openCustomerDisplay(locationId: string | null | undefined): boolean {
  if (isCustomerDisplayOpen()) {
    displayWindow?.focus();
    return true;
  }
  const scope = cfdScopeId(locationId);
  const w = window.open(customerDisplayUrl(locationId), `nextgen-cfd-${scope}`, "popup=yes,width=1280,height=800");
  if (!w) return false;
  displayWindow = w;
  void moveToSecondaryScreen(w);
  return true;
}

async function moveToSecondaryScreen(w: Window): Promise<void> {
  const api = (window as WindowWithScreens).getScreenDetails;
  if (typeof api !== "function") return;
  try {
    const details = await api.call(window);
    const target = details.screens.find((s) => !s.isPrimary);
    if (!target || w.closed) return;
    w.moveTo(target.availLeft, target.availTop);
    w.resizeTo(target.availWidth, target.availHeight);
  } catch {
    // Permission denied or unsupported: the window stays where the browser put it.
  }
}

/** Test hook. */
export function _resetCustomerDisplayWindowForTests(): void {
  displayWindow = null;
}
