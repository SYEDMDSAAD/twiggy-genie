import { requirePerson } from "@/lib/auth";
import { acceptRescue } from "@/lib/domain/orders";
import { startFollowing } from "@/lib/follow";
import { body, route } from "@/lib/http";
import { rescueSchema } from "@/lib/schemas";

/** The person's one yes to the replacement on their screen. */
export const POST = route(async (request, { params }: { params: Promise<{ id: string }> }) => {
  const user = await requirePerson(request);
  const order = await acceptRescue(user, (await params).id, await body(request, rescueSchema));
  startFollowing(request, user, order.order_id);
  return Response.json(order, { status: 201 });
});
