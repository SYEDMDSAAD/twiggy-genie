import { z } from "zod";
import { requirePerson } from "@/lib/auth";
import { changePass } from "@/lib/domain/pass";
import { body, route } from "@/lib/http";

const action = z.object({ do: z.enum(["stop", "accept", "later", "ask"]) });

/** The person's taps on a connected assistant. The assistant itself is refused here. */
export const POST = route(async (request, { params }: { params: Promise<{ id: string }> }) => {
  const user = await requirePerson(request);
  return Response.json({ passes: await changePass(user, (await params).id, (await body(request, action)).do) });
});
