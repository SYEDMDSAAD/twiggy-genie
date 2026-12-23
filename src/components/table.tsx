"use client";
import { useCallback, useEffect, useState } from "react";
import { api, rupees } from "@/lib/client";
import { VegMark } from "./food";
import { dietName, ProfileFields, readProfile } from "./profile-form";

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
    try {
      await work();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const join = () => act(async () => setTable(await api(`/api/tables/${id}/join`, { method: "POST" })));
  const title = `${host === "Guest" ? "A friend" : host}'s table`;
  const share = () => {
    const link = {
      title: `${title} on Twiggy`,
      text: "Eat with us. Say what you can eat, and Twiggy finds a kitchen for everyone.",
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
          Say what you can eat. Twiggy finds one kitchen that works for everyone. Friends see your name and diet, never your
          allergies.
        </p>
        <form
          className="mt-6 grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            const form = e.currentTarget;
            act(async () => {
              await api("/api/auth/guest", { body: readProfile(form) });
              setNeedsProfile(false);
              await join();
            });
          }}
        >
          <label>
            <span className="label">Your name</span>
            <input name="name" required maxLength={40} className="field" autoComplete="given-name" />
          </label>
          <ProfileFields cities={{ [city]: areas }} initialCity={city} short budget />
          <button className="btn-main text-lg">Join the table</button>
        </form>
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
          Twiggy uses your saved diet, allergies and budget. Friends see your name and diet, never your allergies.
        </p>
        <button className="btn-main mt-5 text-lg" onClick={join}>
          Join the table
        </button>
        {alert}
      </main>
    );

  return (
    <main className="mx-auto max-w-5xl px-4 py-10 sm:px-6">
      <h1 className="text-5xl font-bold">{table.members[0].you ? "Your table" : title}</h1>
      <ul className="mt-5 flex flex-wrap gap-2">
        {table.members.map((m: any, i: number) => (
          <li
            key={i}
            className={`rounded-lg border px-3 py-1.5 ${m.you ? "border-ink bg-ink text-white" : "border-line bg-paper"}`}
          >
            {m.you ? "You" : m.name}, {dietName(m.diet)}
            {m.ordered && ", ordered"}
          </li>
        ))}
      </ul>
      <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2">
        <button className={table.members.length === 1 ? "btn-main" : "btn-quiet"} onClick={share}>
          {copied ? "Link copied" : "Invite friends"}
        </button>
        {table.members.length === 1 && <p className="text-ink-2">Only you so far. Friends appear here as soon as they join.</p>}
      </div>

      <h2 className="mt-10 text-3xl font-bold">
        {table.plans.length
          ? `${table.kitchens_that_work} ${table.kitchens_that_work === 1 ? "kitchen works" : "kitchens work"} for everyone`
          : "No kitchen works for everyone yet"}
      </h2>
      <p className="mt-1 max-w-[62ch] text-ink-2">
        {table.plans.length
          ? "Each dish fits that person's diet, allergies and budget. Everyone adds and pays for their own."
          : "Someone's budget or diet rules out every open kitchen. A slightly higher budget usually helps."}
      </p>
      {alert}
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
                <span>Table total</span>
                <span>{rupees(p.total)}</span>
              </p>
              <button
                className={`${i === 0 ? "btn-main" : "btn-quiet"} mt-4 w-full font-sans text-base`}
                onClick={() =>
                  act(async () => {
                    await api("/api/cart", {
                      body: { dish_id: p.picks.find((x: any) => x.you).dish_id, mode: "set", replace_cart: true },
                    });
                    location.href = "/"; // their bill is waiting there
                  })
                }
              >
                Get mine
              </button>
            </div>
          </li>
        ))}
      </ul>
    </main>
  );
}
