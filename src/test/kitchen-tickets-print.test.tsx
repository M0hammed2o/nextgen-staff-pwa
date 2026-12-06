import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup, act, fireEvent } from "@testing-library/react";
import type { Order } from "@/types";
import { KitchenTicketsDocument, useKitchenTicketPrinter, KITCHEN_PRINT_ROOT_ID } from "@/components/KitchenTickets";
import { buildKitchenTickets } from "@/lib/kitchenTickets";
import { getKitchenPrintRecord, recordKitchenPrint } from "@/lib/kitchenPrintLog";
import { enqueuePrint, __resetPrintQueueForTests, PrintJobTimeoutError } from "@/lib/printQueue";
import { __resetSafeStorageForTests } from "@/lib/safe-storage";

/**
 * Printing behaviour: the hook's duplicate-print prevention, reprint labels,
 * failure + retry, serial print queue, and what one rendered slip contains.
 */

const ORDER = {
  id: "order-7",
  order_number: "BO-000007",
  status: "NEW",
  payment_status: "PAID",
  order_mode: "PICKUP",
  table_number: null,
  customer_name: null,
  phone_number: null,
  delivery_address: null,
  special_instructions: null,
  total_cents: 8500,
  created_at: "2026-12-23T10:15:00Z",
  items: [
    {
      id: "l1",
      name_snapshot: "Ai-Milk Tea Pearl",
      unit_price_cents: 4250,
      quantity: 2,
      line_total_cents: 8500,
      options_snapshot: null,
      add_ons_snapshot: [{ name: "Boba", price_cents: 250, quantity: 1 }],
      selected_options_snapshot: [
        { group_name: "Cup size", option_name: "L (700 ml)", price_delta_cents: 500 },
        { group_name: "Sugar level", option_name: "50%", price_delta_cents: 0 },
        { group_name: "Ice level", option_name: "Less ice", price_delta_cents: 0 },
      ],
      removed_ingredients_snapshot: null,
      special_instructions: "extra cold",
    },
  ],
} as unknown as Order;

let printCalls: number;
let ticketsAtPrint: number[];

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  __resetSafeStorageForTests();
  __resetPrintQueueForTests();
  printCalls = 0;
  ticketsAtPrint = [];
  window.print = vi.fn(() => {
    printCalls += 1;
    ticketsAtPrint.push(document.querySelectorAll('[data-testid="kitchen-ticket"]').length);
  });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function Harness({ mode, businessId = "biz-1" }: { mode?: string; businessId?: string | null }) {
  const p = useKitchenTicketPrinter({ businessId, businessName: "Ai-CHA Ice Cream & Tea", paperWidthMm: 58, mode });
  return (
    <div>
      <button onClick={() => void p.printKitchenTickets(ORDER, "auto")}>auto</button>
      <button onClick={() => void p.printKitchenTickets(ORDER, "manual")}>manual</button>
      <button onClick={p.retryKitchenPrint}>retry</button>
      {p.kitchenPrintFailed && <span>failed</span>}
      {p.kitchenPrintElement}
    </div>
  );
}

// Wait like a browser does (NOT inside act(): an async act scope holds React
// renders until it exits, which would keep the portal unmounted at the moment
// window.print() runs and hide exactly what these tests check), then flush.
async function flush() {
  await new Promise((r) => setTimeout(r, 150));
  await act(async () => {});
}

describe("KitchenTicketsDocument", () => {
  it("renders every required field and only the chosen modifiers", () => {
    render(<KitchenTicketsDocument tickets={buildKitchenTickets(ORDER, "CONSOLIDATED")} paperWidthMm={58} businessName="Ai-CHA" />);
    const slip = screen.getByTestId("kitchen-ticket");
    const text = slip.textContent ?? "";
    expect(text).toContain("#BO-000007");
    expect(text).toContain("2 x Ai-Milk Tea Pearl");
    expect(text).toContain("Cup size: L (700 ml)");
    expect(text).toContain("Sugar level: 50%");
    expect(text).toContain("Ice level: Less ice");
    expect(text).toContain("+ Boba");
    expect(text).toContain("→ EXTRA COLD");
    expect(text).not.toContain("Ice cream flavour");
    expect(text).not.toContain("REPRINT");
    expect(document.getElementById(KITCHEN_PRINT_ROOT_ID)?.getAttribute("data-paper-width-mm")).toBe("58");
  });

  it("numbers split slips and marks reprints", () => {
    render(<KitchenTicketsDocument tickets={buildKitchenTickets(ORDER, "PER_UNIT")} reprintNumber={2} />);
    const slips = screen.getAllByTestId("kitchen-ticket");
    expect(slips).toHaveLength(2);
    expect(slips[0].textContent).toContain("KITCHEN 1 of 2");
    expect(slips[1].textContent).toContain("KITCHEN 2 of 2");
    expect(slips[1].textContent).toContain("REPRINT #2");
    expect(slips[0].textContent).toContain("1 x Ai-Milk Tea Pearl");
  });

  it("supports only 58 and 80 mm paper, defaulting to 80", () => {
    render(<KitchenTicketsDocument tickets={buildKitchenTickets(ORDER, "CONSOLIDATED")} paperWidthMm={72} />);
    expect(document.getElementById(KITCHEN_PRINT_ROOT_ID)?.getAttribute("data-paper-width-mm")).toBe("80");
  });
});

