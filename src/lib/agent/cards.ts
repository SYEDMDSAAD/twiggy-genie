// The cards under a reply must match its words. Genie may search three times in one turn, and only the reply says what it is offering.
import { baseName } from "../domain/pivot";

export interface Card {
  kind: string;
  dish_id: string;
  dish_name: string;
  restaurant_id: string;
  restaurant_name: string;
  veg_type?: string;
  price: number;
  spice_level: number;
  eta_minutes: number;
  trade_offs: string[];
}
export interface Options {
  kind: "matches" | "alternatives";
  items: Card[];
}

const card = (d: any, r: any): Card => ({
  kind: "match",
  dish_id: d.id,
  dish_name: d.name,
  restaurant_id: r.id,
  restaurant_name: r.name,
  veg_type: d.veg_type,
  price: d.price,
  spice_level: d.spice_level,
  eta_minutes: d.eta_minutes,
  trade_offs: [],
});

interface Fitting {
  card: Card;
  fit: number;
  score: number;
}

/** Models write both "chili" and "chilli". */
export const spell = (s: string) => s.toLowerCase().replace(/chill?[iy]/g, "chilli");
/** A dish as people name it: "Kadai Paneer (Combo)" is a kadai paneer, and "Veg Thali (Coastal)" a veg thali. */
export const dishOf = (name: string) => spell(baseName(name).replace(/ \(.*\)$/, ""));
/** Matches any of these names, the longest first: "Mysore Masala Dosa" isn't also "Masala Dosa". */
export const anyOf = (names: string[]) =>
  [...new Set(names)]
    .sort((a, b) => b.length - a.length)
    .map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
    .join("|");

/** One card for each kind of dish in a search result, best match first. */
export function kindsIn(restaurants: any[]): Card[] {
  const kinds = new Map<string, Card>();
  for (const r of restaurants)
    for (const d of r.matching_dishes) if (!kinds.has(dishOf(d.name))) kinds.set(dishOf(d.name), card(d, r));
  return [...kinds.values()];
}

export class CardDeck {
  private seen = new Map<string, Card>();
  private last?: Options;

  /** Dishes found earlier in the chat count too: the reply may go back to one without a new search. */
  constructor(earlier: { name: string; ok: boolean; data: any }[] = [], onScreen: Card[] = []) {
    for (const m of earlier) this.add(m.name, m.ok, m.data);
    onScreen.forEach((c) => this.remember(c));
    this.last = undefined; // but an old search is never shown unless the reply names it
  }

  /**
   * Remember every orderable dish a tool returned in this turn. After a search for one dish they are shown only if the reply names
   * them: "they have no desserts" needs no cards with rice.
   */
  add(tool: string, ok: boolean, data: any, { onlyIfNamed = false } = {}) {
    const alternatives: Card[] = (ok ? data.alternatives : data.details?.alternatives) ?? [];
    let matches: Card[] = [];
    if (ok && tool === "search_restaurants") {
      for (const r of data.restaurants) for (const d of r.matching_dishes) if (r.is_open) this.remember(card(d, r));
      const [only] = data.restaurants;
      matches =
        data.restaurants.length === 1
          ? only.matching_dishes.slice(0, 3).map((d: any) => card(d, only))
          : data.restaurants.slice(0, 3).map((r: any) => card(r.matching_dishes[0], r));
    }
    if (ok && tool === "get_menu") for (const d of data.dishes) if (d.can_order) this.remember(card(d, data.restaurant));
    alternatives.forEach((a) => this.remember(a));
    if (onlyIfNamed) return;
    if (alternatives.length) this.last = { kind: "alternatives", items: alternatives };
    else if (matches.length) this.last = { kind: "matches", items: matches };
  }
  private remember(c: Card) {
    if (!c.trade_offs.length && this.seen.get(c.dish_id)?.trade_offs.length) return;
    this.seen.delete(c.dish_id);
    this.seen.set(c.dish_id, c);
  }

