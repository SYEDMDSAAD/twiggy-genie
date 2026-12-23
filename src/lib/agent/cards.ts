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

/** Models write both "chili" and "chilli". */
export const spell = (s: string) => s.toLowerCase().replace(/chill?[iy]/g, "chilli");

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
    const have = [...new Set(inCart.map((n) => spell(baseName(n))))];
    const last = this.last?.items.filter((i) => !have.includes(spell(baseName(i.dish_name)))) ?? [];
    if (items.length) {
      // A reply that names one substitute shows the others too: they are just as safe, and the choice is the user's.
      const isNamed = (c: Card) => items.some((i) => baseName(i.dish_name) === baseName(c.dish_name));
      if (this.last?.kind === "alternatives" && last.some(isNamed)) items.push(...last.filter((c) => !isNamed(c)));
      return { kind: items.some((i) => i.trade_offs.length) ? "alternatives" : "matches", items: items.slice(0, 5) };
    }
    if (have.some((n) => text.includes(n))) return undefined; // the reply is about the cart, so other cards would confuse
    return this.last && { ...this.last, items: last };
  }

  /** The dishes a reply names that aren't in the cart, in its order. */
  named(reply: string, inCart: string[]): Card[] {
    if (!this.seen.size) return [];
    const text = spell(reply);
    const have = new Set(inCart.map((n) => spell(baseName(n))));
    const about = wordsAbout(text, [...have, ...[...this.seen.values()].map((c) => spell(baseName(c.dish_name)))]);
    const best = new Map<string, { card: Card; score: number; at: number }>();
    for (const c of this.seen.values()) {
      const base = spell(baseName(c.dish_name));
      const at = text.indexOf(base);
      if (at < 0 || have.has(base)) continue;
      // In "Fried Rice for ₹228 or Kadai Paneer for ₹272", each price belongs to the dish it stands next to.
      const says = (words: string, points: number) => (about.get(base)?.includes(words) ? points : text.includes(words) ? 1 : 0);
      const score =
        (spell(c.dish_name) !== base && text.includes(spell(c.dish_name)) ? 4 : 0) +
        says(`₹${c.price}`, 4) +
        says(c.restaurant_name.toLowerCase(), 3) +
        (c.trade_offs.length ? 1 : 0);
      if (score >= (best.get(base)?.score ?? 0)) best.set(base, { card: c, score, at }); // on a tie, the newest result wins
    }
    // "Masala Dosa" is inside "Mysore Masala Dosa", so keep the longer name, even if that one is already in the cart.
    const names = [...best.keys()].filter((n) => !onlyInsideLonger(n, [...best.keys(), ...have], text));
    return names
      .map((n) => best.get(n)!)
      .sort((a, b) => a.at - b.at)
      .slice(0, 5)
      .map((x) => x.card);
  }
}

/** What a reply says about each dish: the words from its name to the next dish, or to the end of the sentence. */
function wordsAbout(text: string, dishes: string[]): Map<string, string> {
  const longestFirst = [...new Set(dishes)].sort((a, b) => b.length - a.length);
  const mentions = [...text.matchAll(new RegExp(longestFirst.join("|"), "g"))];
  const about = new Map<string, string>();
  mentions.forEach(([dish], i) => {
    const [words] = text.slice(mentions[i].index, mentions[i + 1]?.index).split(/[.!?]\s|\n/);
    about.set(dish, `${about.get(dish) ?? ""} ${words}`);
  });
  return about;
}

/** True if `name` only ever appears in the text as part of a longer dish name. */
function onlyInsideLonger(name: string, all: string[], text: string): boolean {
  let rest = text;
  for (const longer of all) if (longer !== name && longer.includes(name)) rest = rest.replaceAll(longer, "");
  return !rest.includes(name);
}
