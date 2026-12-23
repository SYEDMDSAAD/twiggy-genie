// The backup agent: a small parser with no AI model. It takes over if Gemini is unreachable, so the
// live link keeps working. It uses the same tools and the same gate, only with less understanding.
import { queryTokens } from "../domain/catalog";
import { isYes } from "./gate";
import type { Context, Message, Model, Reply, ToolCall } from "./types";

const NUMBERS: Record<string, number> = { one: 1, ek: 1, two: 2, do: 2, couple: 2, three: 3, teen: 3, four: 4, char: 4, five: 5, paanch: 5, six: 6, ten: 10, das: 10 };
const num = (w: string | undefined) => (w === undefined ? undefined : /^\d+$/.test(w) ? Number(w) : NUMBERS[w.toLowerCase()]);
const N = `(\\d+|${Object.keys(NUMBERS).join("|")})`;
const NOISE = new Set("less milder spice i am im is was are it that this want need hungry have can could you give show find arrives arrive arriving delivered minutes minute mins min within less than below max upto rs rupees inr allergic allergy whatever they recommend something nice good office team home now today tonight quick fast kuch khana khane mujhe mera chahiye do de mangwa manga order karo hai ka ki ke se and people person portions plates plate for the us spicy mild teekha masaledar cheap sasta cheapest dairy gluten soy egg-free would like love under over about around".split(" "));

interface Parsed { search: Record<string, any>; quantity: number; hasSignal: boolean }

export function parseRequest(text: string): Parsed {
  let t = ` ${text.toLowerCase().replace(/[₹,]/g, " ")} `;
  const take = (re: RegExp) => { const m = t.match(re); if (m) t = t.replace(m[0], " "); return m; };
  const search: Record<string, any> = {};

  const avoid: string[] = [];
  const allergy = /(?:allergic to|allergy to|without|free of|no)\s+((?:tree )?[a-z]+)|\b([a-z]+)[- ]free\b/;
  for (let m = take(allergy); m; m = take(allergy)) avoid.push(m[1] ?? m[2]);
  if (avoid.length) search.exclude_allergens = avoid;

  const eta = take(/(?:in|within|under)?\s*(\d+)\s*(?:min|mins|minute|minutes)\b/);
  if (eta) search.max_eta_minutes = Number(eta[1]);
  const price = take(/(?:under|below|less than|max|upto|up to|within)\s*(?:rs\.?|inr|rupees)?\s*(\d{2,5})/) ?? take(/(\d{2,5})\s*(?:se kam|ke andar|rupees|rs)/);
  if (/\b(spicy|teekha|masaledar)\b/.test(t)) search.min_spice = 3;
  if (/\b(mild|less spicy|not spicy|kam teekha)\b/.test(t)) { search.max_spice = 1; delete search.min_spice; }
  if (/\b(cheap|cheapest|sasta)\b/.test(t)) search.sort_by = "price";
  if (/\b(light)\b/.test(t)) search.max_spice ??= 2;

  const people = take(new RegExp(`\\bfor ${N}\\b`)) ?? take(new RegExp(`^\\s*(?:order|get me|i want)?\\s*${N}\\b(?=\\s+[a-z])`)) ?? take(new RegExp(`\\b${N}\\s+(?:plates?|portions?)`));
  const quantity = Math.min(50, Math.max(1, num(people?.[1]) ?? 1));
  if (price) search.max_price = Math.floor(Number(price[1]) / quantity);

  const words = queryTokens(t).filter((w) => !NOISE.has(w));
  if (words.length) search.query = words.join(" ");
  const diet = /\b(veg|vegetarian|jain|lunch|dinner|breakfast)\b/.test(t);
  return { search, quantity, hasSignal: diet || Object.keys(search).length > 0 };
}

const PAIR = /\b(along with|goes? with|go well|complete (?:my|the) meal|meal is complete|side dish|ke saath|saath mein)\b/;
const ZERO = { input: 0, output: 0 };
const say = (text: string): Reply => ({ text, calls: [], usage: ZERO, model: "rules" });
const call = (name: string, args: Record<string, any> = {}): Reply =>
  ({ text: "", calls: [{ id: `rule_${Math.random().toString(36).slice(2, 10)}`, name, args }], usage: ZERO, model: "rules" });

