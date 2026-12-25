import { describe, expect, it } from "vitest";
import { CITIES, etaMinutes, travelMinutes, withinHours } from "@/lib/domain/geo";
import { queryTokens } from "@/lib/domain/catalog";
import { dietAllows, mentions, parseAllergens, parseDiet, ruledOut, violations } from "@/lib/domain/policy";
import { statusAt, timeline } from "@/lib/domain/simulator";
import type { Dish } from "@/lib/domain/types";

const dish = (over: Partial<Dish> = {}): Dish => ({
  id: "D1",
  restaurant_id: "R1",
  name: "Test",
  veg_type: "veg",
  jain_friendly: true,
  spice_level: 1,
  allergens: [],
  price: 100,
  prep_minutes: 10,
  rating: 4,
  ...over,
});

describe("diet", () => {
  it.each([
    ["jain", dish(), true],
    ["jain", dish({ jain_friendly: false }), false],
    ["veg", dish({ jain_friendly: false }), true],
    ["veg", dish({ veg_type: "egg" }), false],
    ["eggetarian", dish({ veg_type: "egg" }), true],
    ["eggetarian", dish({ veg_type: "nonveg" }), false],
    ["nonveg", dish({ veg_type: "nonveg" }), true],
  ] as const)("%s", (diet, d, ok) => expect(dietAllows(d, diet)).toBe(ok));
  it("accepts common spellings and rejects unknown ones", () => {
    expect(parseDiet("Non-Veg")).toBe("nonveg");
    expect(parseDiet("Vegetarian")).toBe("veg");
    expect(() => parseDiet("carnivore")).toThrow(/Unknown diet/);
  });
});

describe("allergens", () => {
  it("maps everyday words to dataset names", () => {
    expect(parseAllergens(["Peanuts", "milk", "Tree Nuts", "prawns"]).known).toEqual([
      "dairy",
      "peanut",
      "shellfish",
      "tree_nut",
    ]);
  });
  it("treats a plain 'nuts' as both kinds", () => expect(parseAllergens(["nuts"]).known).toEqual(["peanut", "tree_nut"]));
  it("reports what it can't check instead of dropping it", () =>
    expect(parseAllergens(["mustard"])).toEqual({ known: [], unverified: ["mustard"] }));
  it.each([
    ["peanut allergy", ["peanut"]],
    ["I'm allergic to peanuts", ["peanut"]],
    ["severe nut allergy", ["peanut", "tree_nut"]],
    ["Gluten-free", ["gluten"]],
    ["lactose intolerant", ["dairy"]],
    ["milk products", ["dairy"]],
    ["wheat flour", ["gluten"]],
    ["tree nuts", ["tree_nut"]],
    ["ground nut", ["peanut"]],
    ["milk, eggs and prawns", ["dairy", "egg", "shellfish"]],
    ["peanut butter", ["peanut"]],
    ["soy milk", ["soy"]],
    ["मूंगफली", ["peanut"]],
    ["दूध और अंडा", ["dairy", "egg"]],
  ])("understands %j", (text, known) => expect(parseAllergens([text])).toMatchObject({ known }));
  it("keeps what it can't check, even inside a phrase", () => {
    expect(parseAllergens(["peanuts and mustard", "sesame allergy"])).toEqual({
      known: ["peanut"],
      unverified: ["mustard", "sesame"],
    });
    expect(parseAllergens(["seafood"])).toEqual({ known: ["shellfish"], unverified: ["fish"] });
    expect(parseAllergens(["तिल"])).toEqual({ known: [], unverified: ["तिल"] });
    expect(parseAllergens(["none", "no known allergies", ""])).toEqual({ known: [], unverified: [] });
  });
  it("blocks a dish named after something the menu has no data on", () => {
    const eater = { diet: "nonveg" as const, allergens: [], unverified_allergens: ["fish"] };
    expect(violations(dish({ name: "Fish Fry (Large)" }), eater)[0]).toMatchObject({ code: "ALLERGEN_VIOLATION" });
    expect(violations(dish({ name: "Butter Chicken" }), eater)).toEqual([]);
  });
  it("reports both kinds of violation", () => {
    const v = violations(dish({ allergens: ["peanut"], veg_type: "nonveg" }), { diet: "veg", allergens: ["peanut"] });
    expect(v.map((x) => x.code)).toEqual(["ALLERGEN_VIOLATION", "DIET_VIOLATION"]);
  });
});

