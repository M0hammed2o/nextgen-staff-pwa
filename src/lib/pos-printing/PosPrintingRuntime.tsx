import { useEffect } from "react";
import { useAuth } from "@/lib/auth";
import { useLocations } from "@/lib/location";
import { setPosPrintingContext, startPosPrinting } from "./runtime";

/** Mounted once under AuthProvider + LocationProvider; renders nothing. */
export default function PosPrintingRuntime() {
  const { user } = useAuth();
  const { locations, activeLocationId, registerName } = useLocations();
  // Assigned during render (idempotent), like the location headers, so a cash
  // event emitted in the same commit sees the current location.
  setPosPrintingContext({
    businessId: user?.business_id ?? null,
    locationId: activeLocationId,
    registerName: activeLocationId ? registerName : null,
    locations,
  });
  useEffect(() => startPosPrinting(), []);
  return null;
}
