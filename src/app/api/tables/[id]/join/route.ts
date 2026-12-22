import { requireUser } from "@/lib/auth";
import { joinTable, viewTable } from "@/lib/domain/tables";
import { route } from "@/lib/http";

export const POST = route(async (request, { params }: { params: Promise<{ id: string }> }) => {
  const { user } = await requireUser(request);
  const { id } = await params;
  await joinTable(id, user);
  return Response.json(await viewTable(id, user));
});
