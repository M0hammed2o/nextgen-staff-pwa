import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const post = vi.fn();
vi.mock("@/lib/api", () => ({ apiClient: { post: (...a: unknown[]) => post(...a), get: vi.fn() } }));

import { emitCashPaymentCompleted, type CashPaymentCompletedEvent } from "@/lib/pos-printing/pos-hooks";
import {
  openCashDrawerManually,
  printReceiptViaBridge,
  resetPosPrintingRuntime,
  resolveActiveProfile,
  serverProfileToPrinterProfile,
  setPosPrintingContext,
  startPosPrinting,
} from "@/lib/pos-printing/runtime";
import { cashEventFromOrder } from "@/lib/pos-events";
import { sampleReceipt } from "@/lib/pos-printing/documents";
import { BUILTIN_PROFILES } from "@/lib/pos-printing/profiles";

const ESCPOS_LOCATION = {
  id: "loc-1",
  printer_profile: { protocol: "escpos", paper_width_mm: 58, printer_name: "Gprinter", bridge_printer: "CUSTOMER_RECEIPT", drawer: { enabled: true } },
};

const cash = (orderId: string, method = "CASH"): CashPaymentCompletedEvent => ({
  paymentId: `${orderId}:cash`, orderId, method, amountCents: 5000, locationId: "loc-1", registerId: "till-1", serverConfirmed: true,
});

let calls: Array<{ url: string; body: unknown }>;
let bridgeOnline: boolean;
let stop: () => void;
const tick = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem("ng.printBridge.v1", JSON.stringify({ url: "http://127.0.0.1:9107", token: "0123456789abcdef0123" }));
  calls = [];
  bridgeOnline = true;
  post.mockReset();
  post.mockResolvedValue({});
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url, body: init?.body ? JSON.parse(String(init.body)) : null });
    if (!bridgeOnline) throw new TypeError("offline");
    return new Response(JSON.stringify({ status: "ok" }), { status: 200 });
  }));
  resetPosPrintingRuntime();
  setPosPrintingContext({ businessId: "b1", locationId: "loc-1", registerName: "Main", locations: [ESCPOS_LOCATION] });
  stop = startPosPrinting();
});
afterEach(() => {
  stop();
  vi.unstubAllGlobals();
});

const drawerCalls = () => calls.filter((c) => c.url.endsWith("/drawer"));

describe("live cash drawer wiring", () => {
  it("a server-confirmed cash payment sends exactly one drawer pulse request", async () => {
    emitCashPaymentCompleted(cash("o1"));
    await tick();
    expect(drawerCalls()).toHaveLength(1);
    expect(drawerCalls()[0].body).toMatchObject({ job_id: "drawer:payment:o1:cash", profile: "CUSTOMER_RECEIPT", pin: 2 });
  });

  it("card (and any non-cash) payment sends no drawer request", async () => {
    emitCashPaymentCompleted(cash("o2", "CARD"));
    emitCashPaymentCompleted(cash("o3", "MANUAL"));
    await tick();
    expect(drawerCalls()).toHaveLength(0);
    expect(cashEventFromOrder({ id: "o4", total_cents: 100, payment_method: "CARD" }, null)).toBeNull();
  });

  it("an unconfirmed cash event does not pulse", async () => {
    emitCashPaymentCompleted({ ...cash("o5"), serverConfirmed: false });
    await tick();
    expect(drawerCalls()).toHaveLength(0);
  });

  it("a retry of the same payment (recovery resend, double emit) does not pulse twice", async () => {
    emitCashPaymentCompleted(cash("o6"));
    await tick();
    emitCashPaymentCompleted(cash("o6"));
    emitCashPaymentCompleted(cash("o6"));
    await tick();
    expect(drawerCalls()).toHaveLength(1);
  });

  it("a browser/device-default profile (no escpos) never pulses", async () => {
    setPosPrintingContext({ businessId: "b1", locationId: "loc-1", registerName: "Main", locations: [{ id: "loc-1", printer_profile: { paper_width_mm: 80 } }] });
    emitCashPaymentCompleted(cash("o7"));
    await tick();
    expect(calls).toHaveLength(0);
  });

  it("bridge offline: the emit never throws, nothing else is affected, and a staff retry works later", async () => {
    bridgeOnline = false;
    expect(() => emitCashPaymentCompleted(cash("o8"))).not.toThrow();
    await tick();
    expect(drawerCalls()).toHaveLength(1);
    bridgeOnline = true;
    // payment is untouched: no API call was made by the drawer path
    expect(post).not.toHaveBeenCalled();
    emitCashPaymentCompleted(cash("o8"));
    await tick();
    expect(drawerCalls()).toHaveLength(2); // released after the failed attempt, so one deliberate retry goes through
  });
});

