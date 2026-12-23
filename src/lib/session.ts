import { issueToken, SESSION_COOKIE } from "./auth";
import type { User } from "./domain/types";

const cookie = (value: string, maxAge: number) =>
  `${SESSION_COOKIE}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${process.env.COOKIE_SECURE === "true" ? "; Secure" : ""}`;

export async function signedIn(user: User): Promise<Response> {
  return Response.json(
    { user: publicUser(user) },
    { headers: { "Set-Cookie": cookie(await issueToken(user.id, "session"), 14 * 86400) } },
  );
}
export const signedOut = () => Response.json({ ok: true }, { headers: { "Set-Cookie": cookie("", 0) } });

export function publicUser(u: User) {
  return {
    id: u.id,
    name: u.name,
    email: u.email,
    diet: u.diet,
    allergens: u.allergens,
    unverified_allergens: u.unverified_allergens,
    city: u.city,
    address: u.address,
    budget: u.budget,
  };
}
