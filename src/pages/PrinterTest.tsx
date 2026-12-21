/**
 * Printer & cash drawer test screen (/printer-test). Reusable for every POS
 * tenant. Nothing here creates a sale or touches an order: the documents are
 * local samples marked "PRINTER TEST - NOT A SALE".
 *
 *  - choose this register's printer profile (58/80 mm, browser or ESC/POS via
 *    the local print bridge, cutter, drawer pin)
 *  - set up / check the local print bridge (token stays on this device)
 *  - print a sample receipt (with a custom item line), a long kitchen ticket,
 *    and one ticket per drink
 *  - drawer test, behind a confirmation, audited through the core endpoint
 *  - optional label printer (TSPL drink labels): settings + "Print test label"
 *    alignment/border pattern; disabled by default
 *  - install the app (PWA)
 */
import { useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { useNavigate } from "react-router-dom";
import { useAuth } from "@/lib/auth";
import CustomerReceipt from "@/components/CustomerReceipt";
import { KitchenTicketsDocument } from "@/components/KitchenTickets";
import { BUILTIN_PROFILES, loadProfile, receiptProfile, saveProfile, type PrinterProfile, type ProfileScope } from "@/lib/pos-printing/profiles";
import { encodeTicket, renderTicketText, type TicketLine } from "@/lib/pos-printing/esc-pos";
import { kitchenTicketToLines, receiptToLines, sampleDrinkTickets, sampleLongKitchenTicket, sampleReceipt } from "@/lib/pos-printing/documents";
import { DEFAULT_BRIDGE_URL, loadBridgeConfig, PrintBridgeClient, saveBridgeConfig } from "@/lib/pos-printing/bridge-client";
import { DrawerController } from "@/lib/pos-printing/drawer";
import { JobDedupe } from "@/lib/pos-printing/job-dedupe";
import { getPrinterProfileSource } from "@/lib/pos-printing/pos-hooks";
import { useLocations } from "@/lib/location";
import { usePwaInstall } from "@/lib/pwa-install";
import { loadLabelProfile, saveLabelProfile, type LabelPrinterProfile } from "@/lib/pos-printing/label-profile";
import { encodeTspl, normaliseGeometry, testPatternElements } from "@/lib/pos-printing/tspl";
import { loadOnlineAutoPrintEnabled, saveOnlineAutoPrintEnabled } from "@/lib/pos-printing/online-auto-print";

type Sample = "receipt" | "kitchen" | "drinks";

export default function PrinterTest() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const { activeLocationId } = useLocations();
  const scope: ProfileScope = useMemo(() => ({ businessId: user?.business_id ?? "unknown", locationId: activeLocationId, registerId: null }), [user?.business_id, activeLocationId]);
  const [profile, setProfile] = useState<PrinterProfile>(() => getPrinterProfileSource()?.profileFor(scope) ?? loadProfile(scope));
  const [bridgeUrl, setBridgeUrl] = useState(() => loadBridgeConfig()?.url ?? DEFAULT_BRIDGE_URL);
  const [token, setToken] = useState("");
  const [status, setStatus] = useState<string>("");
  const [browserDoc, setBrowserDoc] = useState<Sample | null>(null);
  const [label, setLabel] = useState<LabelPrinterProfile>(() => loadLabelProfile(scope));
  const [preview, setPreview] = useState<string[]>([]);
  const autoScope = useMemo(() => ({ businessId: scope.businessId, locationId: scope.locationId }), [scope.businessId, scope.locationId]);
  const [autoOnline, setAutoOnline] = useState(() => loadOnlineAutoPrintEnabled(autoScope));
  const pwa = usePwaInstall();

  const bridge = () => new PrintBridgeClient(loadBridgeConfig());
  const width = profile.paperWidthMm;

  const linesFor = (s: Sample): TicketLine[][] =>
    s === "receipt"
      ? [receiptToLines(sampleReceipt(width, 30))]
      : s === "kitchen"
        ? [kitchenTicketToLines(sampleLongKitchenTicket(25), { businessName: "Printer test" })]
        : sampleDrinkTickets(3).map((t) => kitchenTicketToLines(t, { businessName: "Printer test" }));

  async function printSample(s: Sample) {
    const docs = linesFor(s);
    setPreview(docs.flatMap((d, i) => [...(i ? ["", "-------- next ticket --------", ""] : []), ...renderTicketText(d, (s === "receipt" ? receiptProfile(profile) : profile).charsPerLine)]));
    if (profile.protocol === "browser-none") {
      setBrowserDoc(s);
      // Let React mount the print document, then open the print dialog.
      setTimeout(() => {
        window.print();
        setBrowserDoc(null);
      }, 300);
      setStatus(`Sent to the browser print dialog${s === "receipt" ? "" : " (kitchen tickets: one page per ticket)"}. Pick the receipt printer and its roll paper size, margins none.`);
      return;
    }
    const b = bridge();
    if (!b.configured) {
      setStatus("Set up the print bridge first (below).");
      return;
    }
    const dedupe = new JobDedupe();
    const run = Date.now();
    const results: string[] = [];
    for (let i = 0; i < docs.length; i++) {
      const jobId = `test:${s}:${run}:${i}`;
      if (!dedupe.claim(jobId)) continue;
      const r = await b.print(jobId, profile.bridgePrinter, encodeTicket(docs[i], s === "receipt" ? receiptProfile(profile) : profile));
      if (!r.ok) dedupe.release(jobId);
      results.push(r.ok ? "printed" : (r as { message: string }).message);
    }
    setStatus(`${s}: ${results.join(" / ")}`);
  }

  function updateLabel(next: LabelPrinterProfile) {
    setLabel(next); // keep what is being typed; storage and the printed output use the clamped values
    saveLabelProfile(scope, next);
  }

  /** Alignment/border pattern to the label printer (works even while drink labels are still disabled). */
  async function printTestLabel() {
    const b = bridge();
    if (!b.configured) {
      setStatus("Set up the print bridge first (above, in an ESC/POS profile).");
      return;
    }
    const g = normaliseGeometry(label.geometry);
    const jobId = `test:label:${Date.now()}`;
    const r = await b.print(jobId, label.bridgePrinter, encodeTspl(testPatternElements(g), g));
    setStatus(r.ok ? `Test label sent to "${label.bridgePrinter}". Check the border sits fully on the label.` : (r as { message: string }).message);
  }

  async function drawerTest() {
    if (!window.confirm("Open the cash drawer now? This is recorded against your name, location and time.")) return;
    const c = new DrawerController(() => profile, bridge(), new JobDedupe(), (n) => setStatus(n.message));
    const r = await c.manualOpen("Printer test screen: drawer test", scope.locationId, scope.registerId, crypto.randomUUID());
    setStatus(
      r.status === "opened" ? "Drawer pulse sent." :
      r.status === "skipped" ? "This profile has no cash drawer (a browser profile can never open a drawer)." :
      r.status === "refused" || r.status === "pending" ? r.message : "Already sent.",
    );
  }

  async function checkBridge() {
    try {
      if (token) saveBridgeConfig({ url: bridgeUrl, token });
    } catch (e) {
      setStatus((e as Error).message);
      return;
    }
    const h = await bridge().health();
    setToken("");
    setStatus(h.ok ? `Print bridge OK. Printers: ${h.profiles.join(", ") || "none configured"}` : "Print bridge not reachable (is it running on this computer, and is the token at least 16 characters?)");
  }

  const box = "rounded-xl border border-border bg-card p-4 space-y-3";
  const btn = "h-11 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground disabled:opacity-50";
  const btn2 = "h-11 rounded-lg border border-border px-4 text-sm font-semibold";

  return (
    <div className="min-h-app bg-background pb-nav">
      <div className="mx-auto max-w-2xl space-y-4 p-4">
        <div className="flex items-center justify-between">
          <h1 className="text-xl font-bold">Printer & cash drawer test</h1>
          <button className={btn2} onClick={() => navigate(-1)}>Back</button>
        </div>

        <section className={box}>
          <h2 className="font-semibold">Printer profile (this register)</h2>
          <select
            aria-label="Printer profile"
            className="h-11 w-full rounded-lg border border-border bg-background px-2"
            value={profile.id}
            onChange={(e) => {
              const p = BUILTIN_PROFILES.find((x) => x.id === e.target.value)!;
              setProfile(p);
              saveProfile(scope, p);
            }}
          >
            {BUILTIN_PROFILES.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
          {profile.protocol === "escpos" && (
            <div className="flex flex-wrap gap-4 text-sm">
              <label className="flex items-center gap-2"><input type="checkbox" checked={profile.cutter} onChange={(e) => { const p = { ...profile, cutter: e.target.checked }; setProfile(p); saveProfile(scope, p); }} /> Printer has a cutter</label>
              <label className="flex items-center gap-2"><input type="checkbox" checked={profile.drawer.enabled} onChange={(e) => { const p = { ...profile, drawer: { ...profile.drawer, enabled: e.target.checked } }; setProfile(p); saveProfile(scope, p); }} /> Cash drawer on this printer</label>
              <label className="flex items-center gap-2">Drawer pin
                <select aria-label="Drawer pin" className="rounded border border-border bg-background" value={profile.drawer.pin} onChange={(e) => { const p = { ...profile, drawer: { ...profile.drawer, pin: e.target.value === "5" ? 5 as const : 2 as const } }; setProfile(p); saveProfile(scope, p); }}>
                  <option value="2">2</option><option value="5">5</option>
                </select>
              </label>
            </div>
          )}
          <div className="space-y-1 border-t border-border pt-3">
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                aria-label="Automatically print new online orders"
                checked={autoOnline}
                onChange={(e) => { setAutoOnline(e.target.checked); saveOnlineAutoPrintEnabled(autoScope, e.target.checked); }}
              />
              Automatically print new online orders
            </label>
            <p className="text-xs text-muted-foreground">Turn this on at one till per location only.</p>
            {profile.protocol !== "escpos" && (
              <p role="note" className="text-xs text-muted-foreground">
                Requires the print bridge (an ESC/POS profile). With a browser-print profile nothing prints automatically.
              </p>
            )}
          </div>
          <p className="text-xs text-muted-foreground">
            {profile.paperWidthMm} mm roll: {profile.dotsPerLine} dots, {profile.charsPerLine} characters per line.{" "}
            {profile.protocol === "browser-none"
              ? "Browser printing goes through the Windows/macOS printer driver. A browser cannot open a cash drawer; use an ESC/POS profile with the print bridge, or the driver's own 'open drawer' option."
              : "ESC/POS through the local print bridge on this computer."}
          </p>
        </section>

        {profile.protocol === "escpos" && (
          <section className={box}>
            <h2 className="font-semibold">Local print bridge</h2>
            <input aria-label="Bridge address" className="h-11 w-full rounded-lg border border-border bg-background px-2" value={bridgeUrl} onChange={(e) => setBridgeUrl(e.target.value)} />
            <input aria-label="Bridge token" type="password" autoComplete="off" placeholder="Token (only needed the first time)" className="h-11 w-full rounded-lg border border-border bg-background px-2" value={token} onChange={(e) => setToken(e.target.value)} />
            <button className={btn2} onClick={checkBridge}>Save & check bridge</button>
          </section>
        )}

        <section className={box}>
          <h2 className="font-semibold">Test prints</h2>
          <div className="flex flex-wrap gap-2">
            <button className={btn} onClick={() => printSample("receipt")}>Sample receipt</button>
            <button className={btn} onClick={() => printSample("kitchen")}>Long kitchen ticket</button>
            <button className={btn} onClick={() => printSample("drinks")}>Drink tickets (3)</button>
            <button className={btn2} onClick={drawerTest}>Open cash drawer (test)</button>
          </div>
          {status && <p role="status" className="text-sm">{status}</p>}
          {preview.length > 0 && (
            <pre data-testid="ticket-preview" className="max-h-80 overflow-auto rounded bg-white p-2 font-mono text-[11px] text-black" style={{ width: `${profile.charsPerLine + 2}ch` }}>{preview.join("\n")}</pre>
          )}
        </section>

        <section className={box}>
          <h2 className="font-semibold">Label printer (drink labels)</h2>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" aria-label="Print drink labels" checked={label.enabled} onChange={(e) => updateLabel({ ...label, enabled: e.target.checked })} />
            Print each drink as a label on the label printer (off = drink tickets print on the receipt printer as before)
          </label>
          <div className="flex flex-wrap gap-3 text-sm">
            <label className="flex items-center gap-2">Bridge printer name
              <input aria-label="Label bridge printer" className="h-9 w-32 rounded border border-border bg-background px-2" value={label.bridgePrinter} onChange={(e) => updateLabel({ ...label, bridgePrinter: e.target.value })} />
            </label>
            <label className="flex items-center gap-2">Width mm
              <input aria-label="Label width mm" type="number" className="h-9 w-16 rounded border border-border bg-background px-2" value={label.geometry.widthMm} onChange={(e) => updateLabel({ ...label, geometry: { ...label.geometry, widthMm: Number(e.target.value) } })} />
            </label>
            <label className="flex items-center gap-2">Height mm
              <input aria-label="Label height mm" type="number" className="h-9 w-16 rounded border border-border bg-background px-2" value={label.geometry.heightMm} onChange={(e) => updateLabel({ ...label, geometry: { ...label.geometry, heightMm: Number(e.target.value) } })} />
            </label>
            <label className="flex items-center gap-2">Gap mm
              <input aria-label="Label gap mm" type="number" className="h-9 w-16 rounded border border-border bg-background px-2" value={label.geometry.gapMm} onChange={(e) => updateLabel({ ...label, geometry: { ...label.geometry, gapMm: Number(e.target.value) } })} />
            </label>
            <label className="flex items-center gap-2">Offset mm (minus = up)
                <input aria-label="Label vertical offset mm" type="number" step="0.5" className="h-9 w-16 rounded border border-border bg-background px-2" value={label.geometry.offsetMm ?? 0} onChange={(e) => updateLabel({ ...label, geometry: { ...label.geometry, offsetMm: Number(e.target.value) } })} />
              </label>
            <label className="flex items-center gap-2">Resolution
              <select aria-label="Label dpi" className="h-9 rounded border border-border bg-background" value={label.geometry.dpi} onChange={(e) => updateLabel({ ...label, geometry: { ...label.geometry, dpi: e.target.value === "300" ? 300 : 203 } })}>
                <option value="203">203 dpi</option><option value="300">300 dpi</option>
              </select>
            </label>
          </div>
          <button className={btn2} onClick={printTestLabel}>Print test label</button>
          <p className="text-xs text-muted-foreground">
            Needs a second printer entry in the print bridge config for the label printer (TSPL mode, raw transport). Drink labels need an ESC/POS receipt profile above. Confirm media size and gap calibration with the test label before enabling.
          </p>
        </section>

        <section className={box}>
          <h2 className="font-semibold">Install NextGen POS</h2>
          {pwa.installed ? (
            <p className="text-sm">Installed: running as an app.</p>
          ) : pwa.canPrompt ? (
            <button className={btn} onClick={() => void pwa.install()}>Install app</button>
          ) : pwa.ios ? (
            <p className="text-sm">On iPad: tap Share, then "Add to Home Screen".</p>
          ) : (
            <p className="text-sm">Use the browser menu: "Install NextGen POS" (Chrome/Edge).</p>
          )}
          <p className="text-xs text-muted-foreground">Installing gives an app window and offline start. It does not give the app USB access to the printer.</p>
        </section>
      </div>

      {browserDoc === "receipt" && <CustomerReceipt document={sampleReceipt(width, 30)} />}
      {(browserDoc === "kitchen" || browserDoc === "drinks") &&
        createPortal(
          <KitchenTicketsDocument
            tickets={browserDoc === "kitchen" ? [sampleLongKitchenTicket(25)] : sampleDrinkTickets(3)}
            paperWidthMm={width}
            businessName="Printer test"
          />,
          document.body,
        )}
    </div>
  );
}
