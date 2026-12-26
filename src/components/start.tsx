"use client";
// The first screen of an empty chat: ideas for right now, examples, and a table for friends.
import { useEffect, useState } from "react";
import { api, rupees } from "@/lib/client";
import { DishButton, type Send, VegMark } from "./food";
import { Notify } from "./notify";
import { type Profile, rulesInWords } from "./profile-form";

interface Ideas {
  moment?: { time: string; weather: string | null };
  usual: { dish_id: string; name: string; restaurant_name: string; price: number; veg_type: string; eta_minutes: number } | null;
  ideas: {
    label: string;
    dish_id: string;
    dish: string;
    veg_type: string;
    restaurant: string;
    price: number;
    eta_minutes: number;
  }[];
  /** Things to say. Each one finds food in this city right now. */
  examples: string[];
}
/** The chat works without the ideas, so if they can't be loaded the screen still says what to ask. */
const NO_IDEAS: Ideas = { usual: null, ideas: [], examples: ["Something spicy under ₹300", "Kuch meetha, jaldi"] };

export function Start({ user, onSend, onRules }: { user: Profile; onSend: Send; onRules: () => void }) {
  const [now, setNow] = useState<Ideas | null>(null);
  useEffect(() => {
    let current = true;
    setNow(null); // ideas for the old food rules may break the new ones
    api<Ideas>("/api/suggestions")
      .catch(() => NO_IDEAS)
      .then((ideas) => current && setNow(ideas));
    return () => {
      current = false;
    };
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
        {now?.moment && `${now.moment.time} in ${user.city}${now.moment.weather ? `, ${now.moment.weather}` : ""}`}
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

      <Notify onlyInstalled />
      {now !== NO_IDEAS && <h2 className="mt-7 text-xl font-bold">Good right now, and safe for you</h2>}
      <ul className="mt-2 grid gap-2 sm:grid-cols-3">
        {now?.usual && (
          <li className="sm:col-span-3">
            <DishButton
              label="Your usual"
              dish={{ ...now.usual, restaurant: now.usual.restaurant_name }}
              onClick={() => onSend("My usual, please", { dish_id: now.usual!.dish_id })}
            />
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
        {!now &&
          ["w-72", "w-56", "w-40"].map((width) => <li key={width} className={`working h-11 rounded-lg bg-steel-2 ${width}`} />)}
        {now?.examples.map((e) => (
          <li key={e}>
            <button className="btn-quiet text-left" onClick={() => onSend(e)}>
              {e}
            </button>
          </li>
        ))}
      </ul>

      <div className="mt-7 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-5">
        <div className="min-w-0 flex-1 basis-64">
          <h2 className="text-xl font-bold">Eating together?</h2>
          <p className="text-ink-2">
            Share a link. Everyone picks food that is safe for them, and it comes as one order with one bill.
          </p>
        </div>
        <button className="btn-quiet" onClick={startTable}>
          Start a Family Order
        </button>
      </div>
    </section>
  );
}
