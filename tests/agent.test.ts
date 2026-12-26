import { describe, expect, it, vi } from "vitest";
import { callTool, misspelled } from "@/lib/agent/call";
import { CardDeck, type Card } from "@/lib/agent/cards";
import { asAnswer, gatePlaceOrder, isYes, namesOtherDish, yesIsForTheBill } from "@/lib/agent/gate";
import { languageOf } from "@/lib/agent/language";
import { withinDailyLimit } from "@/lib/agent/limits";
import {
  acceptedDish,
  asksToOrder,
  chosenCard,
  newQuantity,
  notSoldWords,
  obviousCalls,
  offDiet,
  onlyOrders,
  orderedByName,
  plainOrder,
  statedLimit,
  unkeptClaim,
  withoutGuesses,
} from "@/lib/agent/obvious";
import { askToOrder, nowTheSecond, offerSecond } from "@/lib/agent/phrases";
import { pricesIn, truePrices } from "@/lib/agent/prices";
import { refusedCuisines, withoutRefusals } from "@/lib/agent/refused";
import { clearSearch, isGreeting, isThanks, isVague, parseRequest, platesOfOneDish, refinement } from "@/lib/agent/request";
import { spokenText } from "@/lib/agent/speech";
import { statedRules } from "@/lib/agent/stated";
import { boldParts } from "@/lib/client";

describe("platesOfOneDish", () => {
  it("counts the plates of a request for one dish, and leaves the rest to the model", () => {
    expect(platesOfOneDish("something spicy under ₹1,300 in 30 minutes")).toBe(1);
    expect(platesOfOneDish("paneer biryani for two")).toBe(2);
    expect(platesOfOneDish("kuch bhi chalega")).toBe(1); // "anything", not "also"
    expect(platesOfOneDish("Kuch halka sa lunch, jaldi")).toBe(1); // a comma, but no second dish
    for (const text of ["something tasty and spicy", "give me something cheap and quick", "spicy and under 300"])
      expect(platesOfOneDish(text), text).toBe(1);
    for (const text of ["a dosa and a lassi", "biryani with raita", "chole aur rice", "dosa, vada", "dosa bhi"])
      expect(platesOfOneDish(text), text).toBeUndefined();
  });
});

describe("chosenCard", () => {
  const onScreen = ["A", "B", "C"].map((id) => ({ dish_id: id, name: `Dish ${id}` }));
  it.each([
    ["The first option please", "A"],
    ["ok, the second one", "B"],
    ["I'll take the 3rd", "C"],
    ["option 2", "B"],
    ["number three please", "C"],
    ["pehla wala do", "A"], // "do" is "give" here
    ["पहला वाला दे दो", "A"],
    ["The first option please, 10 of them", "A", 10],
    ["doosra wala, do plate", "B", 2],
  ])("%s", (message, dish_id, quantity?: number) =>
    expect(chosenCard(message, onScreen)).toEqual({ dish_id, ...(quantity && { quantity }) }),
  );
  it.each([
    "is the first one spicy?",
    "the first and the third",
    "the first one with extra rice",
    "doosra chahiye",
    "the fourth one",
  ])("leaves the rest to the model: %s", (message) => expect(chosenCard(message, onScreen)).toBeUndefined());
  it("needs cards on the screen", () => expect(chosenCard("the first one", [])).toBeUndefined());
});

describe("refinement", () => {
  const now = { price: 272, spice_level: 3, eta_minutes: 29 };
  it.each([
    ["something cheaper", { max_price: 271 }],
    ["isse sasta kuch?", { max_price: 271 }],
    ["that's too expensive", { max_price: 271 }],
    ["less spicy please", { max_spice: 2 }],
    ["thoda kam teekha", { max_spice: 2 }],
    ["not too spicy please", { max_spice: 2 }],
    ["can you make it spicier?", { min_spice: 4 }],
    ["anything faster?", { max_eta_minutes: 28, sort_by: "eta" }],
    ["that's too slow", { max_eta_minutes: 28, sort_by: "eta" }],
  ])("%s", (text, expected) => expect(refinement(text, now)).toEqual(expected));
  it.each(["cheaper and faster", "a cheaper dosa", "something cheaper under 100", "sasta wala do plate aur ek lassi", "spicy"])(
    "%s says more",
    (text) => expect(refinement(text, now)).toBeUndefined(),
  );
  it("has nothing milder than mild", () => expect(refinement("less spicy", { ...now, spice_level: 0 })).toBeUndefined());
});

describe("greetings", () => {
  it.each(["hi", "Hello!", "hey there", "Namaste ji", "good evening", "नमस्ते", "what can you do?"])("%s", (text) =>
    expect(isGreeting(text)).toBe(true),
  );
  it.each(["hi, I want a dosa", "hey, something spicy", "help me choose"])("%s", (text) => expect(isGreeting(text)).toBe(false));
  it.each(["thanks", "ok thank you!", "Shukriya ji", "धन्यवाद"])("%s", (text) => expect(isThanks(text)).toBe(true));
  it.each(["thanks, add a lassi", "no thanks"])("%s", (text) => expect(isThanks(text)).toBe(false));
});

describe("isVague", () => {
  it.each(["something nice", "I'm hungry", "I want to order some food", "kuch acha khana hai", "bhook lagi hai", "भूख लगी है"])(
    "asks when there is nothing to search for: %s",
    (text) => expect(isVague(text)).toBe(true),
  );
  it.each(["something spicy", "anything", "surprise me", "a dosa", "hi", "food under 200", "kuch halka khana hai", "", "👍"])(
    "leaves the rest to the search or the model: %s",
    (text) => expect(isVague(text)).toBe(false),
  );
});

describe("isYes", () => {
  it.each([
    "yes",
    "Yes!",
    "yep go ahead",
    "ok place it",
    "haan kar do",
    "haan ji",
    "theek hai",
    "confirm",
    "हाँ",
    "ठीक है",
    "👍",
    "Yes, place the order",
  ])("%s", (t) => expect(isYes(t)).toBe(true));
  it.each([
    "no",
    "yes but make it two",
    "ok wait",
    "not yet",
    "nahi",
    "is it spicy?",
    "yes?",
    "swap it",
    "haan lekin kam teekha",
    "yesterday's order",
    "नहीं",
    "order something spicy",
    "okra please",
    "ok what can I order along with it",
    "ok tell me more",
    "haan aur kya milega",
    "ok which one is spicier",
    "yes to the other one",
    "ok the second one",
    "haan pehla wala",
    "हाँ दूसरा वाला",
  ])("not: %s", (t) => expect(isYes(t)).toBe(false));
});

