// What Genie says when a step leaves nothing to decide. Code writes these lines, so they are instant and always match the bill.
import type { CartView } from "../domain/cart";
import type { OrderView, Preview } from "../domain/orders";
import type { Card } from "./cards";
import type { Language } from "./language";
import { num } from "./numbers";

export const offers = (dishes: Pick<Card, "dish_name" | "price">[], or: string, price = " ₹") =>
  dishes.map((d) => `${d.dish_name}${price}${d.price}`).join(` ${or} `);
const list = (items: { quantity: number; name: string }[]) => items.map((i) => `${i.quantity} × ${i.name}`).join(", ");

/** One order is one kitchen, so a dish from another one empties the cart first. Nobody should have to notice that themselves. */
export function kitchenChanged(left: string, language: Language): string {
  if (language.startsWith("Hindi")) return `एक ऑर्डर एक ही किचन से आता है, इसलिए ${left} का खाना हटा दिया है।`;
  if (language.startsWith("Hinglish")) return `Ek order ek hi kitchen se aata hai, isliye ${left} ka khana hata diya hai.`;
  return `One order comes from one kitchen, so your ${left} dishes are out of the cart.`;
}

export function shallIOrder(language: Language): string {
  if (language.startsWith("Hindi")) return "क्या मैं ऑर्डर कर दूँ?";
  return language.startsWith("Hinglish") ? "Order place kar doon?" : "Shall I place the order?";
}

/**
 * The question under a new bill. `unchecked` are allergies the menus have no data on, `replaced` is the kitchen whose dishes
 * had to go, and `renewed` means the user said yes to a bill that was too old or had changed.
 */
export function askToOrder(
  bill: CartView,
  language: Language,
  { unchecked = [], replaced, renewed }: { unchecked?: string[]; replaced?: string; renewed?: boolean } = {},
): string {
  const { total, eta_minutes: minutes, over_budget_by: over } = bill;
  const [dishes, kitchen, missing] = [list(bill.items), bill.restaurant!.name, unchecked.join(", ")];
  const changed = replaced ? ` ${kitchenChanged(replaced, language)}` : "";
  if (language.startsWith("Hindi")) {
    return `${renewed ? "पिछला बिल पुराना हो गया था, इसलिए यह नया है। " : ""}${kitchen} से ${dishes}: ₹${total}, लगभग ${minutes} मिनट।${changed}${over ? ` यह आपके बजट से ₹${over} ज़्यादा है।` : ""}${missing ? ` मेन्यू में ${missing} की जानकारी नहीं है, रेस्टोरेंट से पूछ लीजिए।` : ""} ${shallIOrder(language)}`;
  }
  if (language.startsWith("Hinglish")) {
    return `${renewed ? "Pichhla bill purana ho gaya tha, isliye yeh naya hai. " : ""}${kitchen} se ${dishes}: ₹${total}, lagbhag ${minutes} minute.${changed}${over ? ` Yeh aapke budget se ₹${over} zyada hai.` : ""}${missing ? ` Menu mein ${missing} ki jaankari nahi hai, restaurant se pooch lijiye.` : ""} ${shallIOrder(language)}`;
  }
  return `${renewed ? "Your last bill was out of date, so here is a new one. " : ""}${dishes} from ${kitchen}: ₹${total}, about ${minutes} minutes.${changed}${over ? ` That's ₹${over} over your usual budget.` : ""}${missing ? ` The menu doesn't say if there is ${missing} in it, so please ask the restaurant.` : ""} ${shallIOrder(language)}`;
}

/** `noCart` is for "make it two" when there is nothing to make two of. */
export function askForAWish(language: Language, { noCart = false } = {}): string {
  if (language.startsWith("Hindi"))
    return `${noCart ? "आपका कार्ट अभी खाली है। " : ""}क्या खाने का मन है? कोई डिश, स्वाद या दाम बताइए, जैसे ₹300 के अंदर कुछ तीखा।`;
  if (language.startsWith("Hinglish"))
    return `${noCart ? "Aapka cart abhi khaali hai. " : ""}Kya khane ka mann hai? Koi dish, taste ya budget bataiye, jaise ₹300 ke andar kuch teekha.`;
  return `${noCart ? "Your cart is still empty. " : ""}What are you in the mood for? Name a dish, a taste or a price, such as something spicy under ₹300.`;
}

