// Some messages leave nothing to interpret. Code handles those steps before the model speaks, so they work every time.
import { joined, queryTokens } from "../domain/catalog";
import { OFTEN_ASKED } from "../domain/pivot";
import { mentions, ruledOut } from "../domain/policy";
import { spell } from "./cards";
import { N, num } from "./numbers";
import { CUISINES, withoutRefusals } from "./refused";
import { parseRequest, understood } from "./request";
import type { ToolCall } from "./types";

interface Item {
  dish_id: string;
  name: string;
  restaurant?: string;
  quantity?: number;
}

export const PAIR =
  /\b(along with|goes? (?:well )?with|go well|complete (?:my|the) meal|meal is complete[d]?|side dish|ke saath|iske saath|saath mein)\b/i;
const ACCEPT =
  /^(ok|okay|yes|haan|sure|fine|add|take|order|get me|give me|i'?ll (?:have|take)|let'?s (?:have|take|get))\b|\b(is|looks|sounds) (?:good|great|fine|nice)\b/i;
export const REFUSE = /\b(no|not|don'?t|nahi|nahin|instead|swap|replace|remove|without|except)\b/i;
const NUMBER = /\b(\d+|two|three|four|five|six|ten|do|teen|char|paanch|double|another|more)\b/i;
const base = (name: string) => spell(name.replace(/ \((Combo|Large|Regular|Special)\)$/, ""));

/** The dish on screen or in the cart that the user just agreed to by name, if there is exactly one reading. */
export function acceptedDish(message: string, onScreen: Item[], inCart: Item[]): Item | undefined {
  const text = spell(message);
  // "Chaat Hub 1" is a shop, not a quantity.
  const withoutShops = [...onScreen, ...inCart].reduce(
    (t, i) => (i.restaurant ? t.replaceAll(spell(i.restaurant), " ") : t),
    text,
  );
  if (!ACCEPT.test(message) || REFUSE.test(message) || NUMBER.test(withoutShops)) return undefined;
  const named = [...onScreen, ...inCart].filter((i) => text.includes(base(i.name)));
  if (!named.length) return undefined;
  const longest = Math.max(...named.map((i) => base(i.name).length)); // "Mysore Masala Dosa" also contains "Masala Dosa"
  const best = named.filter((i) => base(i.name).length === longest);
  if (new Set(best.map((i) => base(i.name))).size > 1) return undefined;
  const others = named.filter((i) => !base(best[0].name).includes(base(i.name)));
  if (others.length) return undefined; // two dishes in one message: let the model read it
  return (
    best.find((i) => text.includes(spell(i.name)) && i.restaurant && text.includes(spell(i.restaurant))) ??
    best.find((i) => i.restaurant && text.includes(spell(i.restaurant))) ??
    best.find((i) => i.quantity) ??
    best[0]
  );
}

// Voice typing writes some numbers as the word that sounds the same: "make it to", "make it for".
const HEARD: Record<string, string> = { to: "two", too: "two", for: "four", fore: "four", tree: "three" };
const SPOKEN = N.replace(")", `|${Object.keys(HEARD).join("|")})`);
const QUANTITY = new RegExp(
  `^(?:(?:please|actually|no|ok|okay|sorry|wait),? )*(?:(?:make|change) (?:it|that)(?: to)? ${SPOKEN}(?: plates?)?|${SPOKEN} plates?|${N} kar ?do)(?: please)?[.!]?$`,
  "i",
);
export const isNewQuantity = (message: string) => QUANTITY.test(message.trim());
/** "Make it two" or "do kar do": the new quantity, when the cart holds a single dish. */
export function newQuantity(message: string, inCart: Item[]): number | undefined {
  const m = message.trim().match(QUANTITY);
  if (!m || inCart.length !== 1) return undefined;
  const word = m[1] ?? m[2] ?? m[3];
  return num(HEARD[word.toLowerCase()] ?? word);
}

const MORE =
  /\b((?:any |some |show |tell |give )?(?:me )?(?:more|other|different|another|new)\b.{0,30}\b(?:options?|choices?|dish(?:es)?|items?|suggestions?)|options? different|something (?:else|different)|anything else|what else|kuch aur|aur (?:dikhao|batao))\b/i;
const STAPLES = "rotis?|naans?|rice|chawal|paratha|chapati";
const HOME_FOOD = "daa?l|rajma|kadhi|sab[zj]i";
/** "Something spicy with roti and rice", or a meal that has its own name, such as dal chawal. */
const MAIN_WITH_STAPLE = new RegExp(
  `\\b(?:something|anything|food|dish|main|curry|sabzi)\\b.{0,40}\\b(?:with|and|saath)\\b.{0,30}\\b(?:${STAPLES})\\b|` +
    `\\b(?:${HOME_FOOD}) (?:${STAPLES})\\b|\\b(?:${STAPLES}) (?:${HOME_FOOD})\\b`,
  "i",
);
/** The whole message asks what there is. */
const WHAT_IS_THERE =
  /^(?:(?:please|can i see|show me|show|see|the|your|full|pura|poora) )*menu(?: (?:please|dikhao|dikha do|batao|kya hai))*[?.!]*$|^what (?:all )?(?:do|can) (?:you|i) (?:have|sell|offer|serve|get|order|eat)(?: here| today| now)?[?.!]*$|^kya(?: kya)? (?:hai|milega|milta hai)(?: yahan)?[?.!]*$/i;
const SPICY = /spicy|teekha|hot\b/i;
/** The filters of an earlier search without what it looked for. "Jain food" was a filter too. */
const filtersOf = ({ exclude_dishes, meal, limit, query = "", ...filters }: Record<string, any>) => {
  const { diet } = ruledOut(query);
  return { ...(diet && { diet }), ...filters };
};
const add = (dish_id: string, quantity = 1): ToolCall => ({
  id: `code_add_${Date.now()}`,
  name: "add_to_cart",
  args: { dish_id, quantity, mode: "set", replace_cart: true },
}); // "set", so agreeing twice doesn't order two
const search = (args: Record<string, any>): ToolCall => ({ id: `code_search_${Date.now()}`, name: "search_restaurants", args });

/** The message names a dish that is in the cart and doesn't ask to drop it, as in "aloo paratha with kadai paneer". */
export const keepsCart = (message: string, inCart: string[]) =>
  !REFUSE.test(message) && inCart.some((name) => spell(message).includes(base(name)));

const TOO = /^(?:and|aur)\b|\b(as well|also|too|bhi|along with (?:it|this|that))\b/i;
const ALSO = new RegExp(`${TOO.source}|\\b(add|extra)\\b`, "i");
/** Dishes on sale that a text names, leaving out the ones in the cart. "Mysore Masala Dosa" isn't also "Masala Dosa". */
export function namedDishes(text: string, dishNames: string[], inCart: string[]): string[] {
  let rest = spell(text);
  const have = new Set(inCart.map(base));
  const out: string[] = [];
  for (const name of [...dishNames].sort((a, b) => b.length - a.length)) {
    if (!rest.includes(base(name))) continue;
    rest = rest.replaceAll(base(name), " ");
    if (!have.has(base(name))) out.push(name);
  }
  return out;
}

// Words that can stand around a dish name without changing the request, in English and Hinglish.
const POLITE = new Set(
  "i we want need would like to eat have order get give bring me us a an the some for please pls plz now today tonight lunch dinner breakfast mujhe mereko humein chahiye chaiye khana khani hai mangwa manga mangwao mangao lao de do dedo kar karo kardo bhai yaar".split(
    " ",
  ),
);
const COUNT_BEFORE = new RegExp(`\\b${N}(?: (?:plates?|portions?)(?: of)?)? $`);
/** "Kadai paneer please" or "do masala dosa de do": one dish on sale, how many, and nothing left to interpret. */
export function plainOrder(message: string, dishNames: string[]): { name: string; quantity: number } | undefined {
  const [name, ...others] = namedDishes(message, dishNames, []);
  if (!name || others.length || message.includes("?")) return undefined;
  const [before, after, again] = spell(message).split(base(name));
  if (again !== undefined) return undefined;
  const ending = after.replace(/^s\b/, ""); // "dosas"
  const count = before.match(COUNT_BEFORE) ?? ending.match(new RegExp(`^ for ${N}\\b(?: (?:people|persons)\\b)?`));
  const rest = `${before} ${ending}`.replace(count?.[0] ?? "", " ").match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];
  return rest.every((word) => POLITE.has(word)) ? { name, quantity: num(count?.[1]) ?? 1 } : undefined;
}

