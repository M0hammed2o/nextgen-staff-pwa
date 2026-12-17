import { describe, expect, it } from "vitest";
import { openRegistersPath, tillCurrentPath } from "@/lib/till";
import { joinLabel } from "@/components/RegisterPrompt";

describe("register join list", () => {
  it("lists open registers by location id only (business comes from the JWT)", () => {
    expect(openRegistersPath("a b")).toBe("/v1/business/pos/till/open-registers?location_id=a%20b");
  });
  it("names the opener when the backend provides it", () => {
    expect(joinLabel("Front", "Sam")).toBe("Join register Front (opened by Sam)");
    expect(joinLabel("Front", null)).toBe("Join register Front");
  });
  it("keeps the single-location current-till path unchanged", () => {
    expect(tillCurrentPath(null, "Main")).toBe("/v1/business/pos/till/current");
  });
});
