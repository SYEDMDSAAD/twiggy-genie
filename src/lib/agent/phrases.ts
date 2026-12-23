// What Genie says when a step leaves nothing to decide. Code writes these lines, so they are instant and always match the bill.
import type { OrderView, Preview } from "../domain/orders";
import type { Language } from "./language";

const list = (items: { quantity: number; name: string }[]) => items.map((i) => `${i.quantity} × ${i.name}`).join(", ");

/** The question under a new bill. `unchecked` are allergies that the menus have no data on. */
export function askToOrder(bill: Preview, language: Language, unchecked: string[] = []): string {
  const { total, eta_minutes: minutes, over_budget_by: over } = bill;
  const [dishes, kitchen, missing] = [list(bill.items), bill.restaurant!.name, unchecked.join(", ")];
  if (language.startsWith("Hindi")) {
    return `${kitchen} से ${dishes}: ₹${total}, लगभग ${minutes} मिनट।${over ? ` यह आपके बजट से ₹${over} ज़्यादा है।` : ""}${missing ? ` मेन्यू में ${missing} की जानकारी नहीं है, रेस्टोरेंट से पूछ लीजिए।` : ""} क्या मैं ऑर्डर कर दूँ?`;
  }
  if (language.startsWith("Hinglish")) {
    return `${kitchen} se ${dishes}: ₹${total}, lagbhag ${minutes} minute.${over ? ` Yeh aapke budget se ₹${over} zyada hai.` : ""}${missing ? ` Menu mein ${missing} ki jaankari nahi hai, restaurant se pooch lijiye.` : ""} Order place kar doon?`;
  }
  return `${dishes} from ${kitchen}: ₹${total}, about ${minutes} minutes.${over ? ` That's ₹${over} over your usual budget.` : ""}${missing ? ` The menu doesn't say if there is ${missing} in it, so please ask the restaurant.` : ""} Shall I place the order?`;
}

export function orderPlaced({ restaurant, eta_minutes: minutes }: OrderView, language: Language): string {
  if (language.startsWith("Hindi")) return `हो गया! ${restaurant.name} से आपका खाना लगभग ${minutes} मिनट में पहुँच जाएगा।`;
  if (language.startsWith("Hinglish")) return `Ho gaya! ${restaurant.name} se aapka khana lagbhag ${minutes} minute mein pahunch jayega.`;
  return `Done! Your food from ${restaurant.name} should reach you in about ${minutes} minutes.`;
}