// A card by its place on the screen. "Doosra" alone can also mean "another", so in Hindi it takes "wala".
const PLACES = [
  /\b(?:first|1st|(?:option|number) (?:1|one))\b|\bp[ea]hl[aei] wal[aei]\b|पहल[ाी] वाल[ाी]/i,
  /\b(?:second|2nd|(?:option|number) (?:2|two))\b|\bd(?:oo|u)sr[aei] wal[aei]\b|दूसर[ाी] वाल[ाी]/i,
  /\b(?:third|3rd|(?:option|number) (?:3|three))\b|\bt(?:ee|i)sr[aei] wal[aei]\b|तीसर[ाी] वाल[ाी]/i,
  /\b(?:fourth|4th|(?:option|number) (?:4|four))\b|\bchauth[aei] wal[aei]\b|चौथ[ाी] वाल[ाी]/i,
  /\b(?:fifth|5th|(?:option|number) (?:5|five))\b/i,
];
const CHOOSING = new Set("ok okay yes haan add take go with let s ll one option dish of them दो दे दीजिए चाहिए".split(" "));
/** "The second one please" or "pehla wala, do plate": which card, and how many. Undefined if the message says anything more. */
export function chosenCard(message: string, onScreen: Item[]): { dish_id: string; quantity?: number } | undefined {
  const place = PLACES.findIndex((p) => p.test(message));
  const card = onScreen[place];
  if (!card || message.includes("?")) return undefined;
  const count = message.match(new RegExp(`\\b${N} (?:of (?:them|those)|plates?|portions?)\\b`, "i"));
  const rest = message
    .replace(PLACES[place], " ")
    .replace(count?.[0] ?? "", " ")
    .toLowerCase();
  const words = rest.match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];
  return words.every((w) => POLITE.has(w) || CHOOSING.has(w))
    ? { dish_id: card.dish_id, ...(count && { quantity: num(count[1]) }) }
    : undefined;
}

