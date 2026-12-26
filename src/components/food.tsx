"use client";
// Pieces that show food and orders: the bill, dish cards and the live tracker.
import { useEffect, useState } from "react";
import type { Options } from "@/lib/agent/cards";
import { api, rupees } from "@/lib/client";
import type { CartView } from "@/lib/domain/cart";
import { pictureOf } from "@/lib/domain/dish-name";
import type { Check, OrderView, Preview } from "@/lib/domain/orders";
import { Copy } from "./copy";
import { Delivery } from "./delivery";
import { Notify } from "./notify";
import { Review } from "./review";
import { RescueCard } from "./rescue";

/** The square mark that Indian food packaging must carry: green for veg, brown for egg and non-veg. */
export function VegMark({ type }: { type?: string }) {
  const color = type === "veg" ? "#17713f" : type === "egg" ? "#b07a00" : "#8a2f1c";
  const label = type === "veg" ? "Vegetarian" : type === "egg" ? "Contains egg" : "Non-vegetarian";
  return (
    <svg viewBox="0 0 14 14" className="mt-[3px] h-3.5 w-3.5 shrink-0" role="img" aria-label={label}>
      <rect x="1" y="1" width="12" height="12" fill="#fff" stroke={color} strokeWidth="1.6" />
      {type === "veg" ? <circle cx="7" cy="7" r="3" fill={color} /> : <path d="M7 3.5 10.5 10h-7z" fill={color} />}
    </svg>
  );
}

/** A plate of this dish. Its name is always next to it, so a screen reader needs no description. */
export const Food = ({
  name,
  className = "",
  sizes = "96px",
  first,
}: {
  name: string;
  className?: string;
  /** How wide it shows, so a phone doesn't load the large picture for a small plate. */
  sizes?: string;
  /** One of the first things to see on the page, so it doesn't wait. */
  first?: boolean;
}) => (
  <img
    src={pictureOf(name)}
    srcSet={`${pictureOf(name, "/food/small/")} 300w, ${pictureOf(name)} 512w`}
    sizes={sizes}
    alt=""
    width={512}
    height={512}
    loading={first ? "eager" : "lazy"}
    decoding="async"
    className={`shrink-0 bg-steel-2 object-cover ${className}`}
  />
);

export const spiceWord = (level: number) => ["no spice", "very mild", "mild", "medium", "hot", "very hot"][level] ?? "";
export const itemList = (items: { quantity: number; name: string }[]) => items.map((i) => `${i.quantity} × ${i.name}`).join(", ");

export function Checks({ checks }: { checks: Check[] }) {
  return (
    <ul className="grid gap-1.5">
      {checks.map((c) => (
        <li key={c.name} className="grid grid-cols-[1.2em_1fr] gap-x-1.5">
          <span className={c.status === "pass" ? "text-leaf" : "text-amber"} aria-label={c.status === "pass" ? "Passed" : "Note"}>
            {c.status === "pass" ? "✓" : "!"}
          </span>
          <span>
            <span className="font-semibold">{c.name}</span> {c.detail}
          </span>
        </li>
      ))}
    </ul>
  );
}

/** The same checks at a glance: a tick for what passed, and words only for what needs attention. */
export function CheckLine({ checks }: { checks: Check[] }) {
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-0.5 text-[15px]" aria-label="Safety checks">
      {checks.map((c) =>
        c.status === "pass" ? (
          c.name !== "Restaurant text" && (
            <li key={c.name} className="font-semibold text-leaf" title={c.detail}>
              ✓ {c.name}
            </li>
          )
        ) : (
          <li key={c.name} className="font-semibold text-amber">
            ! {c.detail}
          </li>
        ),
      )}
    </ul>
  );
}

export const stepButton = "h-9 w-9 rounded border border-line text-base hover:bg-steel disabled:opacity-40";

