import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Header } from "@/components/header";
import { Orders } from "@/components/orders";
import { currentUser } from "@/lib/current-user";
import { listOrders, refusedBills } from "@/lib/domain/orders";

export const metadata: Metadata = { title: "Your orders | Twiggy Genie" };
const when = new Intl.DateTimeFormat("en-IN", {
  timeZone: "Asia/Kolkata",
  weekday: "short",
  day: "numeric",
  month: "short",
  hour: "numeric",
  minute: "2-digit",
});

export default async function Page() {
  const user = await currentUser();
  if (!user) redirect("/");
  const [orders, refused] = await Promise.all([listOrders(user), refusedBills(user)]);
  return (
    <>
      <Header active="orders" signedIn />
      <Orders
        orders={orders.map((order) => ({ order, when: when.format(new Date(order.placed_at)) }))}
        refused={refused.map((bill) => ({ bill, when: when.format(new Date(bill.refused_at)) }))}
      />
    </>
  );
}
