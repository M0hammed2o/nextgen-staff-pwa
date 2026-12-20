/**
 * Till <-> customer display link.
 *
 * WHY A BROADCASTCHANNEL SCOPED TO THE LOCATION (and why each screen is tied to
 * its own till): the display is just another window of this same app, opened
 * by the till on the second monitor. BroadcastChannel delivers only between
 * windows of the same browser profile and origin, so no server relay, no extra
 * authentication and no new endpoint is needed - and nothing the cashier types
 * ever leaves the device. The channel name carries the location id
 * (`nextgen-cfd:<locationId>`) and the display is opened with the same id, so a
 * display at one location can never show another location's till, even if both
 * happen to be open in one browser profile. Consequence: a display shows the
 * till on the SAME computer/browser profile only; a till on a different
 * device needs its own display window on that device.
 *
 * Only data safe to show a customer is ever sent. See types.ts: the wire
 * type has no field for staff names, costs, PINs, customer phone numbers or
 * other orders, and the display re-picks known fields from what it receives.
 */
import type { CfdMessage, CfdSnapshot } from "./types";

export const CFD_CHANNEL_PREFIX = "nextgen-cfd:";
/** Location id used when a business has no locations (single-location tenants). */
export const CFD_DEFAULT_SCOPE = "default";

export function cfdScopeId(locationId: string | null | undefined): string {
  return locationId && locationId !== "ALL" ? locationId : CFD_DEFAULT_SCOPE;
}

export function cfdChannelName(scopeId: string): string {
  return `${CFD_CHANNEL_PREFIX}${scopeId}`;
}

function hasChannel(): boolean {
  return typeof BroadcastChannel !== "undefined";
}

export interface CfdPublisher {
  publish: (snapshot: CfdSnapshot) => void;
  close: () => void;
}

/** Till side: posts snapshots, and replays the latest one when a display says hello. */
export function createCfdPublisher(scopeId: string): CfdPublisher {
  if (!hasChannel()) return { publish: () => {}, close: () => {} };
  const ch = new BroadcastChannel(cfdChannelName(scopeId));
  let latest: CfdSnapshot | null = null;
  ch.onmessage = (ev: MessageEvent<CfdMessage>) => {
    if (ev.data?.type === "hello" && latest) ch.postMessage({ type: "snapshot", snapshot: latest } satisfies CfdMessage);
  };
  return {
    publish: (snapshot) => {
      latest = snapshot;
      ch.postMessage({ type: "snapshot", snapshot } satisfies CfdMessage);
    },
    close: () => ch.close(),
  };
}

/** Display side: receives snapshots for ONE scope, and asks the till for the current one. */
export function subscribeCfd(scopeId: string, onSnapshot: (s: CfdSnapshot) => void): () => void {
  if (!hasChannel()) return () => {};
  const ch = new BroadcastChannel(cfdChannelName(scopeId));
  ch.onmessage = (ev: MessageEvent<CfdMessage>) => {
    const d = ev.data;
    if (d?.type !== "snapshot" || !d.snapshot || d.snapshot.v !== 1) return;
    // Belt and braces: a snapshot stamped for another scope is ignored even if it arrived.
    if (d.snapshot.scopeId !== scopeId) return;
    onSnapshot(d.snapshot);
  };
  ch.postMessage({ type: "hello" } satisfies CfdMessage);
  return () => ch.close();
}