describe("manual Open Cash Drawer", () => {
  it("is audited via POST /v1/business/pos/drawer-events BEFORE the pulse", async () => {
    const order: string[] = [];
    post.mockImplementation(async (path: string) => { order.push(`audit:${path}`); return {}; });
    const f = globalThis.fetch as unknown as ReturnType<typeof vi.fn>;
    const inner = f.getMockImplementation()!;
    f.mockImplementation(async (u: string, i?: RequestInit) => { order.push(`bridge:${u}`); return inner(u, i); });
    const r = await openCashDrawerManually("Manual open from till");
    expect(r.status).toBe("opened");
    expect(order).toEqual(["audit:/v1/business/pos/drawer-events", "bridge:http://127.0.0.1:9107/drawer"]);
    expect(post.mock.calls[0][1]).toMatchObject({ reason: "Manual open from till", location_id: "loc-1", register_id: "Main" });
    expect(typeof (post.mock.calls[0][1] as { client_event_id: string }).client_event_id).toBe("string");
  });

  it("an audit failure means no pulse", async () => {
    post.mockRejectedValue(new Error("403"));
    const r = await openCashDrawerManually();
    expect(r.status).toBe("refused");
    expect(drawerCalls()).toHaveLength(0);
  });
});

describe("printer profile and receipt routing", () => {
  it("location printer_profile wins; device profile is the fallback", () => {
    const fallback = BUILTIN_PROFILES.find((p) => p.id === "browser-80")!;
    const p = serverProfileToPrinterProfile(ESCPOS_LOCATION.printer_profile, fallback)!;
    expect(p.protocol).toBe("escpos");
    expect(p.paperWidthMm).toBe(58);
    expect(p.drawer.enabled).toBe(true);
    expect(serverProfileToPrinterProfile({}, fallback)).toBeNull();
    expect(serverProfileToPrinterProfile(null, fallback)).toBeNull();
    setPosPrintingContext({ businessId: "b1", locationId: "other", registerName: "Main", locations: [ESCPOS_LOCATION] });
    expect(resolveActiveProfile(80).protocol).toBe("browser-none");
  });

  it("an escpos profile prints the receipt through the bridge once per job id", async () => {
    const doc = sampleReceipt(58, 5);
    const a = await printReceiptViaBridge(doc, "receipt:o9");
    const b = await printReceiptViaBridge(doc, "receipt:o9");
    expect(a).toMatchObject({ handled: true, ok: true });
    expect(b).toMatchObject({ handled: true, ok: true, message: "Already sent" });
    expect(calls.filter((c) => c.url.endsWith("/print"))).toHaveLength(1);
  });

  it("a non-escpos profile is left to the browser print flow", async () => {
    setPosPrintingContext({ businessId: "b1", locationId: null, registerName: null, locations: [] });
    expect(await printReceiptViaBridge(sampleReceipt(80, 5), "receipt:o10")).toEqual({ handled: false });
    expect(calls).toHaveLength(0);
  });

  it("bridge offline: the receipt reports failure (retryable), nothing throws", async () => {
    bridgeOnline = false;
    const r = await printReceiptViaBridge(sampleReceipt(58, 5), "receipt:o11");
    expect(r).toMatchObject({ handled: true, ok: false });
    bridgeOnline = true;
    expect(await printReceiptViaBridge(sampleReceipt(58, 5), "receipt:o11")).toMatchObject({ ok: true });
  });
});
