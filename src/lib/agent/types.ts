import type { Language } from "./language";

export interface ToolCall { id: string; name: string; args: Record<string, any> }
export interface Usage { input: number; output: number }

/** Conversation history in our own format, so it isn't tied to one model provider. */
export type Message =
  | { role: "user"; text: string }
  | { role: "assistant"; text: string; calls: ToolCall[]; raw?: { model: string; parts: unknown[] } }
  | { role: "tool"; id: string; name: string; ok: boolean; data: any };

/** What Genie knows at the start of a turn. */
export interface Context {
  profile: { name: string; diet: string; allergens: string[]; unverified_allergens: string[]; city: string; address: string; default_budget: number };
  usual: { dish_id: string; name: string; restaurant_name: string; price: number; times: number } | null;
  cart: { restaurant: { id: string; name: string } | null; items: { dish_id: string; name: string; quantity: number; price: number; spice_level: number }[]; total: number };
  moment: { time: string; part_of_day: string; weather: string | null };
  pending: Pending | null;
  language: Language;
  /** The option cards under Genie's last reply. "The second one" and "Kadai Paneer is good" point at these. */
  on_screen: { dish_id: string; name: string; restaurant: string; price: number; spice_level: number }[];
  refused_cuisines: string[];
  /** Dishes Genie has already put forward in this chat, so "something else" means something else. */
  already_offered: string[];
  dishes: { city: string; in_your_city: string[]; only_in_other_cities: string[] };
}

/** A preview the user has seen and not yet answered. */
export interface Pending { confirmation_id: string; total: number; stage: "first" | "second" }

export interface Reply { text: string; calls: ToolCall[]; usage: Usage; model: string; raw?: { model: string; parts: unknown[] } }
export interface ToolSpec { name: string; description: string; inputSchema: Record<string, unknown> }

export interface Model {
  name: string;
  generate(input: { context: Context; history: Message[]; tools: ToolSpec[]; onText: (delta: string) => void; signal?: AbortSignal }): Promise<Reply>;
}

/** Events streamed to the browser during a turn. */
export type TurnEvent =
  | { type: "text"; delta: string }
  | { type: "tool"; id: string; name: string; args: object }
  | { type: "tool_done"; id: string; ok: boolean; code?: string; ms: number; summary: string }
  | { type: "cart"; cart: any } | { type: "preview"; preview: any } | { type: "order"; order: any }
  | { type: "options"; kind: "matches" | "alternatives"; items: any[] }
  | { type: "done"; model: string; usage: Usage; tool_calls: number; ms: number }
  | { type: "error"; message: string };