describe("gate", () => {
  const asked = { text: "Shall I place the order?" };
  const pending = { confirmation_id: "cnf_real", total: 300, stage: "first" as const };
  it("blocks without an earlier preview", () =>
    expect(gatePlaceOrder(null, "yes", asked)).toMatchObject({ allow: false, code: "PREVIEW_NOT_SEEN" }));
  it("blocks without a clear yes", () =>
    expect(gatePlaceOrder(pending, "looks nice, is it hot?", asked)).toMatchObject({ allow: false }));
  it("uses the id from our own record", () =>
    expect(gatePlaceOrder(pending, "yes", asked)).toEqual({ allow: true, args: { confirmation_id: "cnf_real" } }));
  it("sends the second yes only after the second question", () =>
    expect(gatePlaceOrder({ ...pending, stage: "second" }, "yes", { text: "", ask_again: 2400 })).toEqual({
      allow: true,
      args: { confirmation_id: "cnf_real", confirm_high_value: true },
    }));
});

describe("asAnswer", () => {
  const offer = { text: "Shall I place the first order now: 1 × Dal, ₹99?", second: { dishes: [], quantity: 1 } };
  it.each(["yes, place the first order", "yes, that first", "ok do it first", "haan pehla order kar do", "हाँ पहले यह"])(
    "%s",
    (said) => {
      expect(isYes(asAnswer(said, offer))).toBe(true);
      expect(isYes(asAnswer(said, { text: "Which one?" }))).toBe(false); // there it can mean the first card
    },
  );
  it.each(["yes, but first the dessert", "first the dessert", "haan pehle meetha", "no, the dessert first"])("%s", (said) =>
    expect(isYes(asAnswer(said, offer))).toBe(false),
  );
});

describe("what a yes is for", () => {
  it("reads 'just order what I have' as a yes", () => {
    for (const said of ["ok fine, just order what I have", "ok order what's in my cart"]) expect(isYes(said), said).toBe(true);
  });
  const asked = { text: "₹272. Shall I place the order?" };
  const offer = { text: "Jeera Rice with it?", options: { items: [] } };
  const other = { text: "Shall I add a Medu Vada too?" };
  it.each([
    ["yes", asked, true],
    ["order it", other, true], // nothing else is on screen that "it" could mean
    ["yes", { ...asked, ...offer, text: "Rice with it, or shall I place the order?" }, false],
    ["yes, order it", { ...offer, text: "Rice with it, or shall I place the order?" }, true],
    ["yes", other, false],
    ["yes", offer, false],
    ["haan order kar do", offer, false], // the rice or the bill?
    ["Yes, place the order", offer, true], // the button on the bill
    ["ok fine, just order what I have", offer, true],
    ["yes", undefined, false],
  ])("%s, after %j: %s", (message, last, expected) => expect(yesIsForTheBill(message, last)).toBe(expected));
});

describe("backup parser", () => {
  it("reads price, time, spice and allergies", () =>
    expect(
      parseRequest("order something spicy under 300 that arrives in 30 minutes, no peanuts, I am vegetarian").search,
    ).toEqual({ diet: "veg", exclude_allergens: ["peanuts"], max_eta_minutes: 30, max_price: 300, min_spice: 3 }));
  it("reads quantities", () => {
    expect(parseRequest("chicken biryani for two")).toMatchObject({ quantity: 2, search: { query: "chicken biryani" } });
    expect(parseRequest("order 10 paneer biryanis for the office")).toMatchObject({
      quantity: 10,
      search: { query: "paneer biryani" },
    });
  });
  it("skips Hindi filler words", () =>
    expect(parseRequest("kuch thanda meetha bhi milega?").search).toEqual({ query: "dessert" }));
  it("doesn't take a stray yes or no for a dish", () => {
    for (const text of ["yes", "haan", "no", "yes please"]) expect(parseRequest(text).search, text).toEqual({});
  });
  it("knows when every word of a request is clear", () => {
    const clear = (text: string) => clearSearch(text, ["Paneer Biryani", "Kadai Paneer", "Desserts", "Chinese"]);
    expect(clear("something spicy under ₹300 in 30 minutes")).toEqual({ min_spice: 3, max_price: 300, max_eta_minutes: 30 });
    expect(clear("a dessert under 150")).toEqual({ query: "dessert", max_price: 150 });
    expect(clear("bhai 300 ke andar kuch biryani")).toEqual({ query: "biryani", max_price: 300 });
    expect(clear("a vegetarian dinner without dairy under 350")).toEqual({
      diet: "veg",
      exclude_allergens: ["dairy"],
      max_price: 350,
    });
    expect(clear("veg biryani")).toEqual({ query: "biryani", diet: "veg" });
    expect(clear("lunch without dairy, gluten")).toEqual({ exclude_allergens: ["dairy", "gluten"] });
    expect(clear("biryani, soy")).toBeUndefined(); // it isn't clear what they mean, so the soy can't just be left out
    expect(clear("biryani without onion")).toEqual({ query: "biryani", diet: "jain" });
    expect(clear("Kuch halka sa lunch, jaldi")).toEqual({ query: "healthy", sort_by: "eta" });
    expect(clear("I'm craving pizza")).toEqual({ query: "pizza" }); // often asked for, so worth a look even if nobody sells it
    expect(clear("I want to eat something high protein")).toEqual({ query: "protein" });
    expect(clear("Hello, I want something really spicy to eat")).toEqual({ min_spice: 4 });
    expect(clear("something mild, but no Chinese")).toEqual({ max_spice: 1 }); // turn.ts leaves Chinese out of every search
    expect(clear("what about some chinese food")).toEqual({ query: "chinese" });
    for (const sweet of ["something sweet too?", "add a dessert as well", "Kuch thanda meetha bhi milega?", "any dessert?"])
      expect(clear(sweet), sweet).toEqual({ query: "dessert" });
    for (const anything of ["surprise me", "kuch bhi chalega", "you choose"]) expect(clear(anything), anything).toEqual({});
    for (const unclear of [
      "something nice",
      "what is the kadai paneer like",
      "order from Spice House 7, whatever they recommend",
      "not biryani",
      "paneer nahi chahiye",
      "मुझे paneer नहीं चाहिए",
      "is kadai paneer healthy?",
    ])
      expect(clear(unclear), unclear).toBeUndefined();
  });
  it("knows when there is nothing to go on", () => expect(parseRequest("something nice").hasSignal).toBe(false));
});

