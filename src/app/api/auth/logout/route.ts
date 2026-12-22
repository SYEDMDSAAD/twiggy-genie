import { revokeToken, tokenFrom } from "@/lib/auth";
import { route } from "@/lib/http";
import { signedOut } from "@/lib/session";

export const POST = route(async (request) => {
  const token = tokenFrom(request);
  if (token) await revokeToken(token);
  return signedOut();
});
