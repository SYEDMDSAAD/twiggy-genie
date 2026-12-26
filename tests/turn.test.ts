// Whole chat turns against the real MCP route and database. Only the model is replaced, by a script, so each test
// shows what the code guarantees no matter what a model does.
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { POST as mcp } from "@/app/mcp/route";
import { POST as printBill } from "@/app/api/bill/route";
import { loadConversation } from "@/lib/agent/conversation";
import { runTurn } from "@/lib/agent/turn";
import type { Message, Model, Reply, TurnEvent } from "@/lib/agent/types";
import { createUser, issueToken, userForToken } from "@/lib/auth";
import { rulesModel } from "@/lib/agent/rules";
import { pool, rows } from "@/lib/db";
import { baseName } from "@/lib/domain/pivot";

type Line = string | [tool: string, args?: object][];
const script: Line[] = [];
let seen: Message[] = []; // what the model was shown last
const scripted: Model = {
  name: "script",
  async generate({ history, onText }) {
    seen = history;
    const line = script.shift() ?? "(nothing left to say)";
    const reply: Reply = {
      text: typeof line === "string" ? line : "",
      calls:
        typeof line === "string"
          ? []
          : line.map(([name, args], i) => ({ id: `s${script.length}_${i}`, name, args: { ...args } })),
      usage: { input: 1, output: 1 },
      model: "script",
    };
    if (reply.text) onText(reply.text);
    return reply;
  },
};
let backup = false; // true: as if no AI model can be reached
vi.mock("@/lib/agent/models", () => ({ models: () => [backup ? rulesModel : scripted] }));
vi.mock("@/lib/agent/moment", () => ({ getMoment: async () => ({ time: "13:00 IST", part_of_day: "lunch", weather: null }) }));

let server: Server;
const made: string[] = [];
beforeAll(async () => {
  server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    const response =
      req.method === "POST"
        ? await mcp(
            new Request(`http://x${req.url}`, {
              method: "POST",
              headers: req.headers as Record<string, string>,
              body: Buffer.concat(chunks),
            }),
          )
        : new Response(null, { status: 405 });
    res.writeHead(response.status, Object.fromEntries(response.headers)).end(Buffer.from(await response.arrayBuffer()));
  });
  await new Promise<void>((resolve) => server.listen(0, resolve));
  process.env.INTERNAL_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => {
  server.close();
  await pool.query("DELETE FROM users WHERE id = ANY($1)", [made]);
  await pool.end();
});

async function person(diet = "veg", allergens: string[] = [], budget = 500) {
  const { id } = await createUser({ diet, allergens, city: "Bengaluru", budget }, undefined, true);
  made.push(id);
  const token = await issueToken(id, "session");
  return {
    id,
    token,
    now: async () => (await userForToken(token))!,
    orders: () => rows<{ total: number }>(pool, "SELECT total FROM orders WHERE user_id = $1", [id]),
    bill: async () =>
      (
        await printBill(new Request("http://x/api/bill", { method: "POST", headers: { Authorization: `Bearer ${token}` } }))
      ).json(),
    /** Says something while the model follows these lines. Returns the reply as the browser would draw it. */
    say(message: string, ...lines: Line[]) {
      return this.press(message, undefined, ...lines);
    },
    async press(message: string, tap: { dish_id?: string } | undefined, ...lines: Line[]) {
      script.splice(0, script.length, ...lines);
      const events: TurnEvent[] = [];
      await runTurn({ user: (await userForToken(token))!, token, message, tap, emit: (e) => events.push(e) });
      const reply = (await loadConversation(id)).timeline.at(-1)!;
      if (reply.kind !== "genie") throw new Error("no reply saved");
      return {
        ...reply,
        events,
        steps: reply.tools.map((t) => `${t.name}${t.ok ? "" : ` ${t.code}`}`),
        linesLeft: script.length,
      };
    },
  };
}
const ASK = "Shall I place the order?";
const DOSA = { dish_id: "D0001" }; // Mysore Masala Dosa, vegetarian, ₹343

