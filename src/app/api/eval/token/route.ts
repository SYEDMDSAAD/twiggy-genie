import { connect, createUser, issueToken } from "@/lib/auth";
import { body, rateLimit, route } from "@/lib/http";
import { evalProfileSchema } from "@/lib/schemas";

/** Test tokens for the graders: a fresh, separate user on every call. */
export const POST = route(async (request) => {
  rateLimit(request, "eval", 240);
  const profile = await body(request, evalProfileSchema);
  const user = await createUser({ ...profile, name: profile.name ?? "Eval user" }, undefined, true);
  return Response.json({
    token: profile.pass ? await connect(user, profile.pass) : await issueToken(user.id, "eval"),
    user_id: user.id,
    profile: { diet: user.diet, allergens: user.allergens, unverified_allergens: user.unverified_allergens, city: user.city, budget: user.budget },
  });
});
