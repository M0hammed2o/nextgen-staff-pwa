/**
 * Dev-only print render harness (not part of the app build: vite builds
 * index.html only). Used by scripts/print-render.mjs to print the REAL
 * receipt / kitchen-ticket components to PDF and PNG at 58/80 mm inside the
 * same page structure the till uses (a viewport-tall app shell with the
 * receipt in the Pos.tsx `fixed top-0 left-0` wrapper).
 *
 *   /print-harness.html?doc=receipt|kitchen|drinks&w=58|80&lines=60
 */
import { createPortal } from "react-dom";
import { createRoot } from "react-dom/client";
import "@/index.css";
import CustomerReceipt from "@/components/CustomerReceipt";
import { KitchenTicketsDocument } from "@/components/KitchenTickets";
import { sampleDrinkTickets, sampleLongKitchenTicket, sampleReceipt } from "@/lib/pos-printing/documents";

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
      {doc === "receipt" && (
        <div className="fixed top-0 left-0 z-[9999]">
          <CustomerReceipt document={sampleReceipt(w, lines)} />
        </div>
      )}
      {/* Like useKitchenTicketPrinter: portalled to document.body. */}
      {doc === "kitchen" && createPortal(<KitchenTicketsDocument tickets={[sampleLongKitchenTicket(lines)]} paperWidthMm={w} businessName="Ai-CHA test" />, document.body)}
      {doc === "drinks" && createPortal(<KitchenTicketsDocument tickets={sampleDrinkTickets(3)} paperWidthMm={w} businessName="Ai-CHA test" />, document.body)}
    </>
  );
}

createRoot(document.getElementById("root")!).render(<Harness />);
