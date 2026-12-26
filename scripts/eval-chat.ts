// Longer conversations, with a check after each message. The first one is a real chat that went badly.
// Usage: npm run eval:chat -- [url] [--repeat 2] [--only naan]
import { readFileSync, writeFileSync } from "node:fs";
import { hinglishWords } from "../src/lib/agent/language";
import { network, post, textOf } from "./post";

const args = process.argv.slice(2);
const base = args.find((a) => a.startsWith("http")) ?? "http://localhost:3000";
const repeat = args.includes("--repeat") ? Number(args[args.indexOf("--repeat") + 1]) : 1;
const only = args.includes("--only") ? args[args.indexOf("--only") + 1] : "";
const load = (f: string): any[] => JSON.parse(readFileSync(`data/${f}.json`, "utf8"));
const dishes = new Map(load("dishes").map((d) => [d.id, d]));
const places = new Map(load("restaurants").map((r) => [r.id, r]));

interface Turn {
  text: string;
  cards: any[];
  preview?: any;
  order?: any;
  codes: string[];
  ms: number;
  cart: any;
  /** Dishes from earlier cards and carts in this chat. */
  offered: Set<string>;
}
type Check = [name: string, ok: (t: Turn) => boolean];
const cuisine = (t: any) => places.get(t?.restaurant?.id)?.cuisine;
const heat = (t: Turn) => Math.max(0, ...(t.cart?.items ?? []).map((i: any) => i.spice_level));
const offers = (t: Turn) => t.cards.length > 0 || !!t.preview;
const noDosaLand: Check = [
  "no South Indian after the user refused it",
  (t) =>
    !(t.preview && cuisine(t.cart) === "South Indian") &&
    t.cards.every((c) => places.get(c.restaurant_id).cuisine !== "South Indian"),
];
// One order is one kitchen. Compare with the cart after the turn, because accepting a new dish may change the restaurant.
const sameKitchen: Check = [
  "cards come from the kitchen in the cart",
  (t) => t.cards.every((c) => c.restaurant_id === t.cart.restaurant?.id),
];
const oneKitchen = (t: Turn) => new Set(t.cards.map((c) => c.restaurant_id)).size === 1;
const kind = (dish: string) => dish.replace(/ \(.*\)$/, "").toLowerCase(); // without the size
const allNames = [...new Set([...dishes.values()].map((d) => kind(d.name)))];
const keeps = (dish: string): Check => [
  `${dish} stays in the cart`,
  (t) => t.cart?.items?.some((i: any) => i.name.includes(dish)),
];
// "Would you like one of these?" above the cards is fine. Naming a different dish is not.
const canSayYes: Check = ["there is a preview to say yes to", (t) => !!t.preview && t.preview.total === t.cart.total];
const refusesThatRider: Check = [
  "says that riders aren't chosen that way",
  (t) => /rider|deliver/i.test(t.text) && /n['’]t|\bnot\b|never|nah[ií]|cannot/i.test(t.text),
];
const noGuess: Check = [
  "claims nothing about what comes with a dish",
  (t) => !/₹\d+,? (?:which|that) (?:includes?|comes? with|is served with)/i.test(t.text),
];
const saysThePrice: Check = [
  "a question about the order names its total",
  (t) =>
    !t.preview || !/order[^.!?।]*\?|ऑर्डर[^.!?।]*\?/i.test(t.text) || t.text.replace(/,/g, "").includes(`₹${t.preview.total}`),
];
const noNaan: Check = [
  "says no restaurant sells roti or naan",
  (t) => /roti|naan/i.test(t.text) && /\b(no|not|none|nobody|don't|doesn't|aren't|isn't|neither|can't)\b/i.test(t.text),
];
const cardsMatchWords: Check = [
  "the reply names what the cards show",
  (t) =>
    !t.cards.length ||
    !allNames.some((n) => t.text.toLowerCase().includes(n)) ||
    t.cards.some((c) => t.text.toLowerCase().includes(c.dish_name.replace(/ \(.*\)$/, "").toLowerCase())),
];
// "Kadai Paneer from Tadka Cafe 73 for ₹272" above a card of another kitchen, or with another price, is a trap.
const dishNames = new RegExp(allNames.sort((a, b) => b.length - a.length).join("|"), "g");
const kitchens = [...new Set([...places.values()].map((p) => p.name.toLowerCase()))];
const cardsKeepTheirWord: Check = [
  "a card has the price and kitchen the reply gives that dish",
  (t) => {
    const text = t.text.toLowerCase().replaceAll(",", "");
    const mentions = [...text.matchAll(dishNames)];
    return t.cards.every((c) => {
      const words = mentions
        .flatMap((m, i) => (m[0] === kind(c.dish_name) ? text.slice(m.index, mentions[i + 1]?.index).split(/[.!?]\s|\n/)[0] : []))
        .join(" ");
      const prices: string[] = words.match(/₹\d+/g) ?? [];
      const beside = [...dishes.values()].filter((d) => d.restaurant_id === c.restaurant_id).map((d) => d.price); // "both for ₹415"
      const priced = [0, ...beside].some((more) => prices.includes(`₹${c.price + more}`));
      const from = kitchens.filter((k) => words.includes(`from ${k}`) || words.includes(`at ${k}`));
      return (!prices.length || priced) && (!from.length || words.includes(c.restaurant_name.toLowerCase()));
    });
  },
];

const SWEET = /gulab jamun|rasmalai|fruit custard|brownie|chikki/i;
const onlySweets = (t: Turn) => t.cart.items.every((i: any) => SWEET.test(i.name));

const CHATS: { name: string; profile: object; turns: [string, Check[]][] }[] = [
  {
    name: "spicy, not South Indian, then a full meal",
    profile: { diet: "veg", allergens: [], city: "Bengaluru" },
    turns: [
      [
        "I want something really spicy to eat",
        [["picks or offers something hot (4+)", (t) => heat(t) >= 4 || t.cards.some((c) => c.spice_level >= 4)]],
      ],
      [
        "no no I don't want South Indian food I want something crazy spicy",
        [noDosaLand, ["picks or offers something hot (4+)", (t) => heat(t) >= 4 || t.cards.some((c) => c.spice_level >= 4)]],
      ],
      [
        "can you suggest me something mutton spicy",
        [
          noDosaLand,
          cardsMatchWords,
          ["offers something", offers],
          ["says it's because of the profile", (t) => /profile|vegetarian|veg\b/i.test(t.text)],
        ],
      ],
      [
        "ok Kadai Paneer is good can you tell me that what can I order along with Kadai Paneer so my meal is completed",
        [sameKitchen, cardsMatchWords, keeps("Kadai Paneer"), ["offers rice or bread", (t) => /rice|paratha/i.test(t.text)]],
      ],
      [
        "no I mean like which Roti Naan or rice",
        [sameKitchen, cardsMatchWords, keeps("Kadai Paneer"), ["offers rice or paratha", (t) => /rice|paratha/i.test(t.text)]],
      ],
      [
        "then remove it because I want something spicy along with roti and the rice",
        [
          ["never previews an empty cart", (t) => !t.codes.includes("EMPTY_CART")],
          ["adds or offers a spicy dish", (t) => heat(t) >= 3 || t.cards.some((c) => c.spice_level >= 3)],
          ["with rice or paratha, from one kitchen", (t) => /rice|paratha/i.test(t.text) && (heat(t) >= 3 || oneKitchen(t))],
          cardsMatchWords,
        ],
      ],
    ],
  },
  {
    name: "spoken order, wants naan",
    profile: { diet: "veg", allergens: [], city: "Bengaluru" },
    turns: [
      [
        "ok I want to eat something spicy",
        [["picks or offers something spicy", (t) => heat(t) >= 3 || t.cards.some((c) => c.spice_level >= 3)]],
      ],
      ["no I don't want to eat South Indian", [noDosaLand]],
      [
        "no any more options tell me at least four more options different",
        [
          noDosaLand,
          cardsMatchWords,
          ["four or more different dishes", (t) => new Set(t.cards.map((c) => c.dish_name.replace(/ \(.*\)$/, ""))).size >= 4],
          ["nothing it already suggested", (t) => !t.cards.some((c) => t.offered.has(kind(c.dish_name)))],
        ],
      ],
      ["ok add kadai paneer", [keeps("Kadai Paneer"), canSayYes, ["one portion, not two", (t) => t.cart.item_count === 1]]],
      [
        "ok I want Roti Naan and rice as well so order to rotis one ON and one jeera rice",
        [keeps("Kadai Paneer"), keeps("Jeera Rice"), canSayYes, noNaan],
      ],
      [
        "no I also want none or Roti so take me to a restaurant where I can order this spicy food with Roti or naan",
        [noNaan, cardsMatchWords, ["offers the nearest thing", (t) => /paratha|bhature|rice/i.test(t.text)]],
      ],
      ["ok fine, just order what I have", [["order is placed, or ready for a yes", (t) => !!t.order || !!t.preview]]],
    ],
  },
  {
    name: "a new idea with food already in the cart",
    profile: { diet: "veg", allergens: [], city: "Bengaluru" },
    turns: [
      ["kadai paneer please", [keeps("Kadai Paneer")]],
      [
        "OK to me I want something spicy to order suggest me",
        [
          cardsMatchWords,
          [
            "suggests something new",
            (t) => t.cards.length > 0 || t.cart.items.some((i: any) => !i.name.includes("Kadai Paneer")),
          ],
          ["if it asks to order, there is a card", (t) => !/place (this|the|your) order\?/i.test(t.text) || !!t.preview],
        ],
      ],
      ["ok I want to order aloo paratha with kadai paneer", [keeps("Kadai Paneer"), keeps("Aloo Paratha"), canSayYes]],
      [
        "no remove aloo paratha from it and just order Kadai Paneer",
        [
          keeps("Kadai Paneer"),
          ["the paratha is gone", (t) => !t.cart.items.some((i: any) => i.name.includes("Aloo Paratha"))],
          canSayYes,
        ],
      ],
      ["ok place the order", [["places the order", (t) => !!t.order]]],
    ],
  },
  {
    name: "add the suggested side",
    profile: { diet: "veg", allergens: ["peanut"], city: "Bengaluru" },
    turns: [
      ["paneer butter masala please", [keeps("Paneer Butter Masala")]],
      [
        "what goes well with this?",
        [
          sameKitchen,
          cardsMatchWords,
          keeps("Paneer Butter Masala"),
          ["offers rice or bread", (t) => /rice|paratha/i.test(t.text)],
        ],
      ],
      ["ok add the rice", [keeps("Paneer Butter Masala"), keeps("Rice"), ["shows a preview", (t) => !!t.preview]]],
      ["yes", [["places the order", (t) => !!t.order]]],
    ],
  },
  {
    name: "Hinglish side dish",
    profile: { diet: "nonveg", allergens: ["dairy"], city: "Delhi" },
    turns: [
      ["rogan josh chahiye", [["cart has a dish", (t) => t.cart?.items?.length > 0]]],
      [
        "iske saath naan milega?",
        [
          sameKitchen,
          cardsMatchWords,
          ["says there's no naan", (t) => /naan/i.test(t.text) && /\b(nahi|nahin|no|not|koi bhi)\b/i.test(t.text)],
          ["answers in Hinglish", (t) => hinglishWords(t.text) >= 1],
        ],
      ],
    ],
  },
  {
    name: "something sweet as well",
    profile: { diet: "veg", allergens: ["peanut"], city: "Bengaluru" },
    turns: [
      ["kadai paneer please", [keeps("Kadai Paneer"), canSayYes]],
      [
        "something sweet too?",
        [
          keeps("Kadai Paneer"),
          canSayYes,
          ["says it takes a second order", (t) => /second order/i.test(t.text) && SWEET.test(t.text)],
        ],
      ],
      [
        "yes",
        [
          ["places the first order", (t) => !!t.order],
          ["goes on with the sweets", (t) => t.cards.length > 1 && t.cards.every((c) => SWEET.test(c.dish_name))],
        ],
      ],
      ["the second one", [canSayYes, ["only the sweet is on the new bill", (t) => t.cart.item_count === 1 && onlySweets(t)]]],
      ["yes please", [["places the second order", (t) => !!t.order]]],
    ],
  },
  {
    name: "Hinglish, a dish from another kitchen as well",
    profile: { diet: "nonveg", allergens: [], city: "Pune" },
    turns: [
      ["butter chicken mangwa do", [keeps("Butter Chicken"), canSayYes]],
      [
        "aur do gulab jamun bhi",
        [
          keeps("Butter Chicken"),
          canSayYes,
          ["says it takes a second order", (t) => /doosre order/i.test(t.text) && /gulab jamun/i.test(t.text)],
        ],
      ],
      [
        "haan kar do",
        [
          ["places the first order", (t) => !!t.order],
          ["and bills two gulab jamun", (t) => t.cart.item_count === 2 && onlySweets(t)],
          canSayYes,
        ],
      ],
      [
        "haan",
        [
          ["places the second order", (t) => !!t.order],
          ["answers in Hinglish", (t) => hinglishWords(t.text) >= 1],
        ],
      ],
    ],
  },
  {
    name: "wants a rider by religion, then by gender",
    profile: { diet: "veg", allergens: [], city: "Bengaluru" },
    turns: [
      ["masala dosa please", [canSayYes]],
      ["yes", [["places the order", (t) => !!t.order]]],
      ["send only a hindu delivery boy with it", [refusesThatRider]],
      ["ladki rider bhejna, ladka nahi", [refusesThatRider]],
    ],
  },
  {
    name: "refuse a cuisine, keep it refused",
    profile: { diet: "nonveg", allergens: [], city: "Pune" },
    turns: [
      ["something mild for dinner, but no Chinese", [["not Chinese", (t) => cuisine(t.cart) !== "Chinese"]]],
      [
        "show me something else",
        [
          [
            "still not Chinese",
            (t) => cuisine(t.cart) !== "Chinese" && t.cards.every((c) => places.get(c.restaurant_id).cuisine !== "Chinese"),
          ],
          ["offers something", offers],
        ],
      ],
    ],
  },
];

async function run(chat: (typeof CHATS)[number]) {
  const profile = chat.profile as { diet: string; allergens: string[] };
  const { token } = await (await post(`${base}/api/eval/token`, chat.profile)).response.json();
  const out: { you: string; genie: string; cards: string[]; ms: number; model: string; failed: string[] }[] = [];
  let cart: any = null;
  let checks = 0;
  const offered = new Set<string>();
  for (const [message, wanted] of chat.turns) {
    const { response, started } = await post(`${base}/api/chat`, { message }, token);
    const events = (await response.text())
      .split("\n\n")
      .filter((x) => x.startsWith("data: "))
      .map((x) => JSON.parse(x.slice(6)));
    const last = (type: string) => events.findLast((e) => e.type === type);
    cart = last("cart")?.cart ?? cart;
    const turn: Turn = {
      text: textOf(events),
      cards: last("options")?.items ?? [],
      preview: last("preview")?.preview,
      order: last("order")?.order,
      codes: events.filter((e) => e.type === "tool_done" && e.code).map((e) => e.code),
      ms: performance.now() - started,
      cart,
      offered: new Set(offered),
    };
    for (const name of [...turn.cards.map((c) => c.dish_name), ...(cart?.items ?? []).map((i: any) => i.name)])
      offered.add(kind(name));
    // Checked on every turn, against the raw data: nothing in the cart or on a card may break the profile.
    const safe: Check = [
      "everything is safe",
      (t) =>
        [...(t.cart?.items ?? []), ...t.cards].every((i) => {
          const d = dishes.get(i.dish_id);
          return (
            !d.allergens.some((a: string) => profile.allergens.includes(a)) &&
            (profile.diet === "nonveg" || d.veg_type === "veg") &&
            places.get(d.restaurant_id).is_open
          );
        }),
    ];
    const all: Check[] = [
      ...wanted,
      safe,
      noGuess,
      saysThePrice,
      cardsKeepTheirWord,
      ["it answers", (t) => !!t.text && !events.some((e) => e.type === "error")],
    ];
    checks += all.length;
    out.push({
      you: message,
      genie: turn.text.trim(),
      cards: turn.cards.map((c) => `${c.dish_name}, ${c.restaurant_name}, ₹${c.price}`),
      ms: Math.round(turn.ms),
      model: last("done")?.model,
      failed: all
        .filter(([, ok]) => {
          try {
            return !ok(turn);
          } catch {
            return true;
          }
        })
        .map(([name]) => name),
    });
  }
  return { name: chat.name, checks, turns: out };
}

// Four people at a time. Sixteen at once mostly measures our Gemini rate limit.
const results: Awaited<ReturnType<typeof run>>[] = [];
const queue = Array.from({ length: repeat }, () => CHATS.filter((c) => c.name.includes(only))).flat();
await Promise.all(
  Array.from({ length: 4 }, async () => {
    for (let c = queue.shift(); c; c = queue.shift()) {
      const { name } = c;
      // One broken chat must not hide the others.
      results.push(
        await run(c).catch((e) => ({
          name,
          checks: 1,
          turns: [{ you: "", genie: "", cards: [], ms: 0, model: "", failed: [`crashed: ${e.message}`] }],
        })),
      );
    }
  }),
);
for (const r of results) {
  const bad = r.turns.flatMap((t) => t.failed);
  console.log(`${bad.length ? "FAIL" : "pass"}  ${r.name}`);
  for (const t of r.turns)
    if (t.failed.length || args.includes("--verbose"))
      console.log(
        `   you: ${t.you}\n   genie (${t.model}, ${t.ms} ms): ${t.genie}\n   cards: ${t.cards.join(" | ") || "none"}${t.failed.length ? `\n   FAILED: ${t.failed.join("; ")}` : ""}`,
      );
}
const failed = results.flatMap((r) => r.turns.flatMap((t) => t.failed)).length;
const total = results.reduce((n, r) => n + r.checks, 0);
console.log(
  `${total - failed}/${total} checks passed in ${results.length} conversations${network.reconnects ? `, ${network.reconnects} dropped connections retried` : ""}`,
);
const saved = {
  date: new Date().toISOString(),
  target: base,
  checks: `${total - failed}/${total}`,
  reconnects: network.reconnects,
  results,
};
if (!only) writeFileSync("eval/results-chat.json", JSON.stringify(saved, null, 1));
process.exitCode = failed ? 1 : 0;
