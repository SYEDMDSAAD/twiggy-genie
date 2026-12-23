import { cookies } from "next/headers";
import { SESSION_COOKIE, userForToken } from "./auth";

export async function currentUser() {
  return (await userForToken((await cookies()).get(SESSION_COOKIE)?.value)) ?? null;
}
