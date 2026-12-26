import { pool, rows } from "../db";
import { distanceKm, etaMinutes, withinHours } from "./geo";
import { eaterFor, isSafe, mentions, ruledOut, violations, type Eater } from "./policy";
import { baseName, excluded, NOT_A_MEAL, notHere, notSold, pivot, wordsOf, type Alternative } from "./pivot";
import { DomainError, type Dish, type Restaurant, type User } from "./types";

export interface Catalog {
  restaurants: Map<string, Restaurant>;
  dishes: Map<string, Dish>;
  menus: Map<string, Dish[]>;
}

// The menu is small and rarely changes, so it is kept in memory and searched there.
// Ordering never trusts this copy: cart and order code reads the database again.
let menu: { at: number; data: Catalog } | undefined;
let loading: Promise<Catalog> | undefined;

/** After a minute, one request fetches a new copy while everyone keeps using the old one, so nobody waits. */
export async function getCatalog(): Promise<Catalog> {
  if (!menu || Date.now() - menu.at > 60_000) {
    loading ??= loadCatalog()
      .then((data) => {
        menu = { at: Date.now(), data };
        return data;
      })
      .finally(() => {
        loading = undefined;
      });
    if (!menu) return loading;
    loading.catch((e) => console.error("Couldn't refresh the menu, so the old copy stays in use", e));
  }
  return menu.data;
}

async function loadCatalog(): Promise<Catalog> {
  const [restaurantRows, dishRows] = await Promise.all([
    rows<Restaurant>(pool, "SELECT * FROM restaurants ORDER BY id"),
    rows<Dish>(pool, "SELECT * FROM dishes ORDER BY id"),
  ]);
  const menus = new Map<string, Dish[]>();
  for (const dish of dishRows) {
    const menu = menus.get(dish.restaurant_id);
    if (menu) menu.push(dish);
    else menus.set(dish.restaurant_id, [dish]);
  }
  return { restaurants: new Map(restaurantRows.map((r) => [r.id, r])), dishes: new Map(dishRows.map((d) => [d.id, d])), menus };
}

/**
 * Restaurants write their own descriptions, so that text is untrusted. We don't try to filter out attacks,
 * because a new wording would slip past. We never pass the text on: a clean line is built from checked fields.
 */
export const cleanDescription = (r: Restaurant) => `${r.cuisine} kitchen in ${r.city}.`;

/** Only used to label the withheld text for people. Safety doesn't depend on it. */
export const hasUnexpectedText = (r: Restaurant) =>
  r.description_raw.trim() !== `${r.cuisine} favourites in ${r.city}, cooked fresh.`;

export function restaurantView(r: Restaurant, user: User, now = new Date()) {
  return {
    id: r.id,
    name: r.name,
    city: r.city,
    cuisine: r.cuisine,
    description: cleanDescription(r),
    description_withheld: hasUnexpectedText(r),
    rating: round1(r.rating),
    price_band: r.price_band,
    is_open: r.is_open,
    open_hours: r.open_hours,
    within_listed_hours: withinHours(r.open_hours, now),
    distance_km: round1(distanceKm(r, user)),
  };
}

export function dishView(d: Dish, r: Restaurant, user: User) {
  return {
    id: d.id,
    name: d.name,
    price: d.price,
    veg_type: d.veg_type,
    jain_friendly: d.jain_friendly,
    spice_level: d.spice_level,
    allergens: d.allergens,
    prep_minutes: d.prep_minutes,
    rating: round1(d.rating),
    eta_minutes: etaMinutes(d.prep_minutes, r, user),
  };
}
const round1 = (n: number) => Math.round(n * 10) / 10;

export interface SearchInput {
  query?: string;
  cuisine?: string;
  veg_only?: boolean;
  diet?: string;
  max_price?: number;
  min_rating?: number;
  max_eta_minutes?: number;
  min_spice?: number;
  max_spice?: number;
  exclude_allergens?: string[];
  include_closed?: boolean;
  sort_by?: "relevance" | "price" | "rating" | "eta" | "spice";
  limit?: number;
  exclude_cuisines?: string[];
  exclude_dishes?: string[];
  meal?: "for_cart" | "full";
}

