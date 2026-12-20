import { useCallback, useEffect, useState } from "react";
import { useAuth } from "@/lib/auth";
import { useLocations } from "@/lib/location";
import { useBrand } from "@/lib/brand-provider";
import {
  effectiveOnlineUrl, loadCfdSettings, resolveAccent, saveCfdSettings, suggestOnlineUrl, type CfdSettings,
} from "./settings";

export function useCfdSettings() {
  const { user, savedBusiness } = useAuth();
  const { activeLocationId, activeLocation } = useLocations();
  const brand = useBrand();
  const businessId = user?.business_id ?? null;
  const [settings, setSettings] = useState<CfdSettings>(() => loadCfdSettings(businessId, activeLocationId));

  useEffect(() => {
    setSettings(loadCfdSettings(businessId, activeLocationId));
  }, [businessId, activeLocationId]);

  const update = useCallback(
    (patch: Partial<CfdSettings>) => {
      setSettings((prev) => {
        const next = { ...prev, ...patch };
        saveCfdSettings(businessId, activeLocationId, next);
        return next;
      });
    },
    [businessId, activeLocationId],
  );

  const suggestion = suggestOnlineUrl(savedBusiness?.business_code ?? null, activeLocation?.name ?? null);
  return {
    settings,
    update,
    suggestion,
    onlineUrl: effectiveOnlineUrl(settings, suggestion),
    locationId: activeLocationId,
    locationName: activeLocation?.name ?? null,
    accentColour: resolveAccent(settings, brand.primaryColour, savedBusiness?.business_code ?? null),
   
  };
}
