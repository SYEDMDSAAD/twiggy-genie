import { connect, requirePerson } from "@/lib/auth";
import { body, route } from "@/lib/http";
import { passSchema } from "@/lib/schemas";

/** Connects a new assistant and returns its token. The token is shown once; only its hash is stored. */
export const POST = route(async (request) => {
  const user = await requirePerson(request);
  const pass = request.headers.get("content-type")?.includes("json") ? await body(request, passSchema) : { max_order: null };
  return Response.json({ token: await connect(user, pass) });
});
