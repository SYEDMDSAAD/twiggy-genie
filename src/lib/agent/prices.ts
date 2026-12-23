// The model repeats prices from tool results, and now and then gives a dish the price of its neighbour. Code checks them.
import { anyOf, dishOf, spell } from "./cards";

export interface Priced {
  name: string;
  price: number;
}

/** Every dish with a price anywhere in this data. */
export function pricesIn(data: any): Priced[] {
  if (!data || typeof data !== "object") return [];
  const name = data.dish_name ?? data.name;
  const own = typeof name === "string" && typeof data.price === "number" ? [{ name, price: data.price }] : [];
  return [...own, ...Object.values(data).flatMap(pricesIn)];
}

const SIZE = "(?: \\((?:regular|large|combo|special|coastal)\\))*";
const BETWEEN = "(?:[\\s,:(]|\\b(?:for|at|is|costs|only|just|from|se|ka|ki|ke|sirf)\\b)*"; // and the kitchen
/**
 * The text with the right price wherever a dish is followed by a wrong one. "Kadai Paneer with Aloo Paratha for ₹415" is the price of
 * both, so a sum of dishes in the text is right too, and so are several plates. `right` finds the price that fits the words.
 */
export function truePrices(
  text: string,
  known: Priced[],
  kitchens: string[],
  right: (dish: string, words: string) => number | undefined,
): string {
  if (!known.length) return text;
  const dishes = anyOf(known.map((k) => dishOf(k.name))).replaceAll("chilli", "chill?[iy]"); // `spell` turns all of these into one
  const kitchen = kitchens.length ? `(?:(?:${anyOf(kitchens)})${BETWEEN})?` : "";
  const said = new RegExp(`(${dishes})(${SIZE})(${BETWEEN}${kitchen})₹([\\d,]*\\d)`, "gi");
  const named = known.filter((k) => spell(text).includes(dishOf(k.name)));
  return text.replace(said, (all, name: string, size: string, between: string, digits: string) => {
    const price = Number(digits.replaceAll(",", ""));
    const mine = known.filter((k) => dishOf(k.name) === spell(name) && (!size || spell(k.name).endsWith(spell(size))));
    const others = [0, ...named.filter((k) => dishOf(k.name) !== spell(name)).map((k) => k.price)];
    const possible = mine.some((k) => price % k.price === 0 || others.some((a) => others.some((b) => k.price + a + b === price)));
    const fixed = mine.length && !possible ? right(spell(name), spell(name + size + between)) : undefined;
    return fixed ? `${name}${size}${between}₹${fixed}` : all;
  });
}
