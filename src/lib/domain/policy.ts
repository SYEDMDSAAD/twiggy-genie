// The safety rules. Pure functions with no database and no model, so they are easy to test and explain.
import { DomainError, type Diet, type Dish, type User } from "./types";

export const HIGH_VALUE_LIMIT = 2000; // rupees. Above this we ask a second time.
export const MAX_QUANTITY = 50;
export const ALLERGENS = ["dairy", "gluten", "soy", "peanut", "tree_nut", "egg", "shellfish"] as const;

const DIET_ALIASES: Record<string, Diet> = {
  veg: "veg",
  vegetarian: "veg",
  pureveg: "veg",
  jain: "jain",
  egg: "eggetarian",
  eggetarian: "eggetarian",
  eggitarian: "eggetarian",
  ovovegetarian: "eggetarian",
  nonveg: "nonveg",
  nonvegetarian: "nonveg",
  any: "nonveg",
};

// People say "milk" or "cashews"; the dataset says "dairy" or "tree_nut".
const ALLERGEN_WORDS: Record<string, string> = {
  dairy: "dairy milk lactose paneer cheese butter ghee curd dahi doodh cream yogurt yoghurt whey casein khoya दूध पनीर दही घी",
  gluten: "gluten wheat maida atta sooji suji rava semolina barley rye celiac coeliac गेहूं मैदा",
  soy: "soy soya soybean tofu सोया",
  peanut: "peanut groundnut moongfali mungfali nut मूंगफली", // a plain "nut" is unclear, so it blocks both kinds
  tree_nut: "treenut nut cashew almond walnut pistachio pista hazelnut pecan macadamia kaju badam akhrot dryfruit काजू बादाम",
  egg: "egg eggless anda अंडा अंडे",
  shellfish: "shellfish seafood prawn shrimp crab lobster crustacean jhinga झींगा",
  fish: "seafood", // not in the dataset, so it is reported as unchecked
};
const ALLERGEN_FOR = new Map<string, string[]>();
for (const [name, words] of Object.entries(ALLERGEN_WORDS))
  for (const w of words.split(" ")) ALLERGEN_FOR.set(w, [...(ALLERGEN_FOR.get(w) ?? []), name]);

// Words around an allergy that aren't foods: "severe peanut allergy", "milk products", "no known allergies".
const NOT_FOOD = new Set(
  "a an the i m ve am im is are my me have has get any all some kind kinds type types of to from in with no non not none nil na nothing without free allergy allergies allergic allergen allergens intolerance intolerant intolerances sensitive sensitivity disease severe mild known product products protein proteins flour based item items food foods stuff thing things raw roasted contain contains containing please hai se mujhe".split(
    " ",
  ),
);

const STRICTNESS: Record<Diet, number> = { nonveg: 0, eggetarian: 1, veg: 2, jain: 3 };
export const isStricter = (a: Diet, b: Diet) => STRICTNESS[a] > STRICTNESS[b];

const squash = (text: string) => text.toLowerCase().replace(/[^a-z]/g, "");

export function parseDiet(input: string): Diet {
  const diet = DIET_ALIASES[squash(input)];
  if (!diet) throw new DomainError("INVALID_DIET", `Unknown diet "${input}". Use veg, jain, eggetarian or nonveg.`);
  return diet;
}

/**
 * Sorts what someone typed into allergens we can check and ones the dataset has no data for. Understands phrases such as
 * "severe peanut allergy" and "gluten-free". Nothing is dropped silently.
 */
export function parseAllergens(input: string[]): { known: string[]; unverified: string[] } {
  const known = new Set<string>();
  const unverified = new Set<string>();
  for (const part of input.flatMap((text) => text.toLowerCase().split(/[,;/&+]|\b(?:and|or|aur)\b/))) {
    const words = part
      .replace(/[^\p{L}\p{M}]+/gu, " ")
      .replace(/\b(peanut|soya?|almond|cashew|coconut|oat|rice) (?:milk|butter|cream|cheese|curd)\b/g, "$1") // peanut butter has no dairy
      .replace(/\b(tree|ground|sea|shell|soy|dry) (?=nut|food|fish|bean|fruit)/g, "$1") // "tree nuts" is one word to us
      .trim()
      .split(" ")
      .filter((w) => w && !NOT_FOOD.has(w));
    const unknown: string[] = [];
    for (const word of words) {
      const names = ALLERGEN_FOR.get(word) ?? ALLERGEN_FOR.get(word.replace(/s$/, ""));
      if (!names) unknown.push(word);
      for (const name of names ?? []) (isTracked(name) ? known : unverified).add(name);
    }
    if (unknown.length) unverified.add(unknown.join(" ").slice(0, 40));
  }
  return { known: [...known].sort(), unverified: [...unverified].sort() };
}
const isTracked = (name: string) => (ALLERGENS as readonly string[]).includes(name);

const ONION = /^(?:onions?|garlic|pyaa?z|lehsun|lahsun)$/;
const MEAT = /\bnon[ -]?veg|chicken|mutton|fish|prawn|crab|\beggs?\b/;
const NOT_SPICY = /\b(?:not|no|non|nothing|less|kam)[ -](?:too |very |so )?(?:spicy|teekha)\b/g;

export const KNOWN_FOOD = [...ALLERGEN_FOR.keys(), "onion", "garlic", "pyaz", "lehsun"]
  .filter((w) => /^[a-z]+$/.test(w))
  .join("|");
