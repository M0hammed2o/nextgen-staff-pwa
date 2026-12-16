/**
 * Dev-only print render harness (not part of the app build: vite builds
 * index.html only). Used by scripts/print-render.mjs to print the REAL
 * receipt / kitchen-ticket components to PDF and PNG at 58/80 mm inside the
 * same page structure the till uses (a viewport-tall app shell with the
 * receipt in the Pos.tsx `fixed top-0 left-0` wrapper).
 *
 *   /print-harness.html?doc=receipt&w=58|80&lines=60
 *   /print-harness.html?doc=kitchen|drinks|order&w=58|80&lines=25
 *     order = a long synthetic AiCHA order through buildKitchenTickets
 *     (consolidated cones incl. a custom item with prep instructions, one
 *     ticket per drink, location name).
 */
import { createRoot } from "react-dom/client";
import { createPortal } from "react-dom";
import "@/index.css";
import CustomerReceipt from "@/components/CustomerReceipt";
import { KitchenTicketsDocument } from "@/components/KitchenTickets";
import { buildKitchenTickets, buildKitchenTicketRules } from "@/lib/kitchenTickets";
import { sampleDrinkTickets, sampleLongKitchenTicket, sampleReceipt } from "@/lib/pos-printing/documents";
import type { Order } from "@/types";

const q = new URLSearchParams(location.search);
const w = q.get("w") === "58" ? 58 : 80;
const lines = Number(q.get("lines") ?? "60");
const doc = q.get("doc") ?? "receipt";

function Harness() {
  return (
    <>
      {/* Stand-in for the landscape POS shell: exactly one viewport tall, inner overflow hidden. */}
      <div className="flex h-[100vh] flex-col overflow-hidden bg-background">
        <div className="flex flex-1 overflow-hidden p-4">POS screen</div>
      </div>
      {doc !== "receipt" && createPortal(<KitchenTicketsDocument tickets={tickets()} paperWidthMm={w} businessName="Ai-CHA" />, document.body)}
      {doc === "receipt" && (
        <div className="fixed top-0 left-0 z-[9999]">
          <CustomerReceipt document={sampleReceipt(w, lines)} />
        </div>
      )}
    </>
  );
}

const mk = (id: string, menu: string | null, name: string, quantity: number, extra: Record<string, unknown> = {}) => ({
  id, menu_item_id: menu, name_snapshot: name, unit_price_cents: 3500, quantity, line_total_cents: 3500 * quantity, options_snapshot: null,
  add_ons_snapshot: [], selected_options_snapshot: [], removed_ingredients_snapshot: [], special_instructions: null, ...extra,
});
function longOrder(n: number): Order {
  const items: unknown[] = [];
  for (let i = 1; i <= n; i += 1) {
    items.push(
      i % 2
        ? mk(`c${i}`, "cone", `Ice cream cone ${i} with a really long descriptive name that must wrap`, 1 + (i % 3), {
            selected_options_snapshot: [{ group_name: "Flavour", option_name: "Madagascar vanilla and sea-salt caramel swirl", price_delta_cents: 0 }],
            add_ons_snapshot: [{ name: "Extra-large rainbow sprinkles and caramel drizzle", price_cents: 500, quantity: 1 }],
            special_instructions: i % 5 === 1 ? "Put the cone in a cup, it is for a small child" : null,
          })
        : mk(`d${i}`, "tea", `Bubble tea ${i}`, 2, {
            selected_options_snapshot: [{ group_name: "Sugar level", option_name: i % 4 ? "50%" : "0%", price_delta_cents: 0 }],
          }),
    );
  }
  items.push(mk("x1", null, "Special sundae for the party table", 2, { is_custom: true, custom_description: "Two scoops, house sauce, cherry on top", special_instructions: "warm the cone first, no packaging, serve on a tray" }));
  return {
    id: "ord-long", order_number: "BO-000777", status: "NEW", payment_status: "PAID", order_mode: "PICKUP", table_number: null,
    customer_name: "Zanele", phone_number: null, delivery_address: null, special_instructions: "Birthday order - label the bag",
    total_cents: 99900, created_at: "2026-12-23T10:15:00Z", location_name: "Dubai Souk 2026 - Stall 4", items,
  } as unknown as Order;
}
function tickets() {
  if (doc === "kitchen") return [sampleLongKitchenTicket(lines)];
  if (doc === "drinks") return sampleDrinkTickets(lines);
  const rules = buildKitchenTicketRules(
    [{ id: "cone", category_id: "cat-cone" }, { id: "tea", category_id: "cat-drink" }],
    [{ id: "cat-cone", kitchen_ticket_mode: "CONSOLIDATED" }, { id: "cat-drink", kitchen_ticket_mode: "PER_UNIT" }],
  );
  return buildKitchenTickets(longOrder(lines), "PER_LINE", rules);
}

createRoot(document.getElementById("root")!).render(<Harness />);
