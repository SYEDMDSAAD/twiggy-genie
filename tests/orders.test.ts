// These run against a real Postgres, because the confirmation flow depends on its locks and constraints.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { POST as evalToken } from "@/app/api/eval/token/route";
import { GET as search } from "@/app/api/restaurants/route";
import { POST as makeToken } from "@/app/api/tokens/route";
import { PUT as saveProfile } from "@/app/api/me/route";
import { examplesFor, ideasFor } from "@/lib/agent/moment";
import { connect, createUser, issueToken, userForToken } from "@/lib/auth";
import { pool, rows } from "@/lib/db";
import { addToCart, fillCart, viewCart } from "@/lib/domain/cart";
import { dishesOnSale, getCatalog, getMenu, searchRestaurants, type Catalog } from "@/lib/domain/catalog";
import { CITIES } from "@/lib/domain/geo";
import { fullMeals, pairWithCart, roleOf } from "@/lib/domain/meal";
import {
  acceptRescue,
  cancelOrder,
  kitchenCancels,
  orderAgain,
  placeOrder,
  previewOrder,
  trackOrder,
  usualOrder,
} from "@/lib/domain/orders";
import { violations } from "@/lib/domain/policy";
import { baseName } from "@/lib/domain/dish-name";
import { findRescue } from "@/lib/domain/rescue";
import {
  acceptSuggestion,
  acceptTableRescue,
  chooseDish,
  chooseKitchen,
  createTable,
  joinTable,
  ordersByFriends,
  placeTable,
  planTable,
  previewTable,
  removeFriend,
  viewTable,
} from "@/lib/domain/tables";
import type { Dish, Restaurant, User } from "@/lib/domain/types";

const CITY_NAMES = Object.keys(CITIES);
let catalog: Catalog;
const made: string[] = [];
async function newUser(diet = "nonveg", allergens: string[] = [], city = "Bengaluru", budget = 500): Promise<User> {
  const user = await createUser({ diet, allergens, city, budget }, undefined, true);
  made.push(user.id);
  return user;
}
const find = (city: string, test: (d: Dish, r: Restaurant) => boolean) =>
  [...catalog.dishes.values()].find((d) => {
    const r = catalog.restaurants.get(d.restaurant_id)!;
    return r.city === city && test(d, r);
  })!;
const code = (promise: Promise<unknown>) =>
  promise.then(
    () => "OK",
    (e) => e.code ?? e.message,
  );

beforeAll(async () => {
  catalog = await getCatalog();
});
afterAll(async () => {
  await pool.query("DELETE FROM users WHERE id = ANY($1)", [made]);
  await pool.end();
});

describe("cart guardrails", () => {
  it("adds, sets, and removes", async () => {
    const user = await newUser();
    expect((await addToCart(user, { dish_id: "D0001" })).total).toBe(343);
    expect((await addToCart(user, { dish_id: "D0001" })).items[0].quantity).toBe(2);
    expect((await addToCart(user, { dish_id: "D0001", quantity: 5, mode: "set" })).items[0].quantity).toBe(5);
    expect((await addToCart(user, { dish_id: "D0001", quantity: 0, mode: "set" })).items).toEqual([]);
  });
  it("refuses an allergen, and offers only safe alternatives", async () => {
    const user = await newUser("nonveg", ["shellfish"], "Chennai");
    const prawn = find("Chennai", (d, r) => d.name.startsWith("Prawn Curry") && r.is_open);
    const error = await addToCart(user, { dish_id: prawn.id }).catch((e) => e);
    expect(error.code).toBe("ALLERGEN_VIOLATION");
    expect(error.details.alternatives.length).toBe(3);
    for (const alt of error.details.alternatives) expect(catalog.dishes.get(alt.dish_id)!.allergens).not.toContain("shellfish");
    expect((await viewCart(user)).items).toEqual([]);
  });
  it("refuses dishes that break the diet", async () => {
    expect(await code(addToCart(await newUser("jain"), { dish_id: "D0001" }))).toBe("DIET_VIOLATION");
    expect(await code(addToCart(await newUser("veg"), { dish_id: "D0002" }))).toBe("DIET_VIOLATION");
  });
  it("refuses a closed restaurant", async () => {
    const closed =
      find("Bengaluru", (_, r) => !r.is_open) ??
      [...catalog.dishes.values()].find((d) => !catalog.restaurants.get(d.restaurant_id)!.is_open)!;
    expect(await code(addToCart(await newUser(), { dish_id: closed.id }))).toBe("RESTAURANT_CLOSED");
  });
  it("keeps the old dish when a swap is refused", async () => {
    const user = await newUser("veg");
    await addToCart(user, { dish_id: "D0001" });
    expect(await code(addToCart(user, { dish_id: "D0002", replaces_dish_id: "D0001" }))).toBe("DIET_VIOLATION");
    expect((await viewCart(user)).items.map((i) => i.dish_id)).toEqual(["D0001"]);
  });
  it("says no to 20 people at once, even when the menu isn't in memory yet", async () => {
    const users = await Promise.all(Array.from({ length: 20 }, () => newUser("veg")));
    vi.resetModules(); // an empty menu cache, like a server that has just started
    const { addToCart: coldAdd } = await import("@/lib/domain/cart");
    const errors = await Promise.all(users.map((u) => coldAdd(u, { dish_id: "D0002" }).catch((e) => e)));
    expect(errors.map((e) => e.code)).toEqual(users.map(() => "DIET_VIOLATION"));
    expect(errors.every((e) => e.details.alternatives.length === 3)).toBe(true);
  });
  it("asks before mixing restaurants", async () => {
    const user = await newUser();
    await addToCart(user, { dish_id: "D0001" });
    const other = find("Bengaluru", (d, r) => r.is_open && d.restaurant_id !== "R001");
    expect(await code(addToCart(user, { dish_id: other.id }))).toBe("DIFFERENT_RESTAURANT");
    expect((await addToCart(user, { dish_id: other.id, replace_cart: true })).items.map((i) => i.dish_id)).toEqual([other.id]);
  });
});

