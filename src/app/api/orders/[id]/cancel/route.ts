import { requireUser } from "@/lib/auth";
import { cancelOrder } from "@/lib/domain/orders";
import { route } from "@/lib/http";

export const POST = route(async (request, { params }: { params: Promise<{ id: string }> }) => {
  const { user, pass } = await requireUser(request);
  return Response.json(await cancelOrder(user, (await params).id, undefined, pass));
});