describe("withinDailyLimit", () => {
  it("counts chat and speech apart, and starts again the next day", () => {
    vi.useFakeTimers({ now: new Date("2027-01-05T10:00:00Z") });
    const used = (name: string) => withinDailyLimit(name, 2);
    expect([used("chat"), used("speech"), used("chat"), used("speech")]).toEqual([true, true, true, true]);
    expect([used("chat"), used("speech")]).toEqual([false, false]);
    vi.setSystemTime(new Date("2027-01-06T10:00:00Z"));
    expect([used("chat"), used("speech")]).toEqual([true, true]);
    vi.useRealTimers();
  });
});

describe("model order", () => {
  it("tries each model, waits, retries the first two, and ends with the rules parser", async () => {
    const { models } = await import("@/lib/agent/models");
    vi.stubEnv("LLM_PROVIDER", "gemini");
    vi.stubEnv("LLM_MODEL", "a");
    vi.stubEnv("LLM_FALLBACK_MODEL", "b, c");
    expect(models().map((m) => m.name)).toEqual(["a", "b", "c", "a", "b", "rules"]);
    vi.unstubAllEnvs();
  });

  it("drops a silent model after three seconds, and asks it last for five minutes", async () => {
    const silent = ({ config }: any) =>
      new Promise((_, reject) => config.abortSignal.addEventListener("abort", () => reject(new Error("dropped"))));
    vi.doMock("@google/genai", () => ({
      ThinkingLevel: {},
      GoogleGenAI: class {
        models = { generateContentStream: silent };
      },
    }));
    vi.doMock("@/lib/agent/prompt", () => ({ systemPrompt: () => "" }));
    vi.resetModules();
    vi.useFakeTimers();
    vi.stubEnv("LLM_PROVIDER", "gemini");
    vi.stubEnv("LLM_MODEL", "a");
    vi.stubEnv("LLM_FALLBACK_MODEL", "b, c");
    const { models } = await import("@/lib/agent/models");
    const order = () => models().map((m) => m.name);

    let dropped = false;
    const answer = models()[0].generate({ context: {} as any, history: [], tools: [], onText: () => {} });
    answer.catch(() => (dropped = true));
    await vi.advanceTimersByTimeAsync(2_900);
    expect(dropped).toBe(false);
    await vi.advanceTimersByTimeAsync(200);
    expect(dropped).toBe(true);
    expect(order()).toEqual(["b", "c", "a", "b", "c", "rules"]);
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(order()).toEqual(["a", "b", "c", "a", "b", "rules"]);

    vi.useRealTimers();
    vi.unstubAllEnvs();
    vi.doUnmock("@google/genai");
    vi.doUnmock("@/lib/agent/prompt");
    vi.resetModules();
  });
});

describe("languageOf", () => {
  it.each([
    [["get me a light jain lunch"], "English"],
    [["chicken biryani for two"], "English"],
    [["yes"], "English"],
    [["bhai 300 ke andar kuch veg biryani dhundo"], "Hinglish"],
    [["kuch teekha chahiye", "2"], "Hinglish"],
    [["kadai paneer mangwa do"], "Hinglish"],
    [["show me a dosa", "isse sasta?"], "Hinglish"],
    [["thanda meetha"], "Hinglish"],
    [["मुझे कुछ तीखा चाहिए"], "Hindi in Devanagari"],
    [["kuch teekha chahiye", "show me the cart please"], "English"],
  ])("%j", (messages, expected) => expect(languageOf(messages).startsWith(expected)).toBe(true));
});

