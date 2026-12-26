import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { tightenRules } from "../auth";
import type { CartView } from "../domain/cart";
import { roleOf } from "../domain/meal";
import { baseName } from "../domain/pivot";
import type { User } from "../domain/types";
import { callTool, misspelled } from "./call";
import { CardDeck, kindsIn, type Card } from "./cards";
import { type Conversation, loadConversation, offeredBefore, saveConversation } from "./conversation";
import { asAnswer, gatePlaceOrder, isYes, namesOtherDish, yesIsForTheBill } from "./gate";
import { languageOf } from "./language";
import { models } from "./models";
import { getMoment } from "./moment";
import {
  asksToOrder,
  chosenCard,
  claimsAdded,
  isNewQuantity,
  keepsCart,
  mealByName,
  namedDishes,
  newQuantity,
  notInCart,
  notSoldWords,
  plainOrder,
  REFUSE,
  obviousCalls,
  onlyOrders,
  orderedByName,
  statedLimit,
  unkeptClaim,
  withoutGuesses,
} from "./obvious";
import {
  askForAWish,
  askToOrder,
  greet,
  kitchenChanged,
  leftUnsaid,
  nowTheSecond,
  offerSecond,
  orderPlaced,
  shallIOrder,
  youAreWelcome,
} from "./phrases";
import { pricesIn, truePrices } from "./prices";
import { CUISINES, refusedCuisines, withoutRefusals } from "./refused";
import { clearSearch, isGreeting, isThanks, isVague, parseRequest, platesOfOneDish, refinement, understood } from "./request";
import { statedRules } from "./stated";
import { forModel, summarise } from "./summary";
import type { Context, GenieReply, Message, Pending, Reply, SecondOrder, ToolCall, ToolSpec, TurnEvent } from "./types";

const MAX_STEPS = 8;
const OLD_BILL = ["CONFIRMATION_EXPIRED", "CART_CHANGED"]; // refusals that only need a new bill and a new yes

interface Input {
  user: User;
  token: string;
  message: string;
  /** Set when the user pressed a button instead of typing, with the dish if it was a dish card. */
  tap?: { dish_id?: string };
  emit: (event: TurnEvent) => void;
  signal?: AbortSignal;
}

/** One user message in, a stream of events out. Genie reaches Twiggy only through /mcp, like any outside assistant. */
export async function runTurn(input: Input) {
  const turn = await Turn.start(input);
  try {
    const finished = await turn.doTheObvious();
    if (!finished) {
      await turn.letTheModelWork();
      await turn.makeTheReplyTrue();
      turn.showCards();
    }
    await turn.save();
  } finally {
    await turn.close();
  }
}

class Turn {
  private readonly started = performance.now();
  private readonly usage = { input: 0, output: 0 };
  private readonly shown: GenieReply = { kind: "genie", text: "", tools: [] };
  private readonly history: Message[];
  private readonly deck: CardDeck;
  private readonly waiting: string[]; // the dishes a "yes" would order
  private answered: Pending | null; // the bill this message may be replying to
  private pending: Pending | null; // the bill that will be waiting when the turn ends
  private cart: CartView;
  private needsBill = false;
  private queue = models();
  private used = "code"; // what finished the turn, until a model answers
  private text = ""; // the model's latest words
  private plates?: number; // set if the request is clear and for one dish
  private swapped = false; // they asked for a better dish, so nobody misses the old one
  private onlySubstitutes = false; // what they asked for isn't there, so the choice of something else is theirs

  private constructor(
    private readonly input: Input,
    private readonly mcp: Client,
    private readonly tools: ToolSpec[],
    private readonly conversation: Conversation,
    private readonly context: Context,
    private readonly dishes: { here: string[]; all: string[] },
    private readonly known: { limit?: number; avoid: string[] },
  ) {
    this.history = [...conversation.history, { role: "user", text: input.message, ...(input.tap && { button: true }) }];
    this.answered = this.pending = conversation.pending;
    this.cart = context.cart;
    this.waiting = this.inCart;
    this.deck = new CardDeck(
      conversation.history.filter((m) => m.role === "tool"),
      lastCards(conversation),
    );
  }

