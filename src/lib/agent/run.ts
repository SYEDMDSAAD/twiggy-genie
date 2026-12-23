import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { pool, row } from "../db";
import { baseName } from "../domain/pivot";
import type { User } from "../domain/types";
import { callTool } from "./call";
import { CardDeck } from "./cards";
import { gatePlaceOrder, isYes, namesOtherDish } from "./gate";
import { geminiModel } from "./gemini";
import { languageOf } from "./language";
import { getMoment } from "./moment";
import { asksToOrder, claimsAdded, namedDishes, notSoldWords, obviousCalls, statedLimit, unkeptClaim } from "./obvious";
import { refusedCuisines } from "./refused";
import { rulesModel } from "./rules";
import type { Context, Message, Model, Pending, Reply, ToolCall, TurnEvent } from "./types";

const MAX_STEPS = 8;
const HISTORY_LIMIT = 40;

/** Tried in order. The rules parser is always last, so a turn never ends without an answer. */
export function models(): Model[] {
  if (process.env.LLM_PROVIDER !== "gemini") return [rulesModel];
  // A daily ceiling, so a busy day or a bot can't spend the whole budget. Counted per server instance.
  const day = new Date().toISOString().slice(0, 10);
  if (spend.day !== day) spend = { day, turns: 0 };
  if (++spend.turns > Number(process.env.LLM_DAILY_TURNS ?? 1500)) return [rulesModel];
  // Each model has its own rate limit, so a busy one hands over at once. If all are busy, wait and try the first two again.
  const names = `${process.env.LLM_MODEL ?? ""},${process.env.LLM_FALLBACK_MODEL ?? ""}`.split(",").map((n) => n.trim()).filter(Boolean);
  return [...names.map((n) => geminiModel(n)), ...names.slice(0, 2).map((n) => geminiModel(n, 1000)), rulesModel];
}

let spend = { day: "", turns: 0 };

interface Conversation { history: Message[]; timeline: any[]; pending: Pending | null }

export async function loadConversation(userId: string): Promise<Conversation> {
  return (await row<Conversation>(pool, "SELECT history, timeline, pending FROM conversations WHERE user_id = $1", [userId])) ?? { history: [], timeline: [], pending: null };
}
export const clearConversation = (userId: string) => pool.query("DELETE FROM conversations WHERE user_id = $1", [userId]);

