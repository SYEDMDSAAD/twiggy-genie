"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { api, handledBy, rupees } from "@/lib/client";
import { baseName } from "@/lib/domain/dish-name";
import { Delivery } from "./delivery";
import { Checks, Progress, stepButton, VegMark } from "./food";
import { RescueCard } from "./rescue";
import { dietName, ProfileFields, readProfile } from "./profile-form";

/** A host who only looked around is called "Guest", which would read oddly to their friends. */
const hostName = (table: any, inSentence = false) => (table.host !== "Guest" ? table.host : inSentence ? "the host" : "The host");

export function Table({
  id,
  host,
  city,
  areas,
  signedIn,
}: {
  id: string;
  host: string;
  city: string;
  areas: string[];
  signedIn: boolean;
}) {
  const [table, setTable] = useState<any>(null);
  const [needsProfile, setNeedsProfile] = useState(!signedIn);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(
    () =>
      api(`/api/tables/${id}`)
        .then(setTable)
        .catch((e) => setError(e.message)),
    [id],
  );
  useEffect(() => {
    if (needsProfile) return;
    load();
    const timer = setInterval(() => {
      if (!document.hidden) load();
    }, 3000); // so friends appear as they join
    return () => clearInterval(timer);
  }, [needsProfile, load]);

  const act = async (work: () => Promise<unknown>) => {
    setError("");
    setBusy(true);
    try {
      await work();
    } catch (e) {
      setError((e as Error).message);
    }
    setBusy(false);
  };
  const send = (body: object) => act(async () => setTable(await api(`/api/tables/${id}`, { body })));
  const join = () => act(async () => setTable(await api(`/api/tables/${id}/join`, { method: "POST" })));
  const title = `${host === "Guest" ? "A friend" : host}'s table`;
  const share = () => {
    const link = {
      title: `${title} on Twiggy`,
      text: "Eat with us. Pick your food, and it all comes in one order.",
      url: location.href,
    };
    if (matchMedia("(pointer: coarse)").matches && navigator.canShare?.(link))
      navigator.share(link).catch(() => {}); // the phone's own share sheet
    else
      navigator.clipboard.writeText(location.href).then(() => {
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      });
  };
  const alert = error && (
    <p role="alert" className="mt-4 font-semibold text-chilli">
      {error}
    </p>
  );

  if (needsProfile)
    return (
      <main className="mx-auto max-w-xl px-4 py-10">
        <h1 className="text-4xl font-bold">
          {title} in {city}
        </h1>
        <p className="mt-2 text-ink-2">
          Say what you can eat, then pick your food. It all comes in one order. Friends see your name, diet and dishes, never your
          allergies.
        </p>
        <form
          className="mt-6 grid gap-4"
          {...handledBy((form) =>
            act(async () => {
              await api("/api/auth/guest", { body: readProfile(form) });
              setNeedsProfile(false);
              await join();
            }),
          )}
        >
          <label>
            <span className="label">Your name</span>
            <input name="name" required maxLength={40} className="field" autoComplete="given-name" />
          </label>
          <ProfileFields cities={{ [city]: areas }} initialCity={city} short budget />
          <button className="btn-main text-lg">Join the table</button>
        </form>
        <p className="mt-4">
          Already have an account?{" "}
          <a href={`/?next=/table/${id}`} className="font-semibold underline underline-offset-4">
            Log in
          </a>
        </p>
        {alert}
      </main>
    );
  if (!table) return <main className="mx-auto max-w-xl px-4 py-10">{alert || "Loading…"}</main>;
  if (!table.joined)
    return (
      <main className="mx-auto max-w-xl px-4 py-10">
        <h1 className="text-4xl font-bold">
          {title} in {city}
        </h1>
        <p className="mt-2 text-ink-2">
          Twiggy uses your saved diet, allergies and budget. Friends see your name, diet and dishes, never your allergies.
        </p>
        <button className="btn-main mt-5 text-lg" onClick={join}>
          Join the table
        </button>
        {alert}
      </main>
    );

  const ordered = table.order && table.order.status !== "CANCELLED";
  const alone = table.members.length === 1;
  return (
    <main className="mx-auto max-w-5xl px-4 py-10 sm:px-6">
      <h1 className="text-5xl font-bold">{table.you_host ? "Your table" : title}</h1>
      <ul className="mt-5 flex flex-wrap gap-2">
        {table.members.map((m: any, i: number) => (
          <li
            key={i}
            className={`rounded-lg border px-3 py-1.5 ${m.you ? "border-ink bg-ink text-white" : "border-line bg-paper"}`}
          >
            {m.you ? "You" : m.name}, {dietName(m.diet)}
            {table.kitchen && !ordered && !table.rescue && (m.chosen ? " ✓" : ", choosing")}
            {m.id && !ordered && (
              <button
                className="-my-1.5 -mr-3 ml-1 min-h-10 min-w-10 text-ink-2 hover:text-chilli"
                disabled={busy}
                aria-label={`Take ${m.name} off the table`}
                title={`Take ${m.name} off the table`}
                onClick={() => send({ do: "remove", friend: m.id })}
              >
                ✕
              </button>
            )}
          </li>
        ))}
      </ul>
      {!ordered && (
        <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2">
          <button className={alone ? "btn-main" : "btn-quiet"} onClick={share}>
            {copied ? "Link copied" : "Invite friends"}
          </button>
          {alone && <p className="text-ink-2">Only you so far. Friends appear here as soon as they join.</p>}
        </div>
      )}
      {alert}
      {table.order?.cancelled_by === "kitchen" && (
        <section className="mt-8 max-w-xl rounded-lg border border-line bg-paper p-4">
          <p className="font-semibold text-chilli" role="status">
            The kitchen had to cancel. Nobody pays for that order.
          </p>
          {table.rescue && table.you_host && (
            <RescueCard
              rescue={table.rescue}
              forWhom={table.rescue.for_whom}
              onYes={async (sure) =>
                setTable(
                  await api(`/api/tables/${id}`, {
                    body: { do: "rescue", key: table.rescue.key, ...(sure && { confirm_high_value: true }) },
                  }),
                )
              }
            />
          )}
          {table.rescue && !table.you_host && (
            <p className="mt-1">
              Genie found the food again at {table.rescue.restaurant.name}. {hostName(table)} only has to say yes.
            </p>
          )}
          {!table.rescue && (
            <p className="mt-1">No other kitchen can replace all of it for the same price. Pick another kitchen below.</p>
          )}
        </section>
      )}
      {ordered ? (
        <Ordered
          table={table}
          onKitchenCancels={() =>
            act(async () => {
              await api(`/api/orders/${table.order.id}/kitchen`, { method: "POST" });
              await load();
            })
          }
        />
      ) : (
        <>
          {table.kitchen && !table.rescue && (
            <div className="mt-8 grid items-start gap-8 lg:grid-cols-[1fr_380px]">
              <YourFood key={table.kitchen.id} table={table} send={send} busy={busy} />
              <TableBill table={table} onError={setError} onOrdered={setTable} />
            </div>
          )}
          {table.kitchen && table.you_host ? (
            <details className="mt-10">
              <summary className="min-h-11 font-semibold underline underline-offset-4">Change the kitchen</summary>
              <Kitchens table={table} send={send} busy={busy} />
            </details>
          ) : (
            !table.kitchen && <Kitchens table={table} send={send} busy={busy} />
          )}
        </>
      )}
    </main>
  );
}

