# Kitchen tickets (staff PWA)

Branch `souk-ready/kitchen-tickets` (from the release candidate `integration/release-hardening` b2e8962). It pairs with backend
`souk-ready/kitchen-tickets` (migration `0096_kitchen_ticket_mode`) and manager `souk-ready/kitchen-tickets` (Receipt settings → "Kitchen ticket printing").
Written 2026-12-05 for the Ai-CHA (Dubai Souk) onboarding. **Local only: not pushed, not deployed.**

## What existed before
- The backend served `print_kitchen_receipt` to the till ("also print a kitchen slip on checkout"), but **no frontend code read it**. It was a dead setting on `main` and on the release candidate.
- `KitchenSlip.tsx` printed one consolidated slip, and only from the order screen's manual button. Its width was hard-coded to 80 mm, ignoring `receipt_paper_width_mm`.

## What it does now
| `kitchen_ticket_mode` | Slips for "5 × Sund-Ai Strawberry, 2 × Milk Tea" |
|---|---|
| `CONSOLIDATED` (also what the manual button uses when no mode is chosen) | 1 slip with both lines. It keeps the old slip's fields: paid marker, mode/table, customer, phone, address, total. |
| `PER_LINE` | 2 slips: "5 x Sund-Ai…" and "2 x Milk Tea…". The same product with the same choices, rung up as separate lines, is merged first. |
| `PER_UNIT` | 7 slips, each "1 x …", numbered "KITCHEN 1 of 7" … "7 of 7". |

Every slip shows the order number, date and time, product, quantity, each chosen option as `Group: value` (cup size, flavour, sugar, ice…), toppings (`+ Boba x2`; add-on quantities are per unit), removed ingredients and notes. A product with no sugar group simply has no sugar row.

- **Opt-in (review fix, 2026-12-06)**: existing tenants see no change until a mode is chosen. `kitchen_ticket_mode` is nullable; absent (older backend) or null means "not chosen", and then **no automatic kitchen print happens at all**, even with `print_kitchen_receipt` on. Only the order screen's manual button works, treating null as `CONSOLIDATED`. Gate: `shouldAutoPrintKitchenTickets` in `lib/kitchenTickets.ts`.
- **Automatic print**: after a saved sale, when `print_kitchen_receipt` is on AND a mode (`CONSOLIDATED`/`PER_LINE`/`PER_UNIT`) is chosen. It goes through the same print queue as the customer receipt (`lib/printQueue.ts`), so it always comes after the receipt and never shares a page with it.
- **Duplicate prevention**: `lib/kitchenPrintLog.ts` records, per business and per device, which orders' slips were printed. The automatic print happens at most once per order on that device.
- **Reprints**: the order screen button reads "Reprint Kitchen Tickets" once printed. Every later print carries `REPRINT #n`.
- **Failure handling**: if `window.print()` throws, the sale screen shows "Kitchen tickets did not print" with a retry. A retry never touches the order endpoint.
- **Paper**: 58 or 80 mm, following `receipt_paper_width_mm`. Each slip is its own page.
- **Weighed lines** print "<name> - <kg>" (no price) and are never merged or split.
- **Per-unit cap:** `PER_UNIT` falls back to one ticket per item above 50 units, and every slip says so.
- **Print queue limit:** each print job gets 30 s in the queue (`lib/printQueue.ts`). A stalled receipt download is reported as a failed print and can no longer freeze later prints. A timed-out job never prints late.
- **Queued paths:** the order screen's receipt print and the offline local slip use the same queue.
- **Lost slip is never recorded as printed (review fix, 2026-12-06)**: if the page that queued a job unmounts while the job waits in the queue, the job is cancelled. Immediately before `window.print()` the job also checks that it was not cancelled and that the kitchen print root is mounted with exactly the expected number of slips. Otherwise it skips printing and skips the print log, and reports failure (the retry stays available). The next automatic print is therefore still the original, not `REPRINT #1`. The customer receipt likewise re-checks cancellation after its 100 ms pre-print wait, so it never prints late over the kitchen slips.
- On a merged slip with quantity above 1, add-on counts read per unit: `2 x Milk Tea` / `+ Boba x2 each`. Weighed lines are unchanged.
- The first four were fixed after an independent review on 2026-12-05.

## Honest limits
- **Every tenant's order-screen slip looks slightly different now.** This applies to the "Print Kitchen Tickets" button, even in `CONSOLIDATED` mode:
  - options print as "Group: value" (was "+ value");
  - there is no "Status:" line and no "NextGen AI Platform" footer;
  - it follows the paper width;
  - it can say REPRINT #n.
  The content is otherwise the same.
- `window.print()` gives no success signal. "Printed" means the print dialog opened without an error, not that paper came out.
- The print log is per device. Two tills printing the same order do not know about each other. A server-side print-job log would fix this (TODO).
- **Cutting between slips** depends on the printer driver's "cut per page" setting and on the printer having a cutter. This app cannot see or control either.
- **Silent printing** needs a desktop browser in kiosk-printing mode (e.g. Chrome `--kiosk-printing` on Windows with the printer installed as the default). Otherwise the print dialog appears for each job.
- **iPad/iPhone can't print to a USB-only printer from a web app.** iOS prints only through AirPrint. Android needs a print-service app for USB ESC/POS printers. *Not verified on any physical printer.*
- Offline sales (separate `souk-ready/offline` branch) print their local slip only. Kitchen slips for offline sales are not wired yet.
- WhatsApp orders arriving on Live Orders are not auto-printed. They print from the order screen.

## Tests
`src/test/kitchen-tickets.test.ts` (splitter, including a real order captured from the production backend code), `kitchen-print-log.test.ts`, `kitchen-tickets-print.test.tsx` (hook, reprint labels, retry, queue), `pos-kitchen-autoprint.test.tsx` (checkout → receipt then slips; mode off = unchanged).

## On the integrated multi-location till (feat/aicha-pos-integrated, 2026-12-16)

Ported from release/souk-2026: d2a87f4/2964ea5/ad1807d/c650d26 (cherry-picks of 02da562, 261952b, d2e97db, c259461). Not ported: the offline kitchen slip (67176be, 353861e; no offline queue on this line), 86175b8 (its 58 mm geometry already exists here in lib/print-layout.ts), print-station commits.
- Profile logic: ESC/POS profile -> `printKitchenTicketsViaBridge` (one bridge job and cut per ticket, job id `kitchen:<orderId>`, retry reuses the id so only failed slips resend; the browser dialog is never a fallback). Any other profile -> browser flow in normal flow (`KITCHEN_FLOW_RULES` = the receipt's flow rules on the kitchen root), 48/72 mm centred box, long text wraps.
- Ticket carries the location name (order.location_name, else the till's active location; key omitted for single-location tenants), custom item lines marked "(custom item)" with description and "PREP: <instructions>".
- Needs backend (not on the integrated backend): `kitchen_ticket_mode` in pos settings (0096) and on menu items/categories (0097). Without them the till prints one combined ticket (legacy behaviour) and automatic printing stays off.
