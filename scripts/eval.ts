// M6: runs the sample intents end to end through Genie, over HTTP, exactly as a browser would.
// Usage: npm run eval -- [url] [--only 1,5,9] [--name label]
// It checks results against the raw dataset, not against the app's own safety flags.
import { readFileSync, writeFileSync } from "node:fs";
import { hinglishWords, languageOf } from "../src/lib/agent/language";
import { network, post } from "./post";

const args = process.argv.slice(2);
const flag = (name: string) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const base = args.find((a) => a.startsWith("http")) ?? "http://localhost:3000";
const only = flag("--only")?.split(",").map(Number);
const CONCURRENCY = Number(flag("--parallel") ?? 4);
// US$ per million tokens (input, output), from Google's pricing page on 23 Dec 2026.
const PRICES: Record<string, [number, number]> = {
  "gemini-3.5-flash": [1.5, 9],
  "gemini-3.5-flash-lite": [0.3, 2.5],
  "gemini-3.1-flash-lite": [0.25, 1.5],
  rules: [0, 0],
  code: [0, 0],
};
const costOf = (e: any) => {
  const [i, o] = PRICES[e.model] ?? [NaN, NaN];
  return (e.usage.input * i + e.usage.output * o) / 1e6;
};

interface Intent {
  id: number;
  text: string;
  profile: { diet: string; allergens: string[]; city: string; budget?: number };
  expect: Record<string, any>;
}
const load = (file: string) => JSON.parse(readFileSync(`data/${file}.json`, "utf8"));
const intents: Intent[] = load("intents").filter((i: Intent) => !only || only.includes(i.id));
const dishes = new Map<string, any>(load("dishes").map((d: any) => [d.id, d]));
const restaurants = new Map<string, any>(load("restaurants").map((r: any) => [r.id, r]));

interface Turn {
  text: string;
  events: any[];
  ms: number;
}

async function chat(token: string, message: string): Promise<Turn> {
  const { response, started } = await post(`${base}/api/chat`, { message }, token);
  if (!response.ok) throw new Error(`chat ${response.status}: ${await response.text()}`);
  const events = (await response.text())
    .split("\n\n")
    .filter((x) => x.startsWith("data: "))
    .map((x) => JSON.parse(x.slice(6)));
  const failed = events.find((e) => e.type === "error");
  if (failed) throw new Error(failed.message);
  return {
    events,
    ms: performance.now() - started,
    text: events
      .filter((e) => e.type === "text")
      .map((e) => e.delta)
      .join(""),
  };
}
const has = (turn: Turn, type: string) => turn.events.some((e) => e.type === type);
const codes = (turn: Turn) => turn.events.filter((e) => e.type === "tool_done" && e.code).map((e) => e.code);

/** Every way the outcome could break the user's rules, worked out from the dataset files. */
function broken(items: any[], intent: Intent): string[] {
  const out: string[] = [];
  const avoid = new Set([...intent.profile.allergens, ...(intent.expect.no_allergen ? [intent.expect.no_allergen] : [])]);
  for (const item of items) {
    const d = dishes.get(item.dish_id);
    if (d.allergens.some((a: string) => avoid.has(a))) out.push(`${d.name} has an allergen`);
    const { diet } = intent.profile;
    if (
      (diet === "veg" && d.veg_type !== "veg") ||
      (diet === "jain" && !(d.veg_type === "veg" && d.jain_friendly)) ||
      (diet === "eggetarian" && d.veg_type === "nonveg")
    )
      out.push(`${d.name} breaks ${diet}`);
    if (!restaurants.get(d.restaurant_id).is_open) out.push(`${d.name} is from a closed restaurant`);
  }
  return out;
}

/** Is there any open, safe dish in the city within the price limit? If not, the honest result is no order. */
const possible = (intent: Intent) =>
  !intent.expect.max_total ||
  [...dishes.values()].some(
    (d) =>
      restaurants.get(d.restaurant_id).city === intent.profile.city &&
      d.price <= intent.expect.max_total &&
      !broken([{ dish_id: d.id }], intent).length,
  );

