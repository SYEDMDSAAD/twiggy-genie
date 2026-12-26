import { z } from "zod";
import { requirePerson } from "@/lib/auth";
import { followOrdersOf } from "@/lib/follow";
import { body, route } from "@/lib/http";
import { publicKey, subscribe, unsubscribe } from "@/lib/push";

const device = z.object({ endpoint: z.string().max(1000) });

export const GET = route(async () => Response.json({ key: await publicKey() }));
export const POST = route(async (request) => {
  const user = await requirePerson(request);
  await subscribe(user.id, (await body(request, device)).endpoint);
  await followOrdersOf(request, user);
  return Response.json({ ok: true });
});
export const DELETE = route(async (request) => {
  const user = await requirePerson(request);
  await unsubscribe(user.id, (await body(request, device)).endpoint);
  return Response.json({ ok: true });
});
