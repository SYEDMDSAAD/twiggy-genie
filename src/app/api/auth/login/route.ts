import { hashPassword, verifyPassword } from "@/lib/auth";
import { pool, row } from "@/lib/db";
import { DomainError, type User } from "@/lib/domain/types";
import { body, rateLimit, route } from "@/lib/http";
import { loginSchema } from "@/lib/schemas";
import { signedIn } from "@/lib/session";

const decoy = hashPassword("no account has this password");

export const POST = route(async (request) => {
  rateLimit(request, "login", 20);
  const { email, password } = await body(request, loginSchema);
  const user = await row<User & { password_hash: string }>(pool, "SELECT * FROM users WHERE email = $1", [
    email.trim().toLowerCase(),
  ]);
  // Always check a hash, so the response time doesn't reveal which emails have accounts.
  const ok = await verifyPassword(password, user?.password_hash ?? (await decoy));
  if (!user || !ok) throw new DomainError("BAD_LOGIN", "That email and password don't match.");
  return signedIn(user);
});
