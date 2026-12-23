import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Header } from "@/components/header";
import { Table } from "@/components/table";
import { currentUser } from "@/lib/current-user";
import { CITIES } from "@/lib/domain/geo";
import { tableHost } from "@/lib/domain/tables";

export const metadata: Metadata = { title: "Join the table on Twiggy" };
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const host = await tableHost(id).catch(() => notFound());
  const user = await currentUser();
  return (
    <>
      <Header signedIn={!!user} />
      <Table id={id} host={host.name} city={host.city} areas={Object.keys(CITIES[host.city].areas)} signedIn={!!user} />
    </>
  );
}