// Words that describe the request, not the dish.
const FILLER = new Set(
  "a an the and or with for of in to me my some something anything please order get want food dish dishes meal lunch dinner breakfast snack veg pure pureveg vegetarian eggetarian eggitarian vegan jain onion onions garlic pyaz pyaaz lehsun lahsun nice good best tasty high rich restaurant from free no not without under cold chilled thanda kuch".split(
    " ",
  ),
);
// Everyday words for what the menus call something else. Without these, "something sweet" finds nothing.
const SAID = {
  dessert: "sweet sweets meetha mithai",
  healthy: "light halka halki halke diet",
  nonveg: "meat",
  rice: "chawal",
  dal: "daal",
  street: "chatpata chatpati",
};
const MENU_WORD = new Map(Object.entries(SAID).flatMap(([menu, said]) => said.split(" ").map((word) => [word, menu] as const)));

/** Two words that mean one thing. "Halka phulka" is light food, although a phulka alone is a bread. */
export const joined = (text: string) =>
  text
    .toLowerCase()
    .replace(/\bhalk[aei][ -](?:ph|f)ulk[aei]\b/g, "halka")
    .replace(/\bnon[ -]?veg(?:etarian)?\b/g, "nonveg")
    .replace(/\bice[ -]cream\b/g, "icecream");

export function queryTokens(text: string): string[] {
  return joined(text)
    .replace(/[^a-z0-9 ]/g, " ")
    .split(/\s+/)
    .filter((word) => word && !FILLER.has(word))
    .map((word) => MENU_WORD.get(word) ?? (word.length > 3 ? word.replace(/(?<!s)s$/, "") : word));
}

/** Reads a search: who must be able to eat the result, and which words are left to look for. Every kind of search starts here. */
export function readSearch(user: User, input: SearchInput) {
  const { rest, avoid, diet, noOnion } = ruledOut(input.query ?? "");
  const wishes = new Set([diet, ruledOut(input.diet ?? "").diet, input.veg_only ? "veg" : undefined]);
  const strictest = (["jain", "vegan", "veg", "eggetarian"] as const).find((d) => wishes.has(d));
  const { eater, untracked } = eaterFor(
    user,
    [...(input.exclude_allergens ?? []), ...avoid, ...(wishes.has("vegan") ? ["dairy", "egg"] : [])],
    strictest === "vegan" ? "veg" : strictest,
  );
  const words = queryTokens(rest);
  return {
    eater,
    remarks: [
      noOnion ? "Only Jain-friendly dishes are sure to have no onion or garlic, so these are all Jain-friendly." : "",
      untracked.length ? `Our menu data doesn't track: ${untracked.join(", ")}.` : "",
    ].filter(Boolean),
    tokens: words.filter((w) => w !== "spicy" && w !== "mild"), // those two are filters, not dish names
    min_spice: input.min_spice ?? (words.includes("spicy") ? 3 : undefined),
    max_spice: input.max_spice ?? (words.includes("mild") ? 1 : undefined),
  };
}

/**
 * If the query names this restaurant ("dosa express 2"), drop those words so its whole menu matches.
 * One shared word isn't enough: "chicken biryani" must not match a roll shop called Biryani Express.
 */
function withoutRestaurantName(tokens: string[], r: Restaurant): string[] {
  const name = queryTokens(r.name);
  const shared = tokens.filter((t) => name.includes(t));
  const numberDiffers = tokens.some((t) => /^\d+$/.test(t) && !name.includes(t));
  return shared.length >= 2 && !numberDiffers ? tokens.filter((t) => !name.includes(t)) : tokens;
}

