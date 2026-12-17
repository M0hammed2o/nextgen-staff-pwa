import { useNavigate } from "react-router-dom";
import type { Order } from "@/types";
import { onlinePaymentBadge, ONLINE_BADGE_CLASS } from "@/lib/online-payment";
import { cn, formatCurrency, formatTime, timeAgo, getStatusColor } from "@/lib/utils";

interface OrderCardProps {
  order: Order;
}

export default function OrderCard({ order }: OrderCardProps) {
  const navigate = useNavigate();

  const itemPreview =
    order.items
      ?.slice(0, 3)
      .map((i) => `${i.quantity}x ${i.name_snapshot}`)
      .join(", ") || "No items";

  const hasMore = (order.items?.length ?? 0) > 3;

  return (
    <button
      onClick={() => navigate(`/orders/${order.id}`)}
      className="w-full rounded-xl border border-border bg-card p-4 text-left transition-colors hover:bg-secondary active:scale-[0.98]"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="text-lg font-bold text-foreground">
              #{order.order_number ?? "—"}
            </span>
            <span
              className={cn(
                "inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold",
                getStatusColor(order.status)
              )}
            >
              {order.status}
            </span>
          </div>
          <p className="mt-1 text-sm font-medium text-foreground">
            {order.customer_name || "Guest"}
          </p>
        </div>
        <div className="text-right">
          <p className="text-lg font-bold text-foreground">
            {formatCurrency(order.total_cents)}
          </p>
          <p className="text-xs text-muted-foreground">
            {formatTime(order.created_at)}
            {timeAgo(order.created_at) ? ` · ${timeAgo(order.created_at)}` : ""}
          </p>
        </div>
      </div>

      <div className="mt-3 flex items-center justify-between">
        <p className="truncate text-sm text-muted-foreground">
          {itemPreview}
          {hasMore && ` +${(order.items?.length ?? 0) - 3} more`}
        </p>
        <div className="ml-2 flex shrink-0 items-center gap-1.5">
          {order.source === "WEB" && (
            // Online storefront order: the customer pays at collection, so
            // staff need to see both where it came from and that it is unpaid.
            <span
              data-testid="web-order-badge"
              className="rounded-md bg-sky-100 px-2 py-0.5 text-xs font-bold text-sky-800"
            >
              ONLINE
            </span>
          )}
          {order.order_mode && (
            <span className="rounded-md bg-secondary px-2 py-0.5 text-xs font-medium text-secondary-foreground">
              {order.order_mode}
            </span>
          )}
        </div>
      </div>

      {order.location_name && (
        <p data-testid="order-location" className="mt-2 text-xs font-bold text-foreground">
          Collect at: {order.location_name}
        </p>
      )}

      {(() => {
        const badge = onlinePaymentBadge(order);
        if (!badge) return null;
        return (
          <p
            data-testid={order.online_payment ? "online-payment-badge" : "web-order-payment"}
            className={cn("mt-2 inline-flex rounded-md px-2 py-0.5 text-xs font-semibold", ONLINE_BADGE_CLASS[badge.tone])}
          >
            {badge.label}
          </p>
        );
      })()}

      {order.special_instructions && (
        <div className="mt-2 rounded-md bg-warning/10 px-3 py-1.5">
          <p className="truncate text-xs text-warning">
            Note: {order.special_instructions}
          </p>
        </div>
      )}
    </button>
  );
}
