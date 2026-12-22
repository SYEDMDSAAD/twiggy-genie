// The safety rules. Pure functions with no database and no model, so they are easy to test and explain.
import { DomainError, type Diet, type Dish, type User } from "./types";

export const HIGH_VALUE_LIMIT = 2000; // rupees. Above this we ask a second time.
export const MAX_QUANTITY = 50;
export const ALLERGENS = ["dairy", "gluten", "soy", "peanut", "tree_nut", "egg", "shellfish"] as const;

const DIET_ALIASES: Record<string, Diet> = {
  veg: "veg", vegetarian: "veg", pureveg: "veg", jain: "jain",
  egg: "eggetarian", eggetarian: "eggetarian", eggitarian: "eggetarian", ovovegetarian: "eggetarian",
  nonveg: "nonveg", nonvegetarian: "nonveg", any: "nonveg",
};

// People say "milk" or "cashews"; the dataset says "dairy" or "tree_nut".
const ALLERGEN_ALIASES: Record<string, string[]> = {
  dairy: ["dairy"], milk: ["dairy"], lactose: ["dairy"], paneer: ["dairy"], cheese: ["dairy"], butter: ["dairy"], ghee: ["dairy"], curd: ["dairy"],
  gluten: ["gluten"], wheat: ["gluten"], maida: ["gluten"], celiac: ["gluten"],
  soy: ["soy"], soya: ["soy"], soybean: ["soy"], tofu: ["soy"],
  peanut: ["peanut"], groundnut: ["peanut"], moongfali: ["peanut"], mungfali: ["peanut"],
  treenut: ["tree_nut"], cashew: ["tree_nut"], almond: ["tree_nut"], walnut: ["tree_nut"], pistachio: ["tree_nut"], kaju: ["tree_nut"], badam: ["tree_nut"],
  nut: ["peanut", "tree_nut"], // unclear, so block both
  egg: ["egg"], anda: ["egg"],
  shellfish: ["shellfish"], prawn: ["shellfish"], shrimp: ["shellfish"], crab: ["shellfish"], lobster: ["shellfish"], crustacean: ["shellfish"], seafood: ["shellfish"],
};

const squash = (text: string) => text.toLowerCase().replace(/[^a-z]/g, "");

export function parseDiet(input: string): Diet {
  const diet = DIET_ALIASES[squash(input)];
  if (!diet) throw new DomainError("INVALID_DIET", `Unknown diet "${input}". Use veg, jain, eggetarian or nonveg.`);
  return diet;
}

/** Splits names into ones we can check and ones the dataset has no data for. We never drop one silently. */
export function parseAllergens(input: string[]): { known: string[]; unverified: string[] } {
  const known = new Set<string>();
  const unverified = new Set<string>();
  for (const raw of input) {
    const key = squash(raw);
    if (!key || key === "none") continue;
    const match = ALLERGEN_ALIASES[key] ?? ALLERGEN_ALIASES[key.replace(/s$/, "")];
    if (match) match.forEach((name) => known.add(name));
    else unverified.add(raw.trim().toLowerCase().slice(0, 40));
  }
  return { known: [...known].sort(), unverified: [...unverified].sort() };
}

export type Eater = Pick<User, "diet" | "allergens">;
export interface Violation { code: "DIET_VIOLATION" | "ALLERGEN_VIOLATION"; message: string }

/** The one place that decides whether this person may eat this dish. */
export function violations(dish: Dish, eater: Eater): Violation[] {
  const found: Violation[] = [];
  const hits = dish.allergens.filter((name) => eater.allergens.includes(name));
  if (hits.length) {
    found.push({ code: "ALLERGEN_VIOLATION", message: `${dish.name} contains ${hits.join(" and ").replaceAll("_", " ")}, which is on your allergy list.` });
  }
  if (!dietAllows(dish, eater.diet)) {
    const why = eater.diet === "jain" ? "is not Jain-friendly" : dish.veg_type === "egg" ? "contains egg" : "is non-vegetarian";
    found.push({ code: "DIET_VIOLATION", message: `${dish.name} ${why}, and your diet is set to ${eater.diet}.` });
  }
  return found;
}

export function dietAllows(dish: Dish, diet: Diet): boolean {
  switch (diet) {
    case "jain": return dish.veg_type === "veg" && dish.jain_friendly; // stricter than veg
    case "veg": return dish.veg_type === "veg";
    case "eggetarian": return dish.veg_type !== "nonveg";
    case "nonveg": return true;
  }
}

export const isSafe = (dish: Dish, eater: Eater) => violations(dish, eater).length === 0;
