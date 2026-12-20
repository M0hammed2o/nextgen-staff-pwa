import { useCfdSettings } from "@/lib/customer-display/useCfdSettings";
import { openCustomerDisplay } from "@/lib/customer-display/open";
import { useState } from "react";

/** Profile page card: turn the customer display on/off for THIS device and set its QR link. */
export default function CfdSettingsCard() {
  const { settings, update, suggestion, onlineUrl, locationId, accentColour } = useCfdSettings();
  const [blocked, setBlocked] = useState(false);
  const urlValue = settings.onlineUrl ?? suggestion ?? "";

  return (
    <div className="space-y-3 rounded-xl border border-border bg-card p-4" data-testid="cfd-settings">
      <div className="flex items-center justify-between gap-3">
        <div>
          <p className="text-sm font-semibold text-foreground">Customer display</p>
          <p className="text-xs text-muted-foreground">
            Shows the customer their order on a second screen. Saved on this device only.
          </p>
        </div>
        <input
          type="checkbox"
          role="switch"
          aria-label="Customer display"
          checked={settings.enabled}
          onChange={(e) => update({ enabled: e.target.checked })}
          className="h-6 w-6 shrink-0"
        />
      </div>
      {settings.enabled && (
        <>
          <label className="block text-xs font-medium text-muted-foreground">
            Online ordering link (shown with a QR code when idle)
            <input
              type="url"
              inputMode="url"
              value={urlValue}
              placeholder="https://"
              onChange={(e) => update({ onlineUrl: e.target.value })}
              className="mt-1 h-11 w-full rounded-lg border border-border bg-background px-3 text-sm text-foreground"
              data-testid="cfd-url-input"
            />
          </label>
          {suggestion && settings.onlineUrl === null && (
            <p className="text-xs text-muted-foreground">Suggested for this location; edit it if it is not right.</p>
          )}
          {!onlineUrl && <p className="text-xs text-muted-foreground">No link: the idle screen shows no QR code.</p>}
          <div className="flex items-center justify-between gap-3">
            <label className="text-xs font-medium text-muted-foreground" htmlFor="cfd-accent">
              Display colour
              <span className="block font-normal">
                {settings.accentColour ? "Set on this device." : "Using the restaurant's brand colour."}
              </span>
            </label>
            <div className="flex items-center gap-2">
              <input
                id="cfd-accent"
                type="color"
                value={accentColour ?? "#1c1c1c"}
                onChange={(e) => update({ accentColour: e.target.value })}
                className="h-11 w-14 rounded-lg border border-border bg-background"
                data-testid="cfd-accent-input"
              />
              {settings.accentColour && (
                <button type="button" onClick={() => update({ accentColour: null })} className="h-11 rounded-lg border border-border px-3 text-xs font-semibold">
                  Reset
                </button>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={() => setBlocked(!openCustomerDisplay(locationId))}
            className="flex h-12 w-full items-center justify-center rounded-lg border border-border text-sm font-semibold"
          >
            Open customer display
          </button>
          {blocked && <p className="text-xs text-warning">The browser blocked the window. Allow pop-ups for this site and try again.</p>}
        </>
      )}
    </div>
  );
}
