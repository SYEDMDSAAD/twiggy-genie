"use client";
// The first screen of an empty chat: ideas for right now, examples, and a table for friends.
import { useEffect, useState } from "react";
import { api, rupees } from "@/lib/client";
import { DishButton, type Send, VegMark } from "./food";
import { type Profile, rulesInWords } from "./profile-form";

interface Ideas {
  moment: { time: string; weather: string | null };
  usual: { dish_id: string; name: string; restaurant_name: string; price: number } | null;
  ideas: {
    label: string;
    dish_id: string;
    dish: string;
    veg_type: string;
    restaurant: string;
    price: number;
    eta_minutes: number;
  }[];
}
const EXAMPLES = ["Something spicy under ₹300 in 30 minutes", "Kuch halka sa lunch, jaldi", "Biryani for two"];

export function Start({ user, onSend, onRules }: { user: Profile; onSend: Send; onRules: () => void }) {
  const [now, setNow] = useState<Ideas | null>(null);
  useEffect(() => {
    api<Ideas>("/api/suggestions")
      .then(setNow)
      .catch(() => {});
  }, [user]);
  const startTable = async () => {
    location.href = `/table/${(await api("/api/tables", { method: "POST" })).id}`;
  };

  return (
    <section className="py-2 sm:py-8">
      <h1 className="text-4xl font-bold sm:text-5xl">
        What are you hungry for{user.name !== "Guest" ? `, ${user.name.split(" ")[0]}` : ""}?
      </h1>
      <p className="mt-2 min-h-7 text-ink-2">
        {now && `${now.moment.time} in ${user.city}${now.moment.weather ? `, ${now.moment.weather}` : ""}`}
      </p>
      <button
        onClick={onRules}
        className="mt-3 flex min-h-11 w-full items-center gap-2.5 rounded-lg border border-line px-3 py-1.5 text-left hover:border-ink"
      >
        <VegMark type={user.diet === "nonveg" ? "nonveg" : user.diet === "eggetarian" ? "egg" : "veg"} />
        <span className="min-w-0 flex-1">
          {rulesInWords(user)}, around {rupees(user.budget)}, to {user.address}
        </span>
        <span className="font-semibold underline underline-offset-4">Change</span>
      </button>

      <h2 className="mt-7 text-xl font-bold">Good right now, and safe for you</h2>
      <ul className="mt-2 grid gap-2 sm:grid-cols-3">
        {now?.usual && (
          <li className="sm:col-span-3">
            <button
              className="btn-quiet w-full justify-start border-ink text-left"
              onClick={() => onSend("My usual, please", { dish_id: now.usual!.dish_id })}
            >
              Your usual: {now.usual.name} from {now.usual.restaurant_name}, {rupees(now.usual.price)}
            </button>
          </li>
        )}
        {!now && [1, 2, 3].map((i) => <li key={i} className="working h-24 rounded-lg bg-steel-2 sm:h-32" />)}
        {now?.ideas.map((i) => (
          <li key={i.dish_id}>
            <DishButton
              label={i.label}
              dish={{ ...i, name: i.dish }}
              onClick={() => onSend(`${i.dish} from ${i.restaurant}, please`, { dish_id: i.dish_id })}
            />
          </li>
        ))}
      </ul>

      <h2 className="mt-7 text-xl font-bold">Or just ask, by typing or speaking</h2>
      <ul className="mt-2 flex flex-wrap gap-2">
        {EXAMPLES.map((e) => (
          <li key={e}>
            <button className="btn-quiet text-left" onClick={() => onSend(e)}>
              {e}
            </button>
          </li>
        ))}
      </ul>

      <div className="mt-7 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-5">
        <div className="min-w-0 flex-1 basis-64">
          <h2 className="text-xl font-bold">Eating with friends?</h2>
          <p className="text-ink-2">Share a link, and find one kitchen that suits everyone.</p>
        </div>
        <button className="btn-quiet" onClick={startTable}>
          Start a table
        </button>
      </div>
    </section>
  );
}