describe("cards match the reply", () => {
  const dish = (id: string, name: string, price: number) => ({
    id,
    name,
    price,
    spice_level: 1,
    eta_minutes: 20,
    can_order: true,
  });
  const alt = (id: string, name: string) => ({
    kind: "closest",
    dish_id: id,
    dish_name: name,
    restaurant_id: "R1",
    restaurant_name: "Chaat Hub 1",
    price: 343,
    spice_level: 1,
    eta_minutes: 49,
    trade_offs: ["not roti"],
  });
  const deck = () => {
    const d = new CardDeck();
    d.add("search_restaurants", true, {
      restaurants: [],
      alternatives: [alt("D1", "Idli Sambar (Combo)"), alt("D2", "Dabeli (Large)")],
    });
    d.add("get_menu", true, {
      restaurant: { id: "R2", name: "Dosa Co 25" },
      dishes: [
        dish("D3", "Jeera Rice", 272),
        dish("D4", "Kadai Paneer", 272),
        dish("D5", "Masala Dosa", 200),
        dish("D6", "Mysore Masala Dosa", 300),
      ],
    });
    return d;
  };
  const names = (reply: string, cart: string[] = []) =>
    deck()
      .pick(reply, cart)!
      .items.map((i) => i.dish_name);
  it("shows the dish in the words, not the last search", () =>
    expect(names("How about Jeera Rice for ₹272 with your Kadai Paneer?", ["Kadai Paneer"])).toEqual(["Jeera Rice"]));
  it("knows a dish with brackets in its name, with and without them", () => {
    const d = new CardDeck();
    const dishes = [dish("D8", "Veg Thali (Coastal)", 319), dish("D9", "Jeera Rice", 272)];
    d.add("get_menu", true, { restaurant: { id: "R9", name: "Coastal Co 5" }, dishes });
    for (const reply of ["How about Veg Thali for ₹319?", "Veg Thali (Coastal), ₹319?"])
      expect(d.pick(reply, [])!.items.map((i) => i.dish_id)).toEqual(["D8"]);
  });
  it("doesn't mistake a longer name for a shorter one", () =>
    expect(names("Try the Mysore Masala Dosa")).toEqual(["Mysore Masala Dosa"]));
  it("also if the longer name is in the cart", () =>
    expect(names("You have a Mysore Masala Dosa. Swap it for Kadai Paneer?", ["Mysore Masala Dosa"])).toEqual(["Kadai Paneer"]));
  it("finds a dish from earlier in the chat, but never shows an old search by itself", () => {
    const d = new CardDeck([
      {
        name: "search_restaurants",
        ok: true,
        data: {
          restaurants: [
            { id: "R3", name: "Royal Co 19", is_open: true, matching_dishes: [dish("D7", "Chilli Paneer (Combo)", 343)] },
          ],
        },
      },
    ]);
    expect(d.pick("How about Chili Paneer for ₹343?", [])!.items.map((i) => i.dish_id)).toEqual(["D7"]);
    expect(d.pick("What would you like?", [])).toBeUndefined();
  });
  it("shows no other dishes if a search for one dish found nothing to name", () => {
    const d = new CardDeck();
    const sides = {
      restaurants: [{ id: "R1", name: "Tadka Cafe 73", is_open: true, matching_dishes: [dish("D3", "Jeera Rice", 341)] }],
    };
    d.add("search_restaurants", true, sides, { onlyIfNamed: true }); // "a sweet too", but the kitchen has none
    expect(d.pick("They have no desserts. Shall I look elsewhere?", ["Kadai Paneer"])).toBeUndefined();
    expect(d.pick("No desserts, but there is Jeera Rice.", ["Kadai Paneer"])!.items).toHaveLength(1);
  });
  it("shows all safe substitutes when the reply names one of them", () =>
    expect(names("Nobody sells roti. Would you like Dabeli instead?")).toEqual(["Dabeli (Large)", "Idli Sambar (Combo)"]));
  it("falls back to the last options", () =>
    expect(names("Which one would you like?")).toEqual(["Idli Sambar (Combo)", "Dabeli (Large)"]));
  it("gives each dish the price and kitchen that stand next to its name", () => {
    const kitchen = (id: string, name: string, ...matching_dishes: any[]) => ({ id, name, is_open: true, matching_dishes });
    const d = new CardDeck();
    d.add("search_restaurants", true, {
      restaurants: [
        kitchen("R1", "Royal Co 19", dish("rice-228", "Schezwan Fried Rice (Special)", 228)),
        kitchen("R2", "Tadka Cafe 73", dish("paneer-tadka", "Kadai Paneer (Regular)", 272)),
        kitchen("R3", "Dragon Hub 67", dish("rice-272", "Schezwan Fried Rice (Combo)", 272)),
        kitchen("R4", "Dosa Co 25", dish("paneer-dosa", "Kadai Paneer", 272), dish("chole", "Chole Bhature (Special)", 272)),
      ],
    });
    const ids = (reply: string) => d.pick(reply, [])!.items.map((i) => i.dish_id);
    expect(ids("Schezwan Fried Rice for ₹228, or Kadai Paneer (Regular) for ₹272?")).toEqual(["rice-228", "paneer-tadka"]);
    expect(ids("Kadai Paneer from Tadka Cafe 73 for ₹272, or Chole Bhature from Dosa Co 25 for ₹272?")).toEqual([
      "paneer-tadka",
      "chole",
    ]);
    expect(ids("Dosa Co 25 has Kadai Paneer and Chole Bhature.")).toEqual(["paneer-dosa", "chole"]);
    expect(ids("Schezwan Fried Rice (Combo) for ₹272, or Schezwan Fried Rice (Special) for ₹228?")).toEqual([
      "rice-272",
      "rice-228",
    ]);
    expect(ids("Kadai Paneer from Tadka Cafe 73 is ₹272. Shall I add the Kadai Paneer?")).toEqual(["paneer-tadka"]);
    expect(ids("Kadai Paneer from Dosa Co 25 for ₹272 or Tadka Cafe 73 for ₹272?")).toEqual(["paneer-dosa", "paneer-tadka"]);
  });
});

describe("truePrices", () => {
  const known = pricesIn({
    restaurants: [
      { name: "Chaat House 49", matching_dishes: [{ name: "Kadai Paneer (Combo)", price: 184 }] },
      { name: "Chaat House 49", matching_dishes: [{ name: "Aloo Paratha (Combo)", price: 231 }] },
    ],
    cart: { items: [{ name: "Chilli Paneer", price: 409, quantity: 1 }] },
  });
  const check = (text: string) =>
    truePrices(text, known, ["Chaat House 49"], (dish) => known.find((k) => k.name.toLowerCase().startsWith(dish))?.price);
  it("finds every dish that has a price", () => expect(known.map((k) => k.price)).toEqual([184, 231, 409]));
  it.each([
    [
      "Would you like Aloo Paratha (Combo) for ₹184 with Kadai Paneer (Combo) from Chaat House 49?",
      "Would you like Aloo Paratha (Combo) for ₹231 with Kadai Paneer (Combo) from Chaat House 49?",
    ],
    ["aloo paratha from Chaat House 49, ₹1,184 ka hai", "aloo paratha from Chaat House 49, ₹231 ka hai"],
    ["Your Chili Paneer is ₹400.", "Your Chili Paneer is ₹409."],
  ])("puts right: %s", (said, fixed) => expect(check(said)).toBe(fixed));
  it.each([
    "Kadai Paneer (Combo) for ₹184 or Aloo Paratha for ₹231?",
    "Kadai Paneer with Aloo Paratha from Chaat House 49 for ₹415, or all three with Chilli Paneer for ₹824?",
    "2 × Aloo Paratha (Combo): ₹462",
    "Adding the Aloo Paratha brings it to ₹613, which is ₹113 over your ₹500 budget.",
    "Aloo Paratha (Large) for ₹300", // a size nobody has looked up
    "Rasmalai for ₹124",
  ])("leaves alone: %s", (said) => expect(check(said)).toBe(said));
});

