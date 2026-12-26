import { z } from "zod";
import { requirePerson } from "@/lib/auth";
import { placeOrder, refuseApproval } from "@/lib/domain/orders";
import { startFollowing } from "@/lib/follow";
import { body, route } from "@/lib/http";

const answer = z.object({ approve: z.boolean(), confirm_high_value: z.boolean().optional() });

/** The person's answer to an assistant's bill. A yes orders at once, and only if the bill is still exactly the same. */
export const POST = route(async (request, { params }: { params: Promise<{ id: string }> }) => {
  const user = await requirePerson(request);
  const { id } = await params;
  const { approve, confirm_high_value } = await body(request, answer);
  if (approve) {
    const order = await placeOrder(user, { confirmation_id: id, confirm_high_value });
    startFollowing(request, user, order.order_id);
    return Response.json({ order }, { status: 201 });
  }
  await refuseApproval(user, id);
  return Response.json({ order: null });
});
