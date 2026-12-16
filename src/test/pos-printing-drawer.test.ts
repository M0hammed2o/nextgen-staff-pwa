import { beforeEach, describe, expect, it, vi } from "vitest";
import { DrawerController } from "@/lib/pos-printing/drawer";
import { PrintBridgeClient } from "@/lib/pos-printing/bridge-client";
import { JobDedupe } from "@/lib/pos-printing/job-dedupe";
import { BUILTIN_PROFILES } from "@/lib/pos-printing/profiles";
import { emitCashPaymentCompleted, onCashPaymentCompleted, setDrawerAuditSink } from "@/lib/pos-printing/pos-hooks";

const escpos = BUILTIN_PROFILES.find((p) => p.id === "escpos-58")!;
const browser = BUILTIN_PROFILES.find((p) => p.id === "browser-58")!;
const cfg = { url: "http://127.0.0.1:9107", token: "x".repeat(32) };

function bridgeWith(fetchImpl: typeof fetch) {
  return new PrintBridgeClient(cfg, fetchImpl);
}
const okFetch = () => vi.fn(async () => new Response(JSON.stringify({ status: "printed" }), { status: 200 })) as unknown as typeof fetch & ReturnType<typeof vi.fn>;
const pay = (o: Partial<Parameters<DrawerController["onCashPayment"]>[0]> = {}) => ({ paymentId: "p1", orderId: "o1", method: "cash", amountCents: 1000, locationId: "l1", registerId: "r1", serverConfirmed: true, ...o });

beforeEach(() => {
  localStorage.clear();
  setDrawerAuditSink(null);
});

describe("automatic drawer open", () => {
  it("opens once for a server-confirmed cash payment and sends pin/timing to the bridge", async () => {
    const f = okFetch();
    const c = new DrawerController(() => escpos, bridgeWith(f));
    expect(await c.onCashPayment(pay())).toEqual({ status: "opened" });
    const body = JSON.parse((f.mock.calls[0][1] as RequestInit).body as string);
    expect(body).toEqual({ job_id: "drawer:payment:p1", profile: "CUSTOMER_RECEIPT", pin: 2, on_time: 0x19, off_time: 0xfa });
    expect((f.mock.calls[0][0] as string)).toBe("http://127.0.0.1:9107/drawer");
  });
  it("a retried/replayed payment event does not pulse twice", async () => {
    const f = okFetch();
    const c = new DrawerController(() => escpos, bridgeWith(f));
    await c.onCashPayment(pay());
    expect(await c.onCashPayment(pay())).toEqual({ status: "duplicate" });
    // a second controller (page reload) shares the persisted dedupe
    expect(await new DrawerController(() => escpos, bridgeWith(f)).onCashPayment(pay())).toEqual({ status: "duplicate" });
    expect(f).toHaveBeenCalledTimes(1);
  });
  it("never for card, never unconfirmed, never on a browser profile", async () => {
    const f = okFetch();
    const c = new DrawerController(() => escpos, bridgeWith(f));
    expect(await c.onCashPayment(pay({ method: "card" }))).toEqual({ status: "skipped", reason: "not_cash" });
    expect(await c.onCashPayment(pay({ serverConfirmed: false }))).toEqual({ status: "skipped", reason: "not_confirmed" });
    expect(await new DrawerController(() => browser, bridgeWith(f)).onCashPayment(pay())).toEqual({ status: "skipped", reason: "no_drawer" });
    expect(f).not.toHaveBeenCalled();
  });
  it("bridge down: pending + notice, no throw, no automatic retry; staff retry works once", async () => {
    const f = vi.fn().mockRejectedValueOnce(new TypeError("Failed to fetch")).mockResolvedValue(new Response("{}", { status: 200 })) as unknown as typeof fetch;
    const notices: string[] = [];
    const c = new DrawerController(() => escpos, bridgeWith(f), new JobDedupe(), (n) => notices.push(n.key));
    const r = await c.onCashPayment(pay());
    expect(r.status).toBe("pending");
    expect(notices).toEqual(["drawer:payment:p1"]);
    expect(c.pendingPulses()).toHaveLength(1);
    expect(await c.retry("drawer:payment:p1")).toEqual({ status: "opened" });
    expect(await c.retry("drawer:payment:p1")).toEqual({ status: "duplicate" });
  });
  it("bridge answering duplicate (another tab already pulsed) is reported as duplicate", async () => {
    const f = vi.fn(async () => new Response(JSON.stringify({ status: "duplicate" }), { status: 200 })) as unknown as typeof fetch;
    expect(await new DrawerController(() => escpos, bridgeWith(f)).onCashPayment(pay())).toEqual({ status: "duplicate" });
  });
  it("the event bus isolates a throwing listener from the payment flow", () => {
    const off = onCashPaymentCompleted(() => { throw new Error("boom"); });
    expect(() => emitCashPaymentCompleted(pay())).not.toThrow();
    off();
  });
});

describe("manual drawer open", () => {
  it("refused without the core's audit endpoint", async () => {
    const f = okFetch();
    const r = await new DrawerController(() => escpos, bridgeWith(f)).manualOpen("float check", "l1", "r1", "e1");
    expect(r).toMatchObject({ status: "refused", reason: "no_audit_endpoint" });
    expect(f).not.toHaveBeenCalled();
  });
  it("refused when the audit fails; audited then pulsed when it succeeds", async () => {
    const f = okFetch();
    const c = new DrawerController(() => escpos, bridgeWith(f));
    setDrawerAuditSink({ record: vi.fn().mockRejectedValue(new Error("500")) });
    expect(await c.manualOpen("x", "l1", "r1", "e1")).toMatchObject({ status: "refused", reason: "audit_failed" });
    expect(f).not.toHaveBeenCalled();
    const record = vi.fn().mockResolvedValue(undefined);
    setDrawerAuditSink({ record });
    expect(await c.manualOpen("x", "l1", "r1", "e2")).toEqual({ status: "opened" });
    expect(record).toHaveBeenCalledWith({ reason: "x", locationId: "l1", registerId: "r1", clientEventId: "e2" });
  });
});

describe("print job dedupe", () => {
  it("claims once, releases after a definite failure, expires after 24 h", () => {
    let t = 0;
    const d = new JobDedupe(localStorage, () => t);
    expect(d.claim("receipt:o1")).toBe(true);
    expect(d.claim("receipt:o1")).toBe(false);
    d.release("receipt:o1");
    expect(d.claim("receipt:o1")).toBe(true);
    t = 25 * 3600 * 1000;
    expect(d.claim("receipt:o1")).toBe(true);
  });
});
