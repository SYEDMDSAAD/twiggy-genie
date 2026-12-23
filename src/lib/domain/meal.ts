// "What goes with this?" A meal comes from one kitchen, so pairings only look at the menu of the restaurant in the cart.
import { pool } from "../db";
import { loadCart } from "./cart";
import { dishView, getCatalog, queryTokens, restaurantView, type SearchInput } from "./catalog";
import { etaMinutes } from "./geo";
import { baseName, excluded, isNear, notSold } from "./pivot";
import { eaterFor, isSafe, mentions } from "./policy";
import type { Dish, Restaurant, User } from "./types";

type Role = "curry" | "staple" | "side" | "sweet" | "full";
const ROLES: Record<Exclude<Role, "full">, string[]> = {
  curry: [
    "Butter Chicken",
    "Paneer Butter Masala",
    "Kadai Paneer",
    "Dal Makhani",
    "Rogan Josh",
    "Crab Masala",
    "Prawn Curry",
    "Chettinad Chicken",
    "Chilli Paneer",
    "Veg Manchurian",
    "Kung Pao Chicken",
  ],
  staple: ["Jeera Rice", "Aloo Paratha", "Lemon Rice", "Egg Fried Rice", "Schezwan Fried Rice", "Veg Hakka Noodles"],
  side: [
    "Medu Vada",
    "Idli Sambar",
    "Fish Fry",
    "Paneer Tikka Salad",
    "Sprouts Chaat",
    "Pani Puri",
    "Bhel Puri",
    "Dabeli",
    "Vada Pav",
  ],
  sweet: ["Gulab Jamun", "Rasmalai", "Fruit Custard", "Chocolate Brownie", "Peanut Chikki"],
};
/** Biryani, dosa or a thali is a meal by itself, so everything not listed counts as "full". */
export const roleOf = (name: string): Role =>
  (Object.keys(ROLES) as (keyof typeof ROLES)[]).find((role) => ROLES[role].includes(baseName(name))) ?? "full";

/** What to offer first. A curry needs rice or bread, and rice needs a curry. */
export function wantedRoles(inCart: Role[]): Role[] {
  if (inCart.includes("curry") && !inCart.includes("staple")) return ["staple", "side", "full", "curry", "sweet"];
  if (inCart.includes("staple") && !inCart.includes("curry")) return ["curry", "side", "full", "staple", "sweet"];
  return ["side", "sweet", "staple", "curry", "full"];
}

export async function pairWithCart(user: User, input: SearchInput) {
  const cart = await loadCart(pool, user);
  if (!cart.restaurant) {
    return {
      city: user.city,
      total_matches: 0,
      restaurants: [],
      profile_applied: { diet: user.diet, allergens: user.allergens, default_budget: user.budget },
      alternatives: [],
      note: "The cart is empty, so there is nothing to match yet. Ask which dish they mean.",
    };
  }
  const { restaurant } = cart;
  const catalog = await getCatalog();
  const { eater, untracked } = eaterFor(user, input.exclude_allergens);
  const have = new Set(cart.lines.map((l) => baseName(l.dish.name)));
  const roles = wantedRoles(cart.lines.map((l) => roleOf(l.dish.name)));

  const safe = catalog.menus
    .get(restaurant.id)!
    .filter(
      (d) =>
        isSafe(d, eater) &&
        !have.has(baseName(d.name)) &&
        !(input.veg_only && d.veg_type !== "veg") &&
        d.price <= (input.max_price ?? Infinity) &&
        etaMinutes(d.prep_minutes, restaurant, user) <= (input.max_eta_minutes ?? Infinity) &&
        d.spice_level >= (input.min_spice ?? 0) &&
        d.spice_level <= (input.max_spice ?? 5),
    );
  const tokens = queryTokens(input.query ?? "").filter((t) => t !== "spicy" && t !== "mild");
  const named = (d: Dish) => tokens.some((t) => mentions(d.name, t) || isNear(t, d.name));
  safe.sort(
    (a, b) =>
      Number(named(b)) - Number(named(a)) ||
      roles.indexOf(roleOf(a.name)) - roles.indexOf(roleOf(b.name)) ||
      b.rating - a.rating ||
      a.price - b.price,
  );

  // One size of each dish. Three sizes of Jeera Rice isn't a choice.
  const picks: Dish[] = [];
  for (const d of safe) if (picks.length < 5 && !picks.some((p) => baseName(p.name) === baseName(d.name))) picks.push(d);

  const dishes = picks.map((d) => dishView(d, restaurant, user));
  const missing = tokens.filter((t) => !picks.some((d) => mentions(d.name, t)));
  const notes = [
    dishes.length
      ? `These go with ${[...have].join(" and ")} and come from the same kitchen, ${restaurant.name}. Best fit first.`
      : `${restaurant.name} has nothing else that fits. One order comes from one restaurant.`,
    missing.length ? `${restaurant.name} has no ${missing.join(" or ")} that fits.` : "",
    notSold(catalog, missing),
    untracked.length ? `Our menu data doesn't track: ${untracked.join(", ")}.` : "",
  ];
  return {
    city: user.city,
    total_matches: dishes.length ? 1 : 0,
    restaurants: dishes.length
      ? [
          {
            ...restaurantView(restaurant, user),
            eta_minutes: Math.min(...dishes.map((d) => d.eta_minutes)),
            matching_dishes: dishes,
          },
        ]
      : [],
    profile_applied: { diet: user.diet, allergens: eater.allergens, default_budget: user.budget },
    alternatives: [],
    note: notes.filter(Boolean).join(" "),
  };
}

