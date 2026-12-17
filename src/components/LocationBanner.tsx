import { useEffect, useState } from "react";
import { MapPin } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { useLocations } from "@/lib/location";
import { emitRegisterRequired } from "@/lib/location-store";
import { Button } from "@/components/ui/button";
import { tillErrorMessage, useRegister } from "@/lib/till";
import { joinLabel } from "@/components/RegisterPrompt";

/** Always-visible active-location banner at the top of the app shell. Hidden for single-location tenants. */
export default function LocationBanner() {
  const { isAuthenticated } = useAuth();
  const { hasLocations, activeLocation, isAll, registerName, openChooser } = useLocations();
  const visible = isAuthenticated && hasLocations;
  const reg = useRegister();
  const [error, setError] = useState<string | null>(null);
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
        {reg.enabled && reg.till && (
          <span className="hidden min-w-0 truncate text-xs text-muted-foreground sm:inline" data-testid="register-operators">
            · {reg.openedByName ? `opened by ${reg.openedByName}` : "register open"}
            {reg.operators.length > 0 && ` · with ${reg.operators.map((o) => o.user_name ?? "staff").join(", ")}`}
          </span>
        )}
        {reg.enabled && !reg.till && !reg.tillLoading && (
          <span className="shrink-0 text-xs text-warning">· no open register</span>
        )}
      </span>
      <span className="flex shrink-0 items-center gap-1.5">
        {error && <span className="max-w-[40vw] truncate text-xs text-destructive" role="alert">{error}</span>}
        {reg.needsRegister && reg.till && (
          <Button
            size="sm"
            className="h-7 max-w-[60vw] truncate"
            disabled={reg.joinMutation.isPending}
            onClick={() => {
              setError(null);
              reg.joinMutation.mutate(undefined, { onError: (e) => setError(tillErrorMessage(e, "Could not join")) });
            }}
          >
            {joinLabel(reg.till.register_name ?? registerName, reg.openedByName)}
          </Button>
        )}
        {reg.needsRegister && !reg.till && !reg.tillLoading && (
          <Button size="sm" className="h-7" onClick={() => emitRegisterRequired()}>
            Open register
          </Button>
        )}
        {reg.canLeave && (
          <Button
            size="sm"
            variant="outline"
            className="h-7"
            disabled={reg.leaveMutation.isPending}
            onClick={() => {
              setError(null);
              reg.leaveMutation.mutate(undefined, { onError: (e) => setError(tillErrorMessage(e, "Could not leave")) });
            }}
          >
            Leave register
          </Button>
        )}
        <Button size="sm" variant="outline" className="h-7" onClick={openChooser}>
          Change
        </Button>
      </span>
    </div>
  );
}
