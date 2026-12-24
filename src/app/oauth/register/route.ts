import { rateLimit } from "@/lib/http";
import { OAuthError, oauthRoute, preflight, registerClient } from "@/lib/oauth";

/** An assistant introduces itself. This gives it nothing yet: a person still has to say yes. */
export const POST = oauthRoute(async (request) => {
  try {
    rateLimit(request, "register", 30);
  } catch (e) {
    throw new OAuthError("temporarily_unavailable", (e as Error).message);
  }
  return registerClient((await request.json().catch(() => null)) ?? {});
}, 201);
export const OPTIONS = preflight;