/** For words that only an AI model could read, while none can be reached. Leads back to the bill that is waiting, if there is one. */
export function notUnderstood(language: Language, cart: CartView): string {
  const next = cart.items.length ? askToOrder(cart, language) : askForAWish(language);
  if (language.startsWith("Hindi")) return `माफ़ कीजिए, यह समझ नहीं आया। ${next}`;
  if (language.startsWith("Hinglish")) return `Maaf kijiye, yeh samajh nahi aaya. ${next}`;
  return `Sorry, I didn't understand that. ${next}`;
}

export function greet(language: Language): string {
  const ask = askForAWish(language);
  if (language.startsWith("Hindi"))
    return `नमस्ते! यहाँ हर डिश आपकी डाइट, एलर्जी और बजट देखकर चुनी जाती है, और ऑर्डर सिर्फ़ आपकी हाँ के बाद होता है। ${ask}`;
  if (language.startsWith("Hinglish"))
    return `Namaste! Yahan har dish aapki diet, allergies aur budget dekh kar chuni jaati hai, aur order sirf aapki haan ke baad hota hai. ${ask}`;
  return `Hi! I find food that fits your diet, allergies and budget, and I order only after your yes. ${ask}`;
}

export function youAreWelcome(language: Language): string {
  if (language.startsWith("Hindi")) return "आपका स्वागत है! खाने का मज़ा लीजिए।";
  if (language.startsWith("Hinglish")) return "Aapka swagat hai! Khane ka mazaa lijiye.";
  return "You're welcome! Enjoy your meal.";
}

/** What a yes would order, for a reply that asks for one but leaves out the price, or how many plates. Undefined if both are there. */
export function leftUnsaid(reply: string, bill: Preview, language: Language): string | undefined {
  const { items, total, eta_minutes: minutes } = bill;
  const said = (reply.replace(/,/g, "").match(/\d+|\p{L}+/gu) ?? []).map(num);
  if (said.includes(total) && items.every((i) => i.quantity === 1 || said.includes(i.quantity))) return undefined;
  if (language.startsWith("Hindi")) return `यानी ${list(bill.items)}, ₹${total}, लगभग ${minutes} मिनट में।`;
  if (language.startsWith("Hinglish")) return `Yani ${list(bill.items)}, ₹${total}, lagbhag ${minutes} minute mein.`;
  return `That's ${list(bill.items)} for ₹${total}, in about ${minutes} minutes.`;
}

/** They also want something from another kitchen. So: what there is, why it takes a second order, and the question for the first. */
export function offerSecond(dishes: Card[], bill: Preview, language: Language): string {
  const { total, over_budget_by: over } = bill;
  const first = `${list(bill.items)}, ₹${total}`;
  if (language.startsWith("Hindi"))
    return `${offers(dishes, "या")} मिल जाएगा, लेकिन दूसरे ऑर्डर में, क्योंकि एक ऑर्डर एक ही किचन से आता है। क्या मैं पहला ऑर्डर कर दूँ: ${first}${over ? `, बजट से ₹${over} ज़्यादा` : ""}?`;
  if (language.startsWith("Hinglish"))
    return `${offers(dishes, "ya")} mil jayega, lekin doosre order mein, kyunki ek order ek hi kitchen se aata hai. Pehla order place kar doon: ${first}${over ? `, budget se ₹${over} zyada` : ""}?`;
  return `You can have ${offers(dishes, "or", " for ₹")}, but as a second order, because one order comes from one kitchen. Shall I place the first order now: ${first}${over ? `, which is ₹${over} over your usual budget` : ""}?`;
}

/** The first order is placed. This leads over to the second, which is one dish on a new bill or a choice between `dishes`. */
export function nowTheSecond(language: Language, dishes: Card[] = []): string {
  if (language.startsWith("Hindi"))
    return dishes.length ? `अब दूसरा ऑर्डर: ${offers(dishes, "या")}, कौन सा चाहिए?` : "अब दूसरा ऑर्डर:";
  if (language.startsWith("Hinglish"))
    return dishes.length ? `Ab doosra order: ${offers(dishes, "ya")}, kaun sa chahiye?` : "Ab doosra order:";
  return dishes.length ? `Now the second order: which one, ${offers(dishes, "or", " for ₹")}?` : "Now the second order:";
}

export function orderPlaced({ restaurant, eta_minutes: minutes }: OrderView, language: Language): string {
  if (language.startsWith("Hindi")) return `हो गया! ${restaurant.name} से आपका खाना लगभग ${minutes} मिनट में पहुँच जाएगा।`;
  if (language.startsWith("Hinglish"))
    return `Ho gaya! ${restaurant.name} se aapka khana lagbhag ${minutes} minute mein pahunch jayega.`;
  return `Done! Your food from ${restaurant.name} should reach you in about ${minutes} minutes.`;
}
