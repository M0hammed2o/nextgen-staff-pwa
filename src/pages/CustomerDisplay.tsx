/**
 * Customer-facing display. READ-ONLY: renders whatever the till on this device
 * publishes over the location-scoped BroadcastChannel (lib/customer-display/channel.ts).
 * It has no navigation, staff controls, API calls or authentication of its own,
 * and it is intentionally outside <ProtectedRoute> (it never needs the session).
 */
import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { CFD_DEFAULT_SCOPE } from "@/lib/customer-display/channel";
import { useCfdSnapshot } from "@/lib/customer-display/state";
import type { CfdBranding, CfdIdle, CfdLine, CfdView } from "@/lib/customer-display/types";
import QrCode from "@/components/customer-display/QrCode";
import { onAccent, normaliseHex } from "@/lib/customer-display/settings";
import { formatCurrency } from "@/lib/utils";

/** Neutral charcoal used when neither the tenant nor the device has a colour. */
const DEFAULT_ACCENT = "#1c1c1c";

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

function Logo({ branding, size }: { branding: CfdBranding; size: string }) {
  const [failed, setFailed] = useState(false);
  const initial = (branding.name.trim()[0] ?? "N").toUpperCase();
  if (branding.logoUrl && !failed) {
    return (
      <img
        src={branding.logoUrl}
        alt={`${branding.name} logo`}
        className={`${size} shrink-0 rounded-full bg-white object-contain`}
        onError={() => setFailed(true)}
        data-testid="cfd-logo"
      />
    );
  }
  return (
    <div className={`${size} grid shrink-0 place-items-center rounded-full bg-[var(--cfd-accent)] font-bold text-[var(--cfd-on-accent)]`} aria-hidden>
      <span className="text-[length:min(14vh,10vw)]">{initial}</span>
    </div>
  );
}