const ASKS = /\?|\b(kya|milega|milegi|milta|is there|are there|do you|does|can i|could i|which|what|how|if)\b|क्या|मिलेग/i;
/**
 * The dishes a message adds by name, as in "and one jeera rice", out of those just found in the kitchen of the cart.
 * None if it only asks, as in "jeera rice bhi milega?".
 */
export function orderedByName(message: string, found: { id: string; name: string }[], inCart: string[]) {
  if (ASKS.test(message) || REFUSE.test(message)) return [];
  const best = new Map<string, string>();
  for (const dish of found) if (!best.has(base(dish.name))) best.set(base(dish.name), dish.id); // the best match comes first
  return namedDishes(message, [...best.keys()], inCart).map((name) => ({
    dish_id: best.get(name)!,
    quantity: num(spell(message).split(name)[0].match(COUNT_BEFORE)?.[1]) ?? 1,
  }));
}

const JOINING = /^(?:ok|okay|yes|and|with|also|too|as|well|add|include|aur|bhi|ke|saath|plates?|portions?|of|s)$/;
/** The message names these dishes and wants nothing else. */
export function onlyOrders(message: string, names: string[]): boolean {
  let rest = spell(message);
  for (const name of names.map(base).sort((a, b) => b.length - a.length)) rest = rest.replaceAll(name, " ");
  const words = rest.match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];
  return words.every((w) => POLITE.has(w) || JOINING.test(w) || num(w) !== undefined);
}

const MEAT = /^(?:chicken|mutton|lamb|keema|meat|beef|pork|fish|prawns?|shrimps?|crab|seafood|nonveg)$/;
const EGG = /^(?:eggs?|anda)$/;
/** The food words of a message that asks for something this diet rules out, such as "mutton biryani" for a vegetarian. */
export function offDiet(message: string, diet: string, dishNames: string[]): string | undefined {
  if (diet === "nonveg" || REFUSE.test(message)) return undefined;
  const ruledOut = (w: string) => MEAT.test(w) || (diet !== "eggetarian" && EGG.test(w));
  const words =
    message
      .toLowerCase()
      .replace(/non[- ]veg/g, "nonveg")
      .match(/[a-z]+/g) ?? [];
  if (!words.some(ruledOut)) return undefined;
  const menu = new Set(dishNames.join(" ").toLowerCase().split(" "));
  return words.filter((w) => ruledOut(w) || menu.has(w)).join(" ");
}

