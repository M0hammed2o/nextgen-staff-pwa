import { useEffect, useMemo, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { apiClient } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useLocations } from "@/lib/location";
import { toast } from "@/hooks/use-toast";
import { useKitchenTicketPrinter } from "@/components/KitchenTickets";
import { buildKitchenTicketRules, isKitchenTicketMode } from "@/lib/kitchenTickets";
import { getKitchenPrintRecord } from "@/lib/kitchenPrintLog";
import { isPendingPayment } from "@/lib/online-payment";
import { isLabelPrintingActive, resolveActiveProfile } from "@/lib/pos-printing/runtime";
import {
  ONLINE_AUTOPRINT_EVENT,
  loadAutoPrintedIds,
  loadOnlineAutoPrintEnabled,
  markAutoPrinted,
  onlineOrderSkipReason,
  type OnlineAutoPrintScope,
} from "@/lib/pos-printing/online-auto-print";
import type { MenuCategoryEntry, MenuItemEntry, Order, PaginatedResponse, POSSettings } from "@/types";

/** Same feed and cadence as the Live Orders board (pages/LiveOrders.tsx). */
export const ONLINE_AUTOPRINT_POLL_MS = 15000;
/** After a failed attempt, wait this long before the watcher tries the order again. */
export const ONLINE_AUTOPRINT_RETRY_MS = 60000;
export const ONLINE_AUTOPRINT_MAX_ATTEMPTS = 3;

/**
 * Mounted once app-wide (App.tsx, hidden on /customer-display). Renders nothing
 * unless this till has "Automatically print new online orders" switched on for
 * its business + location AND its receipt profile is ESC/POS via the print
 * bridge. Browser-print mode never prints by itself.
 *
 * Detection: the existing ["live-orders"] query (GET /v1/business/orders?live=true,
 * polled every 15 s, plus the SSE invalidation while the Live Orders board is
 * open). The first fetch after activation is only a BASELINE: orders already
 * there are never printed. Each later new WEB order for this till's location is
 * printed once through printKitchenTickets(order, "auto") (job id
 * kitchen:<orderId>, kitchen tickets + drink labels per the existing rules).
 */
