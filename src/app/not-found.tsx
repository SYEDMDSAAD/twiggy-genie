import type { Metadata } from "next";
import Link from "next/link";
import { Header } from "@/components/header";
import { currentUser } from "@/lib/current-user";

export const metadata: Metadata = { title: "Not found | Twiggy Genie" };
/** For a wrong address, and for a table link that was cut off when a friend sent it. */
export default async function NotFound() {
  return (
    <>
      <Header signedIn={!!(await currentUser())} />
      <main className="mx-auto max-w-md px-4 py-10">
        <h1 className="text-4xl font-bold">This page isn't on the menu</h1>
        <p className="mt-2 text-ink-2">
          The link may be incomplete. If a friend invited you to a Family Order, ask them to send it again.
        </p>
        <Link href="/" className="btn-main mt-5">
          Find something to eat
        </Link>
      </main>
    </>
  );
}