describe("words", () => {
  it("matches the start of a word, not the middle", () => {
    expect(mentions("Jeera Rice (Combo) North Indian", "ice")).toBe(false);
    expect(mentions("Veg Hakka Noodles", "noodle")).toBe(true);
    expect(mentions("Jeera Rice (Combo)", "combo")).toBe(true);
  });
  it("knows that something sweet is a dessert", () => {
    expect(queryTokens("kuch thanda meetha")).toEqual(["dessert"]);
    expect(queryTokens("something sweet")).toEqual(["dessert"]);
  });
  it("reads everyday words the way people mean them", () => {
    for (const light of ["kuch halka", "halka phulka", "something light", "diet food"])
      expect(queryTokens(light), light).toEqual(["healthy"]);
    expect(queryTokens("a phulka")).toEqual(["phulka"]); // alone, that's a bread
    expect(queryTokens("dal chawal")).toEqual(["dal", "rice"]);
    expect(queryTokens("something high protein")).toEqual(["protein"]);
    expect(queryTokens("non veg biryani")).toEqual(["nonveg", "biryani"]);
    expect(queryTokens("Ice cream")).toEqual(["icecream"]);
    expect(queryTokens("2 paneer biryanis")).toEqual(["2", "paneer", "biryani"]);
  });
});

describe("what a request rules out", () => {
  it.each([
    ["veg biryani", { diet: "veg", avoid: [] }],
    ["pure veg thali", { diet: "veg", avoid: [] }],
    ["Vegan lunch", { diet: "vegan", avoid: [] }],
    ["jain food for my mother", { diet: "jain", avoid: [] }],
    ["eggetarian breakfast", { diet: "eggetarian", avoid: [] }],
    ["no onion, no garlic", { diet: "jain", avoid: [] }],
    ["bina pyaz lehsun ka khana", { diet: "jain", avoid: [] }],
    ["dosa without onion and no peanuts", { diet: "jain", avoid: ["peanuts"] }],
    ["chicken without onion", { avoid: ["onion"] }], // that can't be Jain, so the note says we have no data
    ["non veg biryani", { avoid: [] }],
    ["veg and chicken biryani", { avoid: [] }], // for two people
    ["i am not vegetarian", { avoid: [] }],
    ["gluten-free noodles", { avoid: ["gluten"] }],
    ["lunch without dairy, gluten", { avoid: ["dairy", "gluten"] }],
    ["something without dairy and gluten under 300", { avoid: ["dairy", "gluten"] }],
    ["no peanuts, soy or tree nuts please", { avoid: ["peanuts", "soy", "tree nuts"] }],
    ["no dairy and no gluten", { avoid: ["dairy", "gluten"] }],
    ["no onion, garlic or dairy", { diet: "jain", avoid: ["dairy"] }],
    ["no peanuts, egg curry", { avoid: ["peanuts"] }], // the egg curry is what they want
    ["no dairy and paneer for my friend", { avoid: ["dairy", "paneer"] }],
    ["veg biryani without egg", { diet: "veg", avoid: ["egg"] }],
    ["i don't want veg food", { avoid: [] }],
    ["eggless cake", { avoid: ["egg"] }],
    ["no more than 300", { avoid: [] }],
  ])("%s", (text, { diet, avoid }: { diet?: string; avoid: string[] }) => {
    expect(ruledOut(text)).toMatchObject({ avoid });
    expect(ruledOut(text).diet).toBe(diet);
  });
  it("reads 'not spicy' as mild", () => {
    for (const text of ["not spicy", "nothing too spicy", "less spicy", "kam teekha"])
      expect(ruledOut(text).rest).toContain("mild");
  });
});

describe("time and distance", () => {
  const ist = (h: number, m = 0) => new Date(Date.UTC(2026, 11, 23, h, m) - 330 * 60_000);
  it.each([
    [17, 59, false],
    [18, 0, true],
    [23, 30, true],
    [1, 59, true],
    [2, 0, false],
    [12, 0, false],
  ])("18:00-02:00 at %i:%i IST", (h, m, open) => expect(withinHours("18:00-02:00", ist(h, m))).toBe(open));
  it("handles normal hours", () => {
    expect(withinHours("10:00-23:00", ist(10))).toBe(true);
    expect(withinHours("10:00-23:00", ist(23))).toBe(false);
  });
  it("ETA is prep plus travel", () => {
    const { lat, lng } = CITIES.Pune;
    expect(etaMinutes(15, { lat, lng }, { lat: lat + 0.05, lng })).toBe(
      15 + travelMinutes({ lat, lng }, { lat: lat + 0.05, lng }),
    );
    expect(travelMinutes({ lat, lng }, { lat: lat + 0.05, lng })).toBe(18); // 5.56 km x 1.3 at 25 km/h
  });
});

describe("order simulator", () => {
  const placed_at = new Date("2026-12-23T10:00:00Z");
  const at = (s: number) => new Date(placed_at.getTime() + s * 1000);
  it.each([
    [0, "PLACED"],
    [20, "ACCEPTED"],
    [45, "PREPARING"],
    [90, "OUT_FOR_DELIVERY"],
    [150, "DELIVERED"],
    [9999, "DELIVERED"],
  ])("after %is: %s", (s, status) => expect(statusAt({ placed_at, cancelled_at: null }, at(s))).toBe(status));
  it("stays cancelled", () => {
    const order = { placed_at, cancelled_at: at(25) };
    expect(statusAt(order, at(500))).toBe("CANCELLED");
    expect(timeline(order, at(500)).map((t) => t.status)).toEqual(["PLACED", "ACCEPTED", "CANCELLED"]);
  });
});
