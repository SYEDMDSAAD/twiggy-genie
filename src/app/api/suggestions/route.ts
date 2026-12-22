import { getMoment, ideasFor } from "@/lib/agent/moment";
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
    const { restaurants } = await searchRestaurants(user, { ...idea.search, limit: 3 });
    const hit = restaurants.map((r) => ({ r, d: r.matching_dishes[0] })).find((x) => !seen.has(x.d.name));
    if (!hit) continue;
    seen.add(hit.d.name);
    ideas.push({ label: idea.label, dish: hit.d.name, restaurant: hit.r.name, price: hit.d.price, eta_minutes: hit.d.eta_minutes, prompt: `Order ${hit.d.name} from ${hit.r.name}` });
  }
  return Response.json({ moment, usual, ideas: ideas.slice(0, 3) });
});
