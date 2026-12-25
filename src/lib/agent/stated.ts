// "I'm allergic to peanuts" is a fact about the user, not a taste for tonight. Code saves it to their profile, so the server
// enforces it on every later order, from Genie or any other assistant. This only ever makes the rules stricter: taking an
// allergy off, or eating more freely, needs the person, on the profile page.
import { parseAllergens, parseDiet } from "../domain/policy";
import type { Diet } from "../domain/types";

const ALLERGY = /allerg|intoleran|coeliac|celiac|एलर्जी/i;
const ABOUT_ME = /\b(?:i|i['’]?m|i['’]?ve|my|mujhe|mujhko|mereko|mera|meri|mere)\b|मुझे|मेरी/i;
const NOT_ME_OR_NOT_TRUE =
  /\b(?:not|never|no longer|don['’]?t|isn['’]?t|nahi|nahin|friend|wife|husband|son|daughter|mom|mother|dad|father|brother|sister|guest)\b|नहीं/i;
const DIET =
  /\b(?:i am|i['’]?m) (?:a |an |pure |strictly |strict )*(vegetarian|vegan|veg|jain|eggetarian)\b(?! (?:today|tonight))|\b(?:main|mai|hum) (?:pure |ek )*(vegetarian|vegan|veg|jain|eggetarian) (?:hoon|hun|hu|hain)\b/i;

export interface StatedRules {
  diet?: Diet;
  allergens: string[];
  unverified: string[];
}

export function statedRules(message: string): StatedRules {
  const [, english, hinglish] = message.match(DIET) ?? [];
  const diet = (english ?? hinglish)?.toLowerCase();
  const rules: StatedRules =
    diet === "vegan" // the menus have no such mark, but they do say what has dairy or egg in it
      ? { diet: "veg", allergens: ["dairy", "egg"], unverified: [] }
      : { ...(diet && { diet: parseDiet(diet) }), allergens: [], unverified: [] };
  for (const sentence of message.split(/[.!?;\n]|\b(?:but|lekin)\b/i)) {
    if (!ALLERGY.test(sentence) || !ABOUT_ME.test(sentence) || NOT_ME_OR_NOT_TRUE.test(sentence)) continue;
    const { known, unverified } = parseAllergens([sentence]);
    rules.allergens.push(...known);
    // "Allergic to mustard": one word right after "to" is a food we can't check. Longer leftovers are the rest of the request.
    const named = sentence.match(/(?:allergic|allergy|intolerant) to ([\p{L}\p{M}]+)/iu)?.[1].toLowerCase();
    if (named && unverified.some((u) => u.split(" ")[0] === named)) rules.unverified.push(named);
  }
  return rules;
}