describe("useKitchenTicketPrinter", () => {
  it("auto-prints an order once per device; a second auto request is ignored", async () => {
    render(<Harness mode="PER_UNIT" />);
    fireEvent.click(screen.getByText("auto"));
    await flush();
    fireEvent.click(screen.getByText("auto"));
    await flush();
    expect(printCalls).toBe(1);
    expect(ticketsAtPrint).toEqual([2]); // PER_UNIT: a line of 2 = 2 slips in ONE print job
    expect(getKitchenPrintRecord("biz-1", "order-7")?.prints).toBe(1);
    // unmounted after printing
    expect(document.getElementById(KITCHEN_PRINT_ROOT_ID)).toBeNull();
  });

  it("does not auto-print an order this device already printed (e.g. after a reload)", async () => {
    recordKitchenPrint("biz-1", "order-7");
    render(<Harness />);
    fireEvent.click(screen.getByText("auto"));
    await flush();
    expect(printCalls).toBe(0);
  });

  it("a manual print after the original is labelled REPRINT #1, then #2", async () => {
    render(<Harness mode="CONSOLIDATED" />);
    const seen: string[] = [];
    window.print = vi.fn(() => {
      seen.push(document.querySelector('[data-testid="kitchen-ticket"]')?.textContent ?? "");
    });
    fireEvent.click(screen.getByText("auto"));
    await flush();
    fireEvent.click(screen.getByText("manual"));
    await flush();
    fireEvent.click(screen.getByText("manual"));
    await flush();
    expect(seen).toHaveLength(3);
    expect(seen[0]).not.toContain("REPRINT");
    expect(seen[1]).toContain("REPRINT #1");
    expect(seen[2]).toContain("REPRINT #2");
    expect(getKitchenPrintRecord("biz-1", "order-7")?.prints).toBe(3);
  });

  it("a print error is reported and nothing is recorded; retry prints it as the original", async () => {
    render(<Harness />);
    window.print = vi.fn(() => {
      throw new Error("no printer");
    });
    fireEvent.click(screen.getByText("auto"));
    await flush();
    expect(screen.getByText("failed")).toBeInTheDocument();
    expect(getKitchenPrintRecord("biz-1", "order-7")).toBeNull();

    const seen: string[] = [];
    window.print = vi.fn(() => {
      seen.push(document.querySelector('[data-testid="kitchen-ticket"]')?.textContent ?? "");
    });
    fireEvent.click(screen.getByText("retry"));
    await flush();
    expect(seen).toHaveLength(1);
    expect(seen[0]).not.toContain("REPRINT");
    expect(screen.queryByText("failed")).toBeNull();
    expect(getKitchenPrintRecord("biz-1", "order-7")?.prints).toBe(1);
  });

  it("an unknown mode from the server prints the consolidated slip", async () => {
    render(<Harness mode="SOMETHING_NEW" />);
    fireEvent.click(screen.getByText("auto"));
    await flush();
    expect(ticketsAtPrint).toEqual([1]);
  });
});

describe("print queue", () => {
  it("runs print jobs strictly one after another, even when an earlier job fails", async () => {
    const order: string[] = [];
    const slow = enqueuePrint(async () => {
      await new Promise((r) => setTimeout(r, 30));
      order.push("receipt");
    });
    const failing = enqueuePrint(() => {
      order.push("broken");
      throw new Error("x");
    });
    const kitchen = enqueuePrint(() => {
      order.push("kitchen");
    });
    await slow;
    await expect(failing).rejects.toThrow("x");
    await kitchen;
    expect(order).toEqual(["receipt", "broken", "kitchen"]);
  });
});


// Regressions from the independent review (2026-12-05).
describe("print queue — a stuck job cannot freeze printing", () => {
  it("times out a job that never settles, tells it it was cancelled, and runs the next job", async () => {
    let cancelledSeen: (() => boolean) | null = null;
    const stuck = enqueuePrint((ctx) => {
      cancelledSeen = ctx.cancelled;
      return new Promise<void>(() => {}); // a receipt download whose body never arrives
    }, 50);
    const ran: string[] = [];
    const next = enqueuePrint(() => {
      ran.push("kitchen");
    }, 50);
    await expect(stuck).rejects.toBeInstanceOf(PrintJobTimeoutError);
    await next;
    expect(ran).toEqual(["kitchen"]);
    expect(cancelledSeen!()).toBe(true);
  });
});