function Idle({ branding, idle }: { branding: CfdBranding; idle: CfdIdle }) {
  const url = idle.onlineUrl;
  return (
    <div className="flex h-full w-full bg-white" data-testid="cfd-idle">
      <div className="flex min-w-0 flex-1 flex-col items-center justify-center gap-[3vh] px-[4vw] text-center">
        <Logo branding={branding} size="h-[min(40vh,34vw)] w-[min(40vh,34vw)]" />
        <h1 className="text-[length:min(7vh,5vw)] font-bold leading-tight text-neutral-900" data-testid="cfd-welcome">
          Welcome to {branding.name}
        </h1>
        {branding.branchName && (
          <p
            className="rounded-full bg-[var(--cfd-accent)] px-[2.5vw] py-[1vh] text-[length:min(4vh,3vw)] font-semibold text-[var(--cfd-on-accent)]"
            data-testid="cfd-location"
          >
            {branding.branchName}
          </p>
        )}
      </div>
      {url && (
        <div
          className="flex w-[min(46vw,60vh+14vw)] shrink-0 flex-col items-center justify-center gap-[2.5vh] bg-[var(--cfd-accent)] px-[2vw] text-[var(--cfd-on-accent)]"
          data-testid="cfd-order-online"
        >
          <p className="text-[length:min(4.6vh,3.4vw)] font-bold uppercase tracking-wide">Scan to order online</p>
          <QrCode value={url} className="h-[min(46vh,38vw)] w-[min(46vh,38vw)] rounded-[1.5vh] bg-white" />
          <p className="max-w-full break-all text-center text-[length:min(3.2vh,2.6vw)] font-semibold" data-testid="cfd-online-url">
            Order online at <span className="whitespace-nowrap">{url.replace(/^https?:\/\//, "").replace(/\/$/, "")}</span>
          </p>
        </div>
      )}
    </div>
  );
}

function Line({ line }: { line: CfdLine }) {
  return (
    <li className="flex items-center gap-[1.6vw] rounded-[1.2vh] border border-neutral-200 bg-white px-[1.4vw] py-[1.2vh] shadow-sm" data-testid="cfd-line">
      {line.imageUrl ? (
        <img src={line.imageUrl} alt="" className="h-[7vh] w-[7vh] shrink-0 rounded-[1vh] object-cover" />
      ) : null}
      <div className="min-w-0 flex-1">
        <p className="text-[length:min(3.5vh,2.6vw)] font-semibold leading-tight text-neutral-900">
          <span className="mr-[0.8vw] text-[var(--cfd-accent)]">{line.quantity}×</span>
          {line.name}
          {line.size && <span className="ml-[0.8vw] font-normal text-neutral-600">({line.size})</span>}
        </p>
        <div className="text-[length:min(2.4vh,1.9vw)] leading-snug text-neutral-600">
          {line.options.map((o) => <p key={o}>{o}</p>)}
          {line.addOns.map((a) => <p key={a.name}>+ {a.quantity > 1 ? `${a.quantity}× ` : ""}{a.name}</p>)}
          {line.modifiers.map((m) => <p key={m} className="italic">{m}</p>)}
        </div>
      </div>
      <p className="shrink-0 text-[length:min(3.5vh,2.6vw)] font-semibold tabular-nums text-neutral-900">{formatCurrency(line.lineTotalCents)}</p>
    </li>
  );
}

function Transaction({ view, branding }: { view: Extract<CfdView, { mode: "transaction" }>; branding: CfdBranding }) {
  const pay = view.payment;
  const listRef = useRef<HTMLUListElement>(null);
  const last = view.lines[view.lines.length - 1];
  // Long order: the list scrolls inside its own box and follows the newest line, so totals never move.
  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [view.lines.length, last?.key, last?.quantity]);
  const row = "flex items-baseline justify-between gap-[1vw]";
  const small = "text-[length:min(2.8vh,2.2vw)]";
  const big = "text-[length:min(5.4vh,3.6vw)]";
  return (
    <div className="flex h-full w-full bg-neutral-50" data-testid="cfd-transaction">
      <div className="flex h-full min-w-0 flex-1 flex-col">
        <header className="flex shrink-0 items-center gap-[1.4vw] bg-[var(--cfd-accent)] px-[2vw] py-[1.2vh] text-[var(--cfd-on-accent)]">
          <Logo branding={branding} size="h-[9vh] w-[9vh]" />
          <div className="min-w-0">
            <h1 className="truncate text-[length:min(4.4vh,3vw)] font-bold leading-tight">{branding.name}</h1>
            {branding.branchName && <p className="truncate text-[length:min(2.6vh,2vw)] opacity-90">{branding.branchName}</p>}
          </div>
          <p className="ml-auto text-[length:min(3vh,2.2vw)] font-semibold">Your order</p>
        </header>
        <ul ref={listRef} className="min-h-0 flex-1 space-y-[1.2vh] overflow-y-auto p-[2vh] pr-[2vw]" data-testid="cfd-lines">
          {view.lines.map((l) => <Line key={l.key} line={l} />)}
        </ul>
      </div>
      <aside className="flex h-full w-[clamp(21rem,38vw,40rem)] shrink-0 flex-col justify-end gap-[1.6vh] overflow-hidden bg-[var(--cfd-accent)] p-[2.4vh] text-[var(--cfd-on-accent)]">
        <dl className={`space-y-[0.6vh] ${small}`}>
          <div className={row}><dt>Subtotal</dt><dd className="tabular-nums">{formatCurrency(view.subtotalCents)}</dd></div>
          {view.discountCents > 0 && (
            <div className={row}><dt>Discount</dt><dd className="tabular-nums">- {formatCurrency(view.discountCents)}</dd></div>
          )}
          {view.loyaltyDiscountCents > 0 && (
            <div className={row}><dt>Loyalty reward</dt><dd className="tabular-nums">- {formatCurrency(view.loyaltyDiscountCents)}</dd></div>
          )}
          {view.deliveryFeeCents > 0 && (
            <div className={row}><dt>Delivery</dt><dd className="tabular-nums">{formatCurrency(view.deliveryFeeCents)}</dd></div>
          )}
        </dl>
        <div className="border-t-2 border-current/50 pt-[1.2vh]">
          <p className="text-[length:min(3.2vh,2.4vw)] font-semibold uppercase tracking-wide">Total payable</p>
          <p className="text-[length:min(9vh,6vw)] font-extrabold leading-none tabular-nums" data-testid="cfd-total">{formatCurrency(view.totalCents)}</p>
        </div>
        {pay && (pay.methodLabel || pay.cashReceivedCents != null) && (
          <dl className="space-y-[1vh] border-t-2 border-current/50 pt-[1.2vh]" data-testid="cfd-payment">
            {pay.methodLabel && <div className={`${row} ${small}`}><dt>Paying by</dt><dd className="font-semibold">{pay.methodLabel}</dd></div>}
            {pay.cashReceivedCents != null && (
              <div className={`${row} ${big} font-bold`}><dt className={small}>Cash received</dt><dd className="tabular-nums" data-testid="cfd-cash">{formatCurrency(pay.cashReceivedCents)}</dd></div>
            )}
            {pay.changeDueCents != null && (
              <div className={`${row} rounded-[1.2vh] px-[1.2vw] py-[1vh] ${big} font-extrabold bg-[var(--cfd-on-accent)] text-[var(--cfd-accent)]`}>
                <dt className={small}>Change due</dt><dd className="tabular-nums" data-testid="cfd-change">{formatCurrency(pay.changeDueCents)}</dd>
              </div>
            )}
          </dl>
        )}
      </aside>
    </div>
  );
}

function Paid({ view, branding }: { view: Extract<CfdView, { mode: "paid" }>; branding: CfdBranding }) {
  return (
    <div className="flex h-full w-full bg-white" data-testid="cfd-paid">
      <div className="flex min-w-0 flex-1 flex-col items-center justify-center gap-[2.4vh] px-[3vw] text-center">
        <Logo branding={branding} size="h-[16vh] w-[16vh]" />
        <h1 className="text-[length:min(7vh,5vw)] font-bold leading-tight text-neutral-900" data-testid="cfd-thanks">Thank you for your order!</h1>
        <p className="text-[length:min(3.6vh,2.6vw)] leading-snug text-neutral-700" data-testid="cfd-collect">
          Please collect at the counter when your number is called.
        </p>
        <div className="space-y-[0.6vh] text-[length:min(3.2vh,2.4vw)] text-neutral-800">
          <p>Payment received: <span className="font-semibold tabular-nums">{formatCurrency(view.totalCents)}</span>{view.methodLabel ? ` · ${view.methodLabel}` : ""}</p>
          {view.cashReceivedCents != null && <p>Cash received <span className="tabular-nums">{formatCurrency(view.cashReceivedCents)}</span></p>}
          {view.changeDueCents != null && view.changeDueCents > 0 && (
            <p className="font-bold text-[var(--cfd-accent)]">Change <span className="tabular-nums">{formatCurrency(view.changeDueCents)}</span></p>
          )}
        </div>
      </div>
      <div className="flex w-[min(42vw,70vh)] shrink-0 flex-col items-center justify-center gap-[2.5vh] bg-[var(--cfd-accent)] px-[2vw] text-[var(--cfd-on-accent)]">
        <div className="grid h-[15vh] w-[15vh] place-items-center rounded-full bg-[var(--cfd-on-accent)] text-[var(--cfd-accent)]" aria-hidden>
          <svg viewBox="0 0 24 24" className="h-[10vh] w-[10vh]" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
        </div>
        <p className="text-[length:min(4vh,3vw)] font-semibold uppercase tracking-wide">Your order number</p>
        <p className="text-[length:min(18vh,11vw)] font-extrabold leading-none tabular-nums" data-testid="cfd-order-number">{view.orderNumber}</p>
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

  const branding: CfdBranding = snap?.branding ?? { name: "Welcome", branchName: null, logoUrl: null, accentColour: null };
  const idle: CfdIdle = snap?.idle ?? { onlineUrl: null };
  const accent = normaliseHex(branding.accentColour) ?? DEFAULT_ACCENT;
  const view: CfdView = snap?.view ?? { mode: "idle" };

  return (
    <div
      className="relative h-screen w-screen overflow-hidden bg-white text-neutral-900"
      style={{ "--cfd-accent": accent, "--cfd-on-accent": onAccent(accent) } as React.CSSProperties}
      data-accent={accent}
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