export default function OnlineOrderAutoPrinter() {
  const { pathname } = useLocation(); // re-render on navigation so a profile change on /printer-test is noticed
  const { user } = useAuth();
  const { activeLocationId, activeLocation, locations, hasLocations, isLoadingLocations } = useLocations();
  const businessId = user?.business_id ?? null;

  const [, setVersion] = useState(0);
  useEffect(() => {
    const bump = () => setVersion((v) => v + 1);
    window.addEventListener(ONLINE_AUTOPRINT_EVENT, bump);
    window.addEventListener("storage", bump);
    return () => {
      window.removeEventListener(ONLINE_AUTOPRINT_EVENT, bump);
      window.removeEventListener("storage", bump);
    };
  }, []);

  const scope: OnlineAutoPrintScope | null = useMemo(
    () => (businessId ? { businessId, locationId: activeLocationId } : null),
    [businessId, activeLocationId],
  );
  const enabled = !!scope && loadOnlineAutoPrintEnabled(scope);
  // A multi-location till must have chosen its location; "All"/unchosen never prints.
  const locationReady = !isLoadingLocations && (!hasLocations || !!activeLocationId);

  const { data: posSettings } = useQuery<POSSettings>({
    queryKey: ["pos-settings"],
    queryFn: () => apiClient.get<POSSettings>("/v1/business/pos/settings"),
    enabled: enabled && locationReady,
  });
  const bridgeMode =
    enabled && locationReady && resolveActiveProfile(posSettings?.receipt_paper_width_mm ?? null, activeLocationId).protocol === "escpos";
  const active = !!scope && enabled && locationReady && bridgeMode && !!posSettings;

  const rulesWanted = active && (isKitchenTicketMode(posSettings?.kitchen_ticket_mode) || isLabelPrintingActive(posSettings?.receipt_paper_width_mm ?? null, activeLocationId));
  const menuItems = useQuery<MenuItemEntry[]>({
    queryKey: ["kitchen-rules-items"],
    queryFn: () => apiClient.get<MenuItemEntry[]>("/v1/business/menu/items?include_inactive=true"),
    enabled: rulesWanted,
    staleTime: 60 * 1000,
  });
  const menuCategories = useQuery<MenuCategoryEntry[]>({
    queryKey: ["kitchen-rules-categories"],
    queryFn: () => apiClient.get<MenuCategoryEntry[]>("/v1/business/menu/categories"),
    enabled: rulesWanted,
    staleTime: 60 * 1000,
  });
  const rules = useMemo(() => buildKitchenTicketRules(menuItems.data, menuCategories.data), [menuItems.data, menuCategories.data]);
  const rulesLoading = rulesWanted && (menuItems.isPending || menuCategories.isPending);
  const rulesFailed = rulesWanted && (menuItems.isError || menuCategories.isError);

  const { printKitchenTickets, retryKitchenPrint, kitchenPrintFailed, kitchenPrintElement } = useKitchenTicketPrinter({
    businessId,
    businessName: user?.business_name ?? undefined,
    paperWidthMm: posSettings?.receipt_paper_width_mm,
    mode: posSettings?.kitchen_ticket_mode,
    rules: rulesFailed ? null : rules,
    locationName: activeLocation?.name ?? null,
  });

  const { data: feed, dataUpdatedAt, refetch } = useQuery<PaginatedResponse<Order>>({
    queryKey: ["live-orders"],
    queryFn: () => apiClient.get<PaginatedResponse<Order>>("/v1/business/orders?live=true"),
    refetchInterval: ONLINE_AUTOPRINT_POLL_MS,
    // A till window that is minimised or behind another must keep watching.
    refetchIntervalInBackground: true,
    enabled: active,
  });

  const scopeKey = scope ? `${scope.businessId}:${scope.locationId ?? "-"}` : "";
  const baselineRef = useRef<Set<string> | null>(null);
  const activeSinceRef = useRef(0);
  const inFlightRef = useRef(new Set<string>());
  const attemptsRef = useRef(new Map<string, { n: number; at: number }>());
  const warnedRef = useRef(new Set<string>());

  // Every (re)activation starts a fresh baseline: nothing that already exists is back-printed.
  useEffect(() => {
    if (!active) {
      baselineRef.current = null;
      return;
    }
    baselineRef.current = null;
    activeSinceRef.current = Date.now();
    void refetch();
  }, [active, scopeKey, refetch]);

  useEffect(() => {
    if (!active || !scope || !feed) return;
    // Cached data from before activation says nothing about what is "new" now.
    if (dataUpdatedAt < activeSinceRef.current) return;
    const orders = (feed.data ?? []).filter((o) => !isPendingPayment(o));
    if (!baselineRef.current) {
      baselineRef.current = new Set(orders.map((o) => o.id));
      return;
    }
    if (rulesLoading) return;
    const baseline = baselineRef.current;
    const printed = loadAutoPrintedIds(scope);
    const now = Date.now();
    for (const order of orders) {
      if (baseline.has(order.id) || printed.has(order.id) || inFlightRef.current.has(order.id)) continue;
      const reason = onlineOrderSkipReason(order, scope.locationId, locations.length);
      if (reason) {
        if (reason === "no-location" && !warnedRef.current.has(order.id)) {
          warnedRef.current.add(order.id);
          console.warn(`[online-auto-print] order ${order.order_number} has no location and this business has several: not auto-printed`);
        }
        continue;
      }
      // Already printed on this device (by hand, or by an earlier session): never again.
      if (getKitchenPrintRecord(scope.businessId, order.id)) {
        markAutoPrinted(scope, order.id);
        continue;
      }
      const prev = attemptsRef.current.get(order.id);
      if (prev && (prev.n >= ONLINE_AUTOPRINT_MAX_ATTEMPTS || now - prev.at < ONLINE_AUTOPRINT_RETRY_MS)) continue;
      attemptsRef.current.set(order.id, { n: (prev?.n ?? 0) + 1, at: now });
      inFlightRef.current.add(order.id);
      const printScope = scope;
      void printKitchenTickets(order, "auto").then((ok) => {
        inFlightRef.current.delete(order.id);
        if (ok) {
          markAutoPrinted(printScope, order.id);
        } else if (!getKitchenPrintRecord(printScope.businessId, order.id)) {
          // Not marked as printed: staff can retry from the banner or print it from the order.
          toast({
            variant: "destructive",
            title: `Online order ${order.order_number} did not print`,
            description: "Check the printer and the print bridge. You can retry from the banner or from the order.",
          });
        }
      });
    }
  }, [active, scope, feed, dataUpdatedAt, locations.length, rulesLoading, printKitchenTickets]);

  void pathname;
  if (!active) return null;
  return (
    <>
      {kitchenPrintElement}
      {kitchenPrintFailed && (
        <div
          role="alert"
          data-testid="online-autoprint-failed"
          className="fixed bottom-20 left-3 right-3 z-50 rounded-lg border border-destructive/40 bg-background p-3 text-center shadow-lg"
        >
          <p className="text-sm font-semibold text-destructive">Online order tickets did not print</p>
          <p className="mt-1 text-xs text-muted-foreground">Check the printer and the print bridge, then try again.</p>
          <button
            type="button"
            onClick={retryKitchenPrint}
            className="mt-2 min-h-[44px] rounded-lg border border-destructive/40 px-4 text-sm font-medium text-destructive"
          >
            Print kitchen tickets
          </button>
        </div>
      )}
    </>
  );
}