const ANY_DISH = new Set(["curry", "bowl"]);
/** Foods a message names that the cart doesn't have at all, such as the rice in "remove the rice" if Genie had only suggested it. */
export function notInCart(message: string, allDishes: string[], inCart: string[]): string[] {
  const menu = new Set(queryTokens(allDishes.join(" ")));
  const named = queryTokens(message).filter((w) => menu.has(w) && !ANY_DISH.has(w));
  return named.some((w) => inCart.some((name) => mentions(name, w))) ? [] : named;
}

/** The curry and the side of a meal asked for by name, such as dal chawal, if the best kitchen for it has just those. */
export function mealByName(query: string, [curry, side]: { id: string; name: string }[] = []): string[] {
  const words = queryTokens(query);
  return side && words.every((w) => mentions(`${curry.name} ${side.name}`, w)) ? [curry.id, side.id] : [];
}

export interface Situation {
  message: string;
  diet: string;
  onScreen: Item[];
  inCart: Item[];
  alreadyOffered: string[];
  dishNames: string[];
  /** Dishes on sale in every city, not only this one. */
  allDishes: string[];
  /** Dishes found earlier in the chat, newest last. */
  earlier: Item[];
  /** The kitchen of the cart. */
  kitchen?: string;
  /** Genie has just offered dishes for a second order, so naming one doesn't mean "instead". */
  second?: boolean;
  /** Filters of the last ordinary search, reused when the user wants other results. */
  lastSearch?: Record<string, any>;
}

export function obviousCalls(s: Situation): ToolCall[] {
  const { message, inCart } = s;
  if (!inCart.length && WHAT_IS_THERE.test(message.trim())) return [search({})]; // so the answer names real dishes
  if (MAIN_WITH_STAPLE.test(message)) {
    const foods = message.toLowerCase().match(new RegExp(`\\b(?:${STAPLES}|${HOME_FOOD})\\b`, "g")) ?? [];
    return [
      search({
        ...parseRequest(message).search,
        meal: "full",
        query: [...new Set(foods)].join(" "),
        ...(SPICY.test(message) && { min_spice: 3 }),
      }),
    ];
  }
  if (MORE.test(message) && s.lastSearch && !(PAIR.test(message) && inCart.length)) {
    const exclude_dishes = [...new Set([...s.alreadyOffered, ...inCart.map((i) => i.name)])];
    return [search({ ...filtersOf(s.lastSearch), exclude_dishes, limit: 6 })];
  }
  // "No, I don't want South Indian": the same wish again, or the new one that follows. `turn.ts` leaves the refused cuisine out.
  if (s.lastSearch && withoutRefusals(message) !== message) {
    const wish = understood(message, [...s.allDishes, ...CUISINES]);
    if (wish && Object.keys(wish).length) return [search(wish)];
    if (wish && !queryTokens(s.lastSearch.query ?? "").length) return [search(filtersOf(s.lastSearch))];
  }
  // The server would refuse it, so look straight away for the closest dish they do eat. A "no" then always comes with an offer.
  const wrong = offDiet(message, s.diet, s.allDishes);
  if (wrong) return [search({ query: wrong, ...(SPICY.test(message) && { min_spice: 3 }) })];
  const accepted = acceptedDish(message, s.onScreen, inCart) ?? acceptedDish(message, [], s.earlier.toReversed());
  // "The dosa too" must not empty a cart from another kitchen. `turn.ts` makes a second order of it.
  const asWell = TOO.test(message) || (s.second && !/\b(just|only|instead|sirf)\b/i.test(message));
  const dish = accepted && s.kitchen && asWell && accepted.restaurant !== s.kitchen ? undefined : accepted;
  const calls = dish ? [add(dish.dish_id, inCart.find((i) => i.dish_id === dish.dish_id)?.quantity)] : [];
  const text = spell(message);
  // "And one jeera rice as well": look for it in the kitchen they are ordering from, so its id is at hand.
  const extras = namedDishes(message, s.dishNames, [...inCart.map((i) => i.name), ...(dish ? [dish.name] : [])]);
  const both =
    asWell ||
    ALSO.test(message) ||
    keepsCart(
      message,
      inCart.map((i) => i.name),
    );
  if ((dish || inCart.length) && extras.length && both) return [...calls, search({ meal: "for_cart", query: extras.join(" ") })];
  // "What goes with X?" is about the cart only if X is in it.
  const aboutAnother = !dish && s.dishNames.some((n) => text.includes(base(n)) && !inCart.some((i) => base(i.name) === base(n)));
  if (PAIR.test(message) && (dish || inCart.length) && !aboutAnother) calls.push(search({ meal: "for_cart" }));
  return calls;
}

