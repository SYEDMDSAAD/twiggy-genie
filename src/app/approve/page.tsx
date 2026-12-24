import type { Metadata } from "next";
import Link from "next/link";
import { Approval } from "@/components/approval";
import { Header } from "@/components/header";
import { currentUser } from "@/lib/current-user";

export const metadata: Metadata = { title: "Approve an order | Twiggy Genie" };
/** Where an assistant or a notification sends the person. */
export default async function Page() {
  const user = await currentUser();
  return (
    <>
      <Header active="approve" signedIn={!!user} />
      <main>
        {user ? (
          <Approval page />
        ) : (
          <div className="mx-auto max-w-md px-4 py-10">
            <h1 className="text-4xl font-bold">Log in to see this order</h1>
            <p className="mt-2 text-ink-2">Only you can approve it, signed in on Twiggy.</p>
            <Link href="/?next=/approve" className="btn-main mt-5">
              Log in
            </Link>
          </div>
        )}
      </main>
    </>
  );
}
