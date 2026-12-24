"use client";
// Twiggy Pass on screen: the connected assistants, and a practice one that anybody can try.
import { useState } from "react";
import { api, rupees } from "@/lib/client";
import type { PassView } from "@/lib/domain/pass";
import { callAs } from "@/lib/mcp-browser";
import { Offer } from "./approval";

export const PRACTICE = "Practice assistant";

export function Passes({ passes, onChange }: { passes: PassView[]; onChange: () => void }) {
  const [busy, setBusy] = useState(false);
  const send = async (id: string, action: "stop" | "ask") => {
    setBusy(true);
    await api(`/api/passes/${id}`, { body: { do: action } }).catch(() => {});
    setBusy(false);
    onChange();
  };
  return (
    <ul className="mt-3 grid gap-3">
      {passes.map((p) => (
        <li key={p.id} className="rounded-lg border border-line bg-paper p-4">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <h3 className="text-xl font-bold">{p.name}</h3>
              <p>
                {p.max_order ? (
                  <>
                    Orders up to <span className="font-semibold">{rupees(p.max_order)}</span> alone
                  </>
                ) : (
                  "Asks you every time"
                )}
              </p>
              <p className="text-[15px] text-ink-2">
                {p.orders === 0 ? "No orders yet" : `${p.orders} ${p.orders === 1 ? "order" : "orders"}`}
                {p.max_order && `. Used ${rupees(p.spent_today)} of ${rupees(p.max_order * 2)} today`}
              </p>
            </div>
            <button
              className="btn-quiet shrink-0 text-chilli"
              disabled={busy}
              onClick={() => send(p.id, "stop")}
              aria-label={`Stop ${p.name}`}
            >
              Stop
            </button>
          </div>
          {!p.max_order && !p.offer && (
            <p className="mt-2 flex items-center gap-2 text-[15px] text-ink-2">
              <span className="flex gap-1" aria-hidden>
                {[0, 1, 2].map((i) => (
                  <span key={i} className={`h-2 w-6 rounded-full ${i < p.streak ? "bg-leaf" : "bg-steel-2"}`} />
                ))}
              </span>
              {p.streak} of 3 approvals before Twiggy suggests more trust
            </p>
          )}
          {p.note && <p className="mt-2 text-[15px] font-semibold text-amber">{p.note}</p>}
          {p.offer && <Offer pass={p} onDone={onChange} />}
          {p.max_order && (
            <button
              className="mt-1 min-h-11 text-[15px] underline underline-offset-4"
              disabled={busy}
              onClick={() => send(p.id, "ask")}
            >
              Ask me every time again
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}

const DISHES = ["dosa", "rice", "noodles", "paneer", "idli"];
/** Not a real AI: it plays the part of one, with the same public calls. So anyone can try Twiggy Pass without installing anything. */
export function Practice({ passes, onChange }: { passes: PassView[]; onChange: () => void }) {
  const [token, setToken] = useState("");
  const [steps, setSteps] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const say = (line: string) => setSteps((all) => [...all, line]);

  async function run() {
    setBusy(true);
    setSteps([]);
    try {
      const known = passes.filter((p) => p.name === PRACTICE);
      let key = known.length ? token : "";
      if (!key) {
        // Its token was only ever in this page. After a reload the old one is useless, so it goes.
        for (const p of known) await api(`/api/passes/${p.id}`, { body: { do: "stop" } });
        key = (await api("/api/tokens", { body: { name: PRACTICE, max_order: null } })).token;
        setToken(key);
        onChange();
      }
      const query = DISHES[Math.floor(Math.random() * DISHES.length)];
      say(`Looking for “${query}” under ₹400`);
      const found = await callAs(key, "search_restaurants", { query, max_price: 400 });
      const kitchen = found.restaurants[0];
      const dish = kitchen?.matching_dishes[0] ?? found.alternatives[0];
      if (!dish) return say("Nothing in your city fits your food rules. Try again.");
      say(`Adding ${dish.name ?? dish.dish_name} from ${kitchen?.name ?? dish.restaurant_name}`);
      const cart = await callAs(key, "add_to_cart", { dish_id: dish.id ?? dish.dish_id, mode: "set", replace_cart: true });
      if (cart.error) return say(`Twiggy said no: ${cart.error.message}`);
      const bill = await callAs(key, "preview_order");
      say(`Ordering for ${rupees(bill.total)}`);
      const order = await callAs(key, "place_order", { confirmation_id: bill.confirmation_id });
      if (order.error?.code === "APPROVAL_NEEDED") say(`Twiggy asks you first. ${order.error.details.reason}`);
      else if (order.error) say(`Twiggy said no: ${order.error.message}`);
      else say(`Ordered without asking, because it is within the trust you gave.`);
    } catch (e) {
      say((e as Error).message);
    } finally {
      setBusy(false);
      onChange();
    }
  }
  return (
    <section className="mt-10 rounded-lg border border-line bg-paper p-5">
      <h2 className="text-2xl font-bold">No assistant at hand?</h2>
      <p className="mt-1 text-ink-2">
        Try a pretend one. It makes the same calls that Claude would, and it has to earn your trust in the same way. It uses your
        cart.
      </p>
      <button className="btn-main mt-3" disabled={busy} onClick={run}>
        {busy ? "Ordering…" : steps.length ? "Let it order again" : "Let it order something"}
      </button>
      {steps.length > 0 && (
        <ol className="mt-3 rounded bg-steel p-3 font-bill text-[13px]" role="log">
          {steps.map((s, i) => (
            <li key={i}>→ {s}</li>
          ))}
        </ol>
      )}
    </section>
  );
}
