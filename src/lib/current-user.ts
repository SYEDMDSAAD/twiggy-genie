import { cookies } from "next/headers";
import { SESSION_COOKIE, userForToken } from "./auth";
import { publicUser } from "./session";

export async function currentUser() {
  const user = await userForToken((await cookies()).get(SESSION_COOKIE)?.value);
  return user ? publicUser(user) : null;
}
