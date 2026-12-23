import { requireUser } from "@/lib/auth";
import { cancelOrder } from "@/lib/domain/orders";
import { route } from "@/lib/http";

export const POST = route(async (request, { params }: { params: Promise<{ id: string }> }) =>
  Response.json(await cancelOrder((await requireUser(request)).user, (await params).id)),
);
