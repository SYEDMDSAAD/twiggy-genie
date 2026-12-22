"use client";
// Pieces that show food and orders: the bill, option cards and the live tracker.
import { useEffect, useState } from "react";
import { api, rupees } from "@/lib/client";

/** The square mark that Indian food packaging must carry: green for veg, brown for egg and non-veg. */
export function VegMark({ type }: { type: string }) {
  const color = type === "veg" ? "#17713f" : type === "egg" ? "#b07a00" : "#8a2f1c";
  const label = type === "veg" ? "Vegetarian" : type === "egg" ? "Contains egg" : "Non-vegetarian";
  return (
    <svg viewBox="0 0 14 14" className="mt-[3px] h-3.5 w-3.5 shrink-0" role="img" aria-label={label}>
      <rect x="1" y="1" width="12" height="12" fill="none" stroke={color} strokeWidth="1.6" />
      {type === "veg" ? <circle cx="7" cy="7" r="3" fill={color} /> : <path d="M7 3.5 10.5 10h-7z" fill={color} />}
    </svg>
  );
}

const spiceWord = (level: number) => ["No spice", "Very mild", "Mild", "Medium", "Hot", "Very hot"][level] ?? "";

export function Checks({ checks }: { checks: { name: string; status: string; detail: string }[] }) {
  return (
    <ul className="grid gap-1.5">
      {checks.map((c) => (
        <li key={c.name} className="grid grid-cols-[1.2em_1fr] gap-x-1.5">
          <span className={c.status === "pass" ? "text-leaf" : "text-amber"} aria-label={c.status === "pass" ? "Passed" : "Note"}>{c.status === "pass" ? "✓" : "!"}</span>
          <span><span className="font-semibold">{c.name}</span> {c.detail}</span>
        </li>
      ))}
    </ul>
  );
}

export function Bill({ cart, receipt, onChange, busy }: { cart: any; receipt?: any[]; onChange?: (dishId: string, quantity: number) => void; busy?: boolean }) {
  if (!cart?.items.length) {
    return <div className="bill text-ink-2"><p className="text-center font-semibold text-ink">YOUR BILL</p><div className="bill-rule" /><p>Nothing here yet. Dishes and their safety checks will print here.</p></div>;
  }
  return (
    <div className="bill printing" key={receipt ? "checked" : "open"}>
      <p className="text-center font-semibold">{cart.restaurant.name.toUpperCase()}</p>
      <div className="bill-rule" />
      <ul className="grid gap-3">
        {cart.items.map((i: any) => (
          <li key={i.dish_id}>
            <div className="bill-row"><span className="flex gap-1.5"><VegMark type={i.veg_type} /><span className="font-semibold">{i.name}</span></span><span>{rupees(i.line_total)}</span></div>
            <div className="mt-1 flex items-center gap-1 pl-5 text-ink-2">
              {onChange && <button className="h-9 w-9 rounded border border-line text-base hover:bg-steel disabled:opacity-40" disabled={busy} aria-label={`One less ${i.name}`} onClick={() => onChange(i.dish_id, i.quantity - 1)}>−</button>}
              <span className="min-w-8 text-center text-ink" aria-label={`Quantity ${i.quantity}`}>{i.quantity}</span>
              {onChange && <button className="h-9 w-9 rounded border border-line text-base hover:bg-steel disabled:opacity-40" disabled={busy} aria-label={`One more ${i.name}`} onClick={() => onChange(i.dish_id, i.quantity + 1)}>+</button>}
              <span className="ml-1">× {rupees(i.price)}</span>
            </div>
          </li>
        ))}
      </ul>
      <div className="bill-rule" />
      <p className="bill-row text-base font-semibold"><span>Total</span><span>{rupees(cart.total)}</span></p>
      <p className="bill-row"><span>Arrives in</span><span>about {cart.eta_minutes} min</span></p>
      {cart.over_budget_by > 0 && !receipt && <p className="bill-row text-amber"><span>Over budget by</span><span>{rupees(cart.over_budget_by)}</span></p>}
      {receipt && <><div className="bill-rule" /><p className="mb-1.5 font-semibold">SAFETY RECEIPT</p><Checks checks={receipt} /></>}
    </div>
  );
}