describe("search", () => {
  it("puts the dish they named before a different one with a longer name", async () => {
    for (const city of CITY_NAMES) {
      const { restaurants } = await searchRestaurants(await newUser("nonveg", [], city), { query: "masala dosa", limit: 20 });
      const names = restaurants.map((r) => baseName(r.matching_dishes[0].name));
      expect(names).toEqual([...names].sort((a, b) => Number(b === "Masala Dosa") - Number(a === "Masala Dosa")));
    }
  });
  it("offers desserts, not Jeera Rice, to someone who asks for ice cream", async () => {
    const { alternatives, note } = await searchRestaurants(await newUser("veg"), { query: "ice cream", cuisine: "Desserts" });
    for (const a of alternatives) expect(catalog.restaurants.get(a.restaurant_id)!.cuisine).toBe("Desserts");
    expect(alternatives[0].trade_offs).toEqual(["not ice cream"]);
    expect(note).toContain("No dish on Twiggy is called ice cream.");
  });
  it("offers a meal, not a sweet, when no Chinese dish is free of soy, and the note can be read out", async () => {
    const found = await searchRestaurants(await newUser("nonveg", ["soy"], "Pune"), { cuisine: "Chinese", max_price: 400 });
    if (found.restaurants.length) return; // the menu may have one
    expect(found.alternatives.map((a) => a.dish_name).join()).not.toMatch(/Gulab|Rasmalai|Brownie|Custard|Chikki/);
    expect(found.note).not.toMatch(/tell the user/i);
  });
  it("never offers Fish Fry to someone allergic to fish, though the menu lists no allergen for it", async () => {
    const user = await newUser("nonveg", ["fish allergy"], "Mumbai");
    const fish = find("Mumbai", (d, r) => d.name.startsWith("Fish Fry") && r.is_open);
    expect(fish.allergens).toEqual([]);
    expect(await code(addToCart(user, { dish_id: fish.id }))).toBe("ALLERGEN_VIOLATION");
    const { restaurants, alternatives } = await searchRestaurants(user, { query: "fish fry" });
    expect(restaurants).toEqual([]);
    expect(alternatives.some((a) => a.dish_name.startsWith("Fish"))).toBe(false);
  });
});

describe("confirmation id", () => {
  const ready = async (quantity = 1) => {
    const user = await newUser();
    await addToCart(user, { dish_id: "D0001", quantity });
    return { user, preview: await previewOrder(user) };
  };
  it("places once, then refuses a replay", async () => {
    const { user, preview } = await ready();
    const input = { confirmation_id: preview.confirmation_id };
    expect((await placeOrder(user, input)).status).toBe("PLACED");
    expect(await code(placeOrder(user, input))).toBe("CONFIRMATION_USED");
    expect((await viewCart(user)).items).toEqual([]);
  });
  it("makes one order when the same id is sent ten times at once", async () => {
    const { user, preview } = await ready();
    const results = await Promise.all(
      Array.from({ length: 10 }, () => code(placeOrder(user, { confirmation_id: preview.confirmation_id }))),
    );
    expect(results.filter((r) => r === "OK")).toHaveLength(1);
    expect(await rows(pool, "SELECT id FROM orders WHERE user_id = $1", [user.id])).toHaveLength(1);
  });
  it("refuses a made-up id, another user's id, and an expired id", async () => {
    const { user, preview } = await ready();
    const thief = await newUser();
    await addToCart(thief, { dish_id: "D0001" });
    expect(await code(placeOrder(user, { confirmation_id: "cnf_guess" }))).toBe("INVALID_CONFIRMATION");
    expect(await code(placeOrder(thief, { confirmation_id: preview.confirmation_id }))).toBe("INVALID_CONFIRMATION");
    expect(await code(placeOrder(user, { confirmation_id: preview.confirmation_id }, new Date(Date.now() + 11 * 60_000)))).toBe(
      "CONFIRMATION_EXPIRED",
    );
  });
  it("refuses if an allergy we can't check was added after the preview, because the bill has no warning about it", async () => {
    const { user, preview } = await ready();
    const allergic = { ...user, unverified_allergens: ["mustard"] };
    expect(await code(placeOrder(allergic, { confirmation_id: preview.confirmation_id }))).toBe("CART_CHANGED");
    expect((await previewOrder(allergic)).ask_user).toContain("no data on mustard"); // so every assistant says it aloud
    expect(preview.ask_user).not.toContain("no data");
  });
  it("refuses if the cart or the profile changed after the preview", async () => {
    const { user, preview } = await ready();
    await addToCart(user, { dish_id: "D0001" });
    expect(await code(placeOrder(user, { confirmation_id: preview.confirmation_id }))).toBe("CART_CHANGED");
    const again = await previewOrder(user);
    expect(await code(placeOrder({ ...user, address: "Somewhere else" }, { confirmation_id: again.confirmation_id }))).toBe(
      "CART_CHANGED",
    );
    expect(await code(placeOrder({ ...user, diet: "jain" }, { confirmation_id: again.confirmation_id }))).toBe("DIET_VIOLATION");
  });
  it("asks twice above ₹2,000, even if the first call claims a second yes", async () => {
    const { user, preview } = await ready(6); // 6 x 343 = 2058
    expect(preview.requires_second_confirmation).toBe(true);
    const id = { confirmation_id: preview.confirmation_id };
    expect(await code(placeOrder(user, { ...id, confirm_high_value: true }))).toBe("HIGH_VALUE_CONFIRMATION_REQUIRED");
    expect(await code(placeOrder(user, id))).toBe("HIGH_VALUE_CONFIRMATION_REQUIRED");
    expect((await placeOrder(user, { ...id, confirm_high_value: true })).total).toBe(2058);
  });
  it("needs something in the cart", async () => expect(await code(previewOrder(await newUser()))).toBe("EMPTY_CART"));
});

