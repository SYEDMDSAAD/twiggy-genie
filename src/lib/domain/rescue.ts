// Dinner Rescue: the kitchen dropped out, so find the same meal somewhere else. Nobody's food rules are relaxed, and nobody
// pays more for a dish than they already agreed to.
import type { Catalog } from "./catalog";
import { etaMinutes } from "./geo";
import { roleOf } from "./meal";
import { baseName, NOT_A_MEAL } from "./pivot";
import { isSafe, type Eater } from "./policy";
import type { Dish, Restaurant, User } from "./types";

/** One line of the lost order, and the person who was going to eat it. */
export interface Lost {
  eater: Eater;
  dish: Dish;
  quantity: number;
  /** What one plate cost on the bill they said yes to. */
  price: number;
}
export interface Rescue {
  restaurant: Restaurant;
  /** In the same order as the lost lines. */
  picks: { dish: Dish; quantity: number; replaces: string; same: boolean }[];
  total: number;
  saves: number;
  eta: number;
}

const sameKind = (a: Dish, b: Dish) => baseName(a.name) === baseName(b.name);
/** How well one dish stands in for another. The same dish wins, then the same part of a meal: a curry for a curry, rice for rice. */
const closeness = (d: Dish, old: Dish) =>
  (sameKind(d, old) ? 10 : 0) +
  (roleOf(d.name) === roleOf(old.name) ? 2 : 0) -
  (d.veg_type === old.veg_type ? 0 : 2) -
  (NOT_A_MEAL.has(baseName(d.name)) === NOT_A_MEAL.has(baseName(old.name)) ? 0 : 4) - // a sweet is no dinner
  Math.abs(d.spice_level - old.spice_level) * 0.4 +
  d.rating / 5;

/** Pure, so it can be tested without a database. Null means that no single kitchen can replace the whole order fairly. */
export function findRescue(catalog: Catalog, to: Pick<User, "city" | "lat" | "lng">, lost: Lost[]): Rescue | null {
  if (!lost.length) return null;
  const from = catalog.restaurants.get(lost[0].dish.restaurant_id)!;
  const paid = lost.reduce((n, l) => n + l.price * l.quantity, 0);
  let best: (Rescue & { score: number }) | null = null;
  for (const restaurant of catalog.restaurants.values()) {
    if (restaurant.id === from.id || restaurant.city !== to.city || !restaurant.is_open) continue;
    const menu = catalog.menus.get(restaurant.id)!;
    const options = lost.map((l) => menu.filter((d) => isSafe(d, l.eater) && d.price <= l.price));
    if (options.some((list) => !list.length)) continue; // someone would go hungry

    const picks: Rescue["picks"] = [];
    let score = restaurant.cuisine === from.cuisine ? 2 : 0;
    const exact = (i: number) => Number(options[i].some((d) => sameKind(d, lost[i].dish)));
    // Lines that this kitchen can replace exactly choose first, so that no other line takes their dish.
    for (const i of [...lost.keys()].sort((a, b) => exact(b) - exact(a))) {
      const { eater, dish: old, quantity } = lost[i];
      // Somebody who ordered two different dishes doesn't want one of them twice.
      const twice = (d: Dish) =>
        lost.some((l, j) => picks[j] && l.eater === eater && !sameKind(l.dish, old) && sameKind(picks[j].dish, d));
      const value = (d: Dish) => closeness(d, old) - (twice(d) ? 5 : 0);
      const dish = options[i].reduce((a, b) => (value(b) > value(a) ? b : a));
      score += value(dish) / lost.length;
      picks[i] = { dish, quantity, replaces: old.name, same: sameKind(dish, old) };
    }
    const eta = etaMinutes(Math.max(...picks.map((p) => p.dish.prep_minutes)), restaurant, to);
    score -= eta / 15; // they already waited once, so speed counts
    const total = picks.reduce((n, p) => n + p.dish.price * p.quantity, 0);
    if (!best || score > best.score) best = { restaurant, picks, total, saves: paid - total, eta, score };
  }
  return best;
}

/** Names exactly what was offered, so that a "yes" can't order something else if the menu changed in between. */
export const rescueKey = (r: Rescue) => [r.restaurant.id, ...r.picks.map((p) => `${p.dish.id}x${p.quantity}`), r.total].join("-");

export type RescueView = ReturnType<typeof rescueView>;
export function rescueView(r: Rescue) {
  const dishes = r.picks.map((p) => `${p.quantity} × ${p.dish.name}${p.same ? "" : ` instead of ${p.replaces}`}`).join(", ");
  return {
    key: rescueKey(r),
    restaurant: { id: r.restaurant.id, name: r.restaurant.name },
    items: r.picks.map(({ dish, quantity, replaces, same }) => ({
      dish_id: dish.id,
      name: dish.name,
      veg_type: dish.veg_type,
      price: dish.price,
      quantity,
      replaces,
      same_dish: same,
    })),
    total: r.total,
    saves: r.saves,
    eta_minutes: r.eta,
    ask_user: `The kitchen cancelled your order, and you pay nothing for it. ${r.restaurant.name} can make ${dishes} for ₹${r.total}${r.saves ? `, ₹${r.saves} less` : ", the same price"}, in about ${r.eta} minutes. Shall I put that in your cart?`,
  };
}