  /** Up to five cards for dishes the reply names, in its order. If it names none, the last search. */
  pick(reply: string, inCart: string[]): Options | undefined {
    const items = this.named(reply, inCart);
    const text = spell(reply);
    const have = [...new Set(inCart.map(dishOf))];
    const last = this.last?.items.filter((i) => !have.includes(dishOf(i.dish_name))) ?? [];
    if (items.length) {
      // A reply that names one substitute shows the others too: they are just as safe, and the choice is the user's.
      const isNamed = (c: Card) => items.some((i) => i.dish_id === c.dish_id);
      if (this.last?.kind === "alternatives" && last.some(isNamed)) items.push(...last.filter((c) => !isNamed(c)));
      return { kind: items.some((i) => i.trade_offs.length) ? "alternatives" : "matches", items: items.slice(0, 5) };
    }
    if (have.some((n) => text.includes(n))) return undefined; // the reply is about the cart, so other cards would confuse
    return this.last && { ...this.last, items: last };
  }

  /** The price on the card that a mention of a dish would get, and every kitchen seen in this chat. */
  priceOf = (dish: string, words: string, text: string): number | undefined => this.cardFor(dish, words, spell(text))?.card.price;
  get kitchens(): string[] {
    return [...new Set([...this.seen.values()].map((c) => c.restaurant_name))];
  }

  /** The dishes a reply names that aren't in the cart, in its order. */
  named(reply: string, inCart: string[]): Card[] {
    const text = spell(reply);
    const have = inCart.map(dishOf);
    const known = [...this.seen.values()].map((c) => dishOf(c.dish_name));
    const found = mentionsOf([...have, ...known], text)
      .filter((m) => !have.includes(m.dish))
      .map((m) => ({ ...m, ...this.cardFor(m.dish, m.words, text)! }));
    // Two sizes of one dish are two cards. But "Shall I add the Kadai Paneer?" after "Kadai Paneer for ₹272" is still that one.
    const sure = found.filter((m) => m.fit || !found.some((other) => other.dish === m.dish && other.fit));
    return [...new Map(sure.map(({ card }) => [card.dish_id, card])).values()].slice(0, 5);
  }

  /**
   * The card that fits best to the size, price and kitchen next to a dish. In "Fried Rice for ₹228 or Kadai Paneer for ₹272" the ₹272
   * says nothing about the rice, so words elsewhere hardly count.
   */
  private cardFor(dish: string, words: string, text: string): Fitting | undefined {
    let best: Fitting | undefined;
    for (const card of this.seen.values()) {
      if (dishOf(card.dish_name) !== dish) continue;
      const name = spell(card.dish_name);
      const kitchen = card.restaurant_name.toLowerCase();
      const size = name !== dish && words.includes(name);
      const fit = (size ? 4 : 0) + (words.includes(`₹${card.price}`) ? 4 : 0) + (words.includes(kitchen) ? 3 : 0);
      const score = fit + (text.includes(kitchen) ? 1 : 0) + (card.trade_offs.length ? 1 : 0);
      if (!best || score >= best.score) best = { card, fit, score }; // on a tie, the newest result wins
    }
    return best;
  }
}

/** Every place where a text names one of the dishes, with the words up to the next dish or the end of the sentence. */
function mentionsOf(dishes: string[], text: string): { dish: string; words: string }[] {
  if (!dishes.length) return [];
  const found = [...text.matchAll(new RegExp(anyOf(dishes), "g"))];
  return found.flatMap((m, i) => {
    const [words] = text.slice(m.index, found[i + 1]?.index).split(/[.!?]\s|\n/);
    // "Aloo Paratha from Chaat House 49 for ₹231 or Dosa Junction 97 for ₹228" is two offers.
    const [first, ...others] = words.split(/\b(?:or|ya)\b/);
    const offers = first.includes("₹") ? [first, ...others.filter((o) => o.includes("₹"))] : [words];
    return offers.map((words) => ({ dish: m[0], words }));
  });
}
