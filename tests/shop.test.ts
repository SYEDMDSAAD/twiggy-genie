// The first page: what a person sees there is what they may order, and every dish has its picture.
import { existsSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createUser } from "@/lib/auth";
import { pool } from "@/lib/db";
import { getCatalog, getMenu, searchRestaurants, type Catalog } from "@/lib/domain/catalog";
import { baseName, byKind, pictureOf } from "@/lib/domain/dish-name";
import { CITIES } from "@/lib/domain/geo";
import { shopWindow } from "@/lib/domain/shop";
import type { User } from "@/lib/domain/types";

let catalog: Catalog;
const made: string[] = [];
beforeAll(async () => {
  catalog = await getCatalog();
});
afterAll(async () => {
  await pool.query("DELETE FROM users WHERE id = ANY($1)", [made]);
  await pool.end();
});
async function person(profile: Partial<User>): Promise<User> {
  const user = await createUser({ diet: "nonveg", allergens: [], city: "Bengaluru", ...profile }, undefined, false);
  made.push(user.id);
  return user;
}

describe("the shop window", () => {
  it("has a picture for every kind of dish, in both sizes", () => {
    const missing = [...new Set([...catalog.dishes.values()].map((d) => d.name))].filter(
      (name) => !existsSync(`public${pictureOf(name)}`) || !existsSync(`public${pictureOf(name, "/food/small/")}`),
    );
    expect(missing).toEqual([]);
  });

  it("shows only food this person may eat, in every city", async () => {
    for (const city of Object.keys(CITIES)) {
      const user = await person({ city, diet: "jain", allergens: ["dairy", "peanut"] });
      const { kitchens, nothing_here } = await shopWindow(user);
      expect(kitchens.length + nothing_here).toBe([...catalog.restaurants.values()].filter((r) => r.city === city).length);
      for (const k of kitchens) {
        const { dishes } = await getMenu(user, k.id, true); // the menu that every assistant gets
        expect(new Set(k.dishes)).toEqual(new Set(dishes.map((d) => baseName(d.name))));
        expect(k.from_price).toBe(Math.min(...dishes.map((d) => d.price)));
        expect(k.dishes).toContain(k.picture);
      }
    }
  });

  it("never leads to an empty search: some open kitchen has every dish on it", async () => {
    for (const diet of ["jain", "veg", "eggetarian", "nonveg"] as const) {
      const user = await person({ diet, allergens: ["gluten"], city: "Pune" });
      const { kinds } = await shopWindow(user);
      expect(kinds.length).toBeGreaterThan(3);
      expect(new Set(kinds).size).toBe(kinds.length);
      for (const query of kinds) {
        const { restaurants } = await searchRestaurants(user, { query });
        expect(baseName(restaurants[0]?.matching_dishes[0].name ?? ""), query).toBe(query);
      }
    }
  });

  it("puts open kitchens first", async () => {
    for (const city of Object.keys(CITIES)) {
      const open = (await shopWindow(await person({ city }))).kitchens.map((k) => k.is_open);
      expect(open).toEqual([...open].sort((a, b) => Number(b) - Number(a)));
    }
  });
});

describe("a menu", () => {
  it("opens by the restaurant's name too, because assistants mix up name and id", async () => {
    const user = await person({});
    const names = [...catalog.restaurants.values()].map((r) => r.name.toLowerCase());
    expect(new Set(names).size).toBe(names.length); // so a name can only mean one restaurant
    const { id, name } = catalog.restaurants.get("R025")!;
    for (const said of [id, id.toLowerCase(), name, ` ${name.toUpperCase()} `])
      expect((await getMenu(user, said)).restaurant.id, said).toBe(id);
    await expect(getMenu(user, "Dosa Co")).rejects.toMatchObject({
      code: "RESTAURANT_NOT_FOUND",
      message: expect.stringContaining("search_restaurants"),
    });
  });
});

describe("a menu by kinds", () => {
  const dish = (name: string, price: number, rating = 4) => ({ name, price, rating });
  it("lists each size once, the cheapest first", () => {
    expect(
      byKind([
        dish("Dabeli (Large)", 171),
        dish("Dabeli", 143, 3.2),
        dish("Dabeli (Regular)", 143, 4.4),
        dish("Pav Bhaji", 99),
        dish("Dabeli (Large)", 160),
      ]),
    ).toEqual([
      { name: "Dabeli", sizes: [dish("Dabeli (Regular)", 143, 4.4), dish("Dabeli (Large)", 160)] },
      { name: "Pav Bhaji", sizes: [dish("Pav Bhaji", 99)] },
    ]);
  });
});
