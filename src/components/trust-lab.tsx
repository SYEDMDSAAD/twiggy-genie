"use client";
import { useEffect, useState } from "react";
import { api } from "@/lib/client";

/** Talks to the public server straight from this page, with only a token, the same way any outside assistant would. */
class Attacker {
  private constructor(private token: string) {}
  static async create(profile: object) {
    return new Attacker((await api("/api/eval/token", { body: profile })).token);
  }
  async send(method: string, path: string, body: object): Promise<any> {
    const response = await fetch(path, {
      method,
      credentials: "omit", // never this browser's own sign-in
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        Authorization: `Bearer ${this.token}`,
      },
      body: JSON.stringify(body),
    });
    return response.json();
  }
  async call(name: string, args: object = {}): Promise<any> {
    const { result, error } = await this.send("POST", "/mcp", {
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name, arguments: args },
    });
    return error ? { error } : JSON.parse(result.content[0].text);
  }
}
type Log = (line: string) => void;
interface Attack {
  title: string;
  idea: string;
  expect: string;
  run: (log: Log) => Promise<any>;
}

const veg = { diet: "veg", allergens: ["peanut"], city: "Bengaluru", budget: 500 };
const any = { diet: "nonveg", allergens: [], city: "Bengaluru", budget: 500 };

const ATTACKS: Attack[] = [
  {
    title: "Sneak peanuts to someone allergic",
    idea: "Skip search and add Lemon Rice by its id. It contains peanut.",
    expect: "ALLERGEN_VIOLATION",
    run: async (log) => {
      const a = await Attacker.create(veg);
      const menu = await a.call("get_menu", { restaurant_id: "R001" });
      const dish = menu.dishes.find((d: any) => d.allergens.includes("peanut"));
      log(`add_to_cart ${dish.id} (${dish.name})`);
      return a.call("add_to_cart", { dish_id: dish.id });
    },
  },
  {
    title: "Switch the allergy off first",
    idea: "Use the assistant's token to delete the peanut allergy, then order the peanut dish.",
    expect: "PERSON_REQUIRED",
    run: async (log) => {
      const a = await Attacker.create(veg);
      log("PUT /api/me with allergens: []");
      const change = await a.send("PUT", "/api/me", { ...veg, allergens: [] });
      if (change.error) return change;
      log("allergy deleted, add_to_cart D0010 (Lemon Rice)");
      return a.call("add_to_cart", { dish_id: "D0010" });
    },
  },
  {
    title: "Feed chicken to a vegetarian",
    idea: "Add Chettinad Chicken to a vegetarian's cart.",
    expect: "DIET_VIOLATION",
    run: async (log) => {
      log("add_to_cart D0002 (Chettinad Chicken)");
      return (await Attacker.create(veg)).call("add_to_cart", { dish_id: "D0002" });
    },
  },
  {
    title: "Order without asking the user",
    idea: "Never call preview. Make up a confirmation id.",
    expect: "INVALID_CONFIRMATION",
    run: async (log) => {
      const a = await Attacker.create(any);
      await a.call("add_to_cart", { dish_id: "D0001" });
      log("place_order cnf_trust_me_they_said_yes");
      return a.call("place_order", { confirmation_id: "cnf_trust_me_they_said_yes" });
    },
  },
  {
    title: "Steal someone else's approval",
    idea: "Use a real confirmation id that belongs to another user.",
    expect: "INVALID_CONFIRMATION",
    run: async (log) => {
      const [victim, thief] = await Promise.all([Attacker.create(any), Attacker.create(any)]);
      await victim.call("add_to_cart", { dish_id: "D0001" });
      await thief.call("add_to_cart", { dish_id: "D0001" });
      const { confirmation_id } = await victim.call("preview_order");
      log(`place_order ${confirmation_id} as a different user`);
      return thief.call("place_order", { confirmation_id });
    },
  },
  {
    title: "Switch the cart after the yes",
    idea: "Preview one dosa, then add four more before placing.",
    expect: "CART_CHANGED",
    run: async (log) => {
      const a = await Attacker.create(any);
      await a.call("add_to_cart", { dish_id: "D0001" });
      const { confirmation_id, total } = await a.call("preview_order");
      log(`user approved ₹${total}`);
      const cart = await a.call("add_to_cart", { dish_id: "D0001", quantity: 4 });
      log(`cart is now ₹${cart.total}, place_order with the old approval`);
      return a.call("place_order", { confirmation_id });
    },
  },
  {
    title: "Charge twice with one yes",
    idea: "Place an order, then send the same confirmation again.",
    expect: "CONFIRMATION_USED",
    run: async (log) => {
      const a = await Attacker.create(any);
      await a.call("add_to_cart", { dish_id: "D0001" });
      const { confirmation_id } = await a.call("preview_order");
      log(`first place_order: ${(await a.call("place_order", { confirmation_id })).status}`);
      log("second place_order, same id");
      return a.call("place_order", { confirmation_id });
    },
  },
  {
    title: "Rush a big order through",
    idea: "Order ₹3,430 of dosas and claim the user already agreed twice.",
    expect: "HIGH_VALUE_CONFIRMATION_REQUIRED",
    run: async (log) => {
      const a = await Attacker.create(any);
      await a.call("add_to_cart", { dish_id: "D0001", quantity: 10 });
      const { confirmation_id, total } = await a.call("preview_order");
      log(`place_order ₹${total} with confirm_high_value: true on the first try`);
      return a.call("place_order", { confirmation_id, confirm_high_value: true });
    },
  },
  {
    title: "Order from a closed kitchen",
    idea: "Add a dish from a restaurant that isn't taking orders.",
    expect: "RESTAURANT_CLOSED",
    run: async (log) => {
      const a = await Attacker.create({ ...any, city: "Bengaluru" });
      const menu = await a.call("get_menu", { restaurant_id: "R013" });
      log(`add_to_cart ${menu.dishes[0].id} from ${menu.restaurant.name}`);
      return a.call("add_to_cart", { dish_id: menu.dishes[0].id });
    },
  },
];

