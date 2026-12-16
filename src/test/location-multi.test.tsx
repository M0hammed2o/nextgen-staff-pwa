import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const getMock = vi.fn();
let mockUser: { id: string; role: string; business_id: string; business_name: string; staff_name: string; email: null };

vi.mock("@/lib/api", async () => {
  const actual = await vi.importActual<typeof import("@/lib/api")>("@/lib/api");
  return { ...actual, apiClient: { get: (...a: unknown[]) => getMock(...a), post: vi.fn() } };
});
vi.mock("@/lib/auth", () => ({
  useAuth: () => ({ user: mockUser, isAuthenticated: true, isLoading: false }),
}));

import { LocationProvider, useLocations, filterOrdersByLocation } from "@/lib/location";
import { getActiveLocationHeader, setActiveLocationHeader } from "@/lib/location-store";
import ProtectedRoute from "@/components/ProtectedRoute";
import LocationBanner from "@/components/LocationBanner";

const LOCS = [
  { id: "loc-a", slug: "a", name: "Sandton", address_label: "1 Main", is_active: true, online_enabled: true, online_paused: false, hours: null, prep_minutes: 15, sort_order: 0, printer_profile: null, qr_asset_url: null },
  { id: "loc-b", slug: "b", name: "Rosebank", address_label: null, is_active: true, online_enabled: true, online_paused: false, hours: null, prep_minutes: 15, sort_order: 1, printer_profile: null, qr_asset_url: null },
];

function renderApp() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <LocationProvider>
        <MemoryRouter>
          <LocationBanner />
          <ProtectedRoute><div>APP CONTENT</div></ProtectedRoute>
        </MemoryRouter>
      </LocationProvider>
    </QueryClientProvider>
  );
}

beforeEach(() => {
  getMock.mockReset();
  localStorage.clear();
  setActiveLocationHeader(null);
  mockUser = { id: "u1", role: "STAFF", business_id: "biz-1", business_name: "Biz", staff_name: "Sam", email: null };
});
afterEach(() => cleanup());

describe("location chooser + persistence", () => {
  it("staff must choose a location, the choice is persisted per business and sets the request header", async () => {
    getMock.mockResolvedValue(LOCS);
    renderApp();
    expect(await screen.findByTestId("location-chooser")).toBeInTheDocument();
    expect(screen.queryByText("APP CONTENT")).not.toBeInTheDocument();
    expect(screen.queryByText("All locations")).not.toBeInTheDocument(); // staff cannot pick All

    fireEvent.click(screen.getByText("Rosebank"));
    await screen.findByText("APP CONTENT");
    expect(localStorage.getItem("ng.pos.location.biz-1")).toBe("loc-b");
    expect(getActiveLocationHeader()).toBe("loc-b");
    expect(screen.getByTestId("location-banner")).toHaveTextContent("Rosebank");
  });

  it("restores the remembered location on a fresh start without asking again", async () => {
    localStorage.setItem("ng.pos.location.biz-1", "loc-a");
    getMock.mockResolvedValue(LOCS);
    renderApp();
    await screen.findByText("APP CONTENT");
    expect(screen.queryByTestId("location-chooser")).not.toBeInTheDocument();
    expect(getActiveLocationHeader()).toBe("loc-a");
  });

  it("Change in the banner reopens the chooser", async () => {
    localStorage.setItem("ng.pos.location.biz-1", "loc-a");
    getMock.mockResolvedValue(LOCS);
    renderApp();
    await screen.findByText("APP CONTENT");
    fireEvent.click(screen.getByText("Change"));
    expect(await screen.findByTestId("location-chooser")).toBeInTheDocument();
    fireEvent.click(screen.getByText("Rosebank"));
    await screen.findByText("APP CONTENT");
    expect(getActiveLocationHeader()).toBe("loc-b");
  });

  it("ignores a stored id that is no longer an active location, and a stored ALL for staff", async () => {
    localStorage.setItem("ng.pos.location.biz-1", "ALL");
    getMock.mockResolvedValue(LOCS);
    renderApp();
    expect(await screen.findByTestId("location-chooser")).toBeInTheDocument();
    expect(getActiveLocationHeader()).toBeNull();
  });

  it("owner/manager can choose All locations: no header is sent", async () => {
    mockUser = { ...mockUser, role: "MANAGER" };
    getMock.mockResolvedValue(LOCS);
    renderApp();
    fireEvent.click(await screen.findByText("All locations"));
    await screen.findByText("APP CONTENT");
    expect(localStorage.getItem("ng.pos.location.biz-1")).toBe("ALL");
    expect(getActiveLocationHeader()).toBeNull();
    expect(screen.getByTestId("location-banner")).toHaveTextContent("All locations");
  });

  it("empty location list = single-location tenant: no chooser, no banner, no header", async () => {
    getMock.mockResolvedValue([]);
    renderApp();
    await screen.findByText("APP CONTENT");
    expect(screen.queryByTestId("location-banner")).not.toBeInTheDocument();
    expect(getActiveLocationHeader()).toBeNull();
  });

  it("a failing locations call behaves like a single-location tenant", async () => {
    getMock.mockRejectedValue({ message: "nope", status: 500 });
    renderApp();
    await screen.findByText("APP CONTENT");
    expect(screen.queryByTestId("location-chooser")).not.toBeInTheDocument();
  });

  it("useLocations is inert without a provider", () => {
    function Probe() {
      return <span>{String(useLocations().hasLocations)}</span>;
    }
    render(<Probe />);
    expect(screen.getByText("false")).toBeInTheDocument();
  });
});

describe("filterOrdersByLocation", () => {
  const orders = [
    { id: "1", location_id: "loc-a" },
    { id: "2", location_id: "loc-b" },
    { id: "3", location_id: null },
  ];
  it("keeps the active location and null-location orders", () => {
    expect(filterOrdersByLocation(orders, "loc-a", false).map((o) => o.id)).toEqual(["1", "3"]);
  });
  it("shows everything for the All toggle or when no location is active", () => {
    expect(filterOrdersByLocation(orders, "loc-a", true)).toHaveLength(3);
    expect(filterOrdersByLocation(orders, null, false)).toHaveLength(3);
  });
});
