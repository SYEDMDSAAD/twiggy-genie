// "No South Indian" has to hold for the whole chat. Models forget it after a few messages, so code keeps track.
import { KNOWN_FOOD } from "../domain/policy";

export const CUISINES = ["South Indian", "North Indian", "Chinese", "Street Food", "Healthy", "Seafood", "Biryani", "Desserts"];
/** Where a new wish begins. Voice typing has no commas, so "no I want Chinese" and "not dosa get me Chinese" ask for Chinese. */
const NEW_WISH = "i want|i need|i(?:'d| would) like|i(?:'ll| will) have|(?<!to )(?:give|get|show|bring)|but|let'?s";
const NO_BEFORE = new RegExp(
  `\\b(?:no|not|don'?t(?! you)|without|except|avoid|other than|instead of|anything but)\\b(?!.*\\b(?:${NEW_WISH})\\b)[^.,!?]*$`,
);
const NO_AFTER = /^s?\s*(food|khana|wala)?\s*(nahi|nahin|mat)\b/;

const ANY_CUISINE = CUISINES.join("|").replace("Desserts", "Desserts?");
const PART = `(?:any |too |very |so )?(?:(?:tree )?(?:${KNOWN_FOOD})s?|sugar|oil|oily|spicy|teekha)`;
/** "Not too spicy Chinese" and "no nuts dessert" turn down the heat or an ingredient, not the cuisine behind it. */
const NO_PART = new RegExp(
  `\\b(?:no|not|without|bina) ${PART}(?:(?: and| or| aur)?(?: no| without)? ${PART})* (?=${ANY_CUISINE})`,
  "gi",
);
const REFUSAL = new RegExp(
  `(?:\\bno\\b[, ]+)*(?:\\bi )?\\b(?:no|not|don'?t|do not|without|except|avoid)(?: (?:want|like|need|to|eat|have|order|any|more))* (?:${ANY_CUISINE})\\b(?: (?:food|dish|dishes)\\b)?` +
    `|\\b(?:${ANY_CUISINE})(?: (?:food|khana|wala))? (?:nahi|nahin|mat)\\b(?: (?:chahiye|khana|do)\\b)*`,
  "gi",
);
/** What else a message says besides turning down a cuisine: "no Chinese, something mild" still wants something mild. */
export const withoutRefusals = (message: string) => message.replaceAll("’", "'").replace(REFUSAL, " ");

/** Cuisines the user turned down and hasn't asked for since. */
export function refusedCuisines(messages: string[]): string[] {
  const refused = new Set<string>();
  for (const message of messages) {
    const text = message.toLowerCase().replaceAll("’", "'").replace(NO_PART, " ");
    for (const cuisine of CUISINES) {
      const word = cuisine === "Desserts" ? "dessert" : cuisine.toLowerCase();
      const at = text.indexOf(word);
      if (at < 0) continue;
      if (NO_BEFORE.test(text.slice(0, at)) || NO_AFTER.test(text.slice(at + word.length))) refused.add(cuisine);
      else refused.delete(cuisine);
    }
  }
  return [...refused];
}
