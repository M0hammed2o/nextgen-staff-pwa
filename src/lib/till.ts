import { useQuery } from "@tanstack/react-query";
import { apiClient } from "@/lib/api";
import { useLocations } from "@/lib/location";
import type { TillSession } from "@/types";

/**
 * Current-till lookup shared by the till page and the cash-up dialog. For a
 * multi-location business the till is per (location, register); for a
 * single-location tenant the URL is exactly what it always was.
 */
export function tillCurrentPath(locationId: string | null, registerName: string): string {
  const base = "/v1/business/pos/till/current";
  if (!locationId) return base;
  return `${base}?location_id=${encodeURIComponent(locationId)}&register_name=${encodeURIComponent(registerName)}`;
}

export function useCurrentTill(enabled = true) {
  const { activeLocationId, registerName } = useLocations();
  return useQuery({
    queryKey: ["till-current", activeLocationId, activeLocationId ? registerName : null],
    queryFn: () => apiClient.get<TillSession | null>(tillCurrentPath(activeLocationId, registerName)),
    enabled,
  });
}
