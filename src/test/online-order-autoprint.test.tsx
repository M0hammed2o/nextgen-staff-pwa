import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";

const state = vi.hoisted(() => ({
  feed: [] as unknown[],
  protocol: "escpos" as "escpos" | "browser-none",
  loc: {
    activeLocationId: "loc-1" as string | null,
    activeLocation: { id: "loc-1", name: "Stall 4" },
    locations: [{ id: "loc-1" }, { id: "loc-2" }] as Array<{ id: string }>,
    hasLocations: true,
    isLoadingLocations: false,
  },
}));

vi.mock("@/lib/api", () => ({
  apiClient: {
    get: vi.fn(async (url: string) => {
      if (url.includes("/orders?live=true")) return { data: state.feed, pagination: { per_page: 50, next_cursor: null, has_more: false } };
      if (url.includes("/pos/settings")) return { receipt_paper_width_mm: 58, print_kitchen_receipt: true, kitchen_ticket_mode: null };
      return [];
    }),
    post: vi.fn(),
  },
}));
vi.mock("@/lib/auth", () => ({ useAuth: () => ({ user: { business_id: "biz-1", business_name: "Ai-CHA" } }) }));
vi.mock("@/lib/location", () => ({ useLocations: () => state.loc }));
vi.mock("@/hooks/use-toast", () => ({ toast: vi.fn(), useToast: () => ({ toast: vi.fn() }) }));
vi.mock("@/lib/pos-printing/runtime", () => ({
  resolveActiveProfile: () => ({ protocol: state.protocol }),
  isLabelPrintingActive: () => false,
  printKitchenTicketsViaBridge: vi.fn(),
}));

import { apiClient } from "@/lib/api";
import OnlineOrderAutoPrinter from "@/components/OnlineOrderAutoPrinter";
import PrinterTest from "@/pages/PrinterTest";
import { printKitchenTicketsViaBridge } from "@/lib/pos-printing/runtime";
import { toast } from "@/hooks/use-toast";
import { __resetPrintQueueForTests } from "@/lib/printQueue";
import { loadAutoPrintedIds, saveOnlineAutoPrintEnabled } from "@/lib/pos-printing/online-auto-print";

const bridgePrint = vi.mocked(printKitchenTicketsViaBridge);
const SCOPE = { businessId: "biz-1", locationId: "loc-1" };

const mkOrder = (id: string, extra: Record<string, unknown> = {}) => ({
  id, order_number: `BO-${id}`, status: "NEW", payment_status: "PAID", source: "WEB", order_mode: "PICKUP", table_number: null,
  customer_name: null, phone_number: null, delivery_address: null, special_instructions: null, total_cents: 5000,
  created_at: "2026-12-23T10:15:00Z", location_id: "loc-1", location_name: "Stall 4", items: [], ...extra,
});

let qc: QueryClient;
function mount() {
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter><OnlineOrderAutoPrinter /></MemoryRouter>
    </QueryClientProvider>,
  );
}
async function refetch() {
  await act(async () => { await qc.invalidateQueries({ queryKey: ["live-orders"] }); });
}
/** Mount and let the baseline fetch finish. */
async function mountWithBaseline() {
  mount();
  await waitFor(() => expect(apiClient.get).toHaveBeenCalledWith(expect.stringContaining("live=true")));
  await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
}

beforeEach(() => {
  localStorage.clear();
  state.feed = [];
  state.protocol = "escpos";
  state.loc = { activeLocationId: "loc-1", activeLocation: { id: "loc-1", name: "Stall 4" }, locations: [{ id: "loc-1" }, { id: "loc-2" }], hasLocations: true, isLoadingLocations: false };
  vi.mocked(apiClient.get).mockClear();
  bridgePrint.mockReset();
  bridgePrint.mockResolvedValue({ handled: true, ok: true });
  vi.mocked(toast).mockClear();
  __resetPrintQueueForTests();
  window.print = vi.fn();
  qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
});
afterEach(cleanup);