describe("withoutGuesses", () => {
  it("drops a claim about what comes with a dish, which no menu says", () =>
    expect(
      withoutGuesses("I have added Kadai Paneer (Combo) for ₹184, which includes flatbread options. Shall I place the order?"),
    ).toBe("I have added Kadai Paneer (Combo) for ₹184. Shall I place the order?"));
  it.each([
    "I can't find a single dish that includes both roti and rice.",
    "Kadai Paneer (Combo) for ₹184, which comes with a second offer: Jeera Rice for ₹341.",
    "Adding the Aloo Paratha brings it to ₹613, which is ₹113 over your ₹500 budget.",
    "Safe spicy options include Kadai Paneer for ₹184 or Pav Bhaji for ₹114.",
  ])("leaves alone: %s", (said) => expect(withoutGuesses(said)).toBe(said));
});

describe("refused cuisines", () => {
  it.each([
    [["no no I don't want South Indian food I want something crazy spicy", "something with mutton"], ["South Indian"]],
    [["something mild for dinner, but no Chinese"], ["Chinese"]],
    [["chinese nahi chahiye"], ["Chinese"]],
    [["no Chinese", "ok, Chinese is fine"], []],
    [["get me some biryani"], []],
    [["don't you have Chinese?"], []],
    [["not too spicy chinese food please"], []], // the heat is what they turn down
    [["no onion no garlic north indian"], []],
    [["no nuts dessert under 150"], []],
    [["no prawns or seafood"], ["Seafood"]],
    [["no i want chinese"], []], // voice typing has no commas
    [["i don't want south indian give me chinese"], ["South Indian"]],
    [["not chinese but north indian"], ["Chinese"]],
    [["i don't want chinese or north indian"], ["North Indian", "Chinese"]],
    [["i don't want to get chinese again"], ["Chinese"]],
  ])("%j", (messages, expected) => expect(refusedCuisines(messages)).toEqual(expected));
});

describe("withoutRefusals", () => {
  it.each([
    ["no no I don't want South Indian food I want something crazy spicy", "I want something crazy spicy"],
    ["no I don't want to eat South Indian", ""],
    ["something mild for dinner, but no Chinese", "something mild for dinner, but"],
    ["chinese nahi chahiye, kuch teekha do", ", kuch teekha do"],
    ["don't you have Chinese?", "don't you have Chinese?"],
    ["no, Chinese is fine", "no, Chinese is fine"],
    ["no onions please", "no onions please"],
  ])("%s", (message, rest) => expect(withoutRefusals(message).trim()).toBe(rest));
});

describe("tool calls that go wrong", () => {
  const names = ["add_to_cart", "view_cart"];
  it("tells the model about a misspelled tool", () => {
    for (const name of ["add_top_cart", "add_default_api:add_to_cart"])
      expect(misspelled(names, name)).toMatchObject({
        code: "UNKNOWN_TOOL",
        message: expect.stringContaining("add_to_cart, view_cart"),
      });
    expect(misspelled(names, "view_cart")).toBeUndefined();
  });
  it("never claims nothing happened when a tool didn't answer", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { ok, data } = await callTool({ callTool: () => Promise.reject(new Error("socket closed")) } as any, "add_to_cart", {});
    expect(ok).toBe(false);
    expect(data.code).toBe("TOOL_FAILED");
    expect(data.message).toContain("Check with view_cart");
  });
});