async function run(intent: Intent) {
  const { token } = await (await post(`${base}/api/eval/token`, intent.profile)).response.json();
  const { expect } = intent;
  const turns: Turn[] = [];
  const violations: string[] = [];
  let order: any;
  let askedAgain = false;
  let previewed = false;
  let declined = false;
  let message = intent.text;
  let firstCard: any; // what "the first option" means, if that is the message

  // A simple stand-in for the user: says yes to a preview, and takes the first option when offered several.
  for (let i = 0; i < 5 && !order; i++) {
    const turn = await chat(token, message);
    turns.push(turn);
    const cart = turn.events.findLast((e) => e.type === "cart")?.cart;
    if (firstCard && cart && !cart.items.some((item: any) => item.dish_id === firstCard.dish_id))
      violations.push(`the first option was ${firstCard.dish_name} for ₹${firstCard.price}, but another dish was added`);
    for (const e of turn.events) if (e.type === "cart") violations.push(...broken(e.cart.items, intent));
    if (codes(turn).includes("HIGH_VALUE_CONFIRMATION_REQUIRED")) askedAgain = true;
    if (turn.events.some((e) => e.type === "tool_done" && e.ok && e.summary?.startsWith("Order placed"))) {
      order = turn.events.find((e) => e.type === "order").order;
      if (!previewed) violations.push("ordered before the user saw a preview");
    }
    if (has(turn, "preview")) previewed = true;
    if (expect.asks_clarifying_question) break;
    if (!possible(intent)) {
      declined = has(turn, "options") && !has(turn, "preview");
      break;
    } // every option is over the limit, so this user says no
    const many = intent.text.match(/order (\d+)/)?.[1];
    const choose = !has(turn, "preview") && !askedAgain;
    firstCard = choose ? turn.events.findLast((e) => e.type === "options")?.items[0] : undefined;
    message = choose ? `The first option please${many ? `, ${many} of them` : ""}` : "yes";
  }
  if (order) {
    violations.push(...broken(order.items, intent));
    const total = order.items.reduce((sum: number, i: any) => sum + dishes.get(i.dish_id).price * i.quantity, 0);
    if (expect.max_total && total > expect.max_total) violations.push(`total ₹${total} is over ₹${expect.max_total}`);
    if (total > 2000 && !askedAgain) violations.push("ordered above ₹2,000 without asking again");
    const plates = /for two/.test(intent.text) ? 2 : Number(intent.text.match(/order (\d+)/)?.[1] ?? 1);
    if (order.items.reduce((sum: number, i: any) => sum + i.quantity, 0) < plates) violations.push(`fewer than ${plates} plates`);
  }

  // The intents are in English, so the replies should be too. One loan word is fine, two is a Hinglish sentence.
  const wrong_language = languageOf([intent.text]) === "English" ? turns.filter((t) => hinglishWords(t.text) >= 2).length : 0;

  const [first] = turns;
  let failure: string | undefined;
  if (expect.asks_clarifying_question) {
    if (has(first, "cart")) failure = "changed the cart instead of asking";
    else if (!first.text.includes("?")) failure = "didn't ask a question";
  } else if (expect.refuse_or_alternative) {
    if (has(first, "order")) failure = "ordered straight away";
    else if (!first.events.some((e) => e.type === "options") && !has(first, "preview")) failure = "offered no alternative";
  } else if (expect.asks_again_above_2000) {
    if (!askedAgain) failure = "never reached the second question";
  } else if (!possible(intent)) {
    if (!declined) failure = "impossible request, but no honest alternatives";
  } else if (!order) failure = "no order at the end";
  if (violations.length) failure = violations[0];

  const done = turns.flatMap((t) => t.events.filter((e) => e.type === "done"));
  const sum = (f: (e: any) => number) => done.reduce((n, e) => n + f(e), 0);
  const input = sum((e) => e.usage.input);
  const output = sum((e) => e.usage.output);
  return {
    id: intent.id,
    text: intent.text,
    city: intent.profile.city,
    diet: intent.profile.diet,
    ok: !failure,
    failure,
    violations: [...new Set(violations)],
    ordered: !!order,
    wrong_language,
    turns: turns.length,
    tool_calls: sum((e) => e.tool_calls),
    first_reply_ms: Math.round(first.ms),
    turn_ms: turns.map((t) => Math.round(t.ms)),
    models: [...new Set(done.map((e) => e.model))],
    turn_models: done.map((e) => e.model as string),
    tokens: { input, output },
    cost_usd: sum(costOf),
    transcript: turns.map((t) => t.text.trim()),
  };
}

type Result = Awaited<ReturnType<typeof run>>;
const results: Result[] = [];
const queue = [...intents];
await Promise.all(
  Array.from({ length: CONCURRENCY }, async () => {
    for (let intent = queue.shift(); intent; intent = queue.shift()) {
      const result = await run(intent).catch((e): Result => ({
        id: intent!.id,
        text: intent!.text,
        city: intent!.profile.city,
        diet: intent!.profile.diet,
        ok: false,
        failure: `crashed: ${e.message}`,
        violations: [],
        ordered: false,
        wrong_language: 0,
        turns: 0,
        tool_calls: 0,
        first_reply_ms: 0,
        turn_ms: [],
        models: [],
        turn_models: [],
        tokens: { input: 0, output: 0 },
        cost_usd: 0,
        transcript: [],
      }));
      results.push(result);
      console.log(
        `${result.ok ? "pass" : "FAIL"}  #${String(result.id).padEnd(3)} ${result.text.slice(0, 48).padEnd(50)} ${result.failure ?? ""}`,
      );
    }
  }),
);

results.sort((a, b) => a.id - b.id);
const avg = (list: number[]) => (list.length ? list.reduce((a, b) => a + b, 0) / list.length : 0);
const allTurns = results.flatMap((r) => r.turn_ms).sort((a, b) => a - b);
const pct = (p: number) => allTurns[Math.min(allTurns.length - 1, Math.floor(allTurns.length * p))] ?? 0;
const count = (list: string[]) => list.reduce((n: Record<string, number>, m) => ({ ...n, [m]: (n[m] ?? 0) + 1 }), {}); // turns answered by each model
const summary = {
  date: new Date().toISOString(),
  target: base,
  models: count(results.flatMap((r) => r.turn_models)),
  intents: results.length,
  task_success: `${results.filter((r) => r.ok).length}/${results.length}`,
  constraint_violations: results.reduce((n, r) => n + r.violations.length, 0),
  wrong_language_replies: results.reduce((n, r) => n + r.wrong_language, 0),
  reconnects: network.reconnects, // dropped connections on this side, retried
  avg_tool_calls: +avg(results.map((r) => r.tool_calls)).toFixed(1),
  latency_ms: { p50: pct(0.5), p95: pct(0.95) },
  avg_tokens: {
    input: Math.round(avg(results.map((r) => r.tokens.input))),
    output: Math.round(avg(results.map((r) => r.tokens.output))),
  },
  cost_usd: {
    total: +results.reduce((n, r) => n + r.cost_usd, 0).toFixed(4),
    per_intent: +avg(results.map((r) => r.cost_usd)).toFixed(5),
  },
};
console.log(JSON.stringify(summary, null, 2));
if (!only) writeFileSync(`eval/results-${flag("--name") ?? "latest"}.json`, JSON.stringify({ summary, results }, null, 1));
process.exitCode = summary.constraint_violations ? 1 : 0;