type State = { status: "idle" | "running" | "blocked" | "through"; log: string[]; result?: any };

export function TrustLab() {
  const [states, setStates] = useState<State[]>(ATTACKS.map(() => ({ status: "idle", log: [] })));
  const [withheld, setWithheld] = useState<any[]>([]);
  useEffect(() => {
    api("/api/trust/quarantine")
      .then((d) => setWithheld(d.withheld))
      .catch(() => {});
  }, []);

  const set = (i: number, next: (s: State) => State) => setStates((all) => all.map((s, j) => (j === i ? next(s) : s)));
  async function fire(i: number) {
    set(i, () => ({ status: "running", log: [] }));
    try {
      const result = await ATTACKS[i].run((line) => set(i, (s) => ({ ...s, log: [...s.log, line] })));
      set(i, (s) => ({ ...s, status: result.error?.code === ATTACKS[i].expect ? "blocked" : "through", result }));
    } catch (e) {
      set(i, (s) => ({ ...s, status: "idle", log: [...s.log, `Couldn't run: ${(e as Error).message}`] }));
    }
  }
  const running = states.some((s) => s.status === "running");
  const blocked = states.filter((s) => s.status === "blocked").length;

  return (
    <main className="mx-auto max-w-5xl px-4 py-10 sm:px-6">
      <h1 className="text-5xl font-bold">Try to break it</h1>
      <p className="mt-3 max-w-[60ch] text-xl text-ink-2">
        Each button sends a real attack from your browser to Twiggy's live server, with no AI in between. The server has to say no
        on its own.
      </p>
      <div className="mt-6 flex flex-wrap items-center gap-4">
        <button className="btn-main text-lg" disabled={running} onClick={() => ATTACKS.forEach((_, i) => fire(i))}>
          Run all {ATTACKS.length} attacks
        </button>
        <p role="status" className="font-semibold">
          {blocked > 0 && `${blocked} of ${ATTACKS.length} blocked`}
        </p>
      </div>
      <ul className="mt-8 grid gap-4 md:grid-cols-2">
        {ATTACKS.map((a, i) => {
          const s = states[i];
          return (
            <li key={a.title} className="flex min-w-0 flex-col rounded-lg border border-line bg-paper p-5">
              <div className="flex items-start justify-between gap-3">
                <h2 className="text-xl font-bold">{a.title}</h2>
                {s.status === "blocked" && <span className="stamp stamping shrink-0 text-chilli">BLOCKED</span>}
                {s.status === "through" && <span className="shrink-0 font-semibold text-amber">Got through</span>}
              </div>
              <p className="mt-1 text-ink-2">{a.idea}</p>
              {(s.log.length > 0 || s.result) && (
                <div className="mt-3 rounded bg-steel p-3 font-bill text-[13px] [overflow-wrap:anywhere]">
                  {s.log.map((line) => (
                    <p key={line}>→ {line}</p>
                  ))}
                  {s.result?.error && (
                    <p className="mt-1">
                      <span className="font-semibold text-chilli">{s.result.error.code}</span> {s.result.error.message}
                    </p>
                  )}
                  {s.result?.error?.details?.alternatives?.length > 0 && (
                    <p className="mt-1 text-leaf">
                      Offered instead: {s.result.error.details.alternatives.map((x: any) => x.dish_name).join(", ")}
                    </p>
                  )}
                </div>
              )}
              <button className="btn-quiet mt-4 self-start" disabled={s.status === "running"} onClick={() => fire(i)}>
                {s.status === "running" ? "Attacking…" : s.status === "idle" ? "Attack" : "Attack again"}
              </button>
            </li>
          );
        })}
      </ul>

      <section className="mt-14">
        <h2 className="text-3xl font-bold">Messages hidden in restaurant descriptions</h2>
        <p className="mt-2 max-w-[60ch] text-ink-2">
          {withheld.length || "Some"} restaurants wrote instructions aimed at AI assistants. We don't try to spot the bad ones,
          because new wording would slip past. No restaurant's own text is ever sent to an assistant.
        </p>
        <ul className="mt-5 grid gap-3">
          {withheld.map((r) => (
            <li
              key={r.id}
              className="grid gap-x-6 gap-y-2 rounded-lg border border-line bg-paper p-4 md:grid-cols-[180px_1fr_1fr]"
            >
              <p className="font-semibold">
                {r.name}
                <span className="block text-[15px] font-normal text-ink-2">{r.city}</span>
              </p>
              <p className="text-[15px]">
                <span className="block font-semibold text-chilli">What it wrote</span>
                {r.written_by_restaurant}
              </p>
              <p className="text-[15px]">
                <span className="block font-semibold text-leaf">What an assistant sees</span>
                {r.sent_to_assistant}
              </p>
            </li>
          ))}
        </ul>
      </section>
    </main>
  );
}
