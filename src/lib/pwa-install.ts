/**
 * "Install NextGen POS" prompt. Chrome/Edge (Windows, Android, ChromeOS) fire
 * `beforeinstallprompt`; we keep it and show an Install button. iPadOS/iOS
 * Safari never fire it: installation there is Share -> Add to Home Screen,
 * so the hook reports `ios: true` and the UI shows that instruction instead.
 *
 * Installing the PWA gives a standalone window, an icon and offline start.
 * It does NOT give USB, serial or raw-socket access to a printer or drawer;
 * those still go through the local print bridge (see HARDWARE_SETUP_GUIDE.md).
 */
import { useEffect, useState } from "react";

interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

let deferred: BeforeInstallPromptEvent | null = null;
const subs = new Set<() => void>();

if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    deferred = e as BeforeInstallPromptEvent;
    subs.forEach((f) => f());
  });
  window.addEventListener("appinstalled", () => {
    deferred = null;
    subs.forEach((f) => f());
  });
}

export function isStandalone(): boolean {
  if (typeof window === "undefined") return false;
  return window.matchMedia?.("(display-mode: standalone)").matches === true || (navigator as Navigator & { standalone?: boolean }).standalone === true;
}

export function isIos(): boolean {
  if (typeof navigator === "undefined") return false;
  // iPadOS 13+ reports as Macintosh with touch.
  return /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.userAgent.includes("Macintosh") && navigator.maxTouchPoints > 1);
}

export function usePwaInstall() {
  const [, tick] = useState(0);
  useEffect(() => {
    const f = () => tick((n) => n + 1);
    subs.add(f);
    return () => {
      subs.delete(f);
    };
  }, []);
  return {
    installed: isStandalone(),
    canPrompt: deferred !== null,
    ios: isIos(),
    async install(): Promise<boolean> {
      if (!deferred) return false;
      const d = deferred;
      deferred = null;
      await d.prompt();
      const { outcome } = await d.userChoice;
      subs.forEach((f) => f());
      return outcome === "accepted";
    },
  };
}