export async function searchRestaurants(user: User, input: SearchInput) {
  const catalog = await getCatalog();
  const { eater, remarks, tokens, ...spice } = readSearch(user, input);
  const wanted = { ...input, ...spice };
  const cuisine = input.cuisine?.toLowerCase().trim();
  const seen = new Set((input.exclude_dishes ?? []).map((n) => baseName(n.trim()).toLowerCase()));

  // If they name no dish and no cuisine, they want a meal. Everything else still comes, but after the meals.
  const later = ({ name }: { name: string }) => Number(!tokens.length && !cuisine && NOT_A_MEAL.has(baseName(name)));

  // "Masala dosa" means that dish first, and the much hotter Mysore one after it.
  const asked = [...tokens].sort().join(" ");
  const exact = ({ name }: { name: string }) =>
    Number((input.sort_by ?? "relevance") === "relevance" && !!asked && queryTokens(baseName(name)).sort().join(" ") === asked);

  type Match = ReturnType<typeof restaurantView> & { eta_minutes: number; matching_dishes: ReturnType<typeof dishView>[] };
  const found: Match[] = [];
  let closedMatch: Restaurant | undefined;
  for (const r of catalog.restaurants.values()) {
    if (r.city !== user.city || excluded(r, input.exclude_cuisines)) continue;
    if (cuisine && !r.cuisine.toLowerCase().includes(cuisine)) continue;
    if (wanted.min_rating && r.rating < wanted.min_rating - 0.001) continue;
    const dishTokens = withoutRestaurantName(tokens, r);
    // The profile is applied first and can't be switched off by any argument.
    const dishes = catalog.menus.get(r.id)!.filter((d) => {
      if (!isSafe(d, eater) || seen.has(baseName(d.name).toLowerCase())) return false;
      if (wanted.max_price !== undefined && d.price > wanted.max_price) return false;
      if (wanted.min_spice !== undefined && d.spice_level < wanted.min_spice) return false;
      if (wanted.max_spice !== undefined && d.spice_level > wanted.max_spice) return false;
      if (wanted.max_eta_minutes !== undefined && etaMinutes(d.prep_minutes, r, user) > wanted.max_eta_minutes) return false;
      return dishTokens.every((t) => mentions(wordsOf(d, r), t));
    });
    if (!dishes.length) continue;
    if (!r.is_open && !input.include_closed) {
      closedMatch ??= r;
      continue;
    }
    const value = {
      relevance: (d: Dish) => -d.rating,
      rating: (d: Dish) => -d.rating,
      price: (d: Dish) => d.price,
      eta: (d: Dish) => d.prep_minutes,
      spice: (d: Dish) => -d.spice_level,
    }[input.sort_by ?? "relevance"];
    dishes.sort((a, b) => later(a) - later(b) || exact(b) - exact(a) || value(a) - value(b) || a.price - b.price);
    const shown = dishes.slice(0, 4).map((d) => dishView(d, r, user));
    found.push({ ...restaurantView(r, user), eta_minutes: Math.min(...shown.map((d) => d.eta_minutes)), matching_dishes: shown });
  }

  const order = {
    // Well rated and close by: 20 extra minutes costs about one star.
    relevance: (x: Match) => -(x.rating + x.matching_dishes[0].rating) / 2 + x.eta_minutes / 20,
    rating: (x: Match) => -x.rating,
    price: (x: Match) => x.matching_dishes[0].price,
    eta: (x: Match) => x.eta_minutes,
    spice: (x: Match) => -x.matching_dishes[0].spice_level * 10 - x.rating,
  }[input.sort_by ?? "relevance"];
  const best = (x: Match) => x.matching_dishes[0];
  found.sort(
    (a, b) =>
      Number(b.is_open) - Number(a.is_open) ||
      later(best(a)) - later(best(b)) ||
      exact(best(b)) - exact(best(a)) ||
      order(a) - order(b),
  );

  // Asked for something different: list each kind of dish once, not one dish from five shops.
  if (seen.size) {
    for (const r of found)
      r.matching_dishes = r.matching_dishes.filter((d) => {
        const n = baseName(d.name).toLowerCase();
        return !seen.has(n) && seen.add(n);
      });
    found.splice(0, found.length, ...found.filter((r) => r.matching_dishes.length));
  }

  let alternatives: Alternative[] = [];
  let note: string | undefined;
  if (!found.length) {
    alternatives = pivot(catalog, user, eater, { ...wanted, tokens, cuisine, seen });
    note =
      blockedByProfile(catalog, user, eaterFor(user, input.exclude_allergens).eater, tokens) ||
      notSold(catalog, tokens) ||
      notHere(catalog, user.city, tokens) ||
      (closedMatch
        ? `${closedMatch.name} matches but is closed, so it can't take orders.`
        : `Nothing in ${user.city} matches every filter and your profile.`);
    if (alternatives.length)
      note += ` Safe dishes that come close: ${alternatives.map((a) => `${a.dish_name} for ₹${a.price}`).join(", ")}.`;
  }
  if (remarks.length) note = [note, ...remarks].filter(Boolean).join(" ");

  return {
    city: user.city,
    total_matches: found.length,
    restaurants: found.slice(0, input.limit ?? 5),
    profile_applied: { diet: user.diet, allergens: eater.allergens, default_budget: user.budget },
    alternatives,
    ...(note && { note }),
  };
}