/** The live cart, printed as a bill. With a preview it also carries the safety receipt, and once ordered it gets stamped. */
export function Bill({
  cart,
  onChange,
  busy,
  ordered,
}: {
  cart: CartView & Partial<Preview>;
  onChange?: (dishId: string, quantity: number) => void;
  busy?: boolean;
  ordered?: boolean;
}) {
  if (!cart.items.length) {
    return (
      <div className="bill text-ink-2">
        <p className="text-center font-semibold text-ink">YOUR BILL</p>
        <div className="bill-rule" />
        <p>Nothing here yet. Dishes and their safety checks will print here.</p>
      </div>
    );
  }
  return (
    <div className={`bill ${ordered ? "" : "printing"}`}>
      <p className="text-center font-semibold">{cart.restaurant!.name.toUpperCase()}</p>
      <div className="bill-rule" />
      <ul className="grid gap-3">
        {cart.items.map((i) => (
          <li key={i.dish_id}>
            <div className="bill-row">
              <span className="flex gap-1.5">
                <VegMark type={i.veg_type} />
                <span className="font-semibold">{i.name}</span>
              </span>
              <span>{rupees(i.line_total)}</span>
            </div>
            <div className="mt-1 flex items-center gap-1 pl-5 text-ink-2">
              {onChange && (
                <button
                  className={stepButton}
                  disabled={busy}
                  aria-label={`One less ${i.name}`}
                  onClick={() => onChange(i.dish_id, i.quantity - 1)}
                >
                  −
                </button>
              )}
              <span className="min-w-8 text-center text-ink" aria-label={`Quantity ${i.quantity}`}>
                {i.quantity}
              </span>
              {onChange && (
                <button
                  className={stepButton}
                  disabled={busy}
                  aria-label={`One more ${i.name}`}
                  onClick={() => onChange(i.dish_id, i.quantity + 1)}
                >
                  +
                </button>
              )}
              <span className="ml-1">× {rupees(i.price)}</span>
            </div>
          </li>
        ))}
      </ul>
      <div className="bill-rule" />
      <p className="bill-row text-base font-semibold">
        <span>Total</span>
        <span>{rupees(cart.total)}</span>
      </p>
      <p className="bill-row">
        <span>Arrives in</span>
        <span>about {cart.eta_minutes} min</span>
      </p>
      {cart.safety_receipt && (
        <>
          <div className="bill-rule" />
          <p className="mb-1.5 font-semibold">SAFETY RECEIPT</p>
          <Checks checks={cart.safety_receipt} />
        </>
      )}
      {ordered && (
        <p className="mt-5 text-center">
          <span className="stamp stamping inline-block text-xl text-leaf">ORDERED</span>
        </p>
      )}
    </div>
  );
}

const KIND: Record<string, string> = { closest: "Closest match", cheapest: "Cheapest", fastest: "Fastest" };
/** Sends a message to Genie. `tap` means the user pressed a button, and carries the dish if it was a dish card. */
export type Send = (message: string, tap?: { dish_id?: string }) => void;

/** One dish as a button: one row on a phone, a card on a wider screen. `wide` keeps it a row there too. */
export function DishButton({
  label,
  dish,
  onClick,
  disabled,
  note,
  wide,
  tall,
  add,
}: {
  label?: string;
  dish: { name: string; veg_type?: string; restaurant: string; price: number; eta_minutes: number; spice_level?: number };
  onClick: () => void;
  disabled?: boolean;
  note?: string;
  wide?: boolean;
  /** A card with a large picture on a phone too. */
  tall?: boolean;
  /** Says "Add", where a tap puts the dish in the bill without a word to Genie. */
  add?: boolean;
}) {
  if (tall)
    return (
      <button disabled={disabled} onClick={onClick} className="card flex h-full w-full flex-col overflow-hidden text-left">
        <span className="relative block w-full">
          <Food name={dish.name} className="h-44 w-full" sizes="(min-width: 640px) 340px, 270px" />
          {label && (
            <span className="absolute bottom-2.5 left-2.5 rounded-full bg-paper px-3 py-0.5 text-sm font-semibold text-leaf">
              {label}
            </span>
          )}
        </span>
        <span className="flex flex-1 flex-col p-3.5">
          <span className="flex gap-1.5 text-lg leading-snug font-semibold">
            <span className="mt-1">
              <VegMark type={dish.veg_type} />
            </span>
            {dish.name}
          </span>
          <span className="text-[15px] text-ink-2">{dish.restaurant}</span>
          <span className="mt-auto flex justify-between pt-2 tabular-nums">
            <span className="font-semibold">{rupees(dish.price)}</span>
            <span className="text-ink-2">{dish.eta_minutes} min</span>
          </span>
        </span>
      </button>
    );
  return (
    <button
      disabled={disabled}
      onClick={onClick}
      className={`card flex h-full w-full items-center gap-3 overflow-hidden p-2.5 text-left disabled:opacity-60 ${wide ? "" : "sm:flex-col sm:items-stretch sm:gap-0 sm:p-0"}`}
    >
      <Food
        name={dish.name}
        className={`h-16 w-16 rounded-lg ${wide ? "" : "sm:h-32 sm:w-full sm:rounded-none"}`}
        sizes={wide ? undefined : "(min-width: 640px) 340px, 64px"}
      />
      <span className={`min-w-0 flex-1 ${wide ? "" : "sm:p-3 sm:pb-1"}`}>
        {label && <span className="mb-0.5 block text-sm font-semibold text-leaf">{label}</span>}
        <span className="flex gap-1.5 font-semibold leading-snug">
          {dish.veg_type && <VegMark type={dish.veg_type} />}
          {dish.name}
        </span>
        <span className="block text-[15px] text-ink-2">{dish.restaurant}</span>
        {note && <span className="block text-sm text-amber">{note}</span>}
      </span>
      <span className={`shrink-0 text-right text-[15px] tabular-nums ${wide ? "" : "sm:px-3 sm:pb-3 sm:text-left"}`}>
        {add && <span className="font-semibold">Add </span>}
        {rupees(dish.price)}
        <span className="hidden sm:inline">, </span>
        <br className="sm:hidden" />
        {dish.eta_minutes} min
        {dish.spice_level !== undefined && (
          <>
            <span className="hidden sm:inline">, </span>
            <br className="sm:hidden" />
            {spiceWord(dish.spice_level)}
          </>
        )}
      </span>
    </button>
  );
}