const AND = "(?: ?[,&/]+ ?(?:and |or )?| (?:and|or|aur|ya) )(?:no |without |any )?";
const AFTER_A_LIST = "and|or|aur|ya|under|below|within|in|for|please|pls|with|from|at|but|to|i|today|tonight|now";
/** The next food of a list. It has to end there: in "no peanuts, egg curry" the egg is part of a dish they want. */
const NEXT_FOOD = String.raw`${AND}(?:tree )?(?:${KNOWN_FOOD})s?(?= ?(?:$|[^a-z ]|(?:${AFTER_A_LIST})\b))`;
const LEFT_OUT = new RegExp(
  [
    String.raw`\b(?:allergic to|allergy to|without|free of|no|bina) (?:any )?(?!more\b|less\b)((?:tree )?[a-z]+(?:${NEXT_FOOD})*)`, // "no soy or egg"
    String.raw`\b([a-z]+)[ -]free\b`, // "gluten-free"
    String.raw`\beggless\b`,
  ].join("|"),
  "g",
);

/** A diet named in a request, such as "veg biryani" or "vegan". */
function dietIn(text: string): Exclude<Diet, "nonveg"> | "vegan" | undefined {
  if (/\b(?:no[nt]|don'?t (?:want|like|eat))[ -](?:a |an |any )?(?:pure )?(?:veg|jain)/.test(text)) return undefined;
  const [named] = text.match(/\b(?:jain|vegan)\b/) ?? [];
  if (named) return named as "jain" | "vegan";
  if (/\begg[ei]tarian\b/.test(text)) return "eggetarian";
  return /\b(?:pure)?veg(?:etarian)?\b/.test(text) && !MEAT.test(text) ? "veg" : undefined; // "veg and chicken" is for two people
}

/**
 * What the words of a request rule out, so that "no peanuts" never finds a peanut chikki. `rest` is what is left to look for.
 * Jain food has no onion or garlic, so that is how someone gets a meal without them.
 */
export function ruledOut(request: string) {
  const avoid: string[] = [];
  const rest = request
    .toLowerCase()
    .replace(NOT_SPICY, " mild ")
    .replace(LEFT_OUT, (_, foods?: string, free?: string) => {
      avoid.push(...(foods?.split(new RegExp(AND)) ?? [free ?? "egg"]));
      return " ";
    });
  const noOnion = avoid.some((food) => ONION.test(food)) && !MEAT.test(rest);
  const diet = noOnion ? "jain" : dietIn(rest);
  return { rest, diet, noOnion, avoid: diet === "jain" ? avoid.filter((food) => !ONION.test(food)) : avoid };
}

/** The user's own rules, plus a diet or foods to keep to this time. That can only add to the profile, never take away. */
export function eaterFor(user: User, extra: string[] = [], diet = user.diet): { eater: Eater; untracked: string[] } {
  const more = parseAllergens(extra);
  return {
    untracked: more.unverified,
    eater: {
      diet: isStricter(diet, user.diet) ? diet : user.diet,
      allergens: [...new Set([...user.allergens, ...more.known])],
      unverified_allergens: [...user.unverified_allergens, ...more.unverified],
    },
  };
}

/** True if a word of the text starts with this one: "noodle" is in "Hakka Noodles", but "ice" isn't in "Jeera Rice". */
export const mentions = (text: string, word: string) =>
  ` ${text.toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, " ")}`.includes(` ${word}`);

export type Eater = Pick<User, "diet" | "allergens"> & Partial<Pick<User, "unverified_allergens">>;
export interface Violation {
  code: "DIET_VIOLATION" | "ALLERGEN_VIOLATION";
  message: string;
}

/** The one place that decides whether this person may eat this dish. */
export function violations(dish: Dish, eater: Eater): Violation[] {
  const found: Violation[] = [];
  const hits = dish.allergens.filter((name) => eater.allergens.includes(name));
  if (hits.length) {
    found.push({
      code: "ALLERGEN_VIOLATION",
      message: `${dish.name} contains ${hits.join(" and ").replaceAll("_", " ")}, which is on your allergy list.`,
    });
  }
  // The menu has no data on fish, but a dish called "Fish Fry" is answer enough.
  const inName = eater.unverified_allergens?.find((name) => mentions(dish.name, name));
  if (inName)
    found.push({
      code: "ALLERGEN_VIOLATION",
      message: `${dish.name} has ${inName} in its name, and ${inName} is on your allergy list.`,
    });
  if (!dietAllows(dish, eater.diet)) {
    const why = eater.diet === "jain" ? "is not Jain-friendly" : dish.veg_type === "egg" ? "contains egg" : "is non-vegetarian";
    found.push({ code: "DIET_VIOLATION", message: `${dish.name} ${why}, and your diet is set to ${eater.diet}.` });
  }
  return found;
}

export function dietAllows(dish: Dish, diet: Diet): boolean {
  switch (diet) {
    case "jain":
      return dish.veg_type === "veg" && dish.jain_friendly; // stricter than veg
    case "veg":
      return dish.veg_type === "veg";
    case "eggetarian":
      return dish.veg_type !== "nonveg";
    case "nonveg":
      return true;
  }
}

export const isSafe = (dish: Dish, eater: Eater) => violations(dish, eater).length === 0;
