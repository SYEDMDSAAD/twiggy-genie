import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { listOrders, placeOrder } from "@/lib/domain/orders";
import { body, route } from "@/lib/http";

export const GET = route(async (request) => Response.json({ orders: await listOrders((await requireUser(request)).user) }));
export const POST = route(async (request) => {
  const { user, pass } = await requireUser(request);
  const input = await body(
    request,
    z.object({ confirmation_id: z.string().max(80), confirm_high_value: z.boolean().optional() }),
  );
  return Response.json(await placeOrder(user, input, undefined, pass), { status: 201 });
});