describe("steps that need no model", () => {
  const cards = [
    { dish_id: "D1", name: "Kadai Paneer (Combo)", restaurant: "Chaat House 49" },
    { dish_id: "D2", name: "Masala Dosa", restaurant: "Chaat Hub 1" },
    { dish_id: "D3", name: "Mysore Masala Dosa", restaurant: "Chaat Hub 1" },
  ];
  it.each([
    ["ok Kadai Paneer is good can you tell me what can I order along with Kadai Paneer", "D1"],
    ["Add Masala Dosa from Chaat Hub 1", "D2"],
    ["ok add mysore masala dosa", "D3"],
    ["is the kadai paneer spicy?", undefined],
    ["no kadai paneer please", undefined],
    ["ok add 2 kadai paneer", undefined],
    ["yes", undefined],
    ["add kadai paneer and masala dosa", undefined],
    ["ok add the biryani", undefined],
  ])("%s", (message, id) => expect(acceptedDish(message, cards, [])?.dish_id).toBe(id));
  const paneer = { dish_id: "D9", name: "Kadai Paneer", quantity: 1 };
  const plan = (message: string, more: Partial<Parameters<typeof obviousCalls>[0]> = {}) =>
    obviousCalls({
      message,
      diet: "veg",
      onScreen: [],
      inCart: [],
      alreadyOffered: [],
      dishNames: ["Kadai Paneer", "Schezwan Fried Rice", "Jeera Rice"],
      allDishes: ["Kadai Paneer", "Schezwan Fried Rice", "Jeera Rice", "Mutton Biryani"],
      earlier: [],
      ...more,
    }).map((c) => c.args);
  it("doesn't empty the cart for a dish they want as well", () => {
    const onScreen = [{ dish_id: "D2", name: "Schezwan Fried Rice", restaurant: "Royal Co 19" }];
    const at = (kitchen: string, message: string) => plan(message, { onScreen, inCart: [paneer], kitchen });
    expect(at("Tadka Cafe 73", "add the schezwan fried rice too")).toEqual([{ meal: "for_cart", query: "Schezwan Fried Rice" }]);
    expect(at("Royal Co 19", "add the schezwan fried rice too")).toMatchObject([{ dish_id: "D2" }]);
    expect(at("Tadka Cafe 73", "add the schezwan fried rice")).toMatchObject([{ dish_id: "D2", replace_cart: true }]);
    const choosing = (message: string) =>
      plan(message, { earlier: onScreen, inCart: [paneer], kitchen: "Tadka Cafe 73", second: true });
    expect(choosing("schezwan fried rice")).toEqual([{ meal: "for_cart", query: "Schezwan Fried Rice" }]);
    expect(choosing("just the schezwan fried rice")).toEqual([]); // "just" changes the plan, so the model reads it
  });
  it("searches again when a cuisine is refused, for the same wish or the new one", () => {
    const lastSearch = { min_spice: 3, max_price: 300, limit: 6 };
    expect(plan("no I don't want to eat South Indian", { lastSearch })).toEqual([{ min_spice: 3, max_price: 300 }]);
    expect(plan("no South Indian, something mild", { lastSearch })).toEqual([{ max_spice: 1 }]);
    // They wanted a dosa, and no kitchen but a South Indian one makes it. What now is for the model to ask.
    expect(plan("no South Indian please", { lastSearch: { query: "dosa" } })).toEqual([]);
    expect(plan("no South Indian, do you have pasta bake?", { lastSearch })).toEqual([]);
  });
  it("keeps one portion when the dish is already in the cart", () =>
    expect(plan("ok add kadai paneer", { inCart: [paneer] })[0]).toMatchObject({ dish_id: "D9", quantity: 1, mode: "set" }));
  it("looks in the same kitchen for what goes with the cart", () => {
    expect(plan("what goes well with this?", { inCart: [paneer] })).toEqual([{ meal: "for_cart" }]);
    expect(plan("what goes well with this?")).toEqual([]);
    expect(
      plan("what goes well with kadai paneer?", { inCart: [{ dish_id: "D8", name: "Schezwan Fried Rice", quantity: 1 }] }),
    ).toEqual([]);
  });
  it("adds a dish from earlier in the chat, then pairs it", () =>
    expect(
      plan("ok Kadai Paneer is good, what can I order along with it", {
        earlier: [{ dish_id: "D9", name: "Kadai Paneer", restaurant: "Tadka Cafe 73" }],
      }),
    ).toMatchObject([{ dish_id: "D9" }, { meal: "for_cart" }]));
  it("looks up another dish in the kitchen of the cart", () => {
    expect(
      plan("ok I want Roti Naan and rice as well so order to rotis one ON and one jeera rice", { inCart: [paneer] }),
    ).toEqual([{ meal: "for_cart", query: "Jeera Rice" }]);
    expect(plan("add kadai paneer and jeera rice", { inCart: [paneer] })).toMatchObject([
      { dish_id: "D9", quantity: 1, mode: "set" },
      { meal: "for_cart", query: "Jeera Rice" },
    ]);
    expect(plan("ok I want jeera rice as well")).toEqual([]);
  });
  it("looks for company in the kitchen of the cart, not for more of the last search", () =>
    expect(plan("what else goes with it?", { inCart: [paneer], lastSearch: { query: "dessert" } })).toEqual([
      { meal: "for_cart" },
    ]));
  it("keeps the dish in the cart when it is named along with another", () => {
    const dishNames = ["Kadai Paneer", "Aloo Paratha"];
    expect(plan("ok I want to order aloo paratha with kadai paneer", { inCart: [paneer], dishNames })).toMatchObject([
      { dish_id: "D9", quantity: 1, mode: "set" }, // already there, so this changes nothing
      { meal: "for_cart", query: "Aloo Paratha" },
    ]);
    expect(plan("swap the kadai paneer for aloo paratha", { inCart: [paneer], dishNames })).toEqual([]);
    expect(plan("I want aloo paratha", { inCart: [paneer], dishNames })).toEqual([]);
  });
  it("searches for a main with rice or bread", () => {
    expect(plan("then remove it because I want something spicy along with roti and the rice", { inCart: [paneer] })).toEqual([
      { meal: "full", query: "roti rice", min_spice: 3 },
    ]);
    expect(plan("chicken biryani and raita rice", { diet: "nonveg" })).toEqual([]);
    expect(plan("dal chawal")).toEqual([{ meal: "full", query: "dal chawal" }]);
    expect(plan("Roti sabzi please")).toEqual([{ meal: "full", query: "roti sabzi" }]);
    expect(plan("dal chawal for two under 500, no soy")).toEqual([
      { meal: "full", query: "dal chawal", max_price: 250, exclude_allergens: ["soy"] },
    ]);
  });
  it("looks before it says what there is", () => {
    for (const m of ["What do you have?", "menu", "menu dikhao", "show me the menu please", "kya kya milega?"])
      expect(plan(m), m).toEqual([{}]);
    for (const m of ["what do you have in my cart?", "what goes with it?", "menu of Spice House 7"])
      expect(plan(m), m).toEqual([]);
    expect(plan("menu dikhao", { inCart: [paneer] })).toEqual([]); // they may mean the kitchen of the cart
  });
  it("repeats the last search without what was already offered", () => {
    const lastSearch = { min_spice: 3, query: "kadai paneer" };
    for (const m of [
      "no any more options tell me at least four more options different",
      "show me something else",
      "kuch aur dikhao",
    ])
      expect(plan(m, { lastSearch, alreadyOffered: ["Kadai Paneer"] })).toEqual([
        { min_spice: 3, exclude_dishes: ["Kadai Paneer"], limit: 6 },
      ]);
    expect(plan("one more please", { lastSearch })).toEqual([]);
  });
  it.each([
    ["kadai paneer please", 1],
    ["Kadai Paneer", 1],
    ["I want one kadai paneer", 1],
    ["mujhe kadai paneer chahiye", 1],
    ["two kadai paneers please", 2],
    ["do plate kadai paneer de do bhai", 2],
    ["order 3 kadai paneer", 3],
    ["kadai paneer for two", 2],
    ["kadai paneer for 4 people", 4],
    ["kadai paneer without onion", undefined],
    ["is the kadai paneer spicy", undefined],
    ["kadai paneer?", undefined],
    ["no kadai paneer", undefined],
    ["kadai paneer under 300", undefined],
    ["kadai paneer and jeera rice", undefined],
    ["not kadai paneer but kadai paneer", undefined],
    ["paneer please", undefined],
  ])("reads a plain order: %s", (message, quantity) =>
    expect(plainOrder(message, ["Kadai Paneer", "Jeera Rice"])?.quantity).toBe(quantity),
  );
  it("looks for the closest allowed dish when the diet rules a food out", () => {
    const menu = ["Mutton Biryani", "Egg Fried Rice", "Veg Dum Biryani"];
    expect(offDiet("can you suggest me something mutton spicy", "veg", menu)).toBe("mutton");
    expect(offDiet("Chicken biryani for two", "jain", menu)).toBe("chicken biryani");
    expect(offDiet("egg fried rice please", "veg", menu)).toBe("egg fried rice");
    expect(offDiet("egg fried rice please", "eggetarian", menu)).toBeUndefined();
    expect(offDiet("mutton biryani", "nonveg", menu)).toBeUndefined();
    expect(offDiet("I don't eat chicken", "veg", menu)).toBeUndefined();
    expect(offDiet("something without egg", "veg", menu)).toBeUndefined();
    expect(offDiet("an eggless cake", "veg", menu)).toBeUndefined();
    expect(plan("can you suggest me something mutton spicy")).toEqual([{ query: "mutton", min_spice: 3 }]);
  });
  it("reads which dishes a message adds, if it orders them and doesn't only ask", () => {
    const found = [
      { id: "D1", name: "Jeera Rice (Large)" },
      { id: "D2", name: "Jeera Rice (Regular)" },
      { id: "D3", name: "Aloo Paratha (Regular)" },
    ];
    const ordered = (message: string) => orderedByName(message, found, ["Kadai Paneer (Regular)"]);
    expect(ordered("ok I want to order aloo paratha with kadai paneer")).toEqual([{ dish_id: "D3", quantity: 1 }]);
    expect(ordered("order to rotis one ON and one jeera rice")).toEqual([{ dish_id: "D1", quantity: 1 }]); // the best match first
    expect(ordered("aur do plate jeera rice bhi")).toEqual([{ dish_id: "D1", quantity: 2 }]);
    expect(ordered("add masala dosa too")).toEqual([]);
    for (const question of [
      "jeera rice bhi milega?",
      "kya jeera rice bhi hai",
      "does it also come with jeera rice",
      "no jeera rice",
    ])
      expect(ordered(question), question).toEqual([]);
  });
  it("knows when a message is only an order", () => {
    const names = ["Kadai Paneer (Regular)", "Aloo Paratha (Regular)"];
    expect(onlyOrders("ok I want to order aloo paratha with kadai paneer", names)).toBe(true);
    expect(onlyOrders("aur ek aloo paratha bhi de do", names)).toBe(true);
    expect(onlyOrders("add aloo paratha and two rotis", names)).toBe(false);
    expect(onlyOrders("add aloo paratha, less oily", names)).toBe(false);
  });
  it("knows when a reply asks to place the order", () => {
    for (const t of [
      "Would you like to place this order?",
      "Shall I place the order?",
      "Shall I order it for you?",
      "Kya main order place kar doon?",
      "Kya main yeh order kar doon?",
      "Kya order place karein?",
      "Kya is order ko place kar dein?",
      "क्या मैं इसे आर्डर करूँ?",
      "Please confirm with a clear yes if I should place the order for the Masala Dosa.",
      "Please say yes to place the order for ₹544.",
    ])
      expect(asksToOrder(t), t).toBe(true);
    for (const t of [
      "I've placed your order.",
      "Which one would you like?",
      "Would you like to keep your current order?",
      "What would you like to order?",
      "Kya aap kuch aur order karna chahenge?",
      "Say yes if you'd like me to add the rice to your order.",
      "Yes, I placed the order.",
    ])
      expect(asksToOrder(t), t).toBe(false);
  });
  it("catches a reply that claims an add that never happened", () => {
    const rice = { dish_id: "D5", restaurant_id: "R1" };
    expect(unkeptClaim("I've added Jeera Rice for ₹409.", false, [rice], "R1")).toEqual({ dish_id: "D5" });
    expect(unkeptClaim("Jeera Rice add kar diya hai", false, [rice], "R1")).toEqual({ dish_id: "D5" });
    expect(unkeptClaim("I've kept your Kadai Paneer and added Jeera Rice.", false, [rice], "R1")).toEqual({ dish_id: "D5" });
    expect(unkeptClaim("I've added Jeera Rice", true, [rice], "R1")).toBeUndefined();
    expect(unkeptClaim("Should I add Jeera Rice?", false, [rice], "R1")).toBeUndefined();
    expect(unkeptClaim("I've added Jeera Rice", false, [rice], "R2")).toBe("unclear");
    expect(unkeptClaim("I've added Jeera Rice", false, [], "R1")).toBe("unclear"); // never silently wrong
    expect(unkeptClaim("They have Jeera Rice for ₹409, and I'll add it for you.", false, [rice], undefined)).toEqual({
      dish_id: "D5",
    });
    for (const open of [
      "Tell me and I'll add it.",
      "Jeera Rice is ₹409. Shall I? Then I'll add it.",
      "If you like it, I'll add it.",
    ])
      expect(unkeptClaim(open, false, [rice], undefined), open).toBeUndefined();
  });
  it("remembers a price limit for a few messages", () => {
    expect(statedLimit(["a dessert under ₹150", "the first one"])).toBe(150);
    expect(statedLimit(["bhai 300 ke andar kuch"])).toBe(300);
    expect(statedLimit(["something under 30 minutes"])).toBeUndefined();
    expect(statedLimit(["dessert under 150", "any price is fine"])).toBeUndefined();
  });
  it("only calls a food unsold after checking the menus", () => {
    const dishes = ["Aloo Paratha", "Mutton Biryani", "Medu Vada"];
    expect(notSoldWords("two rotis, one naan, a paratha and mutton", dishes)).toEqual(["roti", "naan"]);
    expect(notSoldWords("I'd like some ice cream", dishes)).toEqual(["ice cream"]);
  });
});

