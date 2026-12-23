// "No South Indian" has to hold for the whole chat. Models forget it after a few messages, so code keeps track.
export const CUISINES = ["South Indian", "North Indian", "Chinese", "Street Food", "Healthy", "Seafood", "Biryani", "Desserts"];
const NO_BEFORE = /\b(no|not|don'?t(?! you)|dont|without|except|avoid|other than|instead of|anything but)\b[^.,!?]*$/;
const NO_AFTER = /^s?\s*(food|khana|wala)?\s*(nahi|nahin|mat)\b/;

/** Cuisines the user turned down and hasn't asked for since. */
export function refusedCuisines(messages: string[]): string[] {
  const refused = new Set<string>();
  for (const message of messages) {
    const text = message.toLowerCase().replaceAll("’", "'");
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
