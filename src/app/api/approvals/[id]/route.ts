import { z } from "zod";
import { requirePerson } from "@/lib/auth";
import { placeOrder, refuseApproval } from "@/lib/domain/orders";
import { body, route } from "@/lib/http";

/** The person's answer to an assistant's bill. A yes orders at once, and only if the bill is still exactly the same. */
export const POST = route(async (request, { params }: { params: Promise<{ id: string }> }) => {
  const user = await requirePerson(request);
  const { id } = await params;
  const { approve } = await body(request, z.object({ approve: z.boolean() }));
  if (approve)
    return Response.json({ order: await placeOrder(user, { confirmation_id: id, confirm_high_value: true }) }, { status: 201 });
  await refuseApproval(user, id);
  return Response.json({ order: null });
});
