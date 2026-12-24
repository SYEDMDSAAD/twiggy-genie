import { requirePerson } from "@/lib/auth";
import { kitchenCancels } from "@/lib/domain/orders";
import { route } from "@/lib/http";

/** Demo only: plays the kitchen that drops out, so anyone can see Dinner Rescue. An assistant can't press it. */
export const POST = route(async (request, { params }: { params: Promise<{ id: string }> }) =>
  Response.json(await kitchenCancels(await requirePerson(request), (await params).id)),
);
