import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { apiClient } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import type { BusinessLocation, Order } from "@/types";
import {
  ALL_LOCATIONS,
  DEFAULT_REGISTER_NAME,
  loadStoredLocation,
  loadStoredRegister,
  setActiveLocationHeader,
  setActiveRegisterHeader,
  storeLocation,
  storeRegister,
} from "@/lib/location-store";

/**
 * Multi-location POS context.
 *
 * A tenant with no locations (empty list, or the call failing) is a
 * single-location tenant: `hasLocations` is false, nothing is chosen, no
 * header is sent and every location UI stays hidden -- existing tenants are
 * unchanged.
 */
export interface LocationContextType {
  locations: BusinessLocation[];
  hasLocations: boolean;
  /** Chosen location id, or null for "All" (owner/manager) / not chosen yet. */
  activeLocationId: string | null;
  activeLocation: BusinessLocation | null;
  isAll: boolean;
  /** Authenticated multi-location user who has not picked yet (or asked to change). */
  needsChoice: boolean;
  /** True while the locations list is first being fetched (screens should wait, not guess). */
  isLoadingLocations: boolean;
  canViewAll: boolean;
  registerName: string;
  selectLocation: (id: string | typeof ALL_LOCATIONS) => void;
  setRegisterName: (name: string) => void;
  openChooser: () => void;
  closeChooser: () => void;
}

const INERT: LocationContextType = {
  locations: [],
  hasLocations: false,
  activeLocationId: null,
  activeLocation: null,
  isAll: false,
  needsChoice: false,
  isLoadingLocations: false,
  canViewAll: false,
  registerName: DEFAULT_REGISTER_NAME,
  selectLocation: () => {},
  setRegisterName: () => {},
  openChooser: () => {},
  closeChooser: () => {},
};

const LocationContext = createContext<LocationContextType | null>(null);

/**
 * Orders at no location (null) always show. With a location active, orders
 * for other locations are hidden unless `showAll` (manager toggle).
 */
export function filterOrdersByLocation<T extends Pick<Order, "location_id">>(
  orders: T[],
  activeLocationId: string | null,
  showAll: boolean
): T[] {
  if (showAll || !activeLocationId) return orders;
  return orders.filter((o) => !o.location_id || o.location_id === activeLocationId);
}

export function LocationProvider({ children }: { children: React.ReactNode }) {
  const { user, isAuthenticated } = useAuth();
  const queryClient = useQueryClient();
  const businessId = user?.business_id ?? null;
  const canViewAll = user?.role === "OWNER" || user?.role === "MANAGER";

  const { data, isLoading: isLoadingLocations } = useQuery({
    queryKey: ["locations", businessId],
    queryFn: () => apiClient.get<BusinessLocation[]>("/v1/business/locations", { timeoutMs: 8000 }),
    enabled: isAuthenticated && !!businessId,
    staleTime: 5 * 60 * 1000,
    retry: 0,
  });
  const locations = useMemo(() => (data ?? []).filter((l) => l.is_active), [data]);
  const hasLocations = locations.length > 0;

  const [stored, setStored] = useState<string | null>(() => (businessId ? loadStoredLocation(businessId) : null));
  const [registerName, setRegisterNameState] = useState(() => (businessId ? loadStoredRegister(businessId) : DEFAULT_REGISTER_NAME));
  const [choosing, setChoosing] = useState(false);

  // Load the per-device choice for this business once the user is known.
  useEffect(() => {
    if (!businessId) {
      setStored(null);
      return;
    }
    setStored(loadStoredLocation(businessId));
    setRegisterNameState(loadStoredRegister(businessId));
  }, [businessId]);

  const validStored =
    stored === ALL_LOCATIONS
      ? canViewAll
        ? ALL_LOCATIONS
        : null
      : stored && locations.some((l) => l.id === stored)
        ? stored
        : null;

  const activeLocationId = hasLocations && validStored && validStored !== ALL_LOCATIONS ? validStored : null;
  const activeLocation = locations.find((l) => l.id === activeLocationId) ?? null;
  const isAll = hasLocations && validStored === ALL_LOCATIONS;

  // Read synchronously by the api client on every request. Assigned during
  // render (idempotent) so a query that fires in the same commit already
  // carries the header.
  setActiveLocationHeader(activeLocationId);
  setActiveRegisterHeader(activeLocationId ? registerName : null);

  // Never leak a location id across logout / business switch.
  useEffect(() => {
    if (!isAuthenticated) {
      setActiveLocationHeader(null);
      setActiveRegisterHeader(null);
    }
  }, [isAuthenticated]);

  const refetchLocationScoped = useCallback(() => {
    queryClient.invalidateQueries({ predicate: (q) => q.queryKey[0] !== "locations" });
  }, [queryClient]);

  const selectLocation = useCallback(
    (id: string) => {
      if (!businessId) return;
      if (id === ALL_LOCATIONS && !canViewAll) return;
      storeLocation(businessId, id);
      setStored(id);
      setChoosing(false);
      setActiveLocationHeader(id === ALL_LOCATIONS ? null : id);
      refetchLocationScoped();
    },
    [businessId, canViewAll, refetchLocationScoped]
  );

  const setRegisterName = useCallback(
    (name: string) => {
      if (!businessId) return;
      storeRegister(businessId, name);
      setRegisterNameState(name.trim() || DEFAULT_REGISTER_NAME);
    },
    [businessId]
  );

  const value = useMemo<LocationContextType>(
    () => ({
      locations,
      hasLocations,
      activeLocationId,
      activeLocation,
      isAll,
      isLoadingLocations: isAuthenticated && !!businessId && isLoadingLocations,
      needsChoice: isAuthenticated && hasLocations && (!validStored || choosing),
      canViewAll,
      registerName,
      selectLocation,
      setRegisterName,
      openChooser: () => setChoosing(true),
      closeChooser: () => setChoosing(false),
    }),
    [locations, isLoadingLocations, hasLocations, activeLocationId, activeLocation, isAll, isAuthenticated, validStored, choosing, canViewAll, registerName, selectLocation, setRegisterName]
  );

  return <LocationContext.Provider value={value}>{children}</LocationContext.Provider>;
}

/** Inert (no locations) outside a provider, so isolated component tests need no wrapper. */
export function useLocations(): LocationContextType {
  return useContext(LocationContext) ?? INERT;
}
