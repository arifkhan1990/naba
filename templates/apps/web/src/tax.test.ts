import { describe, expect, it } from "vitest";
import {
  US_STATES,
  formatStateRate,
  isUSStore,
  regionForRequest,
  stateOptionLabel,
  usStateFor,
} from "./tax";

describe("US state data", () => {
  it("lists the supported states with two-letter codes and unique rates", () => {
    expect(US_STATES.length).toBeGreaterThanOrEqual(19);
    expect(new Set(US_STATES.map((state) => state.code)).size).toBe(
      US_STATES.length,
    );
    for (const state of US_STATES) {
      expect(state.code).toMatch(/^[A-Z]{2}$/);
      expect(state.rate).toBeGreaterThanOrEqual(0);
      expect(state.rate).toBeLessThan(0.2);
    }
  });

  it("matches the documented base rates", () => {
    expect(usStateFor("CA")?.rate).toBe(0.0725);
    expect(usStateFor("ny")?.rate).toBe(0.04);
    expect(usStateFor("TX")?.rate).toBe(0.0625);
    expect(usStateFor("OR")?.rate).toBe(0);
    expect(usStateFor("AK")?.rate).toBe(0);
    expect(usStateFor("ZZ")).toBeUndefined();
  });
});

describe("isUSStore", () => {
  it("detects the US country code case-insensitively", () => {
    expect(isUSStore({ countryCode: "US" })).toBe(true);
    expect(isUSStore({ countryCode: " us " })).toBe(true);
    expect(isUSStore({ countryCode: "BD" })).toBe(false);
    expect(isUSStore({ countryCode: undefined })).toBe(false);
    expect(isUSStore(null)).toBe(false);
  });
});

describe("regionForRequest", () => {
  it("returns the canonical state code only for US stores", () => {
    expect(regionForRequest({ countryCode: "US" }, "ca")).toBe("CA");
    expect(regionForRequest({ countryCode: "US" }, "NY")).toBe("NY");
    expect(regionForRequest({ countryCode: "US" }, "ZZ")).toBeUndefined();
    expect(regionForRequest({ countryCode: "US" }, "")).toBeUndefined();
    expect(regionForRequest({ countryCode: "BD" }, "CA")).toBeUndefined();
    expect(regionForRequest({ countryCode: "BD" }, "1205")).toBeUndefined();
  });
});

describe("rate labels", () => {
  it("formats rates without trailing zeros", () => {
    expect(formatStateRate(0.0725)).toBe("7.25%");
    expect(formatStateRate(0.04)).toBe("4%");
    expect(formatStateRate(0)).toBe("0%");
    expect(formatStateRate(Number.NaN)).toBe("0%");
  });

  it("builds a readable option label", () => {
    expect(stateOptionLabel({ code: "CA", name: "California", rate: 0.0725 })).toBe(
      "California (CA) · 7.25%",
    );
  });
});