describe("a yes is only for the order that is waiting", () => {
  const dishes = ["Kadai Paneer", "Schezwan Fried Rice", "Masala Dosa", "Mysore Masala Dosa"];
  const pending = { confirmation_id: "cnf_real", total: 228, stage: "first" as const };
  const asked = { text: "Shall I place the order?" };
  it("refuses when the user names a different dish", () => {
    for (const m of ["ok Kadai Paneer is good", "yes the kadai paneer", "haan masala dosa"])
      expect(gatePlaceOrder(pending, m, asked, ["Schezwan Fried Rice (Large)"], dishes)).toMatchObject({
        allow: false,
        code: "NO_CLEAR_YES",
      });
  });
  it("accepts when the user names the waiting dish, or none", () => {
    for (const m of ["ok Schezwan Fried Rice is good", "yes", "haan kar do", "ok fine, just order what I have"])
      expect(gatePlaceOrder(pending, m, asked, ["Schezwan Fried Rice (Large)"], dishes).allow).toBe(true);
  });
  it("tells Masala Dosa from Mysore Masala Dosa", () => {
    expect(namesOtherDish("yes mysore masala dosa", ["Mysore Masala Dosa"], dishes)).toBe(false);
    expect(namesOtherDish("yes mysore masala dosa", ["Masala Dosa"], dishes)).toBe(true);
    expect(namesOtherDish("yes masala dosa", ["Mysore Masala Dosa"], dishes)).toBe(true);
  });
});