/** One user message in, a stream of events out. Genie reaches Twiggy only through /mcp, like any outside assistant. */
export async function runTurn({ user, token, message, emit, signal }: {
  user: User; token: string; message: string; emit: (event: TurnEvent) => void; signal?: AbortSignal;
}) {
  const started = performance.now();
  const conversation = await loadConversation(user.id);
  const mcp = new Client({ name: "genie", version: "1.0.0" });
  await mcp.connect(new StreamableHTTPClientTransport(new URL(`${process.env.INTERNAL_URL ?? `http://127.0.0.1:${process.env.PORT ?? 3000}`}/mcp`), {
    requestInit: { headers: { Authorization: `Bearer ${token}`, "X-Twiggy-Client": "genie" } },
  }));

  try {
    const read = async (uri: string) => JSON.parse((await mcp.readResource({ uri })).contents.map((c) => ("text" in c ? c.text : "")).join(""));
    const [{ tools }, profile, { usual }, cart, dishes, moment] = await Promise.all([
      mcp.listTools(), read("twiggy://me/profile"), read("twiggy://me/usual"), read("twiggy://me/cart"), read("twiggy://dishes"), getMoment(user.city),
    ]);
    const history: Message[] = [...conversation.history, { role: "user", text: message }];
    const said = history.flatMap((m) => (m.role === "user" ? [m.text] : []));
    const language = languageOf(said);
    const refused = refusedCuisines(said);
    const limit = statedLimit(said);
    const cardsNow = conversation.timeline.findLast((t) => t.kind === "genie")?.options?.items ?? [];
    const context: Context = { profile, usual, cart, moment, pending: conversation.pending, language, on_screen: onScreen(cardsNow), refused_cuisines: refused, already_offered: offered(conversation.timeline), not_sold: notSoldWords(message, [...dishes.in_your_city, ...dishes.only_in_other_cities]) };

    const answered = conversation.pending;       // the preview this message may be replying to
    let pending: Pending | null = answered;      // what will be waiting when the turn ends
    const usage = { input: 0, output: 0 };
    const shown: any = { kind: "genie", text: "", tools: [] };
    const names = tools.map((t) => t.name);
    const waiting = cart.items.map((i: any) => i.name as string); // what a yes would order
    const allDishes: string[] = [...dishes.in_your_city, ...dishes.only_in_other_cities];
    const deck = new CardDeck(conversation.history.filter((m) => m.role === "tool"), cardsNow);
    let inCart = cart.items.map((i: any) => i.name as string);
    let queue = models();
    let text = "";

    const send = (event: TurnEvent) => {
      if (event.type === "text") shown.text += event.delta;
      if (event.type === "tool") shown.tools.push({ id: event.id, name: event.name, args: event.args });
      if (event.type === "tool_done") Object.assign(shown.tools.find((x: any) => x.id === event.id), { ok: event.ok, code: event.code, ms: event.ms, summary: event.summary });
      if (event.type === "preview") { shown.preview = event.preview; delete shown.options; }
      if (event.type === "order") shown.order = event.order;
      if (event.type === "options") shown.options = { kind: event.kind, items: event.items };
      emit(event);
    };

    let used = queue[0].name;
    const execute = async (call: ToolCall, remember = true) => {
      const began = performance.now();
      let args = Object.fromEntries(Object.entries(call.args).filter(([, v]) => v !== undefined));
      if (!names.includes(call.name)) { // the model's own slip, so it isn't shown to the user
        console.warn(`${used} called an unknown tool: ${call.name.slice(0, 60)}`);
        history.push({ role: "tool", id: call.id, name: call.name, ...(await callTool(mcp, names, call.name, args)) });
        return;
      }
      // Things the user already told us, so they don't depend on the model's memory.
      if (call.name === "search_restaurants" && refused.length) args.exclude_cuisines = [...new Set([...(Array.isArray(args.exclude_cuisines) ? args.exclude_cuisines : []), ...refused])];
      if (call.name === "search_restaurants" && limit && args.meal !== "for_cart" && !(args.max_price <= limit)) args.max_price = limit;
      if (call.name === "add_to_cart" && cardsNow.some((c: any) => c.dish_id === args.dish_id)) args.replace_cart = true; // they chose a card, so a cart from another kitchen can go
      send({ type: "tool", id: call.id, name: call.name, args });
      let ok = false;
      let data: any;
      const gate = call.name === "place_order" ? gatePlaceOrder(call, answered, message, waiting, allDishes) : undefined;
      if (gate && !gate.allow) data = { code: gate.code, message: gate.message };
      else {
        if (gate?.allow) args = gate.args;
        ({ ok, data } = await callTool(mcp, names, call.name, args));
      }

      if (ok && call.name === "add_to_cart") { pending = null; send({ type: "cart", cart: data }); }
      if (ok && call.name === "preview_order") {
        pending = { confirmation_id: data.confirmation_id, total: data.total, stage: "first" };
        send({ type: "cart", cart: data });
        send({ type: "preview", preview: data });
      }
      if (ok && call.name === "place_order") {
        pending = null;
        send({ type: "cart", cart: { restaurant: null, items: [], item_count: 0, total: 0, eta_minutes: null, default_budget: user.budget, over_budget_by: 0 } });
      }
      if (ok && ["place_order", "track_order", "cancel_order"].includes(call.name)) send({ type: "order", order: data });
      if (data.code === "HIGH_VALUE_CONFIRMATION_REQUIRED" && pending) pending = { ...pending, stage: "second" };
      if (ok && ["add_to_cart", "view_cart", "preview_order"].includes(call.name)) inCart = data.items.map((i: any) => i.name);
      deck.add(call.name, ok, data);

      send({ type: "tool_done", id: call.id, ok, code: data.code, ms: Math.round(performance.now() - began), summary: summarise(call.name, ok, data) });
      if (remember) history.push({ role: "tool", id: call.id, name: call.name, ok, data: call.name === "search_restaurants" && ok ? compactSearch(data) : data });
    };

    // Steps with only one sensible reading, such as tapping a card, don't wait for the model.
    const searches = conversation.history.flatMap((m) => (m.role === "assistant" ? m.calls : [])).filter((c) => c.name === "search_restaurants" && !c.args.meal);
    const earlier = conversation.history.flatMap((m) => (m.role === "tool" && m.name === "search_restaurants" && m.ok
      ? m.data.restaurants.flatMap((r: any) => r.matching_dishes.map((d: any) => ({ dish_id: d.id, name: d.name, restaurant: r.name }))).reverse() : []));
    const obvious = answered && isYes(message) && !namesOtherDish(message, waiting, allDishes) ? [] : obviousCalls({
      message, onScreen: context.on_screen, inCart: cart.items, alreadyOffered: context.already_offered, dishNames: dishes.in_your_city, earlier, lastSearch: searches.at(-1)?.args,
    });
    if (obvious.length) {
      history.push({ role: "assistant", text: "", calls: obvious });
      for (const call of obvious) await execute(call);
    }

    for (let step = 0; step < MAX_STEPS; step++) {
      let reply: Reply | undefined;
      while (!reply) {
        let streamed = false;
        try {
          reply = await queue[0].generate({ context, history, tools: tools as any, signal, onText: (delta) => { streamed = true; send({ type: "text", delta }); } });
        } catch (error) {
          if (signal?.aborted || queue.length === 1) throw error;
          console.error(`Model ${queue[0].name} failed, trying ${queue[1].name}:`, error instanceof Error ? error.message.slice(0, 300) : error);
          if (streamed) send({ type: "text", delta: "\n\n" });
          queue = queue.slice(1); // stay on the backup for the rest of this turn
        }
      }
      used = reply.model;
      usage.input += reply.usage.input;
      usage.output += reply.usage.output;
      text = reply.text;
      history.push({ role: "assistant", text: reply.text, calls: reply.calls, raw: reply.raw });
      if (!reply.calls.length) break;

      for (const call of reply.calls) await execute(call); // one at a time, because each step can change the cart
    }
    if (!text) send({ type: "text", delta: "I couldn't finish that. Could you say it another way?" });
    // Never let "I've added it" stand when nothing was added.
    const added = shown.tools.some((t: any) => t.name === "add_to_cart" && t.ok);
    if (!added && !shown.order && claimsAdded(text) && inCart.length && !deck.named(text, inCart).length) {
      const query = namedDishes(text, dishes.in_your_city, inCart).join(" "); // it may never have searched for the dish
      if (query) await execute({ id: `code_find_${Date.now()}`, name: "search_restaurants", args: { meal: "for_cart", query } }, false);
    }
    const claim = shown.order ? undefined : unkeptClaim(text, added, deck.named(text, inCart), cart.restaurant?.id);
    if (claim === "unclear") send({ type: "text", delta: "\n\n(Your cart hasn't changed yet. Tap a dish to add it.)" });
    else if (claim) {
      const call = { id: `code_claim_${Date.now()}`, name: "add_to_cart", args: { dish_id: claim.dish_id, quantity: 1, mode: "set" } };
      history.push({ role: "assistant", text: "", calls: [call] });
      await execute(call);
      history.push({ role: "assistant", text, calls: [] });
    }
    // "Shall I place the order?" only works if there is a preview to say yes to. If the model changed the cart and forgot, do it here.
    const changedCart = shown.tools.some((t: any) => t.name === "add_to_cart" && t.ok);
    const asksUnseen = !shown.preview && !shown.order && asksToOrder(text); // an older cart, with no card in this reply
    if (inCart.length && ((changedCart && !pending) || asksUnseen)) {
      const began = performance.now();
      const id = `auto_${Date.now()}`;
      send({ type: "tool", id, name: "preview_order", args: {} });
      const { ok, data } = await callTool(mcp, names, "preview_order", {});
      if (ok) {
        pending = { confirmation_id: data.confirmation_id, total: data.total, stage: "first" };
        send({ type: "cart", cart: data });
        send({ type: "preview", preview: data });
      }
      send({ type: "tool_done", id, ok, code: data.code, ms: Math.round(performance.now() - began), summary: summarise("preview_order", ok, data) });
    }
    // With a preview on screen, more cards only help if the user asked what goes with it.
    const pairing = shown.tools.some((t: any) => t.name === "search_restaurants" && t.args.meal === "for_cart" && t.ok);
    if (!shown.order && (!shown.preview || pairing)) {
      const options = deck.pick(shown.text, inCart);
      if (options?.items.length) send({ type: "options", ...options });
    }

    const cut = trimStart(history);
    await pool.query(
      `INSERT INTO conversations (user_id, turn, history, timeline, pending) VALUES ($1, 1, $2, $3, $4)
       ON CONFLICT (user_id) DO UPDATE SET turn = conversations.turn + 1, history = $2, timeline = $3, pending = $4, updated_at = now()`,
      [user.id, JSON.stringify(history.slice(cut)), JSON.stringify([...conversation.timeline, { kind: "user", text: message }, shown].slice(-60)), pending && JSON.stringify(pending)]);
    emit({ type: "done", model: used, usage, tool_calls: shown.tools.length, ms: Math.round(performance.now() - started) });
  } finally {
    await mcp.close().catch(() => {});
  }
}