export const rulesModel: Model = {
  name: "rules",
  async generate({ context, history, onText }) {
    const start = history.findLastIndex((m) => m.role === "user");
    const user = history[start] as Extract<Message, { role: "user" }>;
    const steps = history.slice(start + 1);
    const reply = decide(context, user.text, steps, history.slice(0, start));
    if (reply.text) onText(reply.text);
    return reply;
  },
};

type ToolMessage = Extract<Message, { role: "tool" }>;

function decide(c: Context, text: string, steps: Message[], earlier: Message[]): Reply {
  const last = steps.findLast((m): m is ToolMessage => m.role === "tool");
  if (last) return afterTool(c, text, last, steps);
  const t = text.toLowerCase();

  if (c.pending && isYes(text)) return call("place_order", { confirmation_id: c.pending.confirmation_id });
  if (/\bcancel\b/.test(t)) return call("track_order");
  if (/\b(track|where is|where's|status|kahan|kaha)\b/.test(t)) return call("track_order");
  if (/\b(check ?out|check my cart|preview)\b/.test(t)) return c.cart.items.length ? call("preview_order") : say("Your cart is empty. What would you like?");
  if (/\b(show|view|what'?s in).*(cart|order)\b/.test(t)) return call("view_cart");
  if (/\b(usual|same as last|wahi)\b/.test(t)) return c.usual ? call("add_to_cart", { dish_id: c.usual.dish_id }) : say("You haven't ordered with me yet, so I don't know your usual. What are you in the mood for?");

  const line = c.cart.items.at(-1);
  const change = t.match(new RegExp(`(?:make it|make that|change (?:it )?to|i want)\\s+${N}\\s*(?:please)?\\s*[.!]?$`)) ?? t.match(new RegExp(`^\\s*${N}\\s*(?:kar do|kardo|please)?\\s*$`));
  const options = lastOptions(earlier);
  const choice = pickOption(t, options);
  if (choice && !(line && /make it/.test(t))) {
    // "The first one" should keep the "10" from the request before it.
    const request = earlier.findLast((m) => m.role === "user");
    const quantity = num(t.match(new RegExp(`\\b${N} of (?:them|those)`))?.[1]) ?? (request?.role === "user" ? parseRequest(request.text).quantity : 1);
    return call("add_to_cart", { dish_id: choice, quantity, ...(line && { replace_cart: true }) });
  }
  if (change) return line ? call("add_to_cart", { dish_id: line.dish_id, quantity: num(change[1])!, mode: "set" }) : say("Two of what? Your cart is empty. Tell me a dish or a cuisine.".replace("Two", cap(change[1])));

  if (line && /\b(remove|hata|delete)\b/.test(t)) return call("add_to_cart", { dish_id: named(c, t).dish_id, quantity: 0, mode: "set" });
  if (line && /\b(swap|replace|instead|change|badal|less spicy|milder)\b/.test(t)) {
    const old = named(c, t);
    const wanted = parseRequest(t.replace(/.*\b(for|with|to)\b/, ""));
    return call("search_restaurants", { ...wanted.search, min_spice: undefined, ...(/(less spicy|milder|kam teekha)/.test(t) && { max_spice: Math.max(0, old.spice_level - 1) }), limit: 20 }); // wide enough to include the restaurant already in the cart
  }

  if (line && PAIR.test(t)) return call("search_restaurants", { goes_with_cart: true });
  const parsed = parseRequest(text);
  if (!parsed.hasSignal) return say(`What are you in the mood for? Tell me a dish, a cuisine or a budget, and I'll find something ${c.profile.diet === "nonveg" ? "good" : c.profile.diet} in ${c.profile.city}.`);
  return call("search_restaurants", parsed.search);
}

function afterTool(c: Context, text: string, last: ToolMessage, steps: Message[]): Reply {
  const t = text.toLowerCase();
  const d = last.data;
  if (last.name === "search_restaurants" && c.cart.items.length && PAIR.test(t)) {
    const place = d.restaurants?.[0];
    return say(place ? `From the same kitchen, these go well with your ${c.cart.items.at(-1)!.name}: ${place.matching_dishes.slice(0, 3).map((x: any) => `${x.name}, ₹${x.price}`).join("; ")}. Which one should I add?` : d.note);
  }
  if (last.name === "search_restaurants") {
    const cancelled = !d.restaurants?.length;
    if (cancelled) return say(d.alternatives?.length ? `${d.note?.split(". ")[0] ?? "Nothing matches"}. ${offer(d.alternatives)}` : `Sorry, nothing in ${c.profile.city} fits that and your profile. Try a different dish or a higher budget.`);
    const swapping = c.cart.items.length > 0 && /\b(swap|replace|instead|change|badal|less spicy|milder)\b/.test(t);
    const old = swapping ? named(c, t) : undefined;
    const place = d.restaurants.find((r: any) => r.id === c.cart.restaurant?.id) ?? d.restaurants[0];
    const dish = place.matching_dishes.find((x: any) => x.id !== old?.dish_id) ?? place.matching_dishes[0];
    if (swapping && place.id === c.cart.restaurant?.id) return call("add_to_cart", { dish_id: dish.id, quantity: old!.quantity, replaces_dish_id: old!.dish_id });
    return call("add_to_cart", { dish_id: dish.id, quantity: swapping ? old!.quantity : parseRequest(text).quantity, ...(c.cart.items.length && { replace_cart: true }) });
  }
  if (!last.ok) {
    const alternatives = d.details?.alternatives;
    if (d.code === "HIGH_VALUE_CONFIRMATION_REQUIRED") return say(`This order is ₹${d.details.total}, which is above ₹2,000, so I'm asking once more. Shall I place it?`);
    if (d.code === "EMPTY_CART") return say("Your cart is empty now. What would you like instead?");
    if (d.code === "CONFIRMATION_EXPIRED" || d.code === "CART_CHANGED") return call("preview_order");
    return say(alternatives?.length ? `${d.message} ${offer(alternatives)}` : d.message);
  }
  switch (last.name) {
    case "add_to_cart": return call("preview_order");
    case "preview_order": {
      const items = d.items.map((i: any) => `${i.quantity} × ${i.name}`).join(", ");
      const over = d.over_budget_by ? ` That's ₹${d.over_budget_by} over your usual budget.` : "";
      return say(`${items} from ${d.restaurant.name}: ₹${d.total}, about ${d.eta_minutes} minutes.${over} Shall I place the order?`);
    }
    case "place_order": return say(`Order placed. ${d.restaurant.name} should reach you in about ${d.eta_minutes} minutes.`);
    case "cancel_order": return say("Done, that order is cancelled.");
    case "track_order":
      if (/\bcancel\b/.test(t) && !steps.some((m) => m.role === "tool" && m.name === "cancel_order")) {
        return d.can_cancel ? call("cancel_order", { order_id: d.order_id }) : say(`That order is ${d.status.toLowerCase().replaceAll("_", " ")}, so it can't be cancelled now.`);
      }
      return say(`Your order from ${d.restaurant.name} is ${d.status.toLowerCase().replaceAll("_", " ")}.`);
    case "view_cart": return say(d.items.length ? `You have ${d.items.map((i: any) => `${i.quantity} × ${i.name}`).join(", ")}. Total ₹${d.total}.` : "Your cart is empty.");
    default: return say("Done.");
  }
}

const cap = (s: string) => s[0].toUpperCase() + s.slice(1);
const offer = (list: any[]) => `Safe options for you: ${list.map((a, i) => `${i + 1}) ${a.dish_name}, ₹${a.price}, ${a.eta_minutes} min (${[a.kind, ...a.trade_offs].join(", ")})`).join("; ")}. Which one?`;
const named = (c: Context, t: string) => c.cart.items.find((i) => i.name.toLowerCase().split(" ").some((w) => w.length > 3 && t.includes(w))) ?? c.cart.items.at(-1)!;

function lastOptions(earlier: Message[]): { dish_id: string; kind: string; dish_name: string }[] {
  const m = earlier.findLast((x): x is ToolMessage => x.role === "tool");
  return m?.data?.alternatives ?? m?.data?.details?.alternatives ?? [];
}
function pickOption(t: string, options: { dish_id: string; kind: string; dish_name: string }[]): string | undefined {
  if (!options.length) return undefined;
  const order = [/\b(1|first|closest|pehla)\b|suggest/, /\b(2|second|cheapest|doosra)\b/, /\b(3|third|fastest|teesra)\b/];
  const index = order.findIndex((re) => re.test(t));
  return (options[index] ?? options.find((o) => t.includes(o.dish_name.toLowerCase())))?.dish_id;
}