/** "Under 300" holds for the next few messages, not only the one that says it. */
export function statedLimit(said: string[]): number | undefined {
  for (const text of said.slice(-3).reverse()) {
    if (/\b(any price|price doesn'?t matter|no budget|no limit)\b/i.test(text)) return undefined;
    const m =
      text
        .toLowerCase()
        .replace(/[₹,]/g, "")
        .match(/(?:under|below|less than|max|upto|up to|within)\s*(?:rs\.?|inr|rupees)?\s*(\d{2,5})(?!\s*(?:min|hour|\d))/) ??
      text.match(/(\d{2,5})\s*(?:se kam|ke andar|tak)/i);
    if (m) return Number(m[1]);
  }
  return undefined;
}

/** Foods named in the message that no restaurant on Twiggy sells. Each is checked against the real list of dishes. */
export function notSoldWords(message: string, allDishes: string[]): string[] {
  const words = new Set(joined(message).match(/[a-z]+/g) ?? []);
  const names = allDishes.join(" ").toLowerCase();
  return OFTEN_ASKED.filter((f) => (words.has(f) || words.has(`${f}s`)) && !names.includes(f)).map((f) =>
    f === "icecream" ? "ice cream" : f,
  );
}

/** "Would you like to place this order?" and "Please say yes to place the order" both need a bill to say yes to. */
export const asksToOrder = (reply: string) =>
  /\?|\b(?:say|reply|answer|confirm)\b[^.!?]{0,40}\byes\b/i.test(reply) &&
  /\b(?:place|confirm) (?:this |the |your |that |an )?(?:first )?order\b|\b(?:shall|should) i order\b|\border (?:ko )?(?:(?:place|confirm) )?(?:kar|kr)(?=\s|ein\b|oo?n\b|un\b)|[ऑआ]र्डर/i.test(
    reply,
  );

/** No menu says what comes with a dish. So "a Combo for ₹184, which includes flatbread" is a guess, and it goes. */
export const withoutGuesses = (reply: string) =>
  reply.replace(/,? which (?:also )?(?:includes?|comes? with|(?:is|are) served with)\b[^.!?₹\n]*(?=[.!?](?:\s|$)|\n|$)/gi, "");

const CLAIMS_ADDED =
  /\b(?:i'?ve|i have|have been|has been|i) (?:[^.!?]{1,60} and )?(?:just |also |now )?(?:added|swapped|switched)\b|\b(?:add|jod) (?:kar )?(?:diya|di|diye)\b|जोड़ (?:दिया|दी)/i;
const PROMISES_TO_ADD = /\bi(?:'ll| will|'m going to| am going to) (?:just |now )?add (?:it|that|this|one|them)\b/i;
const LEFT_OPEN = /\?|\b(?:let me know|tell me|if|once|which)\b/i;
/**
 * The reply says a dish was added, but no tool added anything ("claimsAdded"). Returns the one dish it can mean, unless the cart is
 * from another kitchen, so the claim can be made true. "unclear" means the user has to be told otherwise.
 */
export const claimsAdded = (reply: string) => CLAIMS_ADDED.test(reply) || (PROMISES_TO_ADD.test(reply) && !LEFT_OPEN.test(reply));
export function unkeptClaim(
  reply: string,
  addedThisTurn: boolean,
  named: { dish_id: string; restaurant_id: string }[],
  cartRestaurant: string | undefined,
): { dish_id: string } | "unclear" | undefined {
  if (addedThisTurn || !claimsAdded(reply)) return undefined;
  const fits = named.length === 1 && (cartRestaurant ?? named[0].restaurant_id) === named[0].restaurant_id;
  return fits ? { dish_id: named[0].dish_id } : "unclear";
}
