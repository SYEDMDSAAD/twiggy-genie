import { examplesFor, getMoment, ideasFor } from "@/lib/agent/moment";
import { requireUser } from "@/lib/auth";
import { usualOrder } from "@/lib/domain/orders";
import { route } from "@/lib/http";

/** The start screen: ideas for right now from the clock, the weather and past orders, and things to say. */
export const GET = route(async (request) => {
  const { user } = await requireUser(request);
  const [moment, usual] = await Promise.all([getMoment(user.city), usualOrder(user)]);
  const [ideas, examples] = await Promise.all([ideasFor(user, moment), examplesFor(user, moment.part_of_day)]);
  return Response.json({ moment, usual, ideas, examples });
});
