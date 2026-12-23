import { examplesFor, getMoment, ideasFor } from "@/lib/agent/moment";
import { requireUser } from "@/lib/auth";
import { searchRestaurants } from "@/lib/domain/catalog";
import { usualOrder } from "@/lib/domain/orders";
import { route } from "@/lib/http";

/** Ideas for right now, from the clock, the weather and past orders. Every dish has passed the user's own rules. */
export const GET = route(async (request) => {
  const { user } = await requireUser(request);
  const [moment, usual] = await Promise.all([getMoment(user.city), usualOrder(user)]);
  const ideas = [];
  const seen = new Set<string>();
  for (const idea of ideasFor(moment)) {
    const { restaurants } = await searchRestaurants(user, { ...idea.search, limit: 5 });
    const hit = restaurants.flatMap((r) => r.matching_dishes.map((d) => ({ r, d }))).find((x) => !seen.has(x.d.name));
    if (!hit) continue;
    seen.add(hit.d.name);
    ideas.push({
      label: idea.label,
      dish_id: hit.d.id,
      dish: hit.d.name,
      veg_type: hit.d.veg_type,
      restaurant: hit.r.name,
      price: hit.d.price,
      eta_minutes: hit.d.eta_minutes,
    });
    if (ideas.length === 3) break;
  }
  return Response.json({ moment, usual, ideas, examples: await examplesFor(user, moment.part_of_day) });
});