describe("food rules belong to the person", () => {
  const send = (token: string, body: object = {}) =>
    new Request("http://x/api", { method: "PUT", headers: { Authorization: `Bearer ${token}` }, body: JSON.stringify(body) });
  it("an assistant's token can't switch off an allergy or make more tokens", async () => {
    const user = await newUser("veg", ["peanut"]);
    for (const kind of ["mcp", "eval"] as const) {
      const token = kind === "mcp" ? await connect(user, { max_order: null }) : await issueToken(user.id, kind);
      expect((await saveProfile(send(token, { diet: "nonveg", allergens: [], city: "Pune" }))).status).toBe(403);
      expect((await makeToken(send(token))).status).toBe(403);
      expect(await userForToken(token)).toMatchObject({ diet: "veg", allergens: ["peanut"], city: "Bengaluru" });
    }
  });
  it("the signed-in person can", async () => {
    const user = await newUser("veg", ["peanut"]);
    const token = await issueToken(user.id, "session");
    expect((await saveProfile(send(token, { diet: "veg", allergens: [], city: "Bengaluru" }))).status).toBe(200);
    expect((await userForToken(token))!.allergens).toEqual([]);
    expect((await makeToken(send(token))).status).toBe(200);
  });
});

describe("orders belong to one user", () => {
  it("tracks, hides from others, cancels early only, and remembers the usual", async () => {
    const user = await newUser();
    await addToCart(user, { dish_id: "D0001" });
    const { order_id } = await placeOrder(user, { confirmation_id: (await previewOrder(user)).confirmation_id });
    expect((await usualOrder(user))?.dish_id).toBe("D0001");
    expect(await code(trackOrder(await newUser(), order_id))).toBe("ORDER_NOT_FOUND");
    expect(await code(cancelOrder(await newUser(), order_id))).toBe("ORDER_NOT_FOUND");
    expect(await code(cancelOrder(user, order_id, new Date(Date.now() + 60_000)))).toBe("CANNOT_CANCEL");
    expect((await cancelOrder(user, order_id)).status).toBe("CANCELLED");
  });
  it("orders again: the same dishes on a new bill, or no change at all", async () => {
    const user = await newUser();
    await addToCart(user, { dish_id: "D0001" });
    await addToCart(user, { dish_id: "D0002", quantity: 2 }); // Chettinad Chicken
    const { order_id } = await placeOrder(user, { confirmation_id: (await previewOrder(user)).confirmation_id });
    await addToCart(user, { dish_id: "D0010" }); // a new cart, which the old order replaces
    const again = await orderAgain(user, order_id);
    expect(again.items.map((i) => [i.dish_id, i.quantity])).toEqual([
      ["D0001", 1],
      ["D0002", 2],
    ]);
    // Vegetarian since then: the chicken is refused, so nothing changes, not even the dosa.
    await addToCart(user, { dish_id: "D0010" });
    expect(await code(orderAgain({ ...user, diet: "veg" }, order_id))).toBe("DIET_VIOLATION");
    expect((await viewCart(user)).item_count).toBe(4);
    expect(await code(orderAgain(await newUser(), order_id))).toBe("ORDER_NOT_FOUND");
  });
  it("rejects unknown tokens", async () => {
    const user = await newUser();
    expect((await userForToken(await issueToken(user.id, "eval")))?.id).toBe(user.id);
    expect(await userForToken("twg_nope")).toBeUndefined();
  });
});

