import { requireUser } from "@/lib/auth";
import { getMenu } from "@/lib/domain/catalog";
import { route } from "@/lib/http";

export const GET = route(async (request, { params }: { params: Promise<{ id: string }> }) => {
  const { user } = await requireUser(request);
  return Response.json(await getMenu(user, (await params).id));
});
