import type { Metadata } from "next";
import { Connect } from "@/components/connect";
import { Header } from "@/components/header";
import { currentUser } from "@/lib/current-user";

export const metadata: Metadata = { title: "Connect your assistant to Twiggy" };
export default async function Page() {
  const signedIn = !!(await currentUser());
  return (
    <>
      <Header active="connect" signedIn={signedIn} />
      <Connect signedIn={signedIn} />
    </>
  );
}