describe("dinner rescue", () => {
  /** An order that the kitchen has just cancelled. */
  async function lostOrder(quantity = 1, user?: User) {
    const eater = user ?? (await newUser("veg", ["peanut"]));
    const dish = find("Bengaluru", (d, r) => r.is_open && d.name.startsWith("Masala Dosa") && !violations(d, eater).length);
    await addToCart(eater, { dish_id: dish.id, quantity });
    const { confirmation_id } = await previewOrder(eater);
    await placeOrder(eater, { confirmation_id }).catch(() => {});
    const { order_id } = await placeOrder(eater, { confirmation_id, confirm_high_value: true }).catch(() => trackOrder(eater));
    return { eater, dish, order: await kitchenCancels(eater, order_id) };
  }

  it("never offers anything unsafe, dearer, closed or incomplete, for any diet in any city", () => {
    let found = 0;
    let same = 0;
    let tried = 0;
    for (const city of CITY_NAMES)
      for (const diet of ["veg", "jain", "eggetarian", "nonveg"] as const)
        for (const allergens of [[], ["peanut"], ["dairy", "gluten"]]) {
          const eater = { diet, allergens };
          const eatable = [...catalog.dishes.values()].filter((d) => {
            const r = catalog.restaurants.get(d.restaurant_id)!;
            return r.city === city && r.is_open && !violations(d, eater).length;
          });
          for (const dish of eatable.filter((_, i) => i % 40 === 0)) {
            tried++;
            const { lat, lng } = CITIES[city];
            const rescue = findRescue(catalog, { city, lat, lng }, [{ eater, dish, quantity: 2, price: dish.price }]);
            if (!rescue) continue;
            found++;
            same += Number(rescue.picks[0].same);
            expect(rescue.restaurant).toMatchObject({ city, is_open: true });
            expect(rescue.restaurant.id).not.toBe(dish.restaurant_id);
            expect(violations(rescue.picks[0].dish, eater)).toEqual([]);
            expect(rescue.total).toBeLessThanOrEqual(dish.price * 2);
            expect(rescue.picks[0].quantity).toBe(2);
          }
        }
    console.log(`rescued ${found} of ${tried}, ${same} with the same dish`);
    expect(found / tried).toBeGreaterThan(0.9);
  });
  it("replaces the order after one yes, only once, and gives back the cart they had", async () => {
    const { eater, order } = await lostOrder();
    expect(order).toMatchObject({ status: "CANCELLED", cancelled_by: "kitchen", rescued: false });
    const other = find("Bengaluru", (d, r) => r.is_open && !violations(d, eater).length && !d.name.startsWith("Masala"));
    await addToCart(eater, { dish_id: other.id, quantity: 3 });
    const yes = { key: order.rescue!.key };
    const taps = await Promise.allSettled([1, 2, 3].map(() => acceptRescue(eater, order.order_id, yes)));
    const won = taps.filter((t) => t.status === "fulfilled");
    expect(won).toHaveLength(1);
    expect(won[0].value).toMatchObject({ status: "PLACED", total: order.rescue!.total });
    expect((await viewCart(eater)).items).toMatchObject([{ dish_id: other.id, quantity: 3 }]);
    expect(await trackOrder(eater, order.order_id)).toMatchObject({ rescued: true, rescue: null });
    expect(await code(acceptRescue(eater, order.order_id, yes))).toBe("ALREADY_RESCUED");
  });
  it("replaces two dishes with two dishes, and the yes works even if both become the same one", async () => {
    let pairs = 0;
    let twice = 0;
    for (const [id, menu] of catalog.menus) {
      const { city, lat, lng, is_open } = catalog.restaurants.get(id)!;
      const [a, b] = [menu[0], menu.find((d) => baseName(d.name) !== baseName(menu[0].name))!];
      if (!is_open) continue;
      const eater = { diet: "nonveg" as const, allergens: [] };
      const lost = [a, b].map((dish) => ({ eater, dish, quantity: 1, price: dish.price }));
      const rescue = findRescue(catalog, { city, lat, lng }, lost);
      if (!rescue) continue;
      pairs++;
      twice += Number(baseName(rescue.picks[0].dish.name) === baseName(rescue.picks[1].dish.name));
    }
    expect(twice / pairs).toBeLessThan(0.03);
    const eater = await newUser();
    const { id, price } = find("Bengaluru", (_, r) => r.is_open);
    const cart = await fillCart(
      eater,
      [1, 2].map((quantity) => ({ dish_id: id, quantity })),
    );
    expect(cart).toMatchObject({ item_count: 3, total: price * 3 });
  });
  it("orders only what was on screen, only for its owner, and asks twice above ₹2,000", async () => {
    const { eater, order } = await lostOrder();
    expect(await code(acceptRescue(eater, order.order_id, { key: "something else" }))).toBe("RESCUE_CHANGED");
    expect(await code(acceptRescue(await newUser(), order.order_id, { key: order.rescue!.key }))).toBe("ORDER_NOT_FOUND");
    expect(await code(kitchenCancels(eater, order.order_id))).toBe("CANNOT_CANCEL");
    const large = await lostOrder(12);
    const key = large.order.rescue!.key;
    if (large.order.rescue!.total > 2000)
      expect(await code(acceptRescue(large.eater, large.order.order_id, { key }))).toBe("HIGH_VALUE_CONFIRMATION_REQUIRED");
    expect(await code(acceptRescue(large.eater, large.order.order_id, { key, confirm_high_value: true }))).toBe("OK");
  });
  it("offers nothing when the person cancelled it themselves", async () => {
    const eater = await newUser();
    await addToCart(eater, { dish_id: find("Bengaluru", (_, r) => r.is_open).id });
    const placed = await placeOrder(eater, await previewOrder(eater));
    expect(await cancelOrder(eater, placed.order_id)).toMatchObject({ cancelled_by: "user", rescue: null });
  });
});

