// Dinner Rescue: the kitchen dropped out, so find the same meal somewhere else. Nobody's food rules are relaxed, and nobody
// pays more for a dish than they already agreed to.
import type { Catalog } from "./catalog";
import { etaMinutes } from "./geo";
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

/** Pure, so it can be tested without a database. Null means that no single kitchen can replace the whole order fairly. */
export function findRescue(catalog: Catalog, to: Pick<User, "city" | "lat" | "lng">, lost: Lost[]): Rescue | null {
  if (!lost.length) return null;
  const from = catalog.restaurants.get(lost[0].dish.restaurant_id)!;
  const paid = lost.reduce((n, l) => n + l.price * l.quantity, 0);
  let best: (Rescue & { score: number }) | null = null;
  for (const restaurant of catalog.restaurants.values()) {
    if (restaurant.id === from.id || restaurant.city !== to.city || !restaurant.is_open) continue;
    const menu = catalog.menus.get(restaurant.id)!;
    const picks: Rescue["picks"] = [];
    let score = 0;
    for (const { eater, dish: old, quantity, price } of lost) {
      const isSame = (d: Dish) => baseName(d.name) === baseName(old.name);
      const closeness = (d: Dish) =>
        (isSame(d) ? 10 : 0) +
        (restaurant.cuisine === from.cuisine ? 2 : 0) -
        (d.veg_type === old.veg_type ? 0 : 2) -
        (NOT_A_MEAL.has(baseName(d.name)) === NOT_A_MEAL.has(baseName(old.name)) ? 0 : 4) - // a sweet is no dinner
        Math.abs(d.spice_level - old.spice_level) * 0.4 +
        d.rating / 5;
      const [dish] = menu.filter((d) => isSafe(d, eater) && d.price <= price).sort((a, b) => closeness(b) - closeness(a));
      if (!dish) break;
      score += closeness(dish) / lost.length;
      picks.push({ dish, quantity, replaces: old.name, same: isSame(dish) });
    }
    if (picks.length < lost.length) continue; // someone would go hungry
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
