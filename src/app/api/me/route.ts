import { requirePerson, requireUser, updateProfile } from "@/lib/auth";
import { usualOrder } from "@/lib/domain/orders";
import { body, route } from "@/lib/http";
import { profileSchema } from "@/lib/schemas";
import { publicUser } from "@/lib/session";

export const GET = route(async (request) => {
  const { user } = await requireUser(request);
  return Response.json({ user: publicUser(user), usual: await usualOrder(user) });
});
export const PUT = route(async (request) => {
  const user = await requirePerson(request);
  return Response.json({ user: publicUser(await updateProfile(user, await body(request, profileSchema))) });
});
