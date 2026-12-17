import { useRef, useEffect, useCallback, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { apiClient, createSSEConnection } from "@/lib/api";
import type { Order, PaginatedResponse } from "@/types";
import OrderCard from "@/components/OrderCard";
import { isPendingPayment } from "@/lib/online-payment";
import EmptyState from "@/components/EmptyState";
import { ShoppingBag } from "lucide-react";
import { useLocations, filterOrdersByLocation } from "@/lib/location";
import { subscribeToPush } from "@/lib/push-notifications";

function playNewOrderAlert(): void {
  try {
    const AudioCtxClass = (
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    );
    if (!AudioCtxClass) return;
    const ctx = new AudioCtxClass();

    const playBeeps = () => {
      const beeps = [0, 0.22, 0.44];
      for (const startOffset of beeps) {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.connect(gain);
        gain.connect(ctx.destination);

        osc.type = "square";
        osc.frequency.setValueAtTime(1050, ctx.currentTime + startOffset);

        gain.gain.setValueAtTime(0, ctx.currentTime + startOffset);
        gain.gain.linearRampToValueAtTime(0.9, ctx.currentTime + startOffset + 0.01);
        gain.gain.setValueAtTime(0.9, ctx.currentTime + startOffset + 0.16);
        gain.gain.linearRampToValueAtTime(0, ctx.currentTime + startOffset + 0.18);

        osc.start(ctx.currentTime + startOffset);
        osc.stop(ctx.currentTime + startOffset + 0.2);
      }
      setTimeout(() => ctx.close(), 1500);
    };

    // Browsers suspend AudioContext until a user gesture has occurred.
    // Resume it first, then play — this is a no-op if already running.
    if (ctx.state === "suspended") {
      ctx.resume().then(playBeeps).catch(() => {});
    } else {
      playBeeps();
    }
  } catch {
    // Audio blocked by browser policy — push notification is the fallback.
  }
}

export default function LiveOrders() {
  const queryClient = useQueryClient();
  const prevCountRef = useRef<number | null>(null);

  const { data: ordersRes, isLoading, error, refetch } = useQuery<PaginatedResponse<Order>>({
    queryKey: ["live-orders"],
    queryFn: () => apiClient.get<PaginatedResponse<Order>>("/v1/business/orders?live=true"),
    refetchInterval: 15000,
  });

  const { hasLocations, activeLocationId, canViewAll, activeLocation } = useLocations();
  const [showAllLocations, setShowAllLocations] = useState(false);
  // The backend never lists unpaid online orders as live; drop any defensively
  // so one can never reach the kitchen board.
  const orders = filterOrdersByLocation(
    (ordersRes?.data ?? []).filter((o) => !isPendingPayment(o)),
    activeLocationId,
    showAllLocations
  );

  // Request push notification permission and register subscription on first load.
  useEffect(() => {
    subscribeToPush();
  }, []);

  // SSE with automatic token-refresh reconnect; polling fallback on exhausted retries.
  useEffect(() => {
    const conn = createSSEConnection(
      "/v1/business/orders/live/stream",
      () => {
        queryClient.invalidateQueries({ queryKey: ["live-orders"] });
      },
      () => {
        // All retries exhausted — polling (refetchInterval: 15s) takes over.
      }
    );
    return () => conn.close();
  }, [queryClient]);

  // Loud 3-beep alert when active order count increases.
  // prevCountRef starts as null so the very first data-load never triggers a
  // sound, but going from 0 → 1 (empty board → first order) does.
  useEffect(() => {
    if (prevCountRef.current !== null && orders.length > prevCountRef.current) {
      playNewOrderAlert();
    }
    prevCountRef.current = orders.length;
  }, [orders.length]);

  const handleRefresh = useCallback(() => {
    refetch();
  }, [refetch]);

  if (isLoading) {
    return (
      <div className="flex min-h-[60vh] items-center justify-center">
        <div className="h-8 w-8 animate-spin rounded-full border-2 border-primary border-t-transparent" />
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex min-h-[60vh] flex-col items-center justify-center gap-4 px-6">
        <p className="text-sm text-destructive">Failed to load orders</p>
        <button
          onClick={handleRefresh}
          className="rounded-lg bg-primary px-6 py-3 text-sm font-medium text-primary-foreground"
        >
          Retry
        </button>
      </div>
    );
  }

  return (
    <div className="min-h-app bg-background pb-nav">
      <header className="sticky top-0 z-40 border-b border-border bg-card/95 backdrop-blur-sm safe-top">
        <div className="mx-auto flex max-w-lg items-center justify-between px-4 py-4">
          <div>
            <h1 className="text-xl font-bold text-foreground">Live Orders</h1>
            <p className="text-xs text-muted-foreground">
              {orders.length} active order{orders.length !== 1 ? "s" : ""}
            </p>
          </div>
          <button
            onClick={handleRefresh}
            className="flex h-10 w-10 items-center justify-center rounded-full bg-secondary text-foreground transition-colors active:bg-muted"
          >
            <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
              <path d="M3 3v5h5" />
              <path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16" />
              <path d="M16 16h5v5" />
            </svg>
          </button>
        </div>
      </header>

      <div className="mx-auto max-w-lg px-4 py-4">
        {hasLocations && canViewAll && activeLocationId && (
          <label className="mb-3 flex items-center gap-2 text-sm text-foreground">
            <input type="checkbox" checked={showAllLocations} onChange={(e) => setShowAllLocations(e.target.checked)} />
            All locations{!showAllLocations && activeLocation ? ` (showing ${activeLocation.name})` : ""}
          </label>
        )}
        {orders.length === 0 ? (
          <EmptyState
            icon={ShoppingBag}
            title="No active orders"
            description="New orders will appear here automatically"
            className="min-h-[40vh]"
          />
        ) : (
          <div className="space-y-3">
            {orders.map((order) => (
              <OrderCard key={order.id} order={order} />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