describe("automatic printing of online orders", () => {
  it("is off by default: nothing prints and the feed is not even polled", async () => {
    mount();
    state.feed = [mkOrder("a")];
    await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
    await refetch();
    expect(bridgePrint).not.toHaveBeenCalled();
    expect(apiClient.get).not.toHaveBeenCalledWith(expect.stringContaining("live=true"));
  });

  it("prints a new WEB order for this location once; a refetch or a remount does not print it again", async () => {
    saveOnlineAutoPrintEnabled(SCOPE, true);
    await mountWithBaseline();
    state.feed = [mkOrder("a")];
    await refetch();
    await waitFor(() => expect(bridgePrint).toHaveBeenCalledTimes(1));
    expect(bridgePrint.mock.calls[0][1]).toBe("kitchen:a"); // same job id as the walk-in auto print
    expect(loadAutoPrintedIds(SCOPE).has("a")).toBe(true);
    await refetch();
    await refetch();
    expect(bridgePrint).toHaveBeenCalledTimes(1);

    // New session: the feed is empty at its baseline, then the same order shows up again.
    cleanup();
    qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    state.feed = [];
    await mountWithBaseline();
    state.feed = [mkOrder("a")];
    await refetch();
    await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
    expect(bridgePrint).toHaveBeenCalledTimes(1);
  });

  it("never prints another location's order, or an order with no location when the business has several", async () => {
    saveOnlineAutoPrintEnabled(SCOPE, true);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await mountWithBaseline();
    state.feed = [mkOrder("other", { location_id: "loc-2" }), mkOrder("nowhere", { location_id: null })];
    await refetch();
    await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
    expect(bridgePrint).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it("skips POS-source, cancelled and past-preparing orders", async () => {
    saveOnlineAutoPrintEnabled(SCOPE, true);
    await mountWithBaseline();
    state.feed = [
      mkOrder("pos", { source: "POS" }),
      mkOrder("cancelled", { status: "CANCELLED" }),
      mkOrder("ready", { status: "READY" }),
      mkOrder("unpaid", { status: "PENDING_PAYMENT" }),
    ];
    await refetch();
    await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
    expect(bridgePrint).not.toHaveBeenCalled();
  });

  it("does not back-print orders that already existed at the baseline", async () => {
    saveOnlineAutoPrintEnabled(SCOPE, true);
    state.feed = [mkOrder("old1"), mkOrder("old2")];
    await mountWithBaseline();
    await refetch();
    await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
    expect(bridgePrint).not.toHaveBeenCalled();
    state.feed = [mkOrder("old1"), mkOrder("old2"), mkOrder("fresh")];
    await refetch();
    await waitFor(() => expect(bridgePrint).toHaveBeenCalledTimes(1));
    expect(bridgePrint.mock.calls[0][1]).toBe("kitchen:fresh");
  });

  it("a failed print is not marked printed, shows the retry banner and a toast, and is not retried in a loop", async () => {
    saveOnlineAutoPrintEnabled(SCOPE, true);
    bridgePrint.mockResolvedValue({ handled: true, ok: false, failed: 1, message: "bridge down" });
    await mountWithBaseline();
    state.feed = [mkOrder("a")];
    await refetch();
    await waitFor(() => expect(bridgePrint).toHaveBeenCalledTimes(1));
    expect(await screen.findByTestId("online-autoprint-failed")).toBeInTheDocument();
    await waitFor(() => expect(toast).toHaveBeenCalled());
    expect(loadAutoPrintedIds(SCOPE).has("a")).toBe(false);
    await refetch();
    await refetch();
    await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
    expect(bridgePrint).toHaveBeenCalledTimes(1); // inside the retry cooldown

    // Staff retry once the bridge is back: same bridge job id, then the order counts as printed.
    bridgePrint.mockResolvedValue({ handled: true, ok: true });
    fireEvent.click(screen.getByText("Print kitchen tickets"));
    await waitFor(() => expect(bridgePrint).toHaveBeenCalledTimes(2));
    expect(bridgePrint.mock.calls[1][1]).toBe("kitchen:a");
    await waitFor(() => expect(screen.queryByTestId("online-autoprint-failed")).toBeNull());
    await refetch();
    await waitFor(() => expect(loadAutoPrintedIds(SCOPE).has("a")).toBe(true));
    expect(bridgePrint).toHaveBeenCalledTimes(2);
  });

  it("browser-print mode never prints automatically (no bridge job, no print dialogue)", async () => {
    saveOnlineAutoPrintEnabled(SCOPE, true);
    state.protocol = "browser-none";
    mount();
    state.feed = [mkOrder("a")];
    await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
    await refetch();
    await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
    expect(bridgePrint).not.toHaveBeenCalled();
    expect(window.print).not.toHaveBeenCalled();
  });

  it("an owner/manager viewing All locations (no till location) never prints", async () => {
    saveOnlineAutoPrintEnabled({ businessId: "biz-1", locationId: null }, true);
    state.loc = { ...state.loc, activeLocationId: null, activeLocation: null as never };
    mount();
    state.feed = [mkOrder("a")];
    await refetch();
    await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
    expect(bridgePrint).not.toHaveBeenCalled();
  });
});

describe("printer settings: Automatically print new online orders", () => {
  const renderPage = () => render(<MemoryRouter><PrinterTest /></MemoryRouter>);

  it("is unchecked by default, shows the one-till hint, and saves per business + location", () => {
    renderPage();
    const box = screen.getByLabelText("Automatically print new online orders") as HTMLInputElement;
    expect(box.checked).toBe(false);
    expect(screen.getByText("Turn this on at one till per location only.")).toBeInTheDocument();
    fireEvent.click(box);
    expect(localStorage.getItem("ng.onlineAutoPrint.v1:biz-1:loc-1")).toBe("true");
  });

  it("says it needs the print bridge while a browser profile is selected", () => {
    renderPage();
    expect(screen.getByText(/Requires the print bridge/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Printer profile"), { target: { value: "escpos-58" } });
    expect(screen.queryByText(/Requires the print bridge/)).toBeNull();
  });
});
