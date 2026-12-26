import type { CartView } from "../domain/cart";
import type { OrderView, Preview } from "../domain/orders";
import type { Card, Options } from "./cards";
import type { Language } from "./language";

export interface ToolCall {
  id: string;
  name: string;
  args: Record<string, any>;
}
export interface Usage {
  input: number;
  output: number;
}

/** Conversation history in our own format, so it isn't tied to one model provider. */
export type Message =
  | { role: "user"; text: string; button?: boolean } // a button's words are ours, not the user's
  | { role: "assistant"; text: string; calls: ToolCall[]; raw?: { model: string; parts: unknown[] } }
  | { role: "tool"; id: string; name: string; ok: boolean; data: any };

/** What Genie knows at the start of a turn. */
export interface Context {
  profile: {
    name: string;
    diet: string;
    allergens: string[];
    unverified_allergens: string[];
    city: string;
    address: string;
    default_budget: number;
  };
  usual: { dish_id: string; name: string; restaurant_name: string; price: number; times: number } | null;
  /** Dishes this person reviewed badly. */
  disliked: string[];
  cart: CartView;
  moment: { time: string; part_of_day: string; weather: string | null };
  pending: Pending | null;
  language: Language;
  /** The option cards under Genie's last reply. "The second one" and "Kadai Paneer is good" point at these. */
  on_screen: { dish_id: string; name: string; restaurant: string; price: number; spice_level: number }[];
  refused_cuisines: string[];
  /** Dishes Genie has already put forward in this chat, so "something else" means something else. */
  already_offered: string[];
  /** Foods in this message that no restaurant sells. */
  not_sold: string[];
  /** Food rules this message added to the profile, such as "peanut allergy". */
  just_saved: string[];
}

/** A preview the user has seen and not yet answered. */
export interface Pending {
  confirmation_id: string;
  total: number;
  stage: "first" | "second";
}

export interface Reply {
  text: string;
  calls: ToolCall[];
  usage: Usage;
  model: string;
  raw?: { model: string; parts: unknown[] };
}
export interface ToolSpec {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export interface Model {
  name: string;
  generate(input: {
    context: Context;
    history: Message[];
    tools: ToolSpec[];
    onText: (delta: string) => void;
    signal?: AbortSignal;
  }): Promise<Reply>;
}

/** One tool call as the browser shows it. */
export interface Step {
  id: string;
  name: string;
  args: object;
  ok?: boolean;
  code?: string;
  ms?: number;
  summary?: string;
}
/** One Genie reply as the browser draws it. It is saved, so a refresh shows the same thing. */
export interface GenieReply {
  kind: "genie";
  text: string;
  tools: Step[];
  preview?: Preview;
  options?: Options;
  order?: OrderView;
  /** The total, when an order above the limit needs a second yes. */
  ask_again?: number;
  /** Food rules saved from this message. */
  saved_rules?: string[];
  /** What they also want from another kitchen. A yes to the bill in this reply goes on with it. */
  second?: SecondOrder;
}
/** Dishes to choose from, and how many plates. One order is one kitchen, so they need an order of their own. */
export interface SecondOrder {
  dishes: Card[];
  quantity: number;
}

/** Events streamed to the browser during a turn. */
export type TurnEvent =
  | { type: "text"; delta: string }
  | { type: "corrected"; text: string } // the whole reply, after code put a price right
  | { type: "tool"; id: string; name: string; args: object }
  | { type: "tool_done"; id: string; ok: boolean; code?: string; ms: number; summary: string }
  | { type: "cart"; cart: CartView }
  | { type: "preview"; preview: Preview }
  | { type: "order"; order: OrderView }
  | ({ type: "options" } & Options)
  | { type: "ask_again"; total: number }
  | { type: "saved_rules"; rules: string[] }
  | { type: "done"; model: string; usage: Usage; tool_calls: number; ms: number }
  | { type: "error"; message: string };
