/**
 * Customer-facing display. READ-ONLY: renders whatever the till on this device
 * publishes over the location-scoped BroadcastChannel (lib/customer-display/channel.ts).
 * It has no navigation, staff controls, API calls or authentication of its own,
 * and it is intentionally outside <ProtectedRoute> (it never needs the session).
 */
import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { CFD_DEFAULT_SCOPE } from "@/lib/customer-display/channel";
import { useCfdSnapshot } from "@/lib/customer-display/state";
import type { CfdBranding, CfdIdle, CfdLine, CfdView } from "@/lib/customer-display/types";
import QrCode from "@/components/customer-display/QrCode";
import { formatCurrency } from "@/lib/utils";

const ROTATE_MS = 6000;

interface ScreenLike { isPrimary: boolean }
type FullscreenOpts = { screen?: ScreenLike };
type WindowWithScreens = Window & { getScreenDetails?: () => Promise<{ currentScreen: ScreenLike }> };

async function goFullscreen(): Promise<void> {
  const el = document.documentElement;
  let screen: ScreenLike | undefined;
  const api = (window as WindowWithScreens).getScreenDetails;
  if (typeof api === "function") {
    try {
      screen = (await api.call(window)).currentScreen;
    } catch {
      screen = undefined;
    }
  }
  try {
    await (el.requestFullscreen as (o?: FullscreenOpts) => Promise<void>)(screen ? { screen } : undefined);
  } catch {
    // Unsupported (e.g. iPhone Safari): the display just stays windowed.
  }
}

function Logo({ branding, className }: { branding: CfdBranding; className: string }) {
  const [failed, setFailed] = useState(false);
  if (branding.logoUrl && !failed) {
    return <img src={branding.logoUrl} alt={`${branding.name} logo`} className={`${className} bg-white object-contain`} onError={() => setFailed(true)} />;
  }
  return null;
}