describe("useKitchenTicketPrinter — result and failures", () => {
  function ResultHarness({ order, onResult }: { order: Order; onResult: (ok: boolean) => void }) {
    const p = useKitchenTicketPrinter({ businessId: "biz-1" });
    return (
      <div>
        <button onClick={() => void p.printKitchenTickets(order, "manual").then(onResult)}>go</button>
        {p.kitchenPrintFailed && <span>failed</span>}
        {p.kitchenPrintElement}
      </div>
    );
  }

  it("resolves true after a print, false after a print error (so the button never says Reprint)", async () => {
    const results: boolean[] = [];
    render(<ResultHarness order={ORDER} onResult={(r) => results.push(r)} />);
    fireEvent.click(screen.getByText("go"));
    await flush();
    window.print = vi.fn(() => {
      throw new Error("no printer");
    });
    fireEvent.click(screen.getByText("go"));
    await flush();
    expect(results).toEqual([true, false]);
  });

  it("a malformed order reports a failure instead of failing silently", async () => {
    const broken = { ...ORDER, id: "order-broken", items: {} } as unknown as Order;
    const results: boolean[] = [];
    render(<ResultHarness order={broken} onResult={(r) => results.push(r)} />);
    fireEvent.click(screen.getByText("go"));
    await flush();
    expect(results).toEqual([false]);
    expect(screen.getByText("failed")).toBeInTheDocument();
    expect(printCalls).toBe(0);
  });
});

describe("useKitchenTicketPrinter — job outlives the page that queued it (review fix)", () => {
  it("does not print or record the order when the page unmounts while the job waits in the queue", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const blocker = enqueuePrint(() => gate);
    const results: boolean[] = [];
    function H() {
      const p = useKitchenTicketPrinter({ businessId: "biz-1", mode: "PER_UNIT" });
      return (
        <div>
          <button onClick={() => void p.printKitchenTickets(ORDER, "auto").then((ok) => results.push(ok))}>go</button>
          {p.kitchenPrintElement}
        </div>
      );
    }
    const { unmount } = render(<H />);
    fireEvent.click(screen.getByText("go"));
    unmount();
    release();
    await blocker;
    await flush();
    expect(printCalls).toBe(0);
    expect(getKitchenPrintRecord("biz-1", "order-7")).toBeNull();
    expect(results).toEqual([false]);
  });

  it("a page that never mounts the slips element does not print or record either (no slips in the DOM)", async () => {
    function H() {
      const p = useKitchenTicketPrinter({ businessId: "biz-1", mode: "PER_UNIT" });
      return <button onClick={() => void p.printKitchenTickets(ORDER, "manual")}>go</button>;
    }
    render(<H />);
    fireEvent.click(screen.getByText("go"));
    await flush();
    expect(printCalls).toBe(0);
    expect(getKitchenPrintRecord("biz-1", "order-7")).toBeNull();
  });

  it("after the lost job, the next automatic print is the original, not REPRINT #1", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const blocker = enqueuePrint(() => gate);
    function H({ n }: { n: number }) {
      const p = useKitchenTicketPrinter({ businessId: "biz-1", mode: "CONSOLIDATED" });
      return (
        <div>
          <button onClick={() => void p.printKitchenTickets(ORDER, "auto")}>{`go${n}`}</button>
          {p.kitchenPrintElement}
        </div>
      );
    }
    const first = render(<H n={1} />);
    fireEvent.click(screen.getByText("go1"));
    first.unmount();
    release();
    await blocker;
    await flush();
    const seen: string[] = [];
    window.print = vi.fn(() => seen.push(document.querySelector('[data-testid="kitchen-ticket"]')?.textContent ?? ""));
    render(<H n={2} />);
    fireEvent.click(screen.getByText("go2"));
    await flush();
    expect(seen).toHaveLength(1);
    expect(seen[0]).not.toContain("REPRINT");
  });
});

describe("kitchen slip add-on quantities on merged lines", () => {
  const withBoba = (qty: number, addQty: number, weight: number | null = null) =>
    ({
      ...ORDER,
      items: [{ ...((ORDER.items as unknown as Record<string, unknown>[])[0]), quantity: qty, weight_grams: weight, add_ons_snapshot: [{ name: "Boba", price_cents: 250, quantity: addQty }] }],
    }) as unknown as Order;

  it("PER_LINE 2 x with Boba x2 reads 'x2 each'", () => {
    render(<KitchenTicketsDocument tickets={buildKitchenTickets(withBoba(2, 2), "PER_LINE")} />);
    expect(screen.getByTestId("kitchen-ticket").textContent).toContain("+ Boba x2 each");
  });
  it("a single unit or a single add-on keeps the plain wording", () => {
    const { unmount } = render(<KitchenTicketsDocument tickets={buildKitchenTickets(withBoba(1, 2), "PER_LINE")} />);
    expect(screen.getByTestId("kitchen-ticket").textContent).toContain("+ Boba x2");
    expect(screen.getByTestId("kitchen-ticket").textContent).not.toContain("each");
    unmount();
    render(<KitchenTicketsDocument tickets={buildKitchenTickets(withBoba(2, 1), "PER_LINE")} />);
    expect(screen.getByTestId("kitchen-ticket").textContent).toContain("+ Boba");
    expect(screen.getByTestId("kitchen-ticket").textContent).not.toContain("each");
  });
  it("weighed lines are unchanged", () => {
    render(<KitchenTicketsDocument tickets={buildKitchenTickets(withBoba(2, 2, 450), "PER_LINE")} />);
    expect(screen.getAllByTestId("kitchen-ticket")[0].textContent).not.toContain("each");
  });
});
