import { useState } from "react";
import { MapPin } from "lucide-react";
import { useLocations } from "@/lib/location";
import { ALL_LOCATIONS } from "@/lib/location-store";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

/**
 * Full-screen location chooser shown after sign-in (and PIN) for a
 * multi-location business, and again when staff tap "Change" in the banner.
 * The choice is remembered per device. OWNER/MANAGER also get "All locations".
 */
export default function LocationChooser() {
  const { locations, canViewAll, activeLocationId, isAll, registerName, setRegisterName, selectLocation, closeChooser } = useLocations();
  const [register, setRegister] = useState(registerName);
  const hasCurrent = !!activeLocationId || isAll;

  function pick(id: string) {
    setRegisterName(register);
    selectLocation(id);
  }

  return (
    <div className="flex min-h-app flex-col items-center justify-center bg-background p-6" data-testid="location-chooser">
      <div className="w-full max-w-md space-y-4">
        <div className="text-center">
          <MapPin className="mx-auto h-8 w-8 text-primary" />
          <h1 className="mt-2 text-xl font-bold text-foreground">Choose your location</h1>
          <p className="text-sm text-muted-foreground">This device will remember your choice.</p>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="register-name">Register name</Label>
          <Input id="register-name" value={register} maxLength={40} onChange={(e) => setRegister(e.target.value)} placeholder="Main" />
        </div>

        <div className="space-y-2">
          {locations.map((l) => (
            <Button
              key={l.id}
              size="lg"
              variant={l.id === activeLocationId ? "default" : "outline"}
              className="h-auto w-full justify-start py-3 text-left"
              onClick={() => pick(l.id)}
            >
              <span className="block">
                <span className="block font-semibold">{l.name}</span>
                {l.address_label && <span className="block text-xs font-normal opacity-80">{l.address_label}</span>}
              </span>
            </Button>
          ))}
          {canViewAll && (
            <Button size="lg" variant={isAll ? "default" : "outline"} className="w-full" onClick={() => pick(ALL_LOCATIONS)}>
              All locations
            </Button>
          )}
        </div>

        {hasCurrent && (
          <Button variant="ghost" className="w-full" onClick={closeChooser}>
            Cancel
          </Button>
        )}
      </div>
    </div>
  );
}