export function DishCards({ options, onSend, disabled }: { options: Options; onSend: Send; disabled: boolean }) {
  return (
    <div className="mt-3">
      {options.kind === "alternatives" && <p className="mb-2 text-[15px] text-ink-2">Every one of these is safe for you</p>}
      <ul className="grid gap-2 sm:grid-cols-3">
        {options.items.map((o) => (
          <li key={o.dish_id}>
            <DishButton
              label={KIND[o.kind]}
              dish={{ ...o, name: o.dish_name, restaurant: o.restaurant_name }}
              note={o.trade_offs.join("; ")}
              disabled={disabled}
              onClick={() => onSend(`Add ${o.dish_name} from ${o.restaurant_name}`, { dish_id: o.dish_id })}
            />
          </li>
        ))}
      </ul>
    </div>
  );
}

const STEPS = [
  ["PLACED", "Placed"],
  ["ACCEPTED", "Accepted"],
  ["PREPARING", "Cooking"],
  ["OUT_FOR_DELIVERY", "On the way"],
  ["DELIVERED", "Delivered"],
] as const;
export const isFinished = (order: Pick<OrderView, "status">) => order.status === "DELIVERED" || order.status === "CANCELLED";

export function Progress({ status }: { status: string }) {
  const at = STEPS.findIndex(([key]) => key === status);
  return (
    <ol className="mt-3 grid grid-cols-5 gap-1.5" role="status">
      {STEPS.map(([key, label], i) => (
        <li key={key} aria-current={i === at ? "step" : undefined} className={i <= at ? "" : "text-ink-2"}>
          <span
            className={`block h-1.5 rounded-full ${i < at || status === "DELIVERED" ? "bg-leaf" : i === at ? "working bg-marigold-2" : "bg-steel-2"}`}
          />
          <span className={`mt-1 block text-[13px] leading-tight sm:text-sm ${i === at ? "font-semibold" : ""}`}>{label}</span>
        </li>
      ))}
    </ol>
  );
}

/** The time in India, written the same by the server and by every browser. */
const clock = (iso: string) => {
  const [hour, minute] = new Date(Date.parse(iso) + 5.5 * 3_600_000).toISOString().slice(11, 16).split(":");
  return `${Number(hour) % 12 || 12}:${minute} ${Number(hour) < 12 ? "am" : "pm"}`;
};
const stepName = (status: string) => STEPS.find(([key]) => key === status)?.[1] ?? "Cancelled";

