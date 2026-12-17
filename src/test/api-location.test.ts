import { describe, it, expect, afterEach, vi } from "vitest";
import { apiFetch } from "@/lib/api";
import { setActiveLocationHeader } from "@/lib/location-store";

const originalFetch = global.fetch;
afterEach(() => {
  global.fetch = originalFetch;
  setActiveLocationHeader(null);
  localStorage.clear();
});

function mockFetch(res: Partial<Response> & { jsonBody?: unknown }) {
  const f = vi.fn().mockResolvedValue({
    ok: res.ok ?? true,
    status: res.status ?? 200,
    json: async () => res.jsonBody ?? {},
  });
  global.fetch = f as unknown as typeof fetch;
  return f;
}

describe("X-Location-Id header injection", () => {
  it("is sent on every request once a location is chosen", async () => {
    const f = mockFetch({});
    setActiveLocationHeader("loc-9");
    await apiFetch("/v1/business/orders");
    await apiFetch("/v1/business/pos/orders", { method: "POST", body: "{}" });
    for (const call of f.mock.calls) {
      expect((call[1] as RequestInit).headers).toMatchObject({ "X-Location-Id": "loc-9" });
    }
    expect(f).toHaveBeenCalledTimes(2);
  });

  it("is absent when no location is chosen (single-location tenants unchanged)", async () => {
    const f = mockFetch({});
    await apiFetch("/v1/business/orders");
    expect((f.mock.calls[0][1] as RequestInit).headers).not.toHaveProperty("X-Location-Id");
  });

  it("turns LOCATION_MISMATCH into a clear message naming the location", async () => {
    mockFetch({ ok: false, status: 403, jsonBody: { error: { code: "LOCATION_MISMATCH", message: "x", details: { location_name: "Rosebank" } } } });
    vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(apiFetch("/v1/business/orders/1/status", { method: "PATCH" })).rejects.toMatchObject({
      status: 403,
      code: "LOCATION_MISMATCH",
      message: "This order belongs to Rosebank. Ask a manager.",
    });
  });
});

describe("register errors", () => {
  it("409 REGISTER_REQUIRED raises the open/join event and a clear message", async () => {
    const { onRegisterRequired } = await import("@/lib/location-store");
    const seen = vi.fn();
    const off = onRegisterRequired(seen);
    mockFetch({ ok: false, status: 409, jsonBody: { error: { code: "REGISTER_REQUIRED", message: "x" } } });
    vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(apiFetch("/v1/business/pos/orders", { method: "POST" })).rejects.toMatchObject({
      status: 409,
      code: "REGISTER_REQUIRED",
      message: "Open or join a register before you do this.",
    });
    expect(seen).toHaveBeenCalledTimes(1);
    off();
  });

  it("403 LOCATION_MISMATCH without a location name is a plain register message; 422 keeps details", async () => {
    mockFetch({ ok: false, status: 403, jsonBody: { error: { code: "LOCATION_MISMATCH", message: "x" } } });
    vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(apiFetch("/v1/business/pos/till/open", { method: "POST" })).rejects.toMatchObject({
      message: expect.stringContaining("different location"),
    });
    mockFetch({ ok: false, status: 422, jsonBody: { error: { code: "CASH_OUT_LIMIT_EXCEEDED", message: "x", details: { limit_cents: 50000 } } } });
    await expect(apiFetch("/x", { method: "POST" })).rejects.toMatchObject({ code: "CASH_OUT_LIMIT_EXCEEDED", details: { limit_cents: 50000 } });
  });
});