/** "Something spicy with roti and rice": a main plus rice or bread, all from one kitchen. */
export async function fullMeals(user: User, input: SearchInput) {
  const catalog = await getCatalog();
  const { eater, untracked } = eaterFor(user, input.exclude_allergens);
  const tokens = queryTokens(input.query ?? "").filter((t) => t !== "spicy" && t !== "mild");
  const asked = (d: Dish) => tokens.filter((t) => mentions(d.name, t) || isNear(t, d.name)).length;
  const minSpice = input.min_spice ?? (/spicy/i.test(input.query ?? "") ? 3 : 0);

  const meals: { r: Restaurant; main: Dish; sides: Dish[]; score: number }[] = [];
  for (const r of catalog.restaurants.values()) {
    if (r.city !== user.city || !r.is_open || excluded(r, input.exclude_cuisines)) continue;
    if (input.cuisine && !r.cuisine.toLowerCase().includes(input.cuisine.toLowerCase().trim())) continue;
    const safe = catalog.menus
      .get(r.id)!
      .filter(
        (d) =>
          isSafe(d, eater) &&
          !(input.veg_only && d.veg_type !== "veg") &&
          etaMinutes(d.prep_minutes, r, user) <= (input.max_eta_minutes ?? Infinity),
      );
    // The spice limit is about the main. Nobody means spicy rice.
    const main = safe
      .filter((d) => roleOf(d.name) === "curry" && d.spice_level >= minSpice && d.spice_level <= (input.max_spice ?? 5))
      .sort((a, b) => asked(b) - asked(a) || (minSpice ? b.spice_level - a.spice_level : 0) || b.rating - a.rating)[0];
    if (!main) continue;
    const sides: Dish[] = [];
    for (const d of safe.filter((d) => roleOf(d.name) === "staple").sort((a, b) => asked(b) - asked(a) || a.price - b.price)) {
      if (!sides.some((x) => baseName(x.name) === baseName(d.name)) && main.price + d.price <= (input.max_price ?? Infinity))
        sides.push(d);
    }
    if (sides.length)
      meals.push({ r, main, sides: sides.slice(0, 2), score: asked(main) + sides.reduce((n, d) => n + asked(d), 0) });
  }
  // Between equal matches, a meal within the usual budget comes first.
  const dear = (m: (typeof meals)[0]) => Number(m.main.price + m.sides[0].price > user.budget);
  meals.sort(
    (a, b) =>
      b.score - a.score ||
      dear(a) - dear(b) ||
      (minSpice ? b.main.spice_level - a.main.spice_level : 0) ||
      b.r.rating - a.r.rating,
  );
  const top = meals.slice(0, 3).map(({ r, main, sides }) => {
    const dishes = [main, ...sides].map((d) => dishView(d, r, user));
    return { ...restaurantView(r, user), eta_minutes: Math.max(...dishes.map((d) => d.eta_minutes)), matching_dishes: dishes };
  });
  const note = [
    top.length
      ? "Each restaurant lists a main, then rice or bread to go with it. Add the main and one side from the first restaurant."
      : `No open kitchen in ${user.city} has a main with rice or bread that fits.`,
    notSold(catalog, tokens),
  ]
    .filter(Boolean)
    .join(" ");
  return {
    city: user.city,
    total_matches: meals.length,
    restaurants: top,
    profile_applied: { diet: user.diet, allergens: eater.allergens, default_budget: user.budget },
    alternatives: [],
    note,
  };
}