const KIND: Record<string, string> = { closest: "Closest match", cheapest: "Cheapest", fastest: "Fastest", match: "" };

export function Options({ options, onPick, disabled }: { options: { kind: string; items: any[] }; onPick: (text: string) => void; disabled: boolean }) {
  return (
    <div className="mt-3">
      {options.kind === "alternatives" && <p className="mb-2 text-[15px] text-ink-2">Every one of these is safe for you</p>}
      <ul className="grid gap-2 sm:grid-cols-3">
        {options.items.map((o) => (
          <li key={o.dish_id}>
            <button disabled={disabled} onClick={() => onPick(`Add ${o.dish_name} from ${o.restaurant_name}`)} className="flex h-full w-full flex-col rounded-lg border border-line bg-paper p-3 text-left hover:border-ink disabled:opacity-60">
              {KIND[o.kind] && <span className="mb-1 text-sm font-semibold text-leaf">{KIND[o.kind]}</span>}
              <span className="font-semibold leading-snug">{o.dish_name}</span>
              <span className="text-[15px] text-ink-2">{o.restaurant_name}</span>
              <span className="mt-1.5 text-[15px] tabular-nums">{rupees(o.price)}, {o.eta_minutes} min, {spiceWord(o.spice_level).toLowerCase()}</span>
              {o.trade_offs.length > 0 && <span className="mt-1 text-sm text-amber">{o.trade_offs.join("; ")}</span>}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

const STEPS = [["PLACED", "Placed"], ["ACCEPTED", "Accepted"], ["PREPARING", "Cooking"], ["OUT_FOR_DELIVERY", "On the way"], ["DELIVERED", "Delivered"]] as const;

/** Follows an order live over SSE. The browser reconnects by itself if the connection drops. */
export function Tracker({ order: initial }: { order: any }) {
  const [order, setOrder] = useState(initial);
  const [error, setError] = useState("");
  const cancel = () => api(`/api/orders/${initial.order_id}/cancel`, { method: "POST" }).then(setOrder, (e) => setError(e.message));
  const finished = order.status === "DELIVERED" || order.status === "CANCELLED";
  useEffect(() => {
    const source = new EventSource(`/api/orders/${initial.order_id}/events`);
    source.onmessage = (e) => {
      const next = JSON.parse(e.data);
      setOrder(next);
      if (next.status === "DELIVERED" || next.status === "CANCELLED") source.close();
    };
    return () => source.close();
  }, [initial.order_id]);

  const at = STEPS.findIndex(([key]) => key === order.status);
  return (
    <section className="mt-3 rounded-lg border border-line bg-paper p-4" aria-label={`Order from ${order.restaurant.name}`}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-4">
        <p className="font-semibold">{order.restaurant.name}, {rupees(order.total)}</p>
        <p className="text-[15px] text-ink-2">{order.items.map((i: any) => `${i.quantity} × ${i.name}`).join(", ")}</p>
      </div>
      {order.status === "CANCELLED" ? <p className="mt-2 font-semibold text-chilli" role="status">Cancelled</p> : (
        <ol className="mt-3 grid grid-cols-5 gap-1.5" role="status">
          {STEPS.map(([key, label], i) => (
            <li key={key} aria-current={i === at ? "step" : undefined} className={i <= at ? "" : "text-ink-2"}>
              <span className={`block h-1.5 rounded-full ${i < at || order.status === "DELIVERED" ? "bg-leaf" : i === at ? "working bg-marigold-2" : "bg-steel-2"}`} />
              <span className={`mt-1 block text-[13px] leading-tight sm:text-sm ${i === at ? "font-semibold" : ""}`}>{label}</span>
            </li>
          ))}
        </ol>
      )}
      {!finished && order.can_cancel && <button className="mt-2 min-h-11 text-[15px] underline underline-offset-4" onClick={cancel}>Cancel this order</button>}
      {error && <p role="alert" className="mt-1 text-chilli">{error}</p>}
    </section>
  );
}