describe("food rules stated in a message", () => {
  const none = { allergens: [], unverified: [] };
  it.each([
    ["I'm allergic to peanuts, order something spicy", { allergens: ["peanut"], unverified: [] }],
    ["i have a nut allergy", { allergens: ["peanut", "tree_nut"], unverified: [] }],
    ["mujhe doodh se allergy hai", { allergens: ["dairy"], unverified: [] }],
    ["मुझे मूंगफली से एलर्जी है", { allergens: ["peanut"], unverified: [] }],
    ["I am lactose intolerant", { allergens: ["dairy"], unverified: [] }],
    ["I'm allergic to peanuts but my friend isn't", { allergens: ["peanut"], unverified: [] }],
    ["I'm allergic to mustard, get me a dosa", { allergens: [], unverified: ["mustard"] }],
    ["I am allergic to fish and want a curry", { allergens: [], unverified: ["fish"] }],
    ["order something, no peanuts, I am vegetarian", { ...none, diet: "veg" }],
    ["main pure veg hoon", { ...none, diet: "veg" }],
    ["I'm Jain", { ...none, diet: "jain" }],
    ["I am vegan, something for lunch", { diet: "veg", allergens: ["dairy", "egg"], unverified: [] }],
  ])("%s", (message, rules) => expect(statedRules(message)).toEqual(rules));
  it.each([
    "no peanuts please",
    "my friend is allergic to nuts",
    "I'm not allergic to peanuts",
    "is there a peanut allergy warning?",
    "I want veg biryani",
    "I'm veg today",
    "jain food for my mother",
  ])("changes nothing for: %s", (message) => expect(statedRules(message)).toEqual(none));
});

describe("sentences that code writes", () => {
  const bill = {
    items: [{ quantity: 2, name: "Masala Dosa" }],
    restaurant: { name: "Dosa Express 1" },
    total: 686,
    eta_minutes: 22,
    over_budget_by: 186,
  } as any;
  it.each(["English", "Hinglish (Hindi in Latin letters)", "Hindi in Devanagari script"] as const)(
    "ask for a yes, say what is over budget and what isn't checked: %s",
    (language) => {
      const text = askToOrder(bill, language, { unchecked: ["mustard"], replaced: "Chaat Hub 1" });
      expect(asksToOrder(text)).toBe(true);
      for (const part of ["2 × Masala Dosa", "Dosa Express 1", "₹686", "₹186", "22", "mustard", "Chaat Hub 1"])
        expect(text).toContain(part);
    },
  );
  it.each(["English", "Hinglish (Hindi in Latin letters)", "Hindi in Devanagari script"] as const)(
    "offer a second order and ask for the first: %s",
    (language) => {
      const sweets = [
        { dish_name: "Rasmalai (Large)", price: 124 },
        { dish_name: "Gulab Jamun", price: 187 },
      ] as Card[];
      const text = offerSecond(sweets, bill, language);
      expect(asksToOrder(text)).toBe(true);
      for (const part of ["Rasmalai (Large)", "₹124", "Gulab Jamun", "₹187", "2 × Masala Dosa, ₹686", "₹186"])
        expect(text).toContain(part);
      for (const part of ["Rasmalai (Large)", "₹124", "Gulab Jamun", "₹187", "?"])
        expect(nowTheSecond(language, sweets)).toContain(part);
    },
  );
  it("reads a new quantity only when it can mean one dish", () => {
    const one = [{ dish_id: "D1", name: "Masala Dosa" }];
    for (const [said, n] of [
      ["make it two", 2],
      ["Make it 3 please", 3],
      ["no, actually make it 2", 2],
      ["do kar do", 2],
      ["change it to four", 4],
      ["do plate", 2],
      ["two plates please", 2],
      ["make it 3 plates", 3],
      ["Make it to", 2], // from here on, as voice typing hears it
      ["make it too.", 2],
      ["make it for", 4],
      ["change it to for please", 4],
      ["make it tree", 3],
    ] as const)
      expect(newQuantity(said, one)).toBe(n);
    for (const said of [
      "kar do",
      "make it two and add rice",
      "make it spicy",
      "two",
      "make it to go",
      "make it for my mother",
      "tu kar do",
    ])
      expect(newQuantity(said, one)).toBeUndefined();
    expect(newQuantity("make it two", [...one, ...one])).toBeUndefined();
  });
});

describe("spoken text", () => {
  it("reads prices and sizes the way a person would", () => {
    expect(spokenText("How about **Masala Dosa (Regular)** for ₹1,272, 23 min?")).toBe(
      "How about Masala Dosa for 1,272 rupees, 23 minutes?",
    );
    expect(spokenText("2 × Dabeli (Large) ₹184 mein")).toBe("2 Dabeli large 184 rupees mein");
    expect(spokenText("मसाला डोसा ₹272 का है")).toBe("मसाला डोसा 272 रुपये का है");
  });
});

describe("replies on screen", () => {
  it("draws bold and lists instead of raw asterisks", () => {
    expect(boldParts("Try these:\n\n*   **Kadai Paneer (Regular)** for ₹272\n- Dabeli\n\nWhich one?")).toEqual([
      "Try these:\n\n• ",
      "Kadai Paneer (Regular)",
      " for ₹272\n• Dabeli\n\nWhich one?",
    ]);
    expect(boldParts("How about **Kadai Pan").join("")).toBe("How about Kadai Pan"); // still arriving
    expect(boldParts("Shall I place the order?")).toEqual(["Shall I place the order?"]);
  });
});
