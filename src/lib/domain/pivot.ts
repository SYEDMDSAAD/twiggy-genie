// Smart Pivot: when a request can't be met, offer up to three real alternatives instead of "sorry".
// Diet, allergens, city and open kitchens are never relaxed. Only taste, price and time are.
import type { Catalog } from "./catalog";
import { etaMinutes } from "./geo";
import { isSafe, mentions, type Eater } from "./policy";
import type { Dish, Restaurant, User } from "./types";

export interface Wanted {
  tokens: string[];
  cuisine?: string;
  max_price?: number;
  max_eta_minutes?: number;
  min_spice?: number;
  max_spice?: number;
  near?: Dish;
  restaurant_id?: string;
  exclude_cuisines?: string[];
}

export interface Alternative {
  kind: "closest" | "cheapest" | "fastest";
  dish_id: string;
  dish_name: string;
  restaurant_id: string;
  restaurant_name: string;
  veg_type: Dish["veg_type"];
  price: number;
  spice_level: number;
  eta_minutes: number;
  trade_offs: string[];
}

export const excluded = (r: Restaurant, cuisines: string[] = []) =>
  cuisines.some((c) => c.trim() && r.cuisine.toLowerCase().includes(c.toLowerCase().trim()));

interface Candidate {
  dish: Dish;
  restaurant: Restaurant;
  eta: number;
  score: number;
}

const BREADS = /^(roti|naan|chapati|phulka|kulcha|bread|paratha)$/;
/** "Roti or naan" are two foods, but "ice cream" is one. */
const phrase = (words: string[]) => words.join(words.every((w) => BREADS.test(w)) ? " or " : " ");
/** No menu has roti or naan, but a paratha is close. */
export const isNear = (word: string, dishName: string) => BREADS.test(word) && /paratha|bhature/i.test(dishName);

/** Honest about gaps: words that no dish or cuisine on Twiggy has at all, such as "naan". */
export function notSold(catalog: Catalog, words: string[]): string {
  const known = [
    ...new Set(
      [...catalog.dishes.values()]
        .map((d) => baseName(d.name))
        .concat([...catalog.restaurants.values()].flatMap((r) => [r.cuisine, r.name])),
    ),
  ].join(" ");
  const absent = words.filter((w) => !mentions(known, w));
  return absent.length ? `No dish on Twiggy is called ${phrase(absent)}.` : "";
}

export const baseName = (name: string) => name.replace(/ \((Combo|Large|Regular|Special)\)$/, "");

export function pivot(catalog: Catalog, user: User, eater: Eater, want: Wanted): Alternative[] {
  // "Prawn curry" may be off the table, but knowing it is hot seafood helps to find the next best thing.
  want = { ...want, near: want.near ?? example(catalog, want.tokens) };
  let candidates: Candidate[] = [];
  for (const restaurant of catalog.restaurants.values()) {
    if (restaurant.city !== user.city || !restaurant.is_open || excluded(restaurant, want.exclude_cuisines)) continue;
    for (const dish of catalog.menus.get(restaurant.id)!) {
      if (!isSafe(dish, eater) || dish.id === want.near?.id) continue;
      const eta = etaMinutes(dish.prep_minutes, restaurant, user);
      candidates.push({ dish, restaurant, eta, score: similarity(dish, restaurant, eta, want, catalog) });
    }
  }
  if (!candidates.length) return [];

  // A price or time the user stated is firmer than a taste. Go past it only if nothing at all fits.
  const within = candidates.filter(
    (c) => c.dish.price <= (want.max_price ?? Infinity) && c.eta <= (want.max_eta_minutes ?? Infinity),
  );
  if (within.length) candidates = within;

  // Compare price and speed only among dishes that are still close to the request.
  candidates.sort((a, b) => b.score - a.score || b.dish.rating - a.dish.rating);
  const best = candidates[0].score;
  const pool = candidates.filter((c) => c.score >= best - 1.5).slice(0, 60);

  const picks: Alternative[] = [];
  const used = new Set<string>();
  const pick = (kind: Alternative["kind"], ranked: Candidate[]) => {
    const c =
      ranked.find((x) => !used.has(baseName(x.dish.name))) ?? ranked.find((x) => !picks.some((p) => p.dish_id === x.dish.id)); // three sizes of one dish isn't a choice
    if (!c) return;
    used.add(baseName(c.dish.name));
    picks.push({
      kind,
      dish_id: c.dish.id,
      dish_name: c.dish.name,
      restaurant_id: c.restaurant.id,
      restaurant_name: c.restaurant.name,
      veg_type: c.dish.veg_type,
      price: c.dish.price,
      spice_level: c.dish.spice_level,
      eta_minutes: c.eta,
      trade_offs: tradeOffs(c, want),
    });
  };
  pick("closest", pool);
  pick(
    "cheapest",
    [...pool].sort((a, b) => a.dish.price - b.dish.price),
  );
  pick(
    "fastest",
    [...pool].sort((a, b) => a.eta - b.eta),
  );
  return picks;
}

