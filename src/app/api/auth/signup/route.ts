import { createUser } from "@/lib/auth";
import { body, rateLimit, route } from "@/lib/http";
import { loginSchema, profileSchema } from "@/lib/schemas";
import { signedIn } from "@/lib/session";

export const POST = route(async (request) => {
  rateLimit(request, "signup", 20);
  const input = await body(request, profileSchema.extend(loginSchema.shape));
  return signedIn(await createUser(input, { email: input.email, password: input.password }));
});