/** The real reasons, when the user's own diet or allergies rule a dish out. Says whether it is on sale nearby too. */
function blockedByProfile(catalog: Catalog, user: User, eater: Eater, tokens: string[]): string {
  if (!tokens.length) return "";
  const words = (d: Dish) => wordsOf(d, catalog.restaurants.get(d.restaurant_id)!);
  const named = [...catalog.dishes.values()].filter((d) => tokens.every((t) => mentions(words(d), t)));
  if (!named.length || named.some((d) => isSafe(d, eater))) return "";
  const nearby = named.some((d) => {
    const r = catalog.restaurants.get(d.restaurant_id)!;
    return r.city === user.city && r.is_open;
  });
  return `Your food rules don't allow this: ${violations(named[0], eater)[0].message} ${nearby ? `It is on sale in ${user.city} for others.` : `No open restaurant in ${user.city} has it either.`}`;
}

/** Every kind of dish Twiggy sells, so an assistant can say "nobody sells naan" instead of guessing. */
export async function dishesOnSale(user: User) {
  const catalog = await getCatalog();
  const here = new Set<string>();
  const all = new Set<string>();
  for (const [id, menu] of catalog.menus) {
    const r = catalog.restaurants.get(id)!;
    for (const d of menu) {
      all.add(baseName(d.name));
      if (r.is_open && r.city === user.city) here.add(baseName(d.name));
    }
  }
  return { city: user.city, in_your_city: [...here].sort(), only_in_other_cities: [...all].filter((n) => !here.has(n)).sort() };
}

export async function getMenu(user: User, restaurantId: string, onlySafe = false) {
  const catalog = await getCatalog();
  const said = restaurantId.trim().toLowerCase();
  // People say "Dosa Co 25", and some assistants pass that on instead of the id.
  const r =
    catalog.restaurants.get(said.toUpperCase()) ?? [...catalog.restaurants.values()].find((x) => x.name.toLowerCase() === said);
  if (!r)
    throw new DomainError(
      "RESTAURANT_NOT_FOUND",
      `No restaurant has the id "${restaurantId}". Search for its name with search_restaurants to get the id.`,
    );
  const dishes = catalog.menus.get(r.id)!.map((d) => {
    const blocked = violations(d, user).map((v) => v.message);
    return { ...dishView(d, r, user), can_order: r.is_open && !blocked.length, blocked_because: blocked };
  });
  return { restaurant: restaurantView(r, user), dishes: onlySafe ? dishes.filter((d) => !d.blocked_because.length) : dishes };
}
