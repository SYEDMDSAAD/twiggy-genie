import { requirePerson } from "@/lib/auth";
import { acceptRescue } from "@/lib/domain/orders";
import { body, route } from "@/lib/http";
import { rescueSchema } from "@/lib/schemas";

/** The person's one yes to the replacement on their screen. */
export const POST = route(async (request, { params }: { params: Promise<{ id: string }> }) => {
  const user = await requirePerson(request);
  return Response.json(await acceptRescue(user, (await params).id, await body(request, rescueSchema)), { status: 201 });
});
