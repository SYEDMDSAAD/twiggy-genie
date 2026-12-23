import { requireUser } from "@/lib/auth";
import { orderAgain } from "@/lib/domain/orders";
import { route } from "@/lib/http";

/** Fills the cart from an old order. Nothing is ordered until the user says yes to the new bill. */
export const POST = route(async (request, { params }: { params: Promise<{ id: string }> }) =>
  Response.json(await orderAgain((await requireUser(request)).user, (await params).id)),
);
