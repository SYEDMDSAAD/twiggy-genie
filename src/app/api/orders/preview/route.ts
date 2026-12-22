import { requireUser } from "@/lib/auth";
import { previewOrder } from "@/lib/domain/orders";
import { route } from "@/lib/http";

export const POST = route(async (request) => Response.json(await previewOrder((await requireUser(request)).user)));
