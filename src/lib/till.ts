import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiClient } from "@/lib/api";
import type { ApiFetchError } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useLocations } from "@/lib/location";
import { loadOpenedByMe } from "@/lib/location-store";
import { formatCurrency } from "@/lib/utils";
import type { OpenRegister, TillOperator, TillSession } from "@/types";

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

export function openRegistersPath(locationId: string): string {
  return `/v1/business/pos/till/open-registers?location_id=${encodeURIComponent(locationId)}`;
}

/** OPEN registers at the active location, so staff pick one to join instead of typing its name. */
export function useOpenRegisters(enabled = true) {
  const { activeLocationId } = useLocations();
  return useQuery({
    queryKey: ["till-open-registers", activeLocationId],
    queryFn: () => apiClient.get<OpenRegister[]>(openRegistersPath(activeLocationId as string)),
    enabled: enabled && !!activeLocationId,
    retry: 0,
  });
}

/** Clear message for the till/cash errors a cashier can hit (403 / 409 / 422). */
export function tillErrorMessage(err: unknown, fallback: string): string {
  const e = err as ApiFetchError | undefined;
  if (e?.code === "CASH_OUT_LIMIT_EXCEEDED") {
    const limit = e.details?.limit_cents;
    return typeof limit === "number"
      ? `Cash out is limited to ${formatCurrency(limit)} per movement. Ask a manager for larger amounts.`
      : "That cash out is over the limit. Ask a manager.";
  }
  if (e?.code === "TILL_NOT_OPEN") return "That register has been closed.";
  if (e?.code === "REGISTER_NOT_LOCATED") return "Only registers at a location can be shared.";
  return e?.message || fallback;
}

/**
 * Register membership for the signed-in user at the active location.
 *
 * A STAFF user is authorised (server-side) for registers they opened plus
 * registers they joined and not left. The opener has no operator row, so
 * "opened by me" is known from the session (when the backend says so) or from
 * this device having opened it. OWNER/MANAGER are unrestricted and never
 * prompted.
 */
export function useRegister() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const { hasLocations, activeLocationId, registerName } = useLocations();
  const businessId = user?.business_id ?? null;
  const enabled = !!user && hasLocations && !!activeLocationId;
  const tillQuery = useCurrentTill(enabled);
  const till = tillQuery.data ?? null;

  const operatorsQuery = useQuery({
    queryKey: ["till-operators", till?.id],
    queryFn: () => apiClient.get<TillOperator[]>(`/v1/business/pos/till/${till?.id}/operators`),
    enabled: enabled && !!till?.id,
    retry: 0,
  });
  const operators = operatorsQuery.data ?? [];
  const active = operators.filter((o) => !o.left_at);
  const myOperatorRow = active.find((o) => o.user_id === user?.id) ?? null;

  const unrestricted = user?.role === "OWNER" || user?.role === "MANAGER";
  const openedByMe =
    !!till &&
    (till.opened_by_user_id === user?.id || (!!businessId && loadOpenedByMe(businessId).includes(till.id)));
  const isMember = unrestricted || openedByMe || !!myOperatorRow;
  // Decide only once both lookups settled -- never flash a prompt while loading.
  const settled = tillQuery.isFetched && (!till || operatorsQuery.isFetched || operatorsQuery.isError);

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ["till-current"] });
    queryClient.invalidateQueries({ queryKey: ["till-operators"] });
    queryClient.invalidateQueries({ queryKey: ["till-open-registers"] });
  };

  const joinMutation = useMutation({
    // Optional id: join a register picked from the open-registers list.
    mutationFn: (sessionId?: string) =>
      apiClient.post<TillOperator>(`/v1/business/pos/till/${sessionId ?? till?.id}/join`, {}),
    onSuccess: refresh,
  });
  const leaveMutation = useMutation({
    mutationFn: () => apiClient.post<TillOperator>(`/v1/business/pos/till/${till?.id}/leave`, {}),
    onSuccess: refresh,
  });

  return {
    enabled,
    registerName,
    till,
    tillLoading: tillQuery.isLoading,
    operators: active,
    openedByName: till?.opened_by_name ?? null,
    isMember,
    /** Can show "Leave register": only a joiner has an operator row to end. */
    canLeave: !!myOperatorRow && !unrestricted,
    /** STAFF at a located multi-location business without an authorised register. */
    needsRegister: enabled && settled && !isMember,
    joinMutation,
    leaveMutation,
    refresh,
  };
}
