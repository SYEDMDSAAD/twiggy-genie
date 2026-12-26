// The first page: dishes to tap, and what each kitchen in this city has for this person. Food that breaks their rules counts as if
// it weren't there, so nobody gets hungry for something they can't have.
import { getCatalog, restaurantView } from "./catalog";
import { baseName } from "./dish-name";
import { etaMinutes } from "./geo";
import { isSafe } from "./policy";
import type { User } from "./types";

const KINDS = 18; // two or three full rows on a wide screen
export type Shop = Awaited<ReturnType<typeof shopWindow>>;

export async function shopWindow(user: User) {
  const { restaurants, menus } = await getCatalog();
  const all = [...restaurants.values()]
    .filter((r) => r.city === user.city)
    .map((r) => {
      const { id, name, cuisine, rating, is_open, open_hours, distance_km } = restaurantView(r, user);
      const safe = menus.get(r.id)!.filter((d) => isSafe(d, user));
      return {
        ...{ id, name, cuisine, rating, is_open, open_hours, distance_km },
        dishes: [...new Set(safe.sort((a, b) => b.rating - a.rating).map((d) => baseName(d.name)))],
        from_price: Math.min(...safe.map((d) => d.price)),
        eta_minutes: Math.min(...safe.map((d) => etaMinutes(d.prep_minutes, r, user))),
      };
    });

  // Open ones first, then well rated and close by, like the search.
  const kitchens = all
    .filter((k) => k.dishes.length)
    .sort((a, b) => Number(b.is_open) - Number(a.is_open) || b.rating - a.rating + (a.eta_minutes - b.eta_minutes) / 20);

  // Each picture shows once if possible: two biryani kitchens next to each other shouldn't look the same.
  const shown = new Set<string>();
  const pictured = kitchens.map((k) => {
    const picture = k.dishes.find((name) => !shown.has(name)) ?? k.dishes[0];
    shown.add(picture);
    return { ...k, picture };
  });

  // One dish from every cuisine, then a second one, and so on. So the first ones to see are all different.
  const byCuisine = new Map<string, Set<string>>();
  for (const { cuisine, dishes } of kitchens.filter((k) => k.is_open))
    byCuisine.set(cuisine, new Set([...(byCuisine.get(cuisine) ?? []), ...dishes]));
  const rows = [...byCuisine.values()].map((names) => [...names]);
  const kinds = Array.from({ length: Math.max(0, ...rows.map((r) => r.length)) }, (_, i) =>
    rows.flatMap((r) => r[i] ?? []),
  ).flat();

  return { kinds: kinds.slice(0, KINDS), kitchens: pictured, nothing_here: all.length - kitchens.length };
}
