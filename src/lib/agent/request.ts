// Reads price, time, spice, allergies and quantity out of a food request, without an AI model.
import { queryTokens } from "../domain/catalog";
import { OFTEN_ASKED, WISH_WORDS } from "../domain/pivot";
import { parseAllergens } from "../domain/policy";
import { withoutHinglish } from "./language";
import { N, num } from "./numbers";
import { withoutRefusals } from "./refused";

const NOISE = new Set(
  "less milder spice i am im is was are it that this want need hungry have can could you give show find arrives arrive arriving delivered minutes minute mins min within less than below max upto rs rupees inr allergic allergy whatever they recommend something nice good office team home now today tonight quick fast kuch khana khane mujhe mera chahiye do de mangwa manga order karo hai ka ki ke se and people person portions plates plate for the us spicy mild teekha masaledar cheap sasta cheapest dairy gluten soy egg-free would like love under over about around near nearby quickly fastest jaldi top popular famous sa si surprise choose decide pick chalega chalegi eat eating craving mood feel feeling suggest recommend bring any m d ll s let lets but so just make what how really very super extremely crazy ok okay hi hello hey morning afternoon evening acha accha achha achi acchi bahut bhook bhookh lagi khilao too also as well add there yes yeah haan no nahi place isse usse bit little one option options instead".split(
    " ",
  ),
);

const VERY_SPICY = /\b(?:really|very|super|extremely|crazy|bahut) (?:spicy|teekha|masaledar)\b/;

interface Parsed {
  search: Record<string, any>;
  quantity: number;
  hasSignal: boolean;
}

export function parseRequest(text: string): Parsed {
  let t = ` ${withoutRefusals(text).toLowerCase().replace(/[₹,]/g, " ")} `;
  const take = (re: RegExp) => {
    const m = t.match(re);
    if (m) t = t.replace(m[0], " ");
    return m;
  };
  const search: Record<string, any> = {};

  const avoid: string[] = [];
  const allergy = /(?:allergic to|allergy to|without|free of|no)\s+((?:tree )?[a-z]+)|\b([a-z]+)[- ]free\b/;
  for (let m = take(allergy); m; m = take(allergy)) avoid.push(m[1] ?? m[2]);
  if (avoid.length) search.exclude_allergens = avoid;

  const eta = take(/(?:in|within|under)?\s*(\d+)\s*(?:min|mins|minute|minutes)\b/);
  if (eta) search.max_eta_minutes = Number(eta[1]);
  const price =
    take(/(?:under|below|less than|max|upto|up to|within)\s*(?:rs\.?|inr|rupees)?\s*(\d{2,5})/) ??
    take(/(\d{2,5})\s*(?:se kam|ke andar|rupees|rs)/);
  if (/\b(spicy|teekha|masaledar)\b/.test(t)) search.min_spice = VERY_SPICY.test(t) ? 4 : 3;
  if (/\b(mild|less spicy|not spicy|kam teekha)\b/.test(t)) {
    search.max_spice = 1;
    delete search.min_spice;
  }
  if (/\b(cheap|cheapest|sasta)\b/.test(t)) search.sort_by = "price";
  else if (/\b(quick|quickly|fast|fastest|jaldi)\b/.test(t)) search.sort_by = "eta";
  else if (/\b(best|top|popular|famous)\b/.test(t)) search.sort_by = "rating";

  const people =
    take(new RegExp(`\\bfor ${N}\\b`)) ??
    take(new RegExp(`^\\s*(?:order|get me|i want)?\\s*${N}\\b(?=\\s+[a-z])`)) ??
    take(new RegExp(`\\b${N}\\s+(?:plates?|portions?)`));
  const quantity = Math.min(50, Math.max(1, num(people?.[1]) ?? 1));
  if (price) search.max_price = Math.floor(Number(price[1]) / quantity);

  const words = queryTokens(withoutHinglish(t)).filter((w) => !NOISE.has(w));
  if (words.length) search.query = words.join(" ");
  const diet = /\b(veg|vegetarian|jain|lunch|dinner|breakfast)\b/.test(t);
  return { search, quantity, hasSignal: diet || Object.keys(search).length > 0 };
}

/** The choice is Genie's. */
const ANYTHING = /\b(anything|surprise|(?:you|u) (?:choose|decide|pick)|kuch bhi|jo bhi)\b/i;
/** "Not biryani" names a dish to refuse it, and "is dal chawal healthy?" to ask about it. Hindi letters are for the model too. */
const UNREAD =
  /\bnot (?!spicy)|\b(?:nahi|nahin|mat|except)\b|^\s*(?:is|are|does|did|why|(?:how|what)(?! about)|which|who)\b|\p{Script=Devanagari}/iu;

