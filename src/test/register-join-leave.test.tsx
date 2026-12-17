import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup, waitFor, act } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { TouchKeyboardProvider } from "@/lib/touch-keyboard";

const getMock = vi.fn();
const postMock = vi.fn();
let role = "STAFF";

vi.mock("@/lib/api", () => ({
  apiClient: { get: (...a: unknown[]) => getMock(...a), post: (...a: unknown[]) => postMock(...a) },
}));
vi.mock("@/lib/auth", () => ({
  useAuth: () => ({ isAuthenticated: true, user: { id: "me", role, business_id: "biz-1", business_name: "B", staff_name: "Me", email: null } }),
}));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock("@/lib/location", () => ({
  useLocations: () => ({
    hasLocations: true,
    activeLocationId: "loc-a",
    activeLocation: { id: "loc-a", name: "Sandton" },
    isAll: false,
    registerName: "Bar",
    setRegisterName: vi.fn(),
    openChooser: vi.fn(),
  }),
}));

import RegisterPrompt from "@/components/RegisterPrompt";
import LocationBanner from "@/components/LocationBanner";
import { emitRegisterRequired, loadOpenedByMe } from "@/lib/location-store";

const TILL = { id: "till-1", status: "OPEN", opening_float_cents: 50000, opened_at: new Date().toISOString(), location_name: "Sandton", register_name: "Bar", opened_by_user_id: "sam", opened_by_name: "Sam" };
const op = (over: Record<string, unknown> = {}) => ({ id: "o1", till_session_id: "till-1", location_id: "loc-a", user_id: "me", user_name: "Me", joined_at: new Date().toISOString(), left_at: null, ...over });

let till: unknown = null;
let operators: unknown[] = [];

function setup(ui: React.ReactNode) {
  getMock.mockImplementation(async (path: string) => (path.includes("/operators") ? operators : path.includes("/till/current") ? till : []));
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <TouchKeyboardProvider>{ui}</TouchKeyboardProvider>
      </MemoryRouter>
    </QueryClientProvider>
  );
}

beforeEach(() => {
  getMock.mockReset();
  postMock.mockReset();
  role = "STAFF";
  till = null;
  operators = [];
  localStorage.clear();
});
afterEach(() => cleanup());

describe("register join / leave", () => {
  it("offers Open register when staff have no register and none is open", async () => {
    setup(<><LocationBanner /><RegisterPrompt /></>);
    expect(await screen.findByTestId("register-prompt")).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Open register" }).length).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: /Join register/ })).toBeNull();
  });

  it("offers Join register X (opened by Y) when another operator's register is open, and joins it", async () => {
    till = TILL;
    postMock.mockResolvedValue(op());
    setup(<><LocationBanner /><RegisterPrompt /></>);
    const joins = await screen.findAllByRole("button", { name: "Join register Bar (opened by Sam)" });
    fireEvent.click(joins[0]);
    await waitFor(() => expect(postMock).toHaveBeenCalledWith("/v1/business/pos/till/till-1/join", {}));
  });

  it("shows the register and operators in the banner and Leave register calls /leave", async () => {
    till = TILL;
    operators = [op(), op({ id: "o2", user_id: "kim", user_name: "Kim" }), op({ id: "o3", user_id: "old", user_name: "Gone", left_at: "2026-12-17T08:00:00Z" })];
    postMock.mockResolvedValue(op({ left_at: "x" }));
    setup(<LocationBanner />);
    const ops = await screen.findByTestId("register-operators");
    await waitFor(() => expect(ops.textContent).toContain("Me, Kim"));
    expect(ops.textContent).toContain("opened by Sam");
    expect(ops.textContent).toContain("Me, Kim");
    expect(ops.textContent).not.toContain("Gone");
    fireEvent.click(screen.getByRole("button", { name: "Leave register" }));
    await waitFor(() => expect(postMock).toHaveBeenCalledWith("/v1/business/pos/till/till-1/leave", {}));
  });

  it("does not ask the opener to join their own register, and the opener cannot Leave", async () => {
    till = { ...TILL, opened_by_user_id: "me", opened_by_name: "Me" };
    setup(<><LocationBanner /><RegisterPrompt /></>);
    await screen.findByTestId("register-operators");
    expect(screen.queryByRole("button", { name: /Join register/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "Leave register" })).toBeNull();
    expect(screen.queryByTestId("register-prompt")).toBeNull();
  });

  it("remembers a register this device opened when the backend does not say who opened it", async () => {
    till = { ...TILL, opened_by_user_id: undefined, opened_by_name: undefined };
    localStorage.setItem("ng.pos.opened.biz-1", JSON.stringify(["till-1"]));
    expect(loadOpenedByMe("biz-1")).toEqual(["till-1"]);
    setup(<RegisterPrompt />);
    await waitFor(() => expect(getMock).toHaveBeenCalled());
    expect(screen.queryByTestId("register-prompt")).toBeNull();
  });

  it("owner/manager are never prompted", async () => {
    role = "MANAGER";
    till = TILL;
    setup(<RegisterPrompt />);
    await waitFor(() => expect(getMock).toHaveBeenCalled());
    expect(screen.queryByTestId("register-prompt")).toBeNull();
  });

  it("a 409 REGISTER_REQUIRED event prompts open/join even for a user who looks authorised", async () => {
    till = TILL;
    setup(<RegisterPrompt />);
    expect(await screen.findByTestId("register-prompt")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Not now" }));
    await waitFor(() => expect(screen.queryByTestId("register-prompt")).toBeNull());
    act(() => emitRegisterRequired());
    expect(await screen.findByTestId("register-prompt")).toBeInTheDocument();
  });

  it("shows a clear message when joining fails because the register closed", async () => {
    till = TILL;
    postMock.mockRejectedValue({ status: 409, code: "TILL_NOT_OPEN", message: "x" });
    setup(<RegisterPrompt />);
    fireEvent.click(await screen.findByRole("button", { name: /Join register Bar/ }));
    expect(await screen.findByRole("alert")).toHaveTextContent("That register has been closed.");
  });
});