/** Everything about one order, opened by tapping it. With the order number, any assistant can find exactly this order. */
export function OrderDetails({ order, children }: { order: OrderView; children?: React.ReactNode }) {
  return (
    <details className="min-w-0 text-[15px]">
      <summary className="list-none [&::-webkit-details-marker]:hidden">
        {children}
        <span className="inline-flex min-h-11 items-center underline underline-offset-4">Details</span>
      </summary>
      <div className="grid gap-3 border-t border-line pt-1 pb-2">
        <p className="flex flex-wrap items-center gap-x-1">
          <span className="font-semibold">Order number</span>
          <code className="font-bill text-[13px] break-all">{order.order_id}</code>
          <Copy text={order.order_id} label="Copy the order number" />
        </p>
        <ul className="grid gap-1">
          {order.items.map((i) => (
            <li key={i.dish_id} className="flex justify-between gap-3">
              <span>
                {i.quantity} × {i.name}
              </span>
              <span className="tabular-nums">{rupees(i.price * i.quantity)}</span>
            </li>
          ))}
          <li className="flex justify-between gap-3 font-semibold">
            <span>Total</span>
            <span className="tabular-nums">{rupees(order.total)}</span>
          </li>
        </ul>
        {order.asked_by && (
          <p>
            <span className="font-semibold">{order.asked_by.name}</span>{" "}
            {order.asked_by.approved
              ? "asked for it, and you approved it on Twiggy."
              : "ordered it alone, within the trust you gave."}
          </p>
        )}
        <p>
          <span className="font-semibold">Delivery to</span> {order.deliver_to}
        </p>
        <ol className="flex flex-wrap gap-x-4 gap-y-0.5">
          {order.timeline.map((t) => (
            <li key={t.status}>
              <span className="font-semibold">{stepName(t.status)}</span> {clock(t.at)}
            </li>
          ))}
        </ol>
        <div>
          <p className="mb-1.5 font-semibold">Checked before ordering</p>
          <Checks checks={order.safety_receipt} />
        </div>
      </div>
    </details>
  );
}

/** Follows an order live over SSE. The browser reconnects by itself if the connection drops. */
export function Tracker({ order: initial, fresh, children }: { order: OrderView; fresh?: boolean; children?: React.ReactNode }) {
  const [start, setStart] = useState(initial); // a rescue starts a new order in the same place
  const [order, setOrder] = useState(initial);
  const [error, setError] = useState("");
  const send = (action: "cancel" | "kitchen") =>
    api<OrderView>(`/api/orders/${start.order_id}/${action}`, { method: "POST" }).then(setOrder, (e) => setError(e.message));
  useEffect(() => {
    if (isFinished(start) && start.cancelled_by !== "kitchen") return;
    const source = new EventSource(`/api/orders/${start.order_id}/events`);
    source.onmessage = (e) => {
      const next: OrderView = JSON.parse(e.data);
      setOrder(next);
      if (isFinished(next)) source.close();
    };
    return () => source.close();
  }, [start]);
  const rescue = async (sure: boolean) => {
    const next = await api<OrderView>(`/api/orders/${order.order_id}/rescue`, {
      body: { key: order.rescue!.key, ...(sure && { confirm_high_value: true }) },
    });
    setOrder(next);
    setStart(next);
  };

  return (
    <section className="rounded-lg border border-line bg-paper p-4" aria-label={`Order from ${order.restaurant.name}`}>
      <div className="flex items-start justify-between gap-4">
        <div>
          <p className="font-semibold">
            {order.restaurant.name}, {rupees(order.total)}
          </p>
          <p className="text-[15px] text-ink-2">{itemList(order.items)}</p>
        </div>
        {fresh && order.status !== "CANCELLED" && <span className="stamp stamping shrink-0 text-leaf lg:hidden">ORDERED</span>}
      </div>
      {order.status === "CANCELLED" ? (
        <>
          <p className="mt-2 font-semibold text-chilli" role="status">
            {order.cancelled_by === "kitchen" ? "The kitchen had to cancel. You pay nothing for this order." : "Cancelled"}
          </p>
          {order.rescue && <RescueCard rescue={order.rescue} onYes={rescue} />}
          {order.rescued && <p className="mt-1 text-[15px]">You took Genie's replacement. It is in Your orders.</p>}
          {order.cancelled_by === "kitchen" && order.table_id && (
            <a href={`/table/${order.table_id}`} className="btn-main mt-3">
              See what we found for the table
            </a>
          )}
        </>
      ) : (
        <Progress status={order.status} />
      )}
      {order.status === "PLACED" && (
        <p className="mt-2 text-[15px] text-ink-2">
          Waiting for {order.restaurant.name} to accept. Genie is already looking for a rider.
        </p>
      )}
      {order.delivery && <Delivery delivery={order.delivery} />}
      {fresh && !isFinished(order) && <Notify only="possible" />}
      {order.status === "DELIVERED" && <Review order={order} />}
      {!isFinished(order) && (
        <p className="mt-1 flex flex-wrap gap-x-5 text-[15px]">
          {order.can_cancel && (
            <button className="min-h-11 underline underline-offset-4" onClick={() => send("cancel")}>
              Cancel this order
            </button>
          )}
          <button className="min-h-11 text-ink-2 underline underline-offset-4" onClick={() => send("kitchen")}>
            Demo: the kitchen cancels
          </button>
        </p>
      )}
      {error && (
        <p role="alert" className="mt-1 text-chilli">
          {error}
        </p>
      )}
      <OrderDetails order={order} />
      {children}
    </section>
  );
}
