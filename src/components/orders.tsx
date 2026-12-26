"use client";
import Link from "next/link";
import { useState } from "react";
import { api, rupees } from "@/lib/client";
import type { OrderView, RefusedBill } from "@/lib/domain/orders";
import type { SharedOrder } from "@/lib/domain/tables";
import { Notify } from "./notify";
import { isFinished, itemList, OrderDetails, Tracker } from "./food";
import { Review } from "./review";

/**
 * Everything ordered so far, whether Genie or another assistant placed it. Orders still on the way update live. Bills that the
 * person turned down are in the list as well, so nobody has to wonder whether their no was heard. So is food that a friend
 * ordered for them in a Family Order.
 */
export function Orders({
  orders,
  shared,
  refused,
}: {
  orders: { order: OrderView; when: string }[];
  shared: { order: SharedOrder; when: string }[];
  refused: { bill: RefusedBill; when: string }[];
}) {
  const [problem, setProblem] = useState<{ id: string; message: string }>();
  const [busy, setBusy] = useState(false);
  async function again(id: string) {
    setBusy(true);
    setProblem(undefined);
    try {
      await api(`/api/orders/${id}/again`, { method: "POST" });
      location.href = "/?bill"; // the bill is waiting there, checked again
    } catch (e) {
      setProblem({ id, message: (e as Error).message });
      setBusy(false);
    }
  }

  const onTheWay = orders.filter(({ order }) => !isFinished(order) || order.rescue);
  const sharedOnTheWay = shared.filter(({ order }) => !isFinished(order));
  const past = [
    ...orders
      .filter(({ order }) => isFinished(order) && !order.rescue)
      .map((o) => ({ ...o, bill: null, friends: null, at: o.order.placed_at })),
    ...shared
      .filter(({ order }) => isFinished(order))
      .map(({ order, when }) => ({ friends: order, when, bill: null, order: null, at: order.placed_at })),
    ...refused.map((r) => ({ ...r, order: null, friends: null, at: r.bill.refused_at })),
  ].sort((a, b) => b.at.localeCompare(a.at));
  return (
    <main className="mx-auto max-w-2xl px-4 py-8 sm:px-6 sm:py-10">
      <h1 className="text-4xl font-bold sm:text-5xl">Your orders</h1>
      {orders.length + shared.length + refused.length === 0 && (
        <>
          <p className="mt-3 text-ink-2">Nothing yet. Your first order will show up here.</p>
          <Link href="/" className="btn-main mt-5">
            Find something to eat
          </Link>
        </>
      )}

      {onTheWay.length + sharedOnTheWay.length > 0 && (
        <section className="mt-6">
          <h2 className="text-xl font-bold">On the way</h2>
          {onTheWay.length > 0 && <Notify />}
          <ul className="mt-2 grid gap-3">
            {onTheWay.map(({ order }) => (
              <li key={order.order_id}>
                <Tracker order={order} />
              </li>
            ))}
            {sharedOnTheWay.map(({ order, when }) => (
              <Shared key={order.order_id} order={order} when={when} />
            ))}
          </ul>
        </section>
      )}

      {past.length > 0 && (
        <section className="mt-8">
          <h2 className="text-xl font-bold">Past orders</h2>
          <ul className="mt-2 grid gap-3">
            {past.map(({ order, bill, friends, when }) =>
              friends ? (
                <Shared key={friends.order_id} order={friends} when={when} />
              ) : bill ? (
                <li key={bill.id} className="rounded-lg border border-dashed border-line p-4 text-[15px]">
                  <p className="text-base font-semibold">Not ordered, {rupees(bill.total)}</p>
                  {bill.asked_for && <p>{bill.asked_for}</p>}
                  <p className="text-ink-2">
                    {when}, <span className="text-chilli">you said no to {bill.assistant}</span>
                  </p>
                </li>
              ) : (
                <li
                  key={order.order_id}
                  className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1 rounded-lg border border-line bg-paper p-4"
                >
                  <div className="min-w-0 flex-1 basis-60">
                    <OrderDetails order={order}>
                      <p className="text-base font-semibold">
                        {order.restaurant.name}, {rupees(order.total)}
                      </p>
                      <p>{itemList(order.items)}</p>
                      <p className="text-ink-2">
                        {when}
                        {order.status === "CANCELLED" && (
                          <span className="text-chilli">, cancelled{order.cancelled_by === "kitchen" && " by the kitchen"}</span>
                        )}
                      </p>
                    </OrderDetails>
                  </div>
                  {order.table_id ? (
                    <Link className="btn-quiet" href={`/table/${order.table_id}`}>
                      See the table
                    </Link>
                  ) : (
                    <button className="btn-quiet" disabled={busy} onClick={() => again(order.order_id)}>
                      Order again
                    </button>
                  )}
                  {order.status === "DELIVERED" && (
                    <div className="basis-full">
                      <Review order={order} closed />
                    </div>
                  )}
                  {problem?.id === order.order_id && (
                    <p role="alert" className="basis-full font-semibold text-chilli">
                      {problem.message}
                    </p>
                  )}
                </li>
              ),
            )}
          </ul>
        </section>
      )}
    </main>
  );
}

/** A friend ordered and pays the kitchen. This person sees their own food, what they owe, and the way to the table. */
function Shared({ order, when }: { order: SharedOrder; when: string }) {
  const host = order.host === "Guest" ? "a friend" : order.host;
  return (
    <li className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2 rounded-lg border border-line bg-paper p-4 text-[15px]">
      <div className="min-w-0 flex-1 basis-60">
        <p className="font-semibold text-leaf">Family Order, ordered by {host}</p>
        <p className="text-base font-semibold">
          {order.restaurant}, your part {rupees(order.share)}
        </p>
        <p>{itemList(order.items)}</p>
        <p className="text-ink-2">
          {when}
          {order.status === "CANCELLED" && <span className="text-chilli">, cancelled</span>}
        </p>
      </div>
      <Link className={isFinished(order) ? "btn-quiet" : "btn-main"} href={`/table/${order.table_id}`}>
        {isFinished(order) ? "See the table" : "Follow the order"}
      </Link>
    </li>
  );
}
