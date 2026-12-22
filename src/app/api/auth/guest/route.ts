import { createUser } from "@/lib/auth";
import { body, rateLimit, route } from "@/lib/http";
import { profileSchema } from "@/lib/schemas";
import { signedIn } from "@/lib/session";

/** A real, separate account without an email, so anyone can try Genie in one click. */
export const POST = route(async (request) => {
  rateLimit(request, "signup", 20);
  return signedIn(await createUser(await body(request, profileSchema)));
});
