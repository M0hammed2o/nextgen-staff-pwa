import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { useLocations } from "@/lib/location";
import { onRegisterRequired } from "@/lib/location-store";
import { tillErrorMessage, useOpenRegisters, useRegister } from "@/lib/till";
import type { OpenRegister } from "@/types";
import CashupDialog from "@/components/pos/CashupDialog";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

/** "Join register Bar (opened by Sam)" -- the opener is named only when the backend says who it was. */
export function joinLabel(registerName: string, openedBy: string | null): string {
  return `Join register ${registerName}${openedBy ? ` (opened by ${openedBy})` : ""}`;
}

/**
 * Asks a STAFF user at a multi-location business to open or join a register.
 * Shown automatically after a location is chosen (until dismissed for that
 * location + register), and whenever any call returns 409 REGISTER_REQUIRED.
 */
export default function RegisterPrompt() {
  const { isAuthenticated } = useAuth();
  const { activeLocation, registerName, setRegisterName } = useLocations();
  const reg = useRegister();
  const openRegs = useOpenRegisters(reg.enabled);
  const [forced, setForced] = useState(false);
  const [dismissedFor, setDismissedFor] = useState<string | null>(null);
  const [openForm, setOpenForm] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [nameDraft, setNameDraft] = useState(registerName);

  useEffect(() => onRegisterRequired(() => setForced(true)), []);
  useEffect(() => setNameDraft(registerName), [registerName]);

  const key = `${activeLocation?.id ?? ""}:${registerName}`;
  const show = isAuthenticated && reg.enabled && !openForm && (forced || (reg.needsRegister && dismissedFor !== key));
  // A 409 raised while already authorised (race, or stale cache) is resolved by refreshing, not by asking.
  useEffect(() => {
    if (forced && reg.isMember && reg.enabled) setForced(false);
  }, [forced, reg.isMember, reg.enabled]);

  function dismiss() {
    setForced(false);
    setDismissedFor(key);
    setError(null);
  }

  function join() {
    setError(null);
    reg.joinMutation.mutate(undefined, {
      onSuccess: () => setForced(false),
      onError: (e) => setError(tillErrorMessage(e, "Could not join the register")),
    });
  }

  function joinListed(r: OpenRegister) {
    setError(null);
    reg.joinMutation.mutate(r.id, {
      onSuccess: () => {
        setRegisterName(r.register_name);
        setForced(false);
      },
      onError: (e) => setError(tillErrorMessage(e, "Could not join the register")),
    });
  }

  function lookup() {
    setRegisterName(nameDraft);
    setError(null);
  }

  return (
    <>
      <Dialog open={show} onOpenChange={(o) => !o && dismiss()}>
        <DialogContent data-testid="register-prompt">
          <DialogHeader>
            <DialogTitle>Open or join a register</DialogTitle>
            <DialogDescription>
              {activeLocation ? `${activeLocation.name}: ` : ""}
              you need an open register here before you can sell or record cash.
            </DialogDescription>
          </DialogHeader>

          {(openRegs.data?.length ?? 0) > 0 && (
            <div className="space-y-1.5" data-testid="open-registers">
              <Label>Open registers here</Label>
              {openRegs.data!.map((r) => (
                <Button
                  key={r.id}
                  variant="secondary"
                  className="w-full justify-start"
                  onClick={() => joinListed(r)}
                  disabled={reg.joinMutation.isPending}
                >
                  {joinLabel(r.register_name, r.opened_by_name)}
                </Button>
              ))}
            </div>
          )}

          <div className="space-y-1.5">
            <Label htmlFor="prompt-register">Register name</Label>
            <div className="flex gap-2">
              <Input id="prompt-register" value={nameDraft} maxLength={40} onChange={(e) => setNameDraft(e.target.value)} />
              <Button variant="outline" onClick={lookup} disabled={!nameDraft.trim() || nameDraft.trim() === registerName}>
                Check
              </Button>
            </div>
          </div>

          {reg.tillLoading ? (
            <div className="flex justify-center py-3">
              <Loader2 className="h-5 w-5 animate-spin text-primary" />
            </div>
          ) : reg.till ? (
            <Button size="lg" className="w-full gap-1.5" onClick={join} disabled={reg.joinMutation.isPending}>
              {reg.joinMutation.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
              {joinLabel(reg.till.register_name ?? registerName, reg.openedByName)}
            </Button>
          ) : (
            <p className="text-sm text-muted-foreground">No register named {registerName} is open here yet.</p>
          )}
          {!reg.till && !reg.tillLoading && (
            <Button size="lg" className="w-full" onClick={() => setOpenForm(true)}>
              Open register
            </Button>
          )}
          {reg.till && (
            <Button variant="outline" className="w-full" onClick={() => setOpenForm(true)}>
              Open a different register
            </Button>
          )}

          {error && <p className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive" role="alert">{error}</p>}
          <Button variant="ghost" onClick={dismiss}>Not now</Button>
        </DialogContent>
      </Dialog>
      {/* Opens the register at the active location + the name typed above. */}
      <CashupDialog
        open={openForm}
        onClose={() => {
          setOpenForm(false);
          setForced(false);
          reg.refresh();
        }}
      />
    </>
  );
}
