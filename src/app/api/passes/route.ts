import { requireUser } from "@/lib/auth";
import { listPasses } from "@/lib/domain/pass";
import { route } from "@/lib/http";

export const GET = route(async (request) => Response.json({ passes: await listPasses((await requireUser(request)).user) }));
