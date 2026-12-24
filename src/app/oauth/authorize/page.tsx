import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Allow } from "@/components/allow";
import { Header } from "@/components/header";
import { currentUser } from "@/lib/current-user";
import { checkRequest, OAuthError } from "@/lib/oauth";

export const metadata: Metadata = { title: "Connect an assistant | Twiggy Genie" };
type Query = Record<string, string | string[] | undefined>;

export default async function Page({ searchParams }: { searchParams: Promise<Query> }) {
  const query = await searchParams;
  const checked = await checkRequest(query).catch((e) => {
    if (e instanceof OAuthError) return e;
    throw e;
  });
  const user = await currentUser();
  const request = Object.fromEntries(Object.entries(query).filter((x): x is [string, string] => typeof x[1] === "string"));
  if (!(checked instanceof OAuthError) && !user)
    redirect(`/?next=${encodeURIComponent(`/oauth/authorize?${new URLSearchParams(request)}`)}`);
  return (
    <>
      <Header active="connect" signedIn={!!user} />
      <main className="mx-auto max-w-lg px-4 py-10">
        {checked instanceof OAuthError ? (
          <>
            <h1 className="text-4xl font-bold">This sign-in link doesn't work</h1>
            <p className="mt-3 text-ink-2">{checked.message}</p>
          </>
        ) : (
          <Allow app={checked.client.name} goesTo={destination(checked.redirect_uri)} person={user!.name} request={request} />
        )}
      </main>
    </>
  );
}

/** An app can call itself anything, so the page also shows where the person is really sent. */
function destination(uri: string) {
  const { protocol, hostname } = new URL(uri);
  if (["localhost", "127.0.0.1", "[::1]"].includes(hostname)) return "an app on this computer";
  return protocol === "https:" ? hostname : `the ${protocol.slice(0, -1)} app on this device`;
}