interface Part {
  table: any;
  send: (body: object) => void;
  busy: boolean;
}

/** Up to three kitchens where everyone can eat. The host picks one. */
function Kitchens({ table, send, busy }: Part) {
  return (
    <section>
      <h2 className="mt-8 text-3xl font-bold">
        {table.plans.length
          ? `${table.kitchens_that_work} ${table.kitchens_that_work === 1 ? "kitchen works" : "kitchens work"} for everyone`
          : "No kitchen works for everyone yet"}
      </h2>
      <p className="mt-1 max-w-[62ch] text-ink-2">
        {!table.plans.length
          ? "Someone's budget or diet rules out every open kitchen. A slightly higher budget usually helps."
          : table.you_host
            ? "Pick one. Everyone gets a safe suggestion, and can change it."
            : `${hostName(table)} picks the kitchen. Then you choose your own food.`}
      </p>
      <ul className="mt-5 grid gap-5 md:grid-cols-3">
        {table.plans.map((p: any, i: number) => (
          <li key={p.restaurant_id} className="drop-shadow-md">
            <div className="bill h-full">
              <p className="text-center font-semibold">{p.restaurant.toUpperCase()}</p>
              <p className="text-center text-ink-2">
                {i === 0 ? "Best for the table" : p.cuisine}, {p.eta_minutes} min
              </p>
              <div className="bill-rule" />
              <ul className="grid gap-2.5">
                {p.picks.map((x: any, j: number) => (
                  <li key={j}>
                    <p className="font-semibold">{x.you ? "You" : x.name}</p>
                    <p className="bill-row">
                      <span className="flex gap-1.5">
                        <VegMark type={x.veg_type} />
                        {x.dish}
                      </span>
                      <span>{rupees(x.price)}</span>
                    </p>
                  </li>
                ))}
              </ul>
              <div className="bill-rule" />
              <p className="bill-row font-semibold">
                <span>Total</span>
                <span>{rupees(p.total)}</span>
              </p>
              {table.you_host && (
                <button
                  className={`${i === 0 ? "btn-main" : "btn-quiet"} mt-4 w-full font-sans text-base`}
                  disabled={busy}
                  onClick={() => send({ do: "kitchen", restaurant_id: p.restaurant_id })}
                >
                  Eat from here
                </button>
              )}
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** My part of the order. The menu holds only dishes that are safe for me. */
function YourFood({ table, send, busy }: Part) {
  const me = table.members.find((m: any) => m.you);
  const [menu, setMenu] = useState<any[] | null>(null);
  useEffect(() => {
    api(`/api/restaurants/${table.kitchen.id}/menu`)
      .then((d) => {
        // One button for each kind of dish, at its lowest price: five sizes of one salad aren't five choices.
        const kinds = new Map<string, any>();
        for (const x of d.dishes.filter((x: any) => x.can_order).sort((a: any, b: any) => a.price - b.price))
          if (!kinds.has(baseName(x.name))) kinds.set(baseName(x.name), x);
        setMenu([...kinds.values()]);
      })
      .catch(() => setMenu([]));
  }, [table.kitchen.id]);
  const set = (dish_id: string, quantity: number) => send({ do: "dish", dish_id, quantity });
  const others = menu?.filter((d) => !me.items.some((i: any) => baseName(i.name) === baseName(d.name)));
  return (
    <section>
      <h2 className="text-3xl font-bold">Your food</h2>
      {me.items.length === 0 && <p className="mt-2 text-ink-2">Nothing yet. Add something from the list below.</p>}
      <ul className="mt-3 grid gap-2">
        {me.items.map((i: any) => (
          <li key={i.dish_id} className="flex items-center justify-between gap-3 rounded-lg border border-ink bg-paper p-3">
            <span className="flex min-w-0 gap-1.5 font-semibold">
              <VegMark type={i.veg_type} />
              <span>
                {i.name}
                <span className="block font-normal text-ink-2">{rupees(i.price)}</span>
              </span>
            </span>
            <span className="flex shrink-0 items-center gap-1">
              <button
                className={stepButton}
                disabled={busy}
                aria-label={`One less ${i.name}`}
                onClick={() => set(i.dish_id, i.quantity - 1)}
              >
                −
              </button>
              <span className="min-w-8 text-center">{i.quantity}</span>
              <button
                className={stepButton}
                disabled={busy}
                aria-label={`One more ${i.name}`}
                onClick={() => set(i.dish_id, i.quantity + 1)}
              >
                +
              </button>
            </span>
          </li>
        ))}
      </ul>
      {me.items.length > 0 && !me.chosen && (
        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
          <button className="btn-main" disabled={busy} onClick={() => send({ do: "accept" })}>
            Yes, I want this
          </button>
          <p className="text-ink-2">Our suggestion. Or pick something else below.</p>
        </div>
      )}
      <h3 className="mt-7 text-xl font-bold">Safe for you at {table.kitchen.name}</h3>
      <ul className="mt-2 grid gap-2 sm:grid-cols-2">
        {!menu && [1, 2, 3, 4].map((i) => <li key={i} className="working h-16 rounded-lg bg-steel-2" />)}
        {others?.map((d) => (
          <li key={d.id}>
            <button
              disabled={busy}
              onClick={() => set(d.id, 1)}
              aria-label={`Add ${d.name}, ${rupees(d.price)}`}
              className="flex h-full min-h-14 w-full items-center justify-between gap-3 rounded-lg border border-line bg-paper p-3 text-left hover:border-ink disabled:opacity-60"
            >
              <span className="flex gap-1.5">
                <VegMark type={d.veg_type} />
                {d.name}
              </span>
              <span className="shrink-0 tabular-nums">{rupees(d.price)} +</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Everyone's food, grouped by who eats it. */
function Shares({ members }: { members: any[] }) {
  return (
    <ul className="grid gap-2.5">
      {members.map((m, i) => (
        <li key={i}>
          <p className="bill-row font-semibold">
            <span>{m.you ? "You" : m.name}</span>
            <span>{m.items.length ? rupees(m.share) : "no food yet"}</span>
          </p>
          {m.items.map((x: any) => (
            <p key={x.dish_id} className="flex gap-1.5 text-ink-2">
              <VegMark type={x.veg_type} />
              {x.quantity} × {x.name}
            </p>
          ))}
        </li>
      ))}
    </ul>
  );
}

/** One bill for the table. Only the host can order it, and only as it was printed. */
function TableBill({ table, onError, onOrdered }: { table: any; onError: (m: string) => void; onOrdered: (t: any) => void }) {
  const [bill, setBill] = useState<any>(null);
  const [twice, setTwice] = useState(false);
  const [busy, setBusy] = useState(false);
  const food = JSON.stringify(table.members);
  const printed = useRef("");
  useEffect(() => {
    if (printed.current !== food) setBill(null); // somebody changed something, so that bill no longer counts
  }, [food]);
  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    onError("");
    try {
      await work();
    } catch (e) {
      onError((e as Error).message);
      setBill(null);
    }
    setBusy(false);
  };
  const print = () =>
    run(async () => {
      const next = await api(`/api/tables/${table.id}`, { body: { do: "bill" } });
      printed.current = food;
      setTwice(false);
      setBill(next);
    });
  const order = () => {
    const big = bill.safety_receipt.some((c: any) => c.name === "Large order");
    if (big && !twice) {
      // The server counts this first try too, and refuses until it has asked twice.
      setTwice(true);
      return void api(`/api/tables/${table.id}`, { body: { do: "order", confirmation_id: bill.confirmation_id } }).catch(
        () => {},
      );
    }
    run(async () =>
      onOrdered(
        await api(`/api/tables/${table.id}`, {
          body: { do: "order", confirmation_id: bill.confirmation_id, ...(big && { confirm_high_value: true }) },
        }),
      ),
    );
  };
  return (
    <section className="drop-shadow-md lg:sticky lg:top-4" aria-label="The table's bill">
      <div className="bill">
        <p className="text-center font-semibold">{table.kitchen.name.toUpperCase()}</p>
        <div className="bill-rule" />
        <Shares members={table.members} />
        <div className="bill-rule" />
        <p className="bill-row text-base font-semibold">
          <span>Total</span>
          <span>{rupees(table.total)}</span>
        </p>
        {table.eta_minutes && (
          <p className="bill-row">
            <span>Arrives in</span>
            <span>about {table.eta_minutes} min</span>
          </p>
        )}
        {bill && (
          <>
            <p className="bill-row">
              <span>To</span>
              <span className="text-right">{bill.deliver_to}</span>
            </p>
            <div className="bill-rule" />
            <p className="mb-1.5 font-semibold">SAFETY RECEIPT</p>
            <Checks checks={bill.safety_receipt} />
          </>
        )}
        {table.you_host ? (
          <button
            className="btn-main mt-5 w-full font-sans text-base"
            disabled={busy || !table.total}
            onClick={bill ? order : print}
          >
            {!bill
              ? "Check the bill"
              : twice
                ? `Are you sure? Order for ${rupees(bill.total)}`
                : `Order for everyone, ${rupees(bill.total)}`}
          </button>
        ) : (
          <p className="mt-4 text-ink-2">{hostName(table)} orders for everyone when you are all ready.</p>
        )}
      </div>
    </section>
  );
}

function Ordered({ table, onKitchenCancels }: { table: any; onKitchenCancels: () => void }) {
  const owing = table.members.filter((m: any) => !m.host && m.share > 0);
  const me = table.members.find((m: any) => m.you);
  return (
    <div className="mt-8 grid items-start gap-8 lg:grid-cols-[1fr_380px]">
      <section>
        <h2 className="text-3xl font-bold">
          {table.order.status === "DELIVERED" ? "Delivered. Enjoy your meal!" : "Ordered for everyone"}
        </h2>
        <Progress status={table.order.status} />
        {table.order.delivery && <Delivery delivery={table.order.delivery} />}
        {table.you_host && table.order.status !== "DELIVERED" && (
          <button className="mt-2 min-h-11 text-[15px] text-ink-2 underline underline-offset-4" onClick={onKitchenCancels}>
            Demo: the kitchen cancels
          </button>
        )}
        <h3 className="mt-8 text-xl font-bold">Who pays what</h3>
        {table.you_host ? (
          <ul className="mt-2 grid gap-1">
            {owing.map((m: any, i: number) => (
              <li key={i} className="flex max-w-sm justify-between border-b border-line py-1.5">
                <span>{m.name} pays you</span>
                <span className="font-semibold tabular-nums">{rupees(m.share)}</span>
              </li>
            ))}
            {!owing.length && <li className="text-ink-2">Only you ate, so there is nothing to split.</li>}
          </ul>
        ) : (
          <p className="mt-2">
            {me.share > 0 ? `You pay ${hostName(table, true)} ${rupees(me.share)}.` : "You had nothing on this bill."}
          </p>
        )}
      </section>
      <div className="drop-shadow-md">
        <div className="bill">
          <p className="text-center font-semibold">{table.kitchen.name.toUpperCase()}</p>
          <div className="bill-rule" />
          <Shares members={table.members} />
          <div className="bill-rule" />
          <p className="bill-row text-base font-semibold">
            <span>Total</span>
            <span>{rupees(table.order.total)}</span>
          </p>
          <p className="mt-5 text-center">
            <span className="stamp stamping inline-block text-xl text-leaf">ORDERED</span>
          </p>
        </div>
      </div>
    </div>
  );
}
