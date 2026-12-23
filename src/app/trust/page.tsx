import type { Metadata } from "next";
import { Header } from "@/components/header";
import { TrustLab } from "@/components/trust-lab";
import { currentUser } from "@/lib/current-user";

export const metadata: Metadata = { title: "Trust Lab: try to break Twiggy" };
export default async function Page() {
  return (
    <>
      <Header active="trust" signedIn={!!(await currentUser())} />
      <TrustLab />
    </>
  );
}