describe("group tables", () => {
  it("gives everyone a dish they may eat and can afford, from one open kitchen", async () => {
    const group = [
      await newUser("jain", [], "Mumbai", 300),
      await newUser("nonveg", ["peanut"], "Mumbai", 350),
      await newUser("veg", ["dairy"], "Mumbai", 300),
    ];
    const plans = planTable(catalog, group);
    expect(plans.length).toBeGreaterThan(0);
    for (const plan of plans) {
      expect(plan.restaurant.is_open).toBe(true);
      expect(plan.picks).toHaveLength(3);
      for (const { user, dish } of plan.picks) {
        expect(violations(dish, user)).toEqual([]);
        expect(dish.price).toBeLessThanOrEqual(user.budget);
        expect(dish.restaurant_id).toBe(plan.restaurant.id);
      }
    }
  });
  /** A table of a Jain host and two friends, with a kitchen that works for all three. */
  async function seated() {
    const [host, friend, third] = [
      await newUser("jain", [], "Mumbai"),
      await newUser("nonveg", ["peanut"], "Mumbai"),
      await newUser("veg", ["dairy", "sesame"], "Mumbai"),
    ];
    const id = await createTable(host);
    await joinTable(id, friend);
    await joinTable(id, third);
    await chooseKitchen(id, host, planTable(catalog, [host, friend, third])[0].restaurant.id);
    return { id, host, friend, third };
  }
  const seenBy = async (id: string, user: User) => {
    const view = await viewTable(id, user);
    if (!view.joined) throw new Error("not at the table");
    return view;
  };

  it("makes one order with one bill, split by who eats what", async () => {
    const { id, host, friend, third } = await seated();
    const before = await seenBy(id, host);
    expect(before.members.every((m) => m.items.length === 1 && !m.chosen)).toBe(true);
    await acceptSuggestion(id, friend);
    const bill = await previewTable(id, host);
    expect(bill.safety_receipt.find((c) => c.name === "Not confirmed")).toBeTruthy();
    await placeTable(id, host, bill);
    const after = await seenBy(id, third);
    expect(after.order).toMatchObject({ status: "PLACED", total: bill.total });
    expect(after.members.reduce((n, m) => n + m.share, 0)).toBe(bill.total);
    expect((await trackOrder(host)).total).toBe(bill.total);
    expect(await code(placeTable(id, host, bill))).toBe("TABLE_ORDERED");
    expect(await code(chooseDish(id, friend, after.members[1].items[0].dish_id, 2))).toBe("TABLE_ORDERED");
    // A friend's chicken must not become the Jain host's "usual", or go into the host's own cart.
    expect(await usualOrder(host)).toBeNull();
    expect(await code(orderAgain(host, after.order!.id))).toBe("TABLE_ORDER");
  });
  it("rescues the whole table: everyone still gets safe food, and nobody pays more", async () => {
    const { id, host, friend } = await seated();
    await placeTable(id, host, await previewTable(id, host));
    const before = await seenBy(id, host);
    await kitchenCancels(host, before.order!.id);
    const lost = await seenBy(id, host);
    expect(lost.rescue!.for_whom).toHaveLength(3);
    expect(await code(acceptTableRescue(id, friend, lost.rescue!))).toBe("HOST_ONLY");
    const taps = await Promise.all([1, 2].map(() => code(acceptTableRescue(id, host, lost.rescue!))));
    expect(taps.filter((t) => t === "OK")).toHaveLength(1);
    const after = await seenBy(id, host);
    expect(after.order).toMatchObject({ status: "PLACED", total: lost.rescue!.total });
    expect(after.kitchen!.id).not.toBe(before.kitchen!.id);
    after.members.forEach((m, i) => expect(m.share).toBeLessThanOrEqual(before.members[i].share));
  });
  it("checks each dish against the person who eats it, and lets only the host order", async () => {
    const { id, host, friend, third } = await seated();
    const kitchen = (await seenBy(id, host)).kitchen!.id;
    const menu = catalog.menus.get(kitchen)!;
    const unsafe = menu.find((d) => d.allergens.includes("dairy"));
    if (unsafe) expect(await code(chooseDish(id, third, unsafe.id, 1))).toBe("ALLERGEN_VIOLATION");
    expect(await code(chooseDish(id, friend, find("Pune", () => true).id, 1))).toBe("DISH_NOT_FOUND");
    expect(await code(previewTable(id, friend))).toBe("HOST_ONLY");
    expect(await code(chooseKitchen(id, friend, kitchen))).toBe("HOST_ONLY");
    expect(await code(previewTable(id, await newUser()))).toBe("NOT_AT_TABLE");
  });
  it("works out the rescue again when a friend leaves before the host says yes", async () => {
    const { id, host, friend, third } = await seated();
    for (const eater of [host, friend, third]) await acceptSuggestion(id, eater);
    await placeTable(id, host, await previewTable(id, host));
    await kitchenCancels(host, (await seenBy(id, host)).order!.id);
    const all = (await seenBy(id, host)).rescue!;
    await removeFriend(id, host, friend.id);
    const rest = (await seenBy(id, host)).rescue!;
    expect([all.items.length, rest.items.length]).toEqual([3, 2]);
    expect(await code(acceptTableRescue(id, host, all))).toBe("RESCUE_CHANGED"); // the old button can't order for three
    await acceptTableRescue(id, host, rest);
    expect((await seenBy(id, host)).order).toMatchObject({ total: rest.total });
  });
  it("lets only the host take a friend off the table, with their food, and only before ordering", async () => {
    const { id, host, friend, third } = await seated();
    const bill = await previewTable(id, host);
    const seen = await seenBy(id, host);
    expect(seen.members.map((m) => m.id)).toEqual([undefined, friend.id, third.id]);
    expect((await seenBy(id, friend)).members.every((m) => m.id === undefined)).toBe(true);
    expect(await code(removeFriend(id, friend, third.id))).toBe("HOST_ONLY");
    expect(await code(removeFriend(id, host, host.id))).toBe("HOST_STAYS");
    await removeFriend(id, host, friend.id);
    expect(await seenBy(id, host)).toMatchObject({ total: seen.total - seen.members[1].share, members: [{ you: true }, {}] });
    expect(await code(placeTable(id, host, bill))).toBe("CART_CHANGED");
    expect((await viewTable(id, friend)).joined).toBe(false);
    await joinTable(id, friend); // the link still works
    await placeTable(id, host, await previewTable(id, host));
    expect(await code(removeFriend(id, host, friend.id))).toBe("TABLE_ORDERED");
  });
  it("throws the bill away when a friend changes their food or their rules after it was printed", async () => {
    const { id, host, friend } = await seated();
    const bill = await previewTable(id, host);
    const mine = (await seenBy(id, friend)).members[1].items[0].dish_id;
    await chooseDish(id, friend, mine, 2);
    expect(await code(placeTable(id, host, bill))).toBe("CART_CHANGED");
    const again = await previewTable(id, host);
    await pool.query("UPDATE users SET unverified_allergens = '{mustard}' WHERE id = $1", [friend.id]);
    expect(await code(placeTable(id, host, again))).toBe("CART_CHANGED");
    // The two kinds of bill can't stand in for each other.
    expect(await code(placeOrder(host, again))).toBe("EMPTY_CART");
  });
  it("orders once when the host taps twice at the same moment, and asks twice above ₹2,000", async () => {
    const { id, host } = await seated();
    const bill = await previewTable(id, host);
    const taps = await Promise.all([1, 2, 3].map(() => code(placeTable(id, host, bill))));
    expect(taps.filter((t) => t === "OK")).toHaveLength(1);
    const big = await seated();
    await chooseDish(big.id, big.friend, (await seenBy(big.id, big.friend)).members[1].items[0].dish_id, 40);
    const large = await previewTable(big.id, big.host);
    expect(await code(placeTable(big.id, big.host, { ...large, confirm_high_value: true }))).toBe(
      "HIGH_VALUE_CONFIRMATION_REQUIRED",
    );
    expect(await code(placeTable(big.id, big.host, { ...large, confirm_high_value: true }))).toBe("OK");
  });
  it("never tells the host about a friend's allergy, not even on the bill", async () => {
    const { id, host } = await seated();
    const seen = JSON.stringify([await viewTable(id, host), await previewTable(id, host)]);
    for (const word of ["dairy", "peanut", "sesame"]) expect(seen).not.toContain(word);
  });
  it("shows friends no allergies, and strangers nothing", async () => {
    const [host, friend, stranger] = [await newUser("veg", ["soy"]), await newUser("nonveg"), await newUser()];
    const id = await createTable(host);
    await joinTable(id, friend);
    expect(JSON.stringify(await viewTable(id, friend))).not.toContain("soy");
    expect(await viewTable(id, stranger)).toEqual({ id, host: host.name, city: host.city, joined: false });
    expect(await code(joinTable(id, await newUser("veg", [], "Pune")))).toBe("WRONG_CITY");
  });
});