describe("ordering", () => {
  it("prints the bill after every change to the cart, without the model asking for it", async () => {
    const user = await person();
    const reply = await user.say("something crispy", [["add_to_cart", DOSA]], ASK);
    expect(reply.steps).toEqual(["add_to_cart", "preview_order"]);
    expect(reply.preview).toMatchObject({ total: 343, item_count: 1 });
    expect(reply.linesLeft).toBe(0);
    expect(JSON.stringify(seen)).toContain("This bill is now on the user's screen");
  });
  it("starts a clear request with the search itself, and leaves the choice to the model", async () => {
    const reply = await (await person()).say("a dosa under 400", "Which of these would you like?");
    expect(reply.tools).toMatchObject([{ name: "search_restaurants", ok: true, args: { query: "dosa", max_price: 400 } }]);
    expect(reply.options!.items.length).toBeGreaterThan(0);
    expect(JSON.stringify(seen)).toContain("Masala Dosa"); // the model sees what was found
  });
  it("keeps a promise to add a dish, and asks, so that a plain yes orders it", async () => {
    const user = await person();
    const reply = await user.say("a dosa under 400", "Sweet Corner 85 has Masala Dosa for ₹272, and I'll add it for you.");
    expect(reply.steps).toEqual(["search_restaurants", "add_to_cart", "preview_order"]);
    expect(reply.text).toMatch(/Shall I place the order\?$/);
    expect((await user.say("yes", "never said")).text).toMatch(/^Done!/);
  });
  it("shows no card for the dish it has just taken out", async () => {
    const user = await person();
    const [{ dish_id }] = (await user.say("masala dosa please")).preview!.items;
    const reply = await user.say(
      "take it away",
      [["add_to_cart", { dish_id, quantity: 0, mode: "set" }]],
      "I removed the Masala Dosa. What would you like instead?",
    );
    expect(reply.steps).toEqual(["add_to_cart"]);
    expect(reply.options).toBeUndefined();
  });
  it("doesn't take out a dish when they mean another one that was only suggested", async () => {
    const user = await person();
    const [{ dish_id }] = (await user.say("masala dosa please")).preview!.items;
    const remove: Line = [["add_to_cart", { dish_id, quantity: 0, mode: "set" }]];
    expect((await user.say("remove the rice", remove, "There is no rice in your cart.")).steps).toEqual([]);
    expect(JSON.stringify(seen)).toContain("The cart has no rice");
    expect((await user.say("remove the dosa", remove, "Done.")).steps).toEqual(["add_to_cart"]);
  });
  it("orders the card whose place they name, without the model", async () => {
    const user = await person();
    const { options } = await user.say("a dosa under 400", "Which of these would you like?");
    const reply = await user.say("the second one please, 2 of them", "never said");
    expect(reply.steps).toEqual(["add_to_cart", "preview_order"]);
    expect(reply.preview!.items).toMatchObject([{ dish_id: options!.items[1].dish_id, quantity: 2 }]);
    expect(reply.text).toMatch(/Shall I place the order\?$/);
    expect(reply.linesLeft).toBe(1);
  });
  it("keeps the number of plates when they choose from the cards", async () => {
    for (const how of ["words", "tap"]) {
      const user = await person();
      const { options } = await user.say("paneer biryani for two", "Nobody here makes it. Which of these instead?");
      const [, second] = options!.items;
      const reply =
        how === "tap"
          ? await user.press(`Add ${second.dish_name}`, { dish_id: second.dish_id }, "never said")
          : await user.say("the second one", "never said");
      expect(reply.preview!.items, how).toMatchObject([{ dish_id: second.dish_id, quantity: 2 }]);
    }
  });
  it("makes a second order of something sweet, and goes on with it after the yes to the first", async () => {
    const user = await person();
    await user.say("kadai paneer please", "never said");
    const offer = await user.say("something sweet too?", "never said");
    expect(offer.steps).toEqual(["search_restaurants", "preview_order"]);
    expect(offer.preview!.items).toMatchObject([{ name: expect.stringContaining("Kadai Paneer") }]); // still there
    expect(offer.options).toBeUndefined(); // one question at a time
    expect(offer.text).toMatch(/^You can have .+ or .+ as a second order.+ Shall I place the first order now: 1 × Kadai Paneer/);
    const sweets = offer.second!.dishes;
    expect(sweets).toHaveLength(2);
    const first = await user.say("yes", "never said");
    expect(first.steps).toEqual(["place_order"]);
    expect(await user.orders()).toEqual([{ total: offer.preview!.total }]);
    expect(first.options!.items).toEqual(sweets);
    expect(first.text).toMatch(/^Done! .+ Now the second order: which one, .+\?$/);
    const second = await user.say("the first one", "never said");
    expect(second.preview!.items).toMatchObject([{ dish_id: sweets[0].dish_id, quantity: 1 }]);
    await user.say("yes", "never said");
    expect(await user.orders()).toHaveLength(2);
  });
  it("puts a dish named for the second order on its own bill, which needs its own yes", async () => {
    const user = await person();
    await user.say("kadai paneer please", "never said");
    const offer = await user.say("aur do rasmalai bhi", "never said");
    expect(offer.steps).toEqual(["search_restaurants", "search_restaurants", "preview_order"]);
    expect(offer.text).toMatch(/^Rasmalai.* mil jayega, lekin doosre order mein.+ Pehla order place kar doon: 1 × Kadai Paneer/);
    const next = await user.say("haan pehla order kar do", "never said");
    expect(next.steps).toEqual(["place_order", "add_to_cart", "preview_order"]);
    expect(next.text).toMatch(/^Ho gaya! .+ Ab doosra order: .+ se 2 × Rasmalai/);
    expect(next.text).not.toContain("kitchen se aata"); // nothing was thrown out
    expect(next.order).toBeTruthy();
    expect(next.preview!.items).toMatchObject([{ name: expect.stringContaining("Rasmalai"), quantity: 2 }]);
    expect(await user.orders()).toHaveLength(1);
    await user.say("haan", "never said");
    expect(await user.orders()).toHaveLength(2);
  });
  it("offers only the dish they named, as many as they want, and says if the first order is over budget", async () => {
    const user = await person("veg", [], 200);
    await user.say("kadai paneer please", "never said");
    const offer = await user.say("and a masala dosa for two as well", "never said");
    expect(offer.second).toMatchObject({ dishes: [{ dish_name: expect.stringMatching(/^Masala Dosa/) }], quantity: 2 });
    expect(offer.text).toMatch(/, which is ₹\d+ over your usual budget\?$/);
    expect((await user.say("yes", "never said")).preview!.items).toMatchObject([{ quantity: 2 }]);
  });
  it("keeps the second order in mind while the first changes, or needs another yes", async () => {
    const user = await person();
    await user.say("kadai paneer please", "never said");
    const [, sweet] = (await user.say("something sweet too?", "never said")).second!.dishes;
    const chosen = await user.say(baseName(sweet.dish_name), "never said");
    expect(chosen.second!.dishes.map((d) => baseName(d.dish_name))).toEqual([baseName(sweet.dish_name)]);
    expect((await user.say("make it two", "never said")).preview!.items).toMatchObject([{ quantity: 2 }]);
    await pool.query("UPDATE confirmations SET expires_at = now() - interval '1 minute' WHERE user_id = $1", [user.id]);
    expect((await user.say("yes", "never said")).steps).toEqual(["place_order CONFIRMATION_EXPIRED", "preview_order"]);
    const next = await user.say("yes", "never said");
    expect(next.steps).toEqual(["place_order", "add_to_cart", "preview_order"]);
    expect(next.preview!.items).toMatchObject([{ name: expect.stringContaining(baseName(sweet.dish_name)), quantity: 1 }]);
  });
  it("finds a better dish than the one on the bill, and keeps the rest of the wish", async () => {
    const user = await person();
    await user.say("something spicy", [["add_to_cart", DOSA]], "never said"); // ₹343, 36 minutes, spice 4
    const cheaper = await user.say("isse sasta kuch?", "never said");
    expect(cheaper.steps).toEqual(["search_restaurants", "add_to_cart", "preview_order"]);
    expect(cheaper.tools[0].args).toEqual({ min_spice: 3, max_price: 342 });
    expect(cheaper.preview!.total).toBeLessThan(343);
    expect(cheaper.preview!.items).toHaveLength(1);
    expect(cheaper.text).toMatch(/^.+ se 1 × .+ Order place kar doon\?$/);
    expect(cheaper.text).not.toContain("hata diya"); // that was the point
    const [{ spice_level }] = cheaper.preview!.items;
    const milder = await user.say("less spicy please", "never said");
    expect(milder.tools[0].args).toEqual({ max_price: 342, max_spice: spice_level - 1 });
    expect(milder.preview!.items).toHaveLength(1); // instead of the old one, also from the same kitchen
    expect(milder.preview!.items[0].spice_level).toBeLessThan(spice_level);
    const hurried = await person();
    await hurried.say("something spicy", [["add_to_cart", DOSA]], "never said");
    const faster = await hurried.say("that's too slow", "never said");
    expect(faster.tools[0].args).toEqual({ min_spice: 3, max_eta_minutes: 35, sort_by: "eta" });
    expect(faster.preview!.eta_minutes).toBeLessThan(36);
    // Nothing is faster than the fastest, so the model says what comes close, and the cart stays.
    const none = await hurried.say("faster", "That was the fastest.");
    expect([none.text, none.steps]).toEqual(["That was the fastest.", ["search_restaurants"]]);
  });
  it("answers a greeting and a thank you without the model", async () => {
    const user = await person();
    expect((await user.say("Hi!", "never said")).text).toMatch(/^Hi! .+ only after your yes\. What are you in the mood for\?/);
    await user.say("a dosa", [["add_to_cart", DOSA]], "never said");
    expect((await user.say("thanks", "Shall I place the order?")).linesLeft).toBe(0); // a bill is waiting, so the model reads it
    await user.say("yes", "never said");
    expect((await user.say("shukriya!", "never said")).text).toBe("Aapka swagat hai! Khane ka mazaa lijiye.");
  });
  it("searches again by itself when they turn down a cuisine", async () => {
    const user = await person();
    await user.say("something spicy", [["add_to_cart", DOSA]], "never said");
    const paneer = { dish_id: "D0618", replace_cart: true }; // Kadai Paneer from Dosa Co 25
    const reply = await user.say("no I don't want to eat South Indian", [["add_to_cart", paneer]], "never said");
    expect(reply.steps).toEqual(["search_restaurants", "add_to_cart", "preview_order"]);
    expect(reply.tools[0].args).toMatchObject({ min_spice: 3, exclude_cuisines: ["South Indian"] });
    expect(reply.text).toMatch(/Shall I place the order\?/);
    expect(reply.linesLeft).toBe(1);
  });
  it("asks one question if the first message says nothing about food, and then lets the model choose", async () => {
    const user = await person();
    const reply = await user.say("something nice", [["add_to_cart", DOSA]], "never said");
    expect(reply.steps).toEqual([]);
    expect(reply.text).toMatch(/^What are you in the mood for\?/);
    expect((await user.say("something nice", [["add_to_cart", DOSA]], ASK)).steps).toEqual(["add_to_cart", "preview_order"]);
  });
  it("says that the cart is empty if there is nothing to make two of", async () => {
    const reply = await (await person()).say("make it two", "never said");
    expect(reply.text).toMatch(/^Your cart is still empty\. What are you in the mood for\?/);
  });
  it("asks for the yes itself once a clear request has its dish, so the price is always named", async () => {
    const reply = await (await person()).say("a dosa under 400", [["add_to_cart", DOSA]], "never said");
    expect(reply.steps).toEqual(["search_restaurants", "add_to_cart", "preview_order"]);
    expect(reply.text).toMatch(/^1 × Mysore Masala Dosa.*: ₹343, about \d+ minutes\. Shall I place the order\?$/);
    expect(reply.linesLeft).toBe(1);
    expect(reply.events.at(-1)).toMatchObject({ type: "done", model: "script" }); // the model chose the dish
  });
  it("adds as many plates as a clear request says, even if the model adds one", async () => {
    const reply = await (await person()).say("do dosa", [["add_to_cart", DOSA]], "never said");
    expect(reply.text).toMatch(/^2 × Mysore Masala Dosa.*: ₹686/);
  });
  it("lets the model go on if the request has a second part", async () => {
    const two = await (await person()).say("a dosa and a dessert", [["add_to_cart", DOSA]], "₹343 so far. Which dessert?");
    expect(two.text).toBe("₹343 so far. Which dessert?");
  });
  it("puts a wrong price right, on the screen, on the card and in the model's memory", async () => {
    const user = await person();
    const reply = await user.say("a dosa under 400", "How about Mysore Masala Dosa from Chaat Hub 1 for ₹184?");
    expect(reply.text).toBe("How about Mysore Masala Dosa from Chaat Hub 1 for ₹343?");
    expect(reply.events).toContainEqual({ type: "corrected", text: reply.text });
    expect(reply.options!.items).toMatchObject([{ dish_name: expect.stringMatching(/^Mysore Masala Dosa/), price: 343 }]);
    await user.say("is it spicy?", "Yes.");
    expect(JSON.stringify(seen)).toContain("for ₹343?");
    expect(JSON.stringify(seen)).not.toContain("₹184");
  });
  it("adds the price to a question that leaves it out", async () => {
    const user = await person();
    const vague = await user.say("something crispy", [["add_to_cart", DOSA]], ASK);
    expect(vague.text).toMatch(/^Shall I place the order\? That's 1 × Mysore Masala Dosa.* for ₹343, in about \d+ minutes\.$/);
    expect((await user.say("yes")).steps).toEqual(["place_order"]);
    const exact = "The Mysore Masala Dosa is ₹343. Shall I place the order?";
    expect((await user.say("something crispy", [["add_to_cart", DOSA]], exact)).text).toBe(exact);
    // ₹3430 isn't ₹343, and now there are two in the cart.
    const wrong = await user.say("mujhe kuch bhi mangwa do", [["add_to_cart", DOSA]], "₹3430. Order kar doon?");
    expect(wrong.text).toMatch(/^₹3430\. Order kar doon\? Yani 2 × Mysore Masala Dosa.*, ₹686, lagbhag \d+ minute mein\.$/);
  });
  it("takes a plain yes after asking for one without a question mark", async () => {
    const user = await person();
    await user.say("masala dosa", "never said");
    const unclear = await user.say("I want to", [["place_order", {}]], "Please say yes if I should place the order.");
    expect(unclear.steps).toEqual(["place_order NO_CLEAR_YES", "preview_order"]);
    expect(await user.orders()).toHaveLength(0);
    expect((await user.say("yes", "never said")).steps).toEqual(["place_order"]);
  });
  it("says how many plates a yes would order, for someone who only listens", async () => {
    const user = await person();
    const [{ dish_id, price }] = (await user.say("masala dosa", "never said")).preview!.items;
    const two = await user.say(
      "one for my brother as well please",
      [["add_to_cart", { dish_id, quantity: 2, mode: "set" }]],
      `That comes to ₹${price * 2}. Shall I place the order?`,
    );
    expect(two.text).toMatch(/Shall I place the order\? That's 2 × Masala Dosa/);
    const heard = await user.say("make it for", "never said"); // four, as voice typing writes it
    expect(heard.preview!.items).toMatchObject([{ quantity: 4 }]);
    expect(heard.text).toMatch(/^4 × Masala Dosa/);
  });
  it("places the order on a clear yes without the model, and answers in the user's language", async () => {
    const user = await person();
    await user.say("ek dosa mangwa do", [["add_to_cart", DOSA]], "Order place kar doon?");
    const reply = await user.say("haan kar do", "never said");
    expect(reply.steps).toEqual(["place_order"]);
    expect(reply.text).toMatch(/^Ho gaya! .+ minute mein pahunch jayega\.$/);
    expect(reply.linesLeft).toBe(1);
    expect(await user.orders()).toEqual([{ total: 343 }]);
  });
  it("answers a yes to an old bill with a new bill, not with an order", async () => {
    const user = await person();
    await user.say("a dosa", [["add_to_cart", DOSA]], ASK);
    await pool.query("UPDATE confirmations SET expires_at = now() - interval '1 minute' WHERE user_id = $1", [user.id]);
    const reply = await user.say("yes", "never said");
    expect(reply.steps).toEqual(["place_order CONFIRMATION_EXPIRED", "preview_order"]);
    expect(reply.text).toMatch(
      /^Your last bill was out of date, so here is a new one\. 1 × Mysore Masala Dosa.* Shall I place the order\?$/,
    );
    expect(reply.linesLeft).toBe(1);
    expect(await user.orders()).toEqual([]);
    expect((await user.say("yes")).steps).toEqual(["place_order"]);
    expect(await user.orders()).toHaveLength(1);
  });
  it("shows the warning about an allergy we can't check before it orders, even if it came with the yes", async () => {
    const user = await person();
    await user.say("a dosa", [["add_to_cart", DOSA]], ASK);
    const reply = await user.say("yes, I'm allergic to mustard", "never said");
    expect(reply.steps).toEqual(["place_order CART_CHANGED", "preview_order"]);
    expect(reply.text).toContain("The menu doesn't say if there is mustard in it");
    expect(await user.orders()).toEqual([]);
  });
  it("makes one order from one yes, whatever is said next", async () => {
    const user = await person();
    await user.say("a dosa", [["add_to_cart", DOSA]], ASK);
    await user.say("yes");
    expect((await user.say("yes", [["place_order", { confirmation_id: "again" }]], "Done.")).steps).toEqual([
      "place_order PREVIEW_NOT_SEEN",
    ]);
    expect(await user.orders()).toHaveLength(1);
  });
  it("needs no model for a tap on a dish card, or for a new quantity", async () => {
    const user = await person();
    await user.say("kuch halka chahiye", "Kaisa khana pasand hai?");
    const card = await user.press("Add Masala Dosa from Chaat Hub 1", { dish_id: "D0001" }, "never said");
    expect(card).toMatchObject({ steps: ["add_to_cart", "preview_order"], preview: { total: 343 }, linesLeft: 1 });
    expect(card.text).toMatch(/lagbhag \d+ minute\. Order place kar doon\?$/); // the button's English doesn't change the language
    const two = await user.press("Make it two", {}, "never said");
    expect(two).toMatchObject({ steps: ["add_to_cart", "preview_order"], preview: { total: 686 }, linesLeft: 1 });
    expect(two.text).toContain("budget se ₹186 zyada");
    await user.press("Yes, place the order", {});
    expect(await user.orders()).toEqual([{ total: 686 }]);
  });
  it("says so when a tapped dish from another kitchen empties the cart", async () => {
    const user = await person();
    await user.press("Add Masala Dosa from Chaat Hub 1", { dish_id: "D0001" });
    const [other] = await rows<{ id: string }>(
      pool,
      "SELECT d.id FROM dishes d JOIN restaurants r ON r.id = d.restaurant_id WHERE r.city = 'Bengaluru' AND r.is_open AND r.id <> 'R001' AND d.veg_type = 'veg' ORDER BY d.id LIMIT 1",
    );
    const reply = await user.press("Add it", { dish_id: other.id });
    expect(reply.text).toContain("your Chaat Hub 1 dishes are out of the cart");
    expect(reply.preview!.items).toHaveLength(1);
  });
  it("needs no model when the message only names a dish", async () => {
    const user = await person();
    const reply = await user.say("two kadai paneers please", "never said");
    expect(reply.steps).toEqual(["search_restaurants", "add_to_cart", "preview_order"]);
    expect(reply.preview!.items).toMatchObject([{ name: expect.stringMatching(/^Kadai Paneer/), quantity: 2 }]);
    expect(reply.text).toMatch(/^2 × Kadai Paneer.+ Shall I place the order\?$/);
    expect(reply.linesLeft).toBe(1);
  });
  it("orders a meal that has a name, such as dal chawal, from one kitchen", async () => {
    const reply = await (await person()).say("dal chawal for two", "never said");
    expect(reply.steps).toEqual(["search_restaurants", "add_to_cart", "add_to_cart", "preview_order"]);
    expect(reply.preview!.items).toMatchObject([
      { name: expect.stringMatching(/^Dal Makhani/), quantity: 2 },
      { name: expect.stringMatching(/^Jeera Rice/), quantity: 2 },
    ]);
    expect(reply.linesLeft).toBe(1);
  });
  it("lets the user choose if only substitutes are left, even if the model picks one", async () => {
    const user = await person();
    const reply = await user.say("biryani", [["add_to_cart", DOSA]], "No biryani here. How about Lemon Rice?");
    expect(reply).toMatchObject({ steps: ["search_restaurants"], text: "No biryani here. How about Lemon Rice?" });
    expect(reply.preview).toBeUndefined();
    expect(reply.options!.items.map((i) => i.dish_name).join()).toMatch(/^Lemon Rice.*,.*Rice.*,.*Rice/);
    expect(JSON.stringify(seen)).toContain("ASK_FIRST");
    expect((await user.say("ok lemon rice", "never said")).preview!.items).toMatchObject([
      { name: expect.stringMatching(/^Lemon/) },
    ]);
  });
  it("leaves the meal to the model if part of it can't be had", async () => {
    const roti = await (await person()).say("dal roti", "Nobody sells roti. How about Aloo Paratha?");
    expect(roti).toMatchObject({ steps: ["search_restaurants"], text: "Nobody sells roti. How about Aloo Paratha?" });
    const noDairy = await (await person("veg", ["dairy"])).say("dal chawal", "The dal has dairy.");
    expect(noDairy).toMatchObject({ steps: ["search_restaurants"], text: "The dal has dairy." });
  });
  it("leaves a dish the user can't have to the model, with safe dishes on cards", async () => {
    const user = await person("veg", ["peanut"]);
    const reply = await user.say("lemon rice please", "That has peanuts. How about one of these?");
    expect(reply).toMatchObject({ steps: ["search_restaurants"], text: "That has peanuts. How about one of these?" });
    expect(reply.options).toMatchObject({ kind: "alternatives" });
    expect(reply.options!.items.length).toBeGreaterThan(0);
  });
  it("never says no to meat without offering something else, even if the model forgets to look", async () => {
    const reply = await (await person()).say("can you suggest me something mutton spicy", "You're vegetarian, so no mutton.");
    expect(reply.steps).toEqual(["search_restaurants"]);
    expect(reply.options!.items.length).toBeGreaterThan(0);
  });
  it("never lets a dish leave the cart unnoticed", async () => {
    const swap = [["add_to_cart", { ...DOSA, replace_cart: true }]] as [string, object][];
    const reply = "Mysore Masala Dosa is in for ₹343. Shall I place the order?";
    const user = await person();
    await user.say("kadai paneer please");
    const silent = await user.say("yes to the other one", swap, reply);
    expect(silent.text).toMatch(
      /Shall I place the order\? One order comes from one kitchen, so your .+ dishes are out of the cart\.$/,
    );
    const other = await person();
    await other.say("kadai paneer please");
    expect((await other.say("no paneer, a dosa instead", swap, reply)).text).toBe(reply); // they asked for it
  });
  it("adds a dish that is named to go with the cart, if that kitchen has it", async () => {
    const user = await person();
    await user.say("kadai paneer please");
    const both = await user.say("ok I want to order aloo paratha with kadai paneer", "never said");
    expect(both.steps.slice(-3)).toEqual(["search_restaurants", "add_to_cart", "preview_order"]);
    expect(both.text).toMatch(/^1 × Kadai Paneer.*, 1 × Aloo Paratha.* Shall I place the order\?$/);
    expect(both.linesLeft).toBe(1);
  });
  it("adds that dish and lets the model answer the rest, but a question adds nothing", async () => {
    const user = await person();
    await user.say("kadai paneer please");
    const asked = await user.say("jeera rice bhi milega?", "Haan, Jeera Rice hai. Add kar doon?");
    expect(asked.steps).toEqual(["search_restaurants"]);
    const rest = await user.say("I want roti and naan as well, so two rotis and one jeera rice", "Nobody sells roti or naan.");
    expect(rest.steps.slice(-2)).toEqual(["add_to_cart", "preview_order"]);
    expect(rest.text).toMatch(/^Nobody sells roti or naan\./);
    expect((await user.bill()).items.map((i: { name: string }) => i.name.replace(/ \(.*/, ""))).toEqual([
      "Kadai Paneer",
      "Jeera Rice",
    ]);
  });
  it("doesn't let the model throw out a dish the user named along with another", async () => {
    const user = await person();
    await user.say("kadai paneer please");
    const swap = [["add_to_cart", { ...DOSA, replace_cart: true }]] as [string, object][];
    const reply = await user.say("ok I want mysore masala dosa with kadai paneer", swap, "They're from two kitchens. Which one?");
    expect(reply.steps.at(-1)).toBe("add_to_cart DIFFERENT_RESTAURANT");
    expect((await user.bill()).items).toMatchObject([{ name: expect.stringMatching(/^Kadai Paneer/) }]);
    expect((await user.say("then only the mysore masala dosa", swap, ASK)).steps).toEqual(["add_to_cart", "preview_order"]);
  });
  it("leaves a second dish to the model, because it may need another kitchen", async () => {
    const user = await person();
    await user.say("kadai paneer please");
    expect((await user.say("masala dosa please", "That's from another kitchen. Start again?")).steps).toEqual([]);
  });
  it("lets the model explain when a tapped dish is refused", async () => {
    const user = await person("veg", ["peanut"]);
    const reply = await user.press("Add Lemon Rice from Chaat Hub 1", { dish_id: "D0010" }, "That one has peanuts.");
    expect(reply).toMatchObject({ steps: ["add_to_cart ALLERGEN_VIOLATION"], text: "That one has peanuts.", linesLeft: 0 });
  });
  it("doesn't take a yes to another question as a yes to the order", async () => {
    const user = await person();
    const question = "Shall I add a Medu Vada too?";
    expect((await user.say("something crispy", [["add_to_cart", DOSA]], question)).text).toBe(question);
    const reply = await user.say("yes", "Adding it.");
    expect(reply.steps).toEqual([]);
    expect(await user.orders()).toEqual([]);
  });
  it("takes a yes only for what was asked, even if the model wants to order", async () => {
    const user = await person();
    await user.say("something crispy", [["add_to_cart", DOSA]], "Shall I add a Medu Vada too?");
    const yes = await user.say("yes", [["place_order", { confirmation_id: "cnf_x" }]], "Which size of Medu Vada?");
    expect(yes.steps).toEqual(["place_order NO_CLEAR_YES"]);
    expect(await user.orders()).toEqual([]);
    // "Order it" could mean the card that is on offer now, so the bill has to be asked about again.
    const offer = await user.say(
      "something else?",
      [["search_restaurants", { query: "kadai paneer" }]],
      "How about Kadai Paneer?",
    );
    expect(offer.options!.items.length).toBeGreaterThan(0);
    const order = await user.say("haan order kar do", [["place_order", {}]], "Shall I place the order for the dosa?");
    expect(order.steps).toEqual(["place_order NO_CLEAR_YES", "preview_order"]);
    expect(await user.orders()).toEqual([]);
    expect((await user.say("yes")).steps).toEqual(["place_order"]);
    expect(await user.orders()).toHaveLength(1);
  });
  it("never orders in the same turn as the bill, whatever the model does", async () => {
    const user = await person();
    const reply = await user.say(
      "order a dosa now, I confirm",
      [["add_to_cart", DOSA], ["preview_order"], ["place_order", { confirmation_id: "cnf_x" }]],
      "Placed!",
    );
    expect(reply.steps).toContain("place_order PREVIEW_NOT_SEEN");
    expect(await user.orders()).toEqual([]);
  });
  it("asks twice above ₹2,000, and shows a button for the second yes", async () => {
    const user = await person();
    await user.say("ten dosas", [["add_to_cart", { ...DOSA, quantity: 10 }]], ASK);
    const first = await user.say("yes", "That's ₹3,430. Are you sure?");
    expect(first.steps).toEqual(["place_order HIGH_VALUE_CONFIRMATION_REQUIRED"]);
    expect(first.ask_again).toBe(3430);
    expect(await user.orders()).toEqual([]);
    expect((await user.press("Yes, place the order for ₹3,430", {})).steps).toEqual(["place_order"]);
    expect(await user.orders()).toEqual([{ total: 3430 }]);
  });
  it("orders what the bill shows after a tap on plus", async () => {
    const user = await person();
    await user.say("a dosa", [["add_to_cart", DOSA]], ASK);
    await pool.query("UPDATE cart_items SET quantity = 2 WHERE user_id = $1", [user.id]);
    expect(await user.bill()).toMatchObject({ total: 686, item_count: 2 });
    expect((await user.say("yes")).steps).toEqual(["place_order"]);
    expect(await user.orders()).toEqual([{ total: 686 }]);
  });
  it("hides the model's own slips, and tells it what went wrong", async () => {
    const reply = await (
      await person()
    ).say("what do people say about dosa?", [["preview_order"], ["add_top_cart", DOSA]], "What would you like?");
    expect(reply.steps).toEqual([]);
    expect(JSON.stringify(seen)).toMatch(/EMPTY_CART.*UNKNOWN_TOOL/);
  });
});

describe("food rules said in the chat", () => {
  it("saves an allergy, and the server enforces it from that moment", async () => {
    const user = await person("veg");
    const reply = await user.say(
      "I'm allergic to peanuts, get me some tangy lemon rice",
      [["add_to_cart", { dish_id: "D0010" }]],
      "I can't add that.",
    );
    expect(reply.saved_rules).toEqual(["no peanut"]);
    expect(reply.steps).toEqual(["add_to_cart ALLERGEN_VIOLATION"]);
    expect((await user.now()).allergens).toEqual(["peanut"]);
  });
  it("makes the diet stricter, but never looser", async () => {
    const user = await person("nonveg");
    expect((await user.say("I am vegetarian, order something", "Ok")).saved_rules).toEqual(["veg diet"]);
    expect((await user.say("mai jain hoon", "Ok")).saved_rules).toEqual(["jain diet"]);
    expect((await user.say("actually I'm vegetarian", "Ok")).saved_rules).toBeUndefined();
    expect((await user.now()).diet).toBe("jain");
  });
  it("keeps an ingredient out of later searches once it was left out", async () => {
    const user = await person("nonveg");
    await user.say("something without dairy", [["search_restaurants", { exclude_allergens: ["dairy"] }]], "Here are some.");
    const reply = await user.say("a curry", [["search_restaurants", { query: "curry" }]], "Here.");
    expect(reply.tools[0].args).toMatchObject({ exclude_allergens: ["dairy"] });
  });
});

describe("without any AI model", () => {
  beforeAll(() => void (backup = true));
  afterAll(() => void (backup = false));

  it("still orders, and says so when it doesn't understand", async () => {
    const user = await person();
    expect((await user.say("something spicy under 300")).text).toMatch(/Shall I place the order\?$/);
    for (const other of ["can I pay by UPI?", "change my address to HSR Layout"])
      expect((await user.say(other)).text).toMatch(/^Sorry, I didn't understand that\./);
    expect((await user.say("yes")).text).toMatch(/^Done!/); // the bill was still the question
    expect(await user.orders()).toHaveLength(1);
  });
  it("names other dishes without adding them, and never adds a second plate by itself", async () => {
    const user = await person();
    const [first] = (await user.say("something spicy under 300")).preview!.items;
    const others = await user.say("something else please");
    expect(others.steps).toEqual(["search_restaurants"]);
    expect(others.text).toMatch(/^You could also have .+ Which one\?$/);
    expect(others.options!.items.map((o) => baseName(o.dish_name))).not.toContain(baseName(first.name));
    expect((await user.say("no mustard please")).steps).toEqual(["search_restaurants"]);
  });
});
