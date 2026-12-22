import { describe, expect, it } from "vitest";
import { CITIES, etaMinutes, travelMinutes, withinHours } from "@/lib/domain/geo";
import { dietAllows, parseAllergens, parseDiet, violations } from "@/lib/domain/policy";
import { statusAt, timeline } from "@/lib/domain/simulator";
import type { Dish } from "@/lib/domain/types";

const dish = (over: Partial<Dish> = {}): Dish => ({ id: "D1", restaurant_id: "R1", name: "Test", veg_type: "veg", jain_friendly: true, spice_level: 1, allergens: [], price: 100, prep_minutes: 10, rating: 4, ...over });

describe("diet", () => {
  it.each([
    ["jain", dish(), true], ["jain", dish({ jain_friendly: false }), false], ["veg", dish({ jain_friendly: false }), true],
    ["veg", dish({ veg_type: "egg" }), false], ["eggetarian", dish({ veg_type: "egg" }), true],
    ["eggetarian", dish({ veg_type: "nonveg" }), false], ["nonveg", dish({ veg_type: "nonveg" }), true],
  ] as const)("%s", (diet, d, ok) => expect(dietAllows(d, diet)).toBe(ok));
  it("accepts common spellings and rejects unknown ones", () => {
    expect(parseDiet("Non-Veg")).toBe("nonveg");
    expect(parseDiet("Vegetarian")).toBe("veg");
    expect(() => parseDiet("carnivore")).toThrow(/Unknown diet/);
  });
});

describe("allergens", () => {
  it("maps everyday words to dataset names", () => {
    expect(parseAllergens(["Peanuts", "milk", "Tree Nuts", "prawns"]).known).toEqual(["dairy", "peanut", "shellfish", "tree_nut"]);
  });
  it("treats a plain 'nuts' as both kinds", () => expect(parseAllergens(["nuts"]).known).toEqual(["peanut", "tree_nut"]));
  it("reports what it can't check instead of dropping it", () => expect(parseAllergens(["mustard"])).toEqual({ known: [], unverified: ["mustard"] }));
  it("reports both kinds of violation", () => {
    const v = violations(dish({ allergens: ["peanut"], veg_type: "nonveg" }), { diet: "veg", allergens: ["peanut"] });
    expect(v.map((x) => x.code)).toEqual(["ALLERGEN_VIOLATION", "DIET_VIOLATION"]);
  });
});

describe("time and distance", () => {
  const ist = (h: number, m = 0) => new Date(Date.UTC(2026, 11, 23, h, m) - 330 * 60_000);
  it.each([[17, 59, false], [18, 0, true], [23, 30, true], [1, 59, true], [2, 0, false], [12, 0, false]])("18:00-02:00 at %i:%i IST", (h, m, open) =>
    expect(withinHours("18:00-02:00", ist(h, m))).toBe(open));
  it("handles normal hours", () => { expect(withinHours("10:00-23:00", ist(10))).toBe(true); expect(withinHours("10:00-23:00", ist(23))).toBe(false); });
  it("ETA is prep plus travel", () => {
    const { lat, lng } = CITIES.Pune;
    expect(etaMinutes(15, { lat, lng }, { lat: lat + 0.05, lng })).toBe(15 + travelMinutes({ lat, lng }, { lat: lat + 0.05, lng }));
    expect(travelMinutes({ lat, lng }, { lat: lat + 0.05, lng })).toBe(18); // 5.56 km x 1.3 at 25 km/h
  });
});

describe("order simulator", () => {
  const placed_at = new Date("2026-12-23T10:00:00Z");
  const at = (s: number) => new Date(placed_at.getTime() + s * 1000);
  it.each([[0, "PLACED"], [20, "ACCEPTED"], [45, "PREPARING"], [90, "OUT_FOR_DELIVERY"], [150, "DELIVERED"], [9999, "DELIVERED"]])("after %is: %s", (s, status) =>
    expect(statusAt({ placed_at, cancelled_at: null }, at(s))).toBe(status));
  it("stays cancelled", () => {
    const order = { placed_at, cancelled_at: at(25) };
    expect(statusAt(order, at(500))).toBe("CANCELLED");
    expect(timeline(order, at(500)).map((t) => t.status)).toEqual(["PLACED", "ACCEPTED", "CANCELLED"]);
  });
});
