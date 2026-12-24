import { requireUser } from "@/lib/auth";
import { waitingApproval } from "@/lib/domain/orders";
import { route } from "@/lib/http";

export const GET = route(async (request) => Response.json({ waiting: await waitingApproval((await requireUser(request)).user) }));
