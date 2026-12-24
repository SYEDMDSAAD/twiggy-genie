import { z } from "zod";
import { requirePerson } from "@/lib/auth";
import { DomainError } from "@/lib/domain/types";
import { body, originOf, route } from "@/lib/http";
import { answerRequest, checkRequest, OAuthError } from "@/lib/oauth";
import { passSchema } from "@/lib/schemas";

const schema = z.object({
  request: z.record(z.string(), z.string().max(2000)),
  allow: passSchema.pick({ max_order: true }).nullable(),
});

/** The person's answer on the sign-in page. The whole request is checked again, because the page could have been changed. */
export const POST = route(async (request) => {
  const user = await requirePerson(request);
  const input = await body(request, schema);
  const checked = await checkRequest(input.request).catch((e) => {
    throw e instanceof OAuthError ? new DomainError("INVALID_REQUEST", e.message) : e;
  });
  return Response.json({ redirect: await answerRequest(user, checked, originOf(request), input.allow) });
});