  /** Collects everything Genie knows before it says a word. */
  static async start(input: Input): Promise<Turn> {
    const { message, token, emit } = input;
    const conversation = await loadConversation(input.user.id);
    const { user, added } = await tightenRules(input.user, statedRules(message));

    const mcp = new Client({ name: "genie", version: "1.0.0" });
    const url = new URL(`${process.env.INTERNAL_URL ?? `http://127.0.0.1:${process.env.PORT ?? 3000}`}/mcp`);
    await mcp.connect(
      new StreamableHTTPClientTransport(url, {
        requestInit: { headers: { Authorization: `Bearer ${token}`, "X-Twiggy-Client": "genie" } },
      }),
    );
    const read = async (uri: string) =>
      JSON.parse((await mcp.readResource({ uri })).contents.map((c) => ("text" in c ? c.text : "")).join(""));
    const [{ tools }, profile, { usual, disliked }, cart, dishes, moment] = await Promise.all([
      mcp.listTools(),
      read("twiggy://me/profile"),
      read("twiggy://me/usual"),
      read("twiggy://me/cart"),
      read("twiggy://dishes"),
      getMoment(user.city),
    ]);

    // What the user said earlier in the chat, worked out by code so that it doesn't depend on the model's memory.
    // Buttons don't count: their words are ours, and always English.
    const said = [
      ...conversation.history.flatMap((m) => (m.role === "user" && !m.button ? [m.text] : [])),
      ...(input.tap ? [] : [message]),
    ];
    const avoid = pastSearches(conversation).flatMap((args) =>
      Array.isArray(args.exclude_allergens) ? args.exclude_allergens : [],
    );
    const all: string[] = [...dishes.in_your_city, ...dishes.only_in_other_cities];
    const context: Context = {
      profile,
      usual,
      disliked,
      cart,
      moment,
      pending: conversation.pending,
      language: languageOf(said),
      on_screen: lastCards(conversation).map((c) => ({
        dish_id: c.dish_id,
        name: c.dish_name,
        restaurant: c.restaurant_name,
        price: c.price,
        spice_level: c.spice_level,
      })),
      refused_cuisines: refusedCuisines(said),
      already_offered: offeredBefore(conversation.timeline),
      not_sold: notSoldWords(message, all),
      just_saved: added,
    };
    const turn = new Turn(
      { ...input, user },
      mcp,
      tools as ToolSpec[],
      conversation,
      context,
      { here: dishes.in_your_city, all },
      { limit: statedLimit(said), avoid: [...new Set(avoid)] },
    );
    if (added.length) turn.send({ type: "saved_rules", rules: added });
    return turn;
  }

  /**
   * Steps with only one sensible reading don't wait for the model. Each case returns true if that was all this turn needed,
   * false if the model has to go on from there, and undefined if the message isn't that case.
   */
  async doTheObvious(): Promise<boolean> {
    return (
      (await this.chosenOrNewQuantity()) ??
      (await this.yesToTheBill()) ??
      (await this.betterOne()) ??
      this.noWishYet() ??
      (await this.oneDishByName()) ??
      (await this.somethingSweetToo()) ??
      (await this.searchAhead())
    );
  }

  /** A tap on a dish card, "the second one", or "make it two". */
  private async chosenOrNewQuantity(): Promise<boolean | undefined> {
    const { cart, on_screen } = this.context;
    const { message, tap } = this.input;
    const chosen = tap?.dish_id ? { dish_id: tap.dish_id } : chosenCard(message, on_screen);
    const quantity = newQuantity(message, cart.items);
    if (!chosen && !quantity) return undefined;
    // Cards that answer "biryani for two" are each about two plates.
    const asked = this.conversation.timeline.findLast((t) => t.kind === "user")?.text ?? "";
    const plates = (on_screen.some((c) => c.dish_id === chosen?.dish_id) && platesOfOneDish(asked)) || 1;
    await this.decide(
      "add_to_cart",
      chosen
        ? { quantity: plates, ...chosen, mode: "set", replace_cart: true } // they moved on from a cart in another kitchen
        : { dish_id: cart.items[0].dish_id, quantity, mode: "set" },
    );
    await this.printBill();
    if (!chosen) this.shown.second = this.lastReply?.second; // two of the first, and the second is still to come
    return this.sayWhatHappened();
  }

  /** "Haan kar do", when a bill from an earlier turn is waiting. */
  private async yesToTheBill(): Promise<boolean | undefined> {
    const message = asAnswer(this.input.message, this.lastReply);
    if (!this.answered || !isYes(message) || namesOtherDish(message, this.waiting, this.dishes.all)) return undefined;
    if (yesIsForTheBill(message, this.lastReply)) await this.decide("place_order");
    await this.printBill(); // only if the old bill can't be ordered any more
    const second = this.lastReply?.second;
    if (second && this.shown.order) return this.startSecondOrder(second);
    this.shown.second = second; // the first order needs one more yes
    return this.sayWhatHappened(); // any other yes, such as "yes, add the rice", is for the model to read
  }

  /** Dessert kitchens make nothing else, so next to a curry something sweet is always a second order. */
  private async somethingSweetToo(): Promise<boolean | undefined> {
    if (!this.inCart.length || this.inCart.some((name) => roleOf(name) === "sweet")) return undefined;
    const wish = understood(this.input.message, [...this.dishes.all, ...CUISINES]);
    return wish?.query === "dessert" ? this.offerSecondOrder(wish) : undefined;
  }

  /**
   * They also want something the kitchen of the cart doesn't make, and one order is one kitchen. So say what there is, and ask for a
   * yes to the first order. False if nothing suits them, which the model explains.
   */
  private async offerSecondOrder(wish: Record<string, unknown>, quantity = 1): Promise<boolean> {
    const found = await this.decide("search_restaurants", wish);
    const kinds = kindsIn(found?.restaurants ?? []);
    const exact = kinds.filter((c) => baseName(c.dish_name) === wish.query); // "masala dosa" also finds the Mysore one
    const dishes = exact.length ? exact : kinds.slice(0, 2);
    if (!dishes.length) return false;
    this.needsBill = true;
    await this.printBill();
    if (!this.shown.preview) return false;
    this.shown.second = { dishes, quantity };
    return this.reply(offerSecond(dishes, this.shown.preview, this.context.language));
  }

  /** The first order is placed, so go on with the second. A single dish goes on a bill straight away, and still needs its own yes. */
  private async startSecondOrder({ dishes, quantity }: SecondOrder): Promise<boolean> {
    const { language, profile } = this.context;
    const done = orderPlaced(this.shown.order!, language);
    if (dishes.length > 1) {
      this.send({ type: "options", kind: "matches", items: dishes });
      return this.reply(`${done} ${nowTheSecond(language, dishes)}`);
    }
    await this.decide("add_to_cart", { dish_id: dishes[0].dish_id, quantity, mode: "set" });
    await this.printBill();
    const bill = this.shown.preview;
    if (!bill) return this.reply(done); // that kitchen has just closed, for example
    return this.reply(
      `${done} ${nowTheSecond(language)} ${askToOrder(bill, language, { unchecked: profile.unverified_allergens })}`,
    );
  }

  /** "Cheaper" or "less spicy please": the last wish again, but better in that one way than the dish on the bill. */
  private async betterOne(): Promise<boolean | undefined> {
    const { items, eta_minutes } = this.context.cart;
    const last = pastSearches(this.conversation).findLast((args) => !args.meal);
    if (items.length !== 1 || !last || this.context.on_screen.length || this.lastReply?.second) return undefined;
    const better = refinement(this.input.message, { ...items[0], eta_minutes: eta_minutes! });
    if (!better) return undefined;
    const { exclude_dishes, limit, ...wish } = last;
    const found = await this.decide("search_restaurants", { ...wish, ...better });
    const best = found?.restaurants[0]?.matching_dishes[0];
    if (!best) return false; // the model explains what comes closest
    this.swapped = true;
    const [old] = items;
    await this.decide("add_to_cart", { dish_id: best.id, quantity: old.quantity, mode: "set", replaces_dish_id: old.dish_id });
    await this.printBill();
    return this.sayWhatHappened();
  }

  /** A greeting, a thank you, or "I'm hungry". Someone who then says "anything" wants Genie to choose, not to ask again. */
  private noWishYet(): boolean | undefined {
    const { message } = this.input;
    const { cart, language, on_screen } = this.context;
    if (cart.items.length || on_screen.length) return undefined;
    if (isThanks(message)) return this.reply(youAreWelcome(language));
    if (isGreeting(message)) return this.reply(greet(language));
    if (this.conversation.timeline.length) return undefined;
    const noCart = isNewQuantity(message); // "make it two", but of what?
    return noCart || isVague(message) ? this.reply(askForAWish(language, { noCart })) : undefined;
  }

  /** "Kadai paneer please", with nothing in the cart yet. */
  private async oneDishByName(): Promise<boolean | undefined> {
    const wanted = this.context.cart.items.length ? undefined : plainOrder(this.input.message, this.dishes.here);
    if (!wanted) return undefined;
    const { limit } = this.known; // it covers the whole order
    const max_price = limit && Math.floor(limit / wanted.quantity);
    const found = await this.decide("search_restaurants", { query: wanted.name, max_price });
    const best = found?.restaurants[0]?.matching_dishes[0];
    if (!best) return false; // the search came back with alternatives, and the model explains them
    await this.decide("add_to_cart", { dish_id: best.id, quantity: wanted.quantity, mode: "set" });
    await this.printBill();
    return this.sayWhatHappened();
  }

  /** Any other message: run the search it clearly needs, so the model starts with the results. */
  private async searchAhead(): Promise<boolean> {
    const { message } = this.input;
    const { context, conversation } = this;
    const calls = obviousCalls({
      message,
      diet: context.profile.diet,
      onScreen: context.on_screen,
      inCart: context.cart.items,
      alreadyOffered: context.already_offered,
      dishNames: this.dishes.here,
      allDishes: this.dishes.all,
      earlier: dishesFound(conversation),
      kitchen: context.cart.restaurant?.name,
      second: !!this.lastReply?.second,
      lastSearch: pastSearches(conversation).findLast((args) => !args.meal),
    });
    if (calls.length) this.history.push({ role: "assistant", text: "", calls });
    let found: any;
    for (const call of calls) found = await this.run(call);
    if (withoutRefusals(message) !== message && calls.length === 1 && found?.total_matches)
      this.plates = platesOfOneDish(message);
    // "And one jeera rice": if the kitchen of the cart has it, that is an order and needs no second question.
    const kitchen = calls.at(-1)?.args.meal === "for_cart" ? found?.restaurants[0] : undefined;
    const inKitchen: { id: string; name: string }[] = kitchen?.matching_dishes ?? [];
    const extras = orderedByName(message, inKitchen, this.inCart);
    for (const extra of extras) await this.decide("add_to_cart", { ...extra, mode: "set" });
    const [missing, ...others] = namedDishes(message, this.dishes.here, [...this.inCart, ...inKitchen.map((d) => d.name)]);
    if (kitchen && calls[0].args.query && missing && !others.length) {
      const [wanted] = orderedByName(message, [{ id: "", name: missing }], []);
      return this.offerSecondOrder({ query: missing }, Math.max(wanted?.quantity ?? 1, parseRequest(message).quantity));
    }
    await this.printBill();
    if (extras.length && onlyOrders(message, this.inCart)) return this.sayWhatHappened();
    const newChat = !context.cart.items.length && !context.on_screen.length;
    const clear = newChat && clearSearch(message, [...this.dishes.all, ...CUISINES]);
    if (!clear) return false;
    // "Dal chawal" names a curry and rice. If one kitchen has both, that is an order too.
    const [first] = calls;
    if (first?.args.meal === "full") {
      const { quantity } = parseRequest(message);
      for (const dish_id of mealByName(String(first.args.query), found?.restaurants[0]?.matching_dishes))
        await this.decide("add_to_cart", { dish_id, quantity, mode: "set" });
      await this.printBill();
      return this.sayWhatHappened();
    }
    // "Something spicy under 300": every word is clear, so the model needn't spend a second asking for a search.
    if (!first && (await this.decide("search_restaurants", clear))?.total_matches) this.plates = platesOfOneDish(message);
    return false;
  }

  /** A new bill or a placed order needs no model to describe it. Anything else, such as a refusal, does. */
  private sayWhatHappened(): boolean {
    const {
      shown: { order, preview },
      context: { language, profile },
      kitchenLeft: replaced,
    } = this;
    const renewed = this.shown.tools.some((t) => OLD_BILL.includes(t.code ?? ""));
    const text = order
      ? orderPlaced(order, language)
      : preview
        ? askToOrder(preview, language, { unchecked: profile.unverified_allergens, replaced, renewed })
        : "";
    return this.reply(text);
  }

  /** A reply written by code. False if there is nothing to say, so the model has to. */
  private reply(text: string): boolean {
    if (!text) return false;
    this.say(text);
    this.history.push({ role: "assistant", text, calls: [] });
    return true;
  }

  /** The agent loop: the model asks for tools, code runs them, until the model has only words left. */
  async letTheModelWork() {
    for (let step = 0; step < MAX_STEPS; step++) {
      const reply = await this.askModel();
      this.text = reply.text;
      this.history.push({ role: "assistant", text: reply.text, calls: reply.calls, raw: reply.raw });
      if (!reply.calls.length) break;
      for (const call of reply.calls) await this.run(call); // one at a time, because each step can change the cart
      await this.printBill();
      // Search, add, bill: a clear request for one dish is done, so code asks for the yes. That saves a call.
      if (this.shown.preview && this.shown.tools.length === 3 && this.cart.item_count === this.plates) {
        this.sayWhatHappened();
        return;
      }
    }
    if (!this.text) this.say("I couldn't finish that. Could you say it another way?");
  }

  /** A wrong price behind a dish is put right on the screen and in the model's memory. */
  private correctFacts() {
    const known = pricesIn([this.context, this.cart, this.history]);
    const fix = (text: string) =>
      withoutGuesses(truePrices(text, known, this.deck.kitchens, (dish, words) => this.deck.priceOf(dish, words, text)));
    const text = fix(this.shown.text);
    if (text === this.shown.text) return;
    console.warn(`${this.used} gave a wrong price or a guess, corrected`);
    this.send({ type: "corrected", text });
    this.text = fix(this.text);
    const last = this.history.at(-1);
    if (last?.role === "assistant") Object.assign(last, { text: fix(last.text), raw: undefined });
  }

  /** If the reply names a price, says a dish was added, or asks for a yes, code makes sure that is really so. */
  async makeTheReplyTrue() {
    this.correctFacts();
    const { text, shown } = this;
    if (shown.order) return;
    const added = shown.tools.some((t) => t.name === "add_to_cart" && t.ok);
    if (!added && claimsAdded(text) && this.inCart.length && !this.deck.named(text, this.inCart).length) {
      const query = namedDishes(text, this.dishes.here, this.inCart).join(" "); // it may never have searched for the dish
      if (query) await this.run(byCode("search_restaurants", { meal: "for_cart", query }), { remember: false });
    }
    const claim = unkeptClaim(text, added, this.deck.named(text, this.inCart), this.cart.restaurant?.id);
    if (claim === "unclear") this.send({ type: "text", delta: "\n\n(Your cart hasn't changed yet. Tap a dish to add it.)" });
    else if (claim) {
      await this.decide("add_to_cart", { dish_id: claim.dish_id, quantity: 1, mode: "set" });
      this.history.push({ role: "assistant", text, calls: [] });
    }
    // "Shall I place the order?" only works if there is a bill on screen to say yes to.
    if (asksToOrder(text) && !shown.preview) this.needsBill = true;
    await this.printBill({ remember: false });
    // Every bill comes with a question, so that a plain "yes" can answer it. And the reply says how much it is, and how many.
    if (shown.preview && !shown.text.includes("?")) this.say(shallIOrder(this.context.language));
    const unsaid = shown.preview && asksToOrder(shown.text) && leftUnsaid(shown.text, shown.preview, this.context.language);
    if (unsaid) this.say(unsaid);
    const left = this.kitchenLeft;
    if (left && !shown.text.includes(left) && !REFUSE.test(this.input.message))
      this.say(kitchenChanged(left, this.context.language));
  }

  /** Dish cards under the reply. Next to a bill they only help if this turn looked for more food without adding it. */
  showCards() {
    const { shown } = this;
    const searched = (meal?: string) =>
      shown.tools.some((t) => t.name === "search_restaurants" && t.ok && (!meal || (t.args as { meal?: string }).meal === meal));
    const added = shown.tools.some((t) => t.name === "add_to_cart" && t.ok);
    if (shown.order || (shown.preview && !searched("for_cart") && (added || !searched()))) return;
    // "I removed the Masala Dosa" shouldn't come with a card that offers it again.
    const theirs = [...this.context.cart.items.map((i) => i.name), ...this.inCart];
    const options = this.deck.pick(shown.text, theirs);
    if (options?.items.length) this.send({ type: "options", ...options });
  }

  async save() {
    const { input, conversation, shown } = this;
    await saveConversation(input.user.id, {
      history: this.history,
      timeline: [...conversation.timeline, { kind: "user", text: input.message }, shown],
      pending: this.pending,
    });
    input.emit({
      type: "done",
      model: this.used,
      usage: this.usage,
      tool_calls: shown.tools.length,
      ms: Math.round(performance.now() - this.started),
    });
  }

  close = () => this.mcp.close().catch(() => {});

  private get inCart() {
    return this.cart.items.map((i) => i.name);
  }

  /** The kitchen whose dishes this turn took out of the cart, to make room for another kitchen's. */
  private get kitchenLeft(): string | undefined {
    const [before, now] = [this.context.cart.restaurant, this.cart.restaurant];
    return !this.swapped && before && now && before.id !== now.id ? before.name : undefined;
  }

  private get lastReply() {
    return this.conversation.timeline.findLast((t): t is GenieReply => t.kind === "genie");
  }

  /** Asks the first model that answers. A busy or broken one hands over to the next for the rest of the turn. */
  private async askModel(): Promise<Reply> {
    const { context, history, tools } = this;
    for (;;) {
      let streamed = false;
      try {
        const reply = await this.queue[0].generate({
          context,
          history,
          tools,
          signal: this.input.signal,
          onText: (delta) => {
            if (streamed) this.send({ type: "text", delta });
            else this.say(delta);
            streamed = true;
          },
        });
        this.used = reply.model;
        this.usage.input += reply.usage.input;
        this.usage.output += reply.usage.output;
        return reply;
      } catch (error) {
        if (this.input.signal?.aborted || this.queue.length === 1) throw error;
        console.error(
          `Model ${this.queue[0].name} failed, trying ${this.queue[1].name}:`,
          error instanceof Error ? error.message.slice(0, 300) : error,
        );
        if (streamed) this.send({ type: "text", delta: "\n\n" });
        this.queue = this.queue.slice(1);
      }
    }
  }

  /** A step that code chose. It goes into the history like any other, so the model knows it happened. */
  private async decide(name: string, args: Record<string, unknown> = {}) {
    const call = byCode(name, args);
    this.history.push({ role: "assistant", text: "", calls: [call] });
    return this.run(call);
  }

  /** Every change to the cart is followed by a new bill. That is always the next step, so it doesn't cost a model call. */
  private async printBill({ remember = true } = {}) {
    if (!this.needsBill || !this.cart.items.length) return;
    this.needsBill = false;
    if (remember) await this.decide("preview_order");
    else await this.run(byCode("preview_order"), { remember });
  }

  /** Runs one tool through MCP, shows it on screen, and gives the result to the model. Returns the result if it worked. */
  private async run(call: ToolCall, { remember = true } = {}): Promise<any> {
    const slip = this.slip(call);
    if (slip) return void this.history.push({ role: "tool", id: call.id, name: call.name, ok: false, data: slip });

    const began = performance.now();
    const args = this.fillIn(call);
    this.send({ type: "tool", id: call.id, name: call.name, args });
    const gate =
      call.name === "place_order"
        ? gatePlaceOrder(
            this.answered,
            asAnswer(this.input.message, this.lastReply),
            this.lastReply,
            this.waiting,
            this.dishes.all,
          )
        : undefined;
    const { ok, data } =
      gate && !gate.allow
        ? { ok: false, data: { code: gate.code, message: gate.message } }
        : await callTool(this.mcp, call.name, gate?.allow ? gate.args : args);
    if (ok) this.apply(call.name, data);
    else if (data.code === "HIGH_VALUE_CONFIRMATION_REQUIRED" && this.pending) {
      this.pending = { ...this.pending, stage: "second" };
      this.send({ type: "ask_again", total: data.details.total });
    } else if (OLD_BILL.includes(data.code)) {
      this.pending = null;
      this.needsBill = true;
    }
    if (ok && call.name === "search_restaurants" && isByCode(call))
      this.onlySubstitutes = !data.total_matches && data.alternatives.length > 0;
    this.deck.add(call.name, ok, data, { onlyIfNamed: args.meal === "for_cart" && !!args.query });
    this.send({
      type: "tool_done",
      id: call.id,
      ok,
      code: data.code,
      ms: Math.round(performance.now() - began),
      summary: summarise(call.name, ok, data),
    });
    if (remember) this.history.push({ role: "tool", id: call.id, name: call.name, ok, data: forModel(call.name, ok, data) });
    return ok ? data : undefined;
  }

  /** The model's own mistakes, which it can correct. The user doesn't need to see them. */
  private slip(call: ToolCall): { code: string; message: string } | undefined {
    const wrongName = misspelled(
      this.tools.map((t) => t.name),
      call.name,
    );
    if (wrongName) console.warn(`${this.used} called an unknown tool: ${call.name.slice(0, 60)}`);
    if (wrongName) return wrongName;
    if (call.name === "preview_order" && !this.cart.items.length)
      return { code: "EMPTY_CART", message: "The cart is empty. Add a dish first, or ask what the user wants." };
    const missing =
      call.name === "add_to_cart" && call.args.quantity === 0
        ? notInCart(this.input.message, this.dishes.all, this.inCart).join(" ")
        : "";
    if (missing)
      return {
        code: "NOT_IN_CART",
        message: `The cart has no ${missing}, so nothing was removed. Say so, and ask what they want.`,
      };
    if (call.name === "add_to_cart" && this.onlySubstitutes && !isByCode(call))
      return {
        code: "ASK_FIRST",
        message: "They didn't ask for this dish. Name the alternatives with prices, and ask which one.",
      };
  }

  /** Adds what the user already told us, so it doesn't depend on the model's memory. */
  private fillIn(call: ToolCall): Record<string, unknown> {
    const args = Object.fromEntries(Object.entries(call.args).filter(([, value]) => value !== undefined));
    const join = (list: unknown, more: string[]) => [...new Set([...(Array.isArray(list) ? list : []), ...more])];
    if (call.name === "search_restaurants") {
      const { refused_cuisines } = this.context;
      const { limit, avoid } = this.known;
      if (refused_cuisines.length) args.exclude_cuisines = join(args.exclude_cuisines, refused_cuisines);
      if (avoid.length) args.exclude_allergens = join(args.exclude_allergens, avoid);
      if (limit && args.meal !== "for_cart" && !(args.max_price <= limit)) args.max_price = limit;
    }
    // "Do dosa" is two, even if the model adds one.
    if (call.name === "add_to_cart" && this.plates && !this.cart.items.length) args.quantity = this.plates;
    // They chose a card, so a cart from another kitchen can go. But not if they also named the dish that is in it.
    if (call.name === "add_to_cart" && !this.input.tap) {
      const card = this.context.on_screen.find((c) => c.dish_id === args.dish_id);
      const others = this.inCart.filter((name) => !card || baseName(name) !== baseName(card.name));
      if (keepsCart(this.input.message, others)) delete args.replace_cart;
      else if (card) args.replace_cart = true;
    }
    return args;
  }

  /** What a successful call changes: the cart, the bill waiting for a yes, and the screen. */
  private apply(name: string, data: any) {
    if (["add_to_cart", "view_cart", "preview_order"].includes(name)) this.cart = data;
    if (name === "add_to_cart") {
      this.pending = null;
      this.needsBill = true;
      this.send({ type: "cart", cart: data });
    }
    if (name === "preview_order") {
      this.pending = { confirmation_id: data.confirmation_id, total: data.total, stage: "first" };
      this.needsBill = false;
      this.send({ type: "preview", preview: data });
    }
    if (name === "place_order") {
      this.pending = this.answered = null; // one yes, one order
      this.cart = {
        restaurant: null,
        items: [],
        item_count: 0,
        total: 0,
        eta_minutes: null,
        default_budget: this.input.user.budget,
        over_budget_by: 0,
      };
      this.send({ type: "cart", cart: this.cart });
    }
    if (["place_order", "track_order", "cancel_order"].includes(name)) this.send({ type: "order", order: data });
  }

  /** Starts a new sentence in the reply. */
  private say(text: string) {
    this.send({ type: "text", delta: this.shown.text && !/\s$/.test(this.shown.text) ? ` ${text}` : text });
  }

  /** Sends an event to the browser, and keeps what it shows. */
  private send(event: TurnEvent) {
    const { shown } = this;
    switch (event.type) {
      case "text":
        shown.text += event.delta;
        break;
      case "corrected":
        shown.text = event.text;
        break;
      case "tool":
        shown.tools.push({ id: event.id, name: event.name, args: event.args });
        break;
      case "tool_done": {
        const { type, ...result } = event;
        Object.assign(
          shown.tools.find((t) => t.id === event.id)!,
          result,
        );
        break;
      }
      case "preview":
        shown.preview = event.preview;
        delete shown.options;
        break;
      case "options":
        shown.options = { kind: event.kind, items: event.items };
        break;
      case "order":
        shown.order = event.order;
        delete shown.preview; // a bill after this one is for the next order
        break;
      case "ask_again":
        shown.ask_again = event.total;
        break;
      case "saved_rules":
        shown.saved_rules = event.rules;
        break;
    }
    this.input.emit(event);
  }
}

let codeCalls = 0;
const byCode = (name: string, args: Record<string, unknown> = {}): ToolCall => ({
  id: `code_${Date.now()}_${++codeCalls}`,
  name,
  args,
});
const isByCode = (call: ToolCall) => call.id.startsWith("code_");

const lastCards = ({ timeline }: Conversation): Card[] =>
  timeline.findLast((t): t is GenieReply => t.kind === "genie")?.options?.items ?? [];

const pastSearches = ({ history }: Conversation) =>
  history
    .flatMap((m) => (m.role === "assistant" ? m.calls : []))
    .filter((c) => c.name === "search_restaurants")
    .map((c) => c.args);

/** Dishes from earlier searches in the chat, best match of the newest search last. */
const dishesFound = ({ history }: Conversation) =>
  history.flatMap((m) =>
    m.role === "tool" && m.name === "search_restaurants" && m.ok
      ? m.data.restaurants
          .flatMap((r: any) => r.matching_dishes.map((d: any) => ({ dish_id: d.id, name: d.name, restaurant: r.name })))
          .reverse()
      : [],
  );
