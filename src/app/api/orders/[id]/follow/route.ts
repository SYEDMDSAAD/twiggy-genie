import { DomainError } from "@/lib/domain/types";
import { follow, isOurs } from "@/lib/follow";
import { route } from "@/lib/http";

/** Only this server calls it, for itself. It stays open until the food has arrived. */
export const POST = route(async (request, { params }: { params: Promise<{ id: string }> }) => {
  const { id } = await params;
  if (!(await isOurs(id, request.headers.get("authorization"))))
    throw new DomainError("UNAUTHORIZED", "Only Twiggy can do this.");
  await follow(id);
  return Response.json({ ok: true });
});