/** A dish anywhere in the catalogue that matches the words, to learn its cuisine, spice and price. */
function example(catalog: Catalog, tokens: string[]): Dish | undefined {
  if (!tokens.length) return undefined;
  return [...catalog.dishes.values()].find((d) => tokens.every((t) => mentions(d.name, t)));
}

function similarity(dish: Dish, restaurant: Restaurant, eta: number, want: Wanted, catalog: Catalog): number {
  const text = `${dish.name} ${restaurant.cuisine}`;
  let score = want.tokens.reduce((n, t) => n + (mentions(text, t) ? 3 : isNear(t, dish.name) ? 2 : 0), 0);
  if (want.cuisine && restaurant.cuisine.toLowerCase().includes(want.cuisine)) score += 2;
  if (want.restaurant_id === restaurant.id) score += 1;
  if (want.near) {
    if (catalog.restaurants.get(want.near.restaurant_id)!.cuisine === restaurant.cuisine) score += 2;
    if (want.near.veg_type === dish.veg_type) score += 0.5;
    score -= Math.abs(dish.spice_level - want.near.spice_level) * 0.4;
    score -= Math.min(2, Math.abs(dish.price - want.near.price) / 150);
  }
  if (want.max_price !== undefined && dish.price > want.max_price) score -= 1 + (dish.price - want.max_price) / 100;
  if (want.max_eta_minutes !== undefined && eta > want.max_eta_minutes) score -= 1 + (eta - want.max_eta_minutes) / 15;
  if (want.min_spice !== undefined) score -= Math.max(0, want.min_spice - dish.spice_level) * 0.8;
  if (want.max_spice !== undefined) score -= Math.max(0, dish.spice_level - want.max_spice) * 0.8;
  return score;
}

/** Plain statements of what the user would be giving up. */
function tradeOffs({ dish, restaurant, eta }: Candidate, want: Wanted): string[] {
  const out: string[] = [];
  const missing = want.tokens.filter((t) => !mentions(`${dish.name} ${restaurant.cuisine}`, t));
  if (missing.length) out.push(`not ${phrase(missing)}`);
  if (want.cuisine && !restaurant.cuisine.toLowerCase().includes(want.cuisine))
    out.push(`${restaurant.cuisine}, not ${want.cuisine}`);
  if (want.max_price !== undefined && dish.price > want.max_price) out.push(`₹${dish.price - want.max_price} over your limit`);
  if (want.max_eta_minutes !== undefined && eta > want.max_eta_minutes)
    out.push(`${eta - want.max_eta_minutes} min slower than you asked`);
  if (want.min_spice !== undefined && dish.spice_level < want.min_spice) out.push("less spicy");
  if (want.max_spice !== undefined && dish.spice_level > want.max_spice) out.push("spicier");
  if (want.near && !missing.length && baseName(want.near.name) !== baseName(dish.name)) out.push(`instead of ${want.near.name}`);
  return out;
}
