import { requireUser } from "@/lib/auth";
import { createTable } from "@/lib/domain/tables";
import { rateLimit, route } from "@/lib/http";

export const POST = route(async (request) => {
  const { user } = await requireUser(request);
  rateLimit(request, "table", 10, user.id);
  return Response.json({ id: await createTable(user) });
});
