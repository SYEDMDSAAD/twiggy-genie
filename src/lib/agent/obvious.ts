// Some messages leave nothing to interpret. Code handles those steps before the model speaks, so they work every time.
import { isYes } from "./gate";
import { spell } from "./cards";
import type { ToolCall } from "./types";

interface Item { dish_id: string; name: string; restaurant?: string; quantity?: number }

export const PAIR = /\b(along with|goes? (?:well )?with|go well|complete (?:my|the) meal|meal is complete[d]?|side dish|ke saath|iske saath|saath mein)\b/i;
const ACCEPT = /^(ok|okay|yes|haan|sure|fine|add|take|order|get me|give me|i'?ll (?:have|take)|let'?s (?:have|take|get))\b|\b(is|looks|sounds) (?:good|great|fine|nice)\b/i;
const REFUSE = /\b(no|not|don'?t|nahi|nahin|instead|swap|replace|remove|without|except)\b/i;
const NUMBER = /\b(\d+|two|three|four|five|six|ten|do|teen|char|paanch|double|another|more)\b/i;
const base = (name: string) => spell(name.replace(/ \((Combo|Large|Regular|Special)\)$/, ""));

/** The dish on screen or in the cart that the user just agreed to by name, if there is exactly one reading. */
export function acceptedDish(message: string, onScreen: Item[], inCart: Item[]): Item | undefined {
  const text = spell(message);
  // "Chaat Hub 1" is a shop, not a quantity.
  const withoutShops = onScreen.reduce((t, i) => (i.restaurant ? t.replaceAll(spell(i.restaurant), " ") : t), text);
  if (isYes(message) || !ACCEPT.test(message) || REFUSE.test(message) || NUMBER.test(withoutShops)) return undefined;
  const named = [...onScreen, ...inCart].filter((i) => text.includes(base(i.name)));
  if (!named.length) return undefined;
  const longest = Math.max(...named.map((i) => base(i.name).length)); // "Mysore Masala Dosa" also contains "Masala Dosa"
  const best = named.filter((i) => base(i.name).length === longest);
  if (new Set(best.map((i) => base(i.name))).size > 1) return undefined;
  const others = named.filter((i) => !base(best[0].name).includes(base(i.name)));
  if (others.length) return undefined; // two dishes in one message: let the model read it
  return best.find((i) => text.includes(spell(i.name)) && i.restaurant && text.includes(spell(i.restaurant)))
    ?? best.find((i) => i.restaurant && text.includes(spell(i.restaurant))) ?? best.find((i) => i.quantity) ?? best[0];
}

export function obviousCalls(message: string, onScreen: Item[], inCart: Item[]): ToolCall[] {
  const calls: ToolCall[] = [];
  const dish = acceptedDish(message, onScreen, inCart);
  // "set", so agreeing twice doesn't order two.
  if (dish) calls.push({ id: `code_add_${Date.now()}`, name: "add_to_cart", args: { dish_id: dish.dish_id, quantity: inCart.find((i) => i.dish_id === dish.dish_id)?.quantity ?? 1, mode: "set", replace_cart: true } });
  if (PAIR.test(message) && (dish || inCart.length)) calls.push({ id: `code_pair_${Date.now()}`, name: "search_restaurants", args: { meal: "for_cart" } });
  return calls;
}

// Foods people often ask for. Each is checked against the real list of dishes, so nothing here claims that a food is missing.
const FOODS = "roti naan chapati phulka kulcha tandoori pizza burger pasta momo sushi sandwich samosa shawarma fries soup cake icecream kebab tikka rajma palak poha uttapam vada idli dosa thali raita lassi coffee tea chai coke juice mutton fish egg taco burrito ramen steak maggi pakora paratha".split(" ");
/** Foods named in the message that no restaurant on Twiggy sells. */
export function notSoldWords(message: string, allDishes: string[]): string[] {
  const words = new Set(message.toLowerCase().replace(/ice cream/g, "icecream").match(/[a-z]+/g) ?? []);
  const names = allDishes.join(" ").toLowerCase();
  return FOODS.filter((f) => (words.has(f) || words.has(`${f}s`)) && !names.includes(f)).map((f) => (f === "icecream" ? "ice cream" : f));
}