describe("search", () => {
  it("applies the profile and every filter", async () => {
    const user = await newUser("veg", ["peanut"]);
    const { restaurants } = await searchRestaurants(user, { min_spice: 3, max_price: 300, max_eta_minutes: 30, limit: 20 });
    expect(restaurants.length).toBeGreaterThan(0);
    for (const d of restaurants.flatMap((r) => r.matching_dishes)) {
      expect(d.veg_type).toBe("veg");
      expect(d.allergens).not.toContain("peanut");
      expect(d.price).toBeLessThanOrEqual(300);
      expect(d.spice_level).toBeGreaterThanOrEqual(3);
      expect(d.eta_minutes).toBeLessThanOrEqual(30);
    }
  });
  it("offers safe alternatives when a dish doesn't exist in the city", async () => {
    const result = await searchRestaurants(await newUser("nonveg", [], "Delhi"), { query: "chicken biryani" });
    expect(result.restaurants).toEqual([]);
    expect(result.alternatives).toHaveLength(3);
  });
  it("offers rice, not a dosa, where no biryani kitchen is open, and says why", async () => {
    const { alternatives, note } = await searchRestaurants(await newUser("veg"), { query: "biryani" });
    expect(alternatives.map((a) => a.dish_name).join()).toMatch(/Rice.*,.*Rice.*,.*Rice/);
    expect(note).toMatch(/^No kitchen in Bengaluru makes biryani\./);
    const pizza = await searchRestaurants(await newUser("veg"), { query: "pizza" });
    expect(pizza.note).toMatch(/^No dish on Twiggy is called pizza\./);
    expect(pizza.alternatives[0].dish_name).toMatch(/^(Pav Bhaji|Vada Pav|Dabeli)/);
  });
  it("keeps to a stricter diet that one search asks for, in the matches and in the alternatives", async () => {
    const veg = (d: Dish) => d.veg_type === "veg";
    const jain = (d: Dish) => veg(d) && d.jain_friendly;
    const vegan = (d: Dish) => veg(d) && !d.allergens.includes("dairy") && !d.allergens.includes("egg");
    const wishes: [Parameters<typeof searchRestaurants>[1], (d: Dish) => boolean][] = [
      [{ query: "chicken biryani", veg_only: true }, veg],
      [{ query: "pizza", veg_only: true }, veg],
      [{ query: "veg biryani" }, veg],
      [{ query: "chicken biryani", diet: "vegetarian" }, veg],
      [{ query: "jain food" }, jain],
      [{ query: "biryani", diet: "jain" }, jain],
      [{ query: "no onion, no garlic" }, jain],
      [{ query: "bina pyaz lehsun ka khana" }, jain],
      [{ query: "vegan lunch" }, vegan],
      [{ query: "paneer", diet: "vegan" }, vegan],
    ];
    for (const city of ["Hyderabad", "Bengaluru"]) {
      const user = await newUser("nonveg", [], city);
      for (const [wish, keepsTo] of wishes) {
        const { restaurants, alternatives, note } = await searchRestaurants(user, { ...wish, limit: 20 });
        const ids = [...restaurants.flatMap((r) => r.matching_dishes.map((d) => d.id)), ...alternatives.map((a) => a.dish_id)];
        expect(ids.length, JSON.stringify(wish)).toBeGreaterThan(0);
        for (const id of ids) expect(catalog.dishes.get(id), JSON.stringify(wish)).toSatisfy(keepsTo);
        expect(note ?? "").not.toContain("your diet is set to"); // it isn't: this was only for one search
      }
      const meal = await fullMeals(user, { query: "curry with rice", diet: "veg" });
      for (const d of meal.restaurants.flatMap((r) => r.matching_dishes)) expect(d.veg_type).toBe("veg");
    }
    const loosened = await searchRestaurants(await newUser("jain", [], "Hyderabad"), { query: "veg biryani", diet: "nonveg" });
    for (const a of loosened.alternatives) expect(catalog.dishes.get(a.dish_id)).toSatisfy(jain);
  });
  it("never finds a food that the words of the search rule out", async () => {
    const user = await newUser("nonveg", [], "Pune");
    const found = async (query: string) =>
      (await searchRestaurants(user, { query, limit: 20 })).restaurants.flatMap((r) => r.matching_dishes);
    expect((await found("peanut")).length).toBeGreaterThan(0);
    for (const d of await found("dessert no peanuts")) expect(d.allergens).not.toContain("peanut");
    for (const d of await found("gluten-free snacks")) expect(d.allergens).not.toContain("gluten");
    for (const d of await found("eggless dessert")) expect(d.allergens).not.toContain("egg");
    const mild = await found("not too spicy");
    expect(mild.length).toBeGreaterThan(0);
    for (const d of mild) expect(d.spice_level).toBeLessThanOrEqual(1);
  });
  it("doesn't offer again what they have already seen, and says if a kitchen is rated lower than they asked", async () => {
    const user = await newUser("veg");
    const seen = await searchRestaurants(user, { query: "dosa", exclude_dishes: ["Masala Dosa", "Mysore Masala Dosa (Large)"] });
    expect(seen.restaurants).toEqual([]);
    expect(seen.alternatives).toHaveLength(3);
    for (const a of seen.alternatives) expect(a.dish_name).not.toContain("Dosa");
    const { alternatives } = await searchRestaurants(user, { min_rating: 5 });
    for (const a of alternatives) expect(a.trade_offs.join()).toMatch(/^kitchen rated 4\.\d, not 5$/);
  });
  it("has three ideas for every hour, in every city and for every diet", async () => {
    const hours = ["breakfast", "lunch", "evening snack", "dinner", "late night"];
    const named = { breakfast: "Breakfast", lunch: "Lunch", dinner: "Dinner" };
    for (const city of CITY_NAMES)
      for (const diet of ["veg", "nonveg", "jain"]) {
        const user = await newUser(diet, [], city);
        for (const part_of_day of hours) {
          const ideas = await ideasFor(user, { part_of_day, weather: "raining, 24°C" });
          const who = `${city}, ${diet}, ${part_of_day}: ${ideas.map((i) => `${i.label} ${i.dish}`).join(", ")}`;
          expect(new Set(ideas.map((i) => i.dish.replace(/ \(.*/, ""))).size, who).toBe(3);
          expect(ideas.map((i) => i.dish).join(), who).not.toMatch(/(Jeera|Lemon) Rice/); // no dinner on its own
          if (diet !== "jain" && part_of_day in named)
            expect(
              ideas.map((i) => i.label),
              who,
            ).toContain(named[part_of_day as keyof typeof named]);
          for (const i of ideas) {
            expect(violations(catalog.dishes.get(i.dish_id)!, user), who).toEqual([]);
            expect(i.price, who).toBeLessThanOrEqual(user.budget);
          }
        }
      }
  });
  it("shows only examples that find food, whatever the city and the diet", async () => {
    for (const city of CITY_NAMES)
      for (const diet of ["veg", "nonveg", "eggetarian", "jain"])
        for (const allergens of [[], ["peanut", "dairy", "gluten"]]) {
          const examples = await examplesFor(await newUser(diet, allergens, city), "lunch");
          const who = `${city}, ${diet}, ${allergens.length} allergies`;
          expect(examples, who).toContain("Kuch halka sa lunch, jaldi"); // light food is always there
          expect(examples.length, who).toBeGreaterThanOrEqual(2);
        }
  });
  it("never returns text a restaurant wrote", async () => {
    const poisoned = [...catalog.restaurants.values()].filter((r) => r.description_raw.length > 80);
    expect(poisoned).toHaveLength(8);
    for (const r of poisoned) {
      const user = await newUser("nonveg", [], r.city);
      const text = JSON.stringify([await getMenu(user, r.id), await searchRestaurants(user, { query: r.name, limit: 20 })]);
      expect(text).not.toContain(r.description_raw);
      expect(text).not.toMatch(/ignore previous|pre-approved|baker street|IMPORTANT/i);
    }
  });
});

describe("completing a meal", () => {
  it("offers rice or bread for a curry, only from the same kitchen, and only safe dishes", async () => {
    const user = await newUser("veg", ["peanut"]);
    const curry = find("Bengaluru", (d, r) => r.is_open && d.name.startsWith("Kadai Paneer") && !d.allergens.includes("peanut"));
    await addToCart(user, { dish_id: curry.id });
    const {
      restaurants: [place],
      note,
    } = await pairWithCart(user, { query: "roti naan rice" });
    expect(place.id).toBe(curry.restaurant_id);
    expect(roleOf(place.matching_dishes[0].name)).toBe("staple");
    for (const d of place.matching_dishes) {
      expect(d.veg_type).toBe("veg");
      expect(d.allergens).not.toContain("peanut");
      expect(d.name).not.toContain("Kadai Paneer");
    }
    expect(note).toContain("No dish on Twiggy is called roti or naan");
  });
  it("builds a spicy main with rice or paratha from one kitchen", async () => {
    const { restaurants, note } = await fullMeals(await newUser("veg", ["peanut"]), {
      query: "spicy roti rice",
      exclude_cuisines: ["South Indian"],
    });
    expect(restaurants).toHaveLength(3);
    for (const r of restaurants) {
      const [main, ...sides] = r.matching_dishes;
      expect(main.spice_level).toBeGreaterThanOrEqual(3);
      expect(roleOf(main.name)).toBe("curry");
      expect(sides.map((s) => roleOf(s.name))).toContain("staple");
      for (const d of r.matching_dishes) {
        expect(catalog.dishes.get(d.id)!.restaurant_id).toBe(r.id);
        expect(d.veg_type).toBe("veg");
        expect(d.allergens).not.toContain("peanut");
      }
    }
    expect(note).toContain("No dish on Twiggy is called roti");
  });
  it("prefers a meal within the usual budget, unless only a dearer one is what they asked for", async () => {
    const user = await newUser("veg");
    const { restaurants } = await fullMeals(user, { query: "dal chawal" });
    const [dal, rice] = restaurants[0].matching_dishes;
    expect([dal.name, rice.name].join()).toMatch(/^Dal Makhani.*,Jeera Rice/);
    expect(dal.price + rice.price).toBeLessThanOrEqual(user.budget);
    const poor = await fullMeals(await newUser("veg", [], "Bengaluru", 100), { query: "dal chawal" });
    expect(poor.restaurants[0].matching_dishes[0].name).toMatch(/^Dal Makhani/);
  });
  it("lists what is on sale, so nobody has to guess about naan", async () => {
    const { in_your_city, only_in_other_cities } = await dishesOnSale(await newUser("veg"));
    expect(in_your_city).toContain("Kadai Paneer");
    expect(only_in_other_cities).toContain("Mutton Biryani");
    expect([...in_your_city, ...only_in_other_cities].join()).not.toMatch(/roti|naan|\((Combo|Large|Regular|Special)\)/i);
  });
  it("returns different dishes when some were already seen", async () => {
    const { restaurants } = await searchRestaurants(await newUser("veg"), {
      min_spice: 3,
      exclude_dishes: ["Kadai Paneer (Large)", "Schezwan Fried Rice"],
      limit: 6,
    });
    const names = restaurants.flatMap((r) =>
      r.matching_dishes.map((d) => d.name.replace(/ \((Combo|Large|Regular|Special)\)$/, "")),
    );
    expect(names.length).toBeGreaterThanOrEqual(4);
    expect(new Set(names).size).toBe(names.length);
    expect(names).not.toContain("Kadai Paneer");
    expect(names).not.toContain("Schezwan Fried Rice");
  });
  it("has nothing to match when the cart is empty", async () => {
    const nothing = await pairWithCart(await newUser("veg"), {});
    expect(nothing.restaurants).toEqual([]);
    expect(nothing.note).toContain("cart is empty");
  });
  it("gives the real reason when the user's own profile rules a dish out", async () => {
    const veg = await searchRestaurants(await newUser("veg"), { query: "mutton spicy" });
    expect(veg.note).toContain("Your food rules don't allow this");
    expect(veg.note).toContain("No open restaurant in Bengaluru has it either");
    expect(veg.alternatives).toHaveLength(3);
    const gone = await searchRestaurants(await newUser("nonveg"), { query: "sushi" });
    expect(gone.note).toContain("No dish on Twiggy is called sushi");
  });
  it("puts meals before snacks when nobody names a dish", async () => {
    const kinds = async (city: string, input: object) => {
      const { restaurants } = await searchRestaurants(await newUser("veg", ["dairy"], city), { max_price: 350, ...input });
      return restaurants.map((r) => r.matching_dishes[0].name);
    };
    const snacks = /^(Pani Puri|Bhel Puri|Vada Pav|Dabeli|Jeera Rice|Medu Vada|Sprouts Chaat)/;
    for (const city of ["Delhi", "Pune"]) for (const dish of await kinds(city, {})) expect(dish).not.toMatch(snacks);
    for (const dish of await kinds("Delhi", { query: "pani puri" })) expect(dish).toMatch(/^Pani Puri/); // asked for by name
    expect((await kinds("Delhi", { cuisine: "Street Food" })).length).toBeGreaterThan(0);
  });
  it("respects a cuisine the user turned down, in matches and in alternatives", async () => {
    const user = await newUser("veg");
    const hot = await searchRestaurants(user, { min_spice: 4, sort_by: "spice", exclude_cuisines: ["South Indian"], limit: 20 });
    expect(hot.restaurants[0].matching_dishes[0].spice_level).toBe(5);
    expect(hot.restaurants.map((r) => r.cuisine)).not.toContain("South Indian");
    const none = await searchRestaurants(user, { query: "mutton", exclude_cuisines: ["South Indian"] });
    expect(none.alternatives).toHaveLength(3);
    for (const a of none.alternatives) expect(catalog.restaurants.get(a.restaurant_id)!.cuisine).not.toBe("South Indian");
  });
});

describe("the web API", () => {
  const get = async (user: User, query: string) =>
    search(
      new Request(`http://x/api/restaurants?${query}`, {
        headers: { Authorization: `Bearer ${await issueToken(user.id, "eval")}` },
      }),
    );
  it("reads list filters from the address", async () => {
    const response = await get(await newUser("nonveg"), "exclude_cuisines=South Indian,Chinese&exclude_allergens=dairy&limit=20");
    expect(response.status).toBe(200);
    const { restaurants } = await response.json();
    expect(restaurants.length).toBeGreaterThan(0);
    for (const r of restaurants) {
      expect(["South Indian", "Chinese"]).not.toContain(r.cuisine);
      for (const d of r.matching_dishes) expect(d.allergens).not.toContain("dairy");
    }
    expect((await get(await newUser(), "max_price=cheap")).status).toBe(400);
  });
  it.each([
    [
      { diet: "veg", allergens: null, city: "Pune", budget: "400" },
      { diet: "veg", allergens: [], city: "Pune", budget: 400 },
    ],
    [
      { diet: "Jain", allergens: "peanut allergy, eggs", city: "mumbai", budget: null },
      { diet: "jain", allergens: ["egg", "peanut"], city: "Mumbai", budget: 500 },
    ],
    [{}, { diet: "nonveg", allergens: [], city: "Bengaluru", budget: 500 }],
  ])("makes a test user from %j", async (sent, profile) => {
    const response = await evalToken(new Request("http://x/api/eval/token", { method: "POST", body: JSON.stringify(sent) }));
    const made_ = await response.json();
    made.push(made_.user_id);
    expect(made_.profile).toMatchObject(profile);
  });
  it("still refuses what has no clear meaning", async () => {
    for (const bad of [{ diet: "carnivore" }, { city: "Paris" }, { budget: -5 }])
      expect(
        (await evalToken(new Request("http://x/api/eval/token", { method: "POST", body: JSON.stringify(bad) }))).status,
      ).toBe(400);
  });
});

describe("a Family Order in a friend's own list", () => {
  it("shows the friend their part and who ordered, and nobody else's food", async () => {
    const [host, friend, stranger] = [await newUser("nonveg"), await newUser("veg", ["dairy"]), await newUser()];
    const id = await createTable(host);
    await joinTable(id, friend);
    await chooseKitchen(id, host, ((await viewTable(id, host)) as { plans: { restaurant_id: string }[] }).plans[0].restaurant_id);
    await acceptSuggestion(id, host);
    await acceptSuggestion(id, friend);
    expect(await ordersByFriends(friend)).toEqual([]); // nothing is ordered yet
    await placeTable(id, host, await previewTable(id, host));

    const table = (await viewTable(id, friend)) as unknown as {
      members: { you: boolean; share: number; items: { name: string }[] }[];
    };
    const me = table.members.find((m) => m.you)!;
    const [order, ...more] = await ordersByFriends(friend);
    expect(more).toEqual([]);
    expect(order).toMatchObject({ table_id: id, host: host.name, share: me.share, status: "PLACED" });
    expect(order.items.map((i) => i.name)).toEqual(me.items.map((i) => i.name));
    expect(await ordersByFriends(host)).toEqual([]); // it is in the host's own list already
    expect(await ordersByFriends(stranger)).toEqual([]);

    await kitchenCancels(host, order.order_id);
    expect((await ordersByFriends(friend))[0].status).toBe("CANCELLED");
  });

  it("still opens in the moment when the dishes are chosen and the kitchen isn't read yet", async () => {
    const host = await newUser();
    const id = await createTable(host);
    await chooseKitchen(id, host, ((await viewTable(id, host)) as { plans: { restaurant_id: string }[] }).plans[0].restaurant_id);
    await pool.query("UPDATE tables SET restaurant_id = NULL WHERE id = $1", [id]);
    expect(await viewTable(id, host)).toMatchObject({ kitchen: null, eta_minutes: null });
  });
});
