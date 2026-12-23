// One saved chat per user: what the model sees, what the browser draws, and the bill waiting for a yes.
import { pool, row } from "../db";
import { baseName } from "../domain/pivot";
import type { GenieReply, Message, Pending } from "./types";

export type TimelineItem = { kind: "user"; text: string } | GenieReply;
export interface Conversation {
  history: Message[];
  timeline: TimelineItem[];
  pending: Pending | null;
}

const HISTORY_LIMIT = 40;
const TIMELINE_LIMIT = 60;

export async function loadConversation(userId: string): Promise<Conversation> {
  const saved = await row<Conversation>(pool, "SELECT history, timeline, pending FROM conversations WHERE user_id = $1", [
    userId,
  ]);
  return saved ?? { history: [], timeline: [], pending: null };
}

export const clearConversation = (userId: string) => pool.query("DELETE FROM conversations WHERE user_id = $1", [userId]);

export async function saveConversation(userId: string, { history, timeline, pending }: Conversation) {
  await pool.query(
    `INSERT INTO conversations (user_id, turn, history, timeline, pending) VALUES ($1, 1, $2, $3, $4)
     ON CONFLICT (user_id) DO UPDATE SET turn = conversations.turn + 1, history = $2, timeline = $3, pending = $4, updated_at = now()`,
    [
      userId,
      JSON.stringify(recent(history)),
      JSON.stringify(timeline.slice(-TIMELINE_LIMIT)),
      pending && JSON.stringify(pending),
    ],
  );
}

/** The bill was printed again outside the chat, for example after a tap on "+". A "yes" now means this one. */
export async function setPending(userId: string, pending: Pending) {
  await pool.query(
    `INSERT INTO conversations (user_id, pending) VALUES ($1, $2)
     ON CONFLICT (user_id) DO UPDATE SET pending = $2, updated_at = now()`,
    [userId, JSON.stringify(pending)],
  );
}

/** Keeps recent history, and always starts at a user message, so no tool result loses its call. */
function recent(history: Message[]): Message[] {
  if (history.length <= HISTORY_LIMIT) return history;
  const next = history.findIndex((m, i) => i >= history.length - HISTORY_LIMIT && m.role === "user");
  return history.slice(next === -1 ? history.findLastIndex((m) => m.role === "user") : next);
}

/** Every dish already put forward in this chat, so "something else" means something else. */
export const offeredBefore = (timeline: TimelineItem[]) => [
  ...new Set(
    timeline
      .flatMap((t) =>
        t.kind === "genie"
          ? [...(t.options?.items ?? []).map((c) => c.dish_name), ...(t.preview?.items ?? []).map((i) => i.name)]
          : [],
      )
      .map(baseName),
  ),
];
