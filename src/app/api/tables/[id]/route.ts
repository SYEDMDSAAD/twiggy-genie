import { z } from "zod";
import { dispatch } from "@/lib/agent/dispatch";
import { requirePerson, requireUser } from "@/lib/auth";
import {
  acceptSuggestion,
  acceptTableRescue,
  chooseDish,
  chooseKitchen,
  placeTable,
  previewTable,
  removeFriend,
  viewTable,
} from "@/lib/domain/tables";
import { startFollowing } from "@/lib/follow";
import { body, route } from "@/lib/http";
import { rescueSchema } from "@/lib/schemas";

type Params = { params: Promise<{ id: string }> };
export const GET = route(async (request, { params }: Params) => {
  const { user } = await requireUser(request);
  const table = await viewTable((await params).id, user);
  // The rider was asked for when the food was ordered. If that got lost, the host's page asks again.
  if (table.joined && table.you_host && table.order && !table.order.delivery && table.order.status !== "PLACED")
    void dispatch(user, table.order.id);
  return Response.json(table);
});

const action = z.discriminatedUnion("do", [
  z.object({ do: z.literal("kitchen"), restaurant_id: z.string().max(20) }),
  z.object({ do: z.literal("dish"), dish_id: z.string().max(20), quantity: z.number().int().min(0).max(50) }),
  z.object({ do: z.literal("accept") }),
  z.object({ do: z.literal("remove"), friend: z.uuid() }),
  z.object({ do: z.literal("bill") }),
  rescueSchema.extend({ do: z.literal("rescue") }),
  z.object({ do: z.literal("order"), confirmation_id: z.string().max(80), confirm_high_value: z.boolean().optional() }),
]);

/** Everything people do at a table. Only signed-in people: an assistant can't choose for the friends or order for the host. */
export const POST = route(async (request, { params }: Params) => {
  const user = await requirePerson(request);
  const { id } = await params;
  const input = await body(request, action);
  if (input.do === "bill") return Response.json(await previewTable(id, user));
  if (input.do === "kitchen") await chooseKitchen(id, user, input.restaurant_id);
  if (input.do === "dish") await chooseDish(id, user, input.dish_id, input.quantity);
  if (input.do === "remove") await removeFriend(id, user, input.friend);
  if (input.do === "accept") await acceptSuggestion(id, user);
  if (input.do === "order") await placeTable(id, user, input);
  if (input.do === "rescue") await acceptTableRescue(id, user, input);
  const table = await viewTable(id, user);
  if ((input.do === "order" || input.do === "rescue") && table.joined && table.order)
    startFollowing(request, user, table.order.id);
  return Response.json(table);
});