/** The filters of a message in which every word is understood. Empty if the words say nothing to search for. */
export function understood(text: string, menuWords: string[]): Record<string, any> | undefined {
  if (UNREAD.test(withoutRefusals(text))) return undefined;
  const { search } = parseRequest(text);
  const known = new Set(queryTokens([...menuWords, ...OFTEN_ASKED, ...WISH_WORDS].join(" ")));
  const words: string[] = search.query?.split(" ") ?? [];
  const clear = words.every((w) => known.has(w)) && !parseAllergens(search.exclude_allergens ?? []).unverified.length;
  return clear ? search : undefined;
}

/** The search for a clear request, such as "something spicy under 300 in 30 minutes" or "pizza". */
export function clearSearch(text: string, menuWords: string[]): Record<string, any> | undefined {
  const search = understood(text, menuWords);
  return search && (Object.keys(search).length || ANYTHING.test(text)) ? search : undefined;
}

// Everything people say around a wish without naming one: no dish, taste, price or time.
const NO_WISH = new Set(
  "i am im m so very really feeling hungry want need would like to eat have order get give me us my some something food nice good great tasty yummy delicious please pls now kuch acha accha achha sa si badhiya khana khane khila khilao ka ko hai bhook bhookh lagi mujhe humein chahiye mangwa do de karo bhai yaar भूख लगी है मुझे कुछ अच्छा अच्छी सा सी बढ़िया खाना खाने को चाहिए मंगवा दो".split(
    " ",
  ),
);
/** "I'm hungry" or "something nice": there is nothing to search for yet, so Genie asks. "Anything" is a choice handed to Genie. */
export function isVague(text: string): boolean {
  const words = text.toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];
  return words.length > 0 && words.every((w) => NO_WISH.has(w));
}

const plain = (text: string) =>
  text
    .replace(/[^\p{L}\p{M}\p{N}']+/gu, " ")
    .trim()
    .toLowerCase();
const GREETING =
  /^(?:hi+|hello|hey+|namaste|namaskar|good (?:morning|afternoon|evening))(?: (?:there|genie|ji|bhai))?$|^(?:what can you do|who are you|help)$|^(?:नमस्ते|नमस्कार|हैलो|हाय)(?: जी)?$/;
const THANKS =
  /^(?:(?:ok|okay|great|cool|nice|perfect|acha|accha) )?(?:thanks|thank you|thx|shukriya|dhanyavaa?d|धन्यवाद|शुक्रिया)(?: (?:so much|a lot|genie|ji|bhai|जी))?$/;
export const isGreeting = (text: string) => GREETING.test(plain(text));
export const isThanks = (text: string) => THANKS.test(plain(text));

/**
 * "Cheaper", "less spicy please" or "that's too slow": what the search needs to beat the dish on the bill. Undefined if the message
 * says anything else as well.
 */
export function refinement(text: string, now: { price: number; spice_level: number; eta_minutes: number }) {
  const ways: [RegExp, Record<string, any>][] = [
    [
      /\b(?:cheaper|less expensive|too (?:expensive|costly|much)|sast[aei]|mehng[aei])\b|सस्त[ाीे]|महंग[ाीे]/i,
      { max_price: now.price - 1 },
    ],
    [
      /\b(?:less spicy|milder|too spicy|kam (?:teekh[aei]|spicy))\b|कम तीख[ाीे]/i,
      { min_spice: undefined, max_spice: now.spice_level - 1 },
    ],
    [
      /\b(?:spicier|more spicy|hotter|(?:aur|zyada) (?:teekh[aei]|spicy))\b/i,
      { min_spice: now.spice_level + 1, max_spice: undefined },
    ],
    [
      /\b(?:faster|quicker|sooner|too (?:slow|long|late)|(?:aur|zyada) jaldi)\b/i,
      { max_eta_minutes: now.eta_minutes - 1, sort_by: "eta" },
    ],
  ];
  const [words, better] = ways.find(([way]) => way.test(text)) ?? [];
  if (!words || !better || better.max_spice < 0 || better.min_spice > 5) return undefined;
  return Object.keys(parseRequest(text.replace(words, " ")).search).length ? undefined : better;
}

const JOINED = /\b(?:and|aur|with|saath|plus|also|(?<!kuch |jo )bhi|both)\b|[+&]/i;
/** The "and" of "cheap and quick" or "spicy and under 300" joins wishes for one dish, not two dishes. */
const SAME_DISH =
  /\b(?:and|aur) (?=(?:(?:very|really) )?(?:spicy|teekha|mild|tasty|nice|good|quick|fast|cheap|sasta|under|below|less|within|in)\b)/gi;
/** How many plates a request wants if it is for a single dish: 1 for "something spicy", 2 for "biryani for two". */
export function platesOfOneDish(text: string): number | undefined {
  const { search, quantity } = parseRequest(text);
  const list = text.includes(", ") && search.query?.includes(" "); // "dosa, vada", but not "something light, jaldi"
  return JOINED.test(text.replace(SAME_DISH, "")) || list ? undefined : quantity;
}
