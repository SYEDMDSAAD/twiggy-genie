import { requireUser } from "@/lib/auth";
import { trackOrder } from "@/lib/domain/orders";
import { route } from "@/lib/http";

export const GET = route(async (request, { params }: { params: Promise<{ id: string }> }) =>
  Response.json(await trackOrder((await requireUser(request)).user, (await params).id)),
);