function Idle({ branding, idle }: { branding: CfdBranding; idle: CfdIdle }) {
  const [index, setIndex] = useState(0);
  const [broken, setBroken] = useState<Set<string>>(new Set());
  const images = idle.images.filter((i) => !broken.has(i.url));
  useEffect(() => {
    if (images.length < 2) return;
    const t = setInterval(() => setIndex((i) => i + 1), ROTATE_MS);
    return () => clearInterval(t);
  }, [images.length]);
  const current = images.length > 0 ? images[index % images.length] : null;

  return (
    <div className="flex h-full w-full" data-testid="cfd-idle">
      {current && (
        <div className="relative hidden h-full w-3/5 overflow-hidden bg-black md:block">
          <img
            key={current.url}
            src={current.url}
            alt={current.name}
            className="h-full w-full animate-in fade-in object-cover duration-1000"
            onError={() => setBroken((b) => new Set(b).add(current.url))}
            data-testid="cfd-idle-image"
          />
          <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/70 to-transparent p-10">
            <p className="text-5xl font-semibold text-white drop-shadow">{current.name}</p>
          </div>
        </div>
      )}
      <div className={`flex h-full flex-col items-center justify-center gap-8 bg-background p-12 text-center ${current ? "md:w-2/5" : "w-full"}`}>
        <Logo branding={branding} className="h-40 w-40 rounded-3xl" />
        <div>
          <p className="text-3xl text-muted-foreground">Welcome to</p>
          <h1 className="text-6xl font-bold leading-tight text-foreground">{branding.name}</h1>
          {branding.branchName && <p className="mt-2 text-3xl text-muted-foreground">{branding.branchName}</p>}
        </div>
        {idle.onlineUrl && (
          <div className="flex flex-col items-center gap-4" data-testid="cfd-order-online">
            <p className="text-3xl font-semibold text-foreground">Order online</p>
            <QrCode value={idle.onlineUrl} className="h-72 w-72 rounded-2xl" />
            <p className="max-w-full break-all text-2xl text-muted-foreground" data-testid="cfd-online-url">
              {idle.onlineUrl.replace(/^https?:\/\//, "")}
            </p>
          </div>
        )}
      </div>
    </div>
  );
}

function Line({ line }: { line: CfdLine }) {
  return (
    <li className="flex items-center gap-6 rounded-2xl bg-card p-4 shadow-sm" data-testid="cfd-line">
      {line.imageUrl ? (
        <img src={line.imageUrl} alt="" className="h-24 w-24 shrink-0 rounded-xl object-cover" />
      ) : (
        <div className="h-24 w-24 shrink-0 rounded-xl bg-muted" aria-hidden />
      )}
      <div className="min-w-0 flex-1">
        <p className="text-3xl font-semibold text-foreground">
          <span className="mr-3 text-primary">{line.quantity}×</span>
          {line.name}
          {line.size && <span className="ml-3 text-2xl font-normal text-muted-foreground">({line.size})</span>}
        </p>
        <div className="mt-1 space-y-0.5 text-xl text-muted-foreground">
          {line.options.map((o) => <p key={o}>{o}</p>)}
          {line.addOns.map((a) => <p key={a.name}>+ {a.quantity > 1 ? `${a.quantity}× ` : ""}{a.name}</p>)}
          {line.modifiers.map((m) => <p key={m} className="italic">{m}</p>)}
        </div>
      </div>
      <p className="shrink-0 text-3xl font-semibold tabular-nums text-foreground">{formatCurrency(line.lineTotalCents)}</p>
    </li>
  );
}

function Transaction({ view, branding }: { view: Extract<CfdView, { mode: "transaction" }>; branding: CfdBranding }) {
  const pay = view.payment;
  return (
    <div className="flex h-full w-full" data-testid="cfd-transaction">
      <div className="flex h-full flex-1 flex-col gap-6 overflow-hidden p-10">
        <div className="flex items-center gap-4">
          <Logo branding={branding} className="h-16 w-16 rounded-xl" />
          <h1 className="text-4xl font-bold text-foreground">{branding.name}</h1>
        </div>
        <ul className="flex-1 space-y-4 overflow-y-auto pr-2">
          {view.lines.map((l) => <Line key={l.key} line={l} />)}
        </ul>
      </div>
      <aside className="flex h-full w-[34rem] shrink-0 flex-col justify-end gap-4 bg-primary p-10 text-primary-foreground">
        <dl className="space-y-3 text-3xl">
          <div className="flex justify-between"><dt>Subtotal</dt><dd className="tabular-nums">{formatCurrency(view.subtotalCents)}</dd></div>
          {view.discountCents > 0 && (
            <div className="flex justify-between"><dt>Discount</dt><dd className="tabular-nums">- {formatCurrency(view.discountCents)}</dd></div>
          )}
          {view.loyaltyDiscountCents > 0 && (
            <div className="flex justify-between"><dt>Loyalty reward</dt><dd className="tabular-nums">- {formatCurrency(view.loyaltyDiscountCents)}</dd></div>
          )}
          {view.deliveryFeeCents > 0 && (
            <div className="flex justify-between"><dt>Delivery</dt><dd className="tabular-nums">{formatCurrency(view.deliveryFeeCents)}</dd></div>
          )}
        </dl>
        <div className="border-t border-primary-foreground/40 pt-4">
          <p className="text-3xl">Total to pay</p>
          <p className="text-8xl font-bold tabular-nums" data-testid="cfd-total">{formatCurrency(view.totalCents)}</p>
        </div>
        {pay && (pay.methodLabel || pay.cashReceivedCents != null) && (
          <dl className="space-y-2 border-t border-primary-foreground/40 pt-4 text-3xl" data-testid="cfd-payment">
            {pay.methodLabel && <div className="flex justify-between"><dt>Paying by</dt><dd>{pay.methodLabel}</dd></div>}
            {pay.cashReceivedCents != null && (
              <div className="flex justify-between"><dt>Cash received</dt><dd className="tabular-nums">{formatCurrency(pay.cashReceivedCents)}</dd></div>
            )}
            {pay.changeDueCents != null && (
              <div className="flex justify-between font-bold"><dt>Change due</dt><dd className="tabular-nums" data-testid="cfd-change">{formatCurrency(pay.changeDueCents)}</dd></div>
            )}
          </dl>
        )}
      </aside>
    </div>
  );
}

function Paid({ view, branding }: { view: Extract<CfdView, { mode: "paid" }>; branding: CfdBranding }) {
  return (
    <div className="flex h-full w-full flex-col items-center justify-center gap-8 bg-background p-12 text-center" data-testid="cfd-paid">
      <Logo branding={branding} className="h-28 w-28 rounded-2xl" />
      <div className="grid h-40 w-40 place-items-center rounded-full bg-success text-success-foreground" aria-hidden>
        <svg viewBox="0 0 24 24" className="h-24 w-24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
      </div>
      <h1 className="text-7xl font-bold text-foreground">Payment received - thank you!</h1>
      <p className="text-4xl text-muted-foreground">Your order number</p>
      <p className="text-9xl font-bold tabular-nums text-primary" data-testid="cfd-order-number">{view.orderNumber}</p>
      <div className="space-y-2 text-4xl text-foreground">
        <p>Total paid <span className="font-semibold tabular-nums">{formatCurrency(view.totalCents)}</span>{view.methodLabel ? ` · ${view.methodLabel}` : ""}</p>
        {view.cashReceivedCents != null && <p>Cash received <span className="tabular-nums">{formatCurrency(view.cashReceivedCents)}</span></p>}
        {view.changeDueCents != null && view.changeDueCents > 0 && (
          <p className="font-bold">Change <span className="tabular-nums">{formatCurrency(view.changeDueCents)}</span></p>
        )}
      </div>
    </div>
  );
}

export default function CustomerDisplay({ paidHoldMs }: { paidHoldMs?: number } = {}) {
  const [params] = useSearchParams();
  const scopeId = params.get("loc") || CFD_DEFAULT_SCOPE;
  const snap = useCfdSnapshot(scopeId, paidHoldMs);
  const [fullscreen, setFullscreen] = useState(() => typeof document !== "undefined" && !!document.fullscreenElement);

  useEffect(() => {
    const on = () => setFullscreen(!!document.fullscreenElement);
    document.addEventListener("fullscreenchange", on);
    return () => document.removeEventListener("fullscreenchange", on);
  }, []);
  useEffect(() => {
    document.title = "Customer display";
  }, []);

  const branding: CfdBranding = snap?.branding ?? { name: "Welcome", branchName: null, logoUrl: null };
  const idle: CfdIdle = snap?.idle ?? { images: [], onlineUrl: null };
  const view: CfdView = snap?.view ?? { mode: "idle" };

  return (
    <div
      className="relative h-screen w-screen overflow-hidden bg-background text-foreground"
      data-testid="customer-display"
      data-scope={scopeId}
      // Fullscreen needs a user gesture, so until it is on, a click anywhere asks for it.
      onClick={fullscreen ? undefined : () => void goFullscreen()}
    >
      {view.mode === "idle" && <Idle branding={branding} idle={idle} />}
      {view.mode === "transaction" && <Transaction view={view} branding={branding} />}
      {view.mode === "paid" && <Paid view={view} branding={branding} />}
      {!fullscreen && (
        <button
          type="button"
          className="absolute right-4 top-4 rounded-full bg-foreground/80 px-5 py-2 text-sm font-medium text-background"
          data-testid="cfd-fullscreen"
        >
          Click anywhere for fullscreen
        </button>
      )}
    </div>
  );
}
