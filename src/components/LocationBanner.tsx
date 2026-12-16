import { useEffect } from "react";
import { MapPin } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { useLocations } from "@/lib/location";
import { Button } from "@/components/ui/button";

/** Always-visible active-location banner at the top of the app shell. Hidden for single-location tenants. */
export default function LocationBanner() {
  const { isAuthenticated } = useAuth();
  const { hasLocations, activeLocation, isAll, registerName, openChooser } = useLocations();
  const visible = isAuthenticated && hasLocations;
  // Page headers are `sticky top-0`; this class (see index.css) nudges them
  // below the banner so neither hides the other.
  useEffect(() => {
    if (!visible) return;
    document.body.classList.add("has-location-banner");
    return () => document.body.classList.remove("has-location-banner");
  }, [visible]);
  if (!visible) return null;
  const label = activeLocation?.name ?? (isAll ? "All locations" : "No location chosen");
  return (
    <div className="sticky top-0 z-50 flex h-9 items-center justify-between gap-2 border-b border-border bg-card px-4 py-1.5 text-sm" data-testid="location-banner">
      <span className="flex min-w-0 items-center gap-1.5">
        <MapPin className="h-4 w-4 shrink-0 text-primary" />
        <span className="truncate font-semibold text-foreground">{label}</span>
        <span className="shrink-0 text-xs text-muted-foreground">· {registerName}</span>
      </span>
      <Button size="sm" variant="outline" className="h-7" onClick={openChooser}>
        Change
      </Button>
    </div>
  );
}