const onScreen = (cards: any[]): Context["on_screen"] => cards.map((c) => ({ dish_id: c.dish_id, name: c.dish_name, restaurant: c.restaurant_name, price: c.price, spice_level: c.spice_level }));

const offered = (timeline: any[]) => [...new Set(timeline.flatMap((t) => [...(t.options?.items ?? []).map((c: any) => c.dish_name), ...(t.preview?.items ?? []).map((i: any) => i.name)]).map(baseName))];

/** Keep recent history, and always start at a user message so no tool result loses its call. */
function trimStart(history: Message[]): number {
  if (history.length <= HISTORY_LIMIT) return 0;
  const next = history.findIndex((m, i) => i >= history.length - HISTORY_LIMIT && m.role === "user");
  return next === -1 ? history.findLastIndex((m) => m.role === "user") : next;
}

/** The model needs ids and facts, not every field. This cuts the tokens for a search by about half. */
const compactSearch = (d: any) => ({
  total_matches: d.total_matches, note: d.note, alternatives: d.alternatives,
  restaurants: d.restaurants.map((r: any) => ({
    id: r.id, name: r.name, cuisine: r.cuisine, rating: r.rating, is_open: r.is_open,
    matching_dishes: r.matching_dishes.map((x: any) => ({ id: x.id, name: x.name, price: x.price, spice_level: x.spice_level, eta_minutes: x.eta_minutes, allergens: x.allergens })),
  })),
});

function summarise(name: string, ok: boolean, d: any): string {
  if (d.code === "EMPTY_CART") return "Cart is empty";
  if (!ok) return d.message;
  switch (name) {
    case "search_restaurants": return d.restaurants.length ? `${d.total_matches} restaurant${d.total_matches === 1 ? " matches" : "s match"}` : `No match, ${d.alternatives.length} safe alternatives`;
    case "get_menu": return `${d.dishes.filter((x: any) => x.can_order).length} of ${d.dishes.length} dishes are safe for you`;
    case "add_to_cart": case "view_cart": return d.item_count ? `${d.item_count} in cart, ₹${d.total}` : "Cart is empty";
    case "preview_order": return `₹${d.total}, waiting for your yes`;
    case "place_order": return `Order placed, ₹${d.total}`;
    default: return d.status?.replaceAll("_", " ").toLowerCase() ?? "Done";
  }
}
