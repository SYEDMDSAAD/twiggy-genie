// Twiggy Pass: how far one assistant is trusted to order without asking.
// Trust goes up only when the person taps "yes", and comes down by itself. An assistant can never change its own.
import { randomBytes } from "node:crypto";
import { pool, row, rows, tx, type Db } from "../db";
import { HIGH_VALUE_LIMIT } from "./policy";
import { DomainError, type User } from "./types";

export const MOST_TRUST = 500; // rupees per order. Above this a person always decides.
const ORDERS_TO_EARN = 3;
const MAX_PASSES = 10;
const MINUTES_BETWEEN = 30;

export interface Pass {
  id: string;
  name: string;
  /** The most one order may cost without asking. Null means: ask every time. */
  max_order: number | null;
  streak: number;
  note: string | null;
  stopped_at: Date | null;
}

export interface Recent {
  spent_today: number;
  last_order_at: Date | null;
}

/**
 * The whole decision in one place: null means this assistant may order now. Anything else is why the person has to look first,
 * in words they will read. Pure, so every rule can be tested without a database.
 */
export function whyAsk(
  pass: Pick<Pass, "name" | "max_order">,
  bill: { total: number; unchecked: string[] },
  recent: Recent,
  now: Date,
) {
  const { name, max_order: max } = pass;
  if (max === null) return `${name} asks you before every order.`;
  if (bill.total > HIGH_VALUE_LIMIT) return `Orders above ₹${HIGH_VALUE_LIMIT} always need you.`;
  if (bill.total > max) return `₹${bill.total} is above the ₹${max} that ${name} may spend without asking.`;
  if (recent.spent_today + bill.total > max * 2)
    return `With this, ${name} would have spent ₹${recent.spent_today + bill.total} alone today. It may spend ₹${max * 2} a day without asking.`;
  if (recent.last_order_at && now.getTime() - recent.last_order_at.getTime() < MINUTES_BETWEEN * 60_000)
    return `${name} already ordered in the last ${MINUTES_BETWEEN} minutes.`;
  if (bill.unchecked.length)
    return `Our menus have no data on ${bill.unchecked.join(", ").replaceAll("_", " ")}, so please check this one.`;
  return null;
}

/** After three approvals in a row, the next step up: the dearest of the last three bills, rounded up. */
export function nextLimit(pass: Pick<Pass, "max_order" | "streak">, lastTotals: number[]): number | null {
  if (pass.streak < ORDERS_TO_EARN || lastTotals.length < ORDERS_TO_EARN) return null;
  const next = Math.min(MOST_TRUST, Math.ceil(Math.max(...lastTotals.slice(0, ORDERS_TO_EARN)) / 10) * 10);
  return next > (pass.max_order ?? 0) ? next : null;
}

/**
 * What this assistant ordered alone lately. Orders that the person approved are the person's own decision, so they don't use up
 * its allowance, and cancelled orders cost nothing. The day is an Indian day.
 */
async function recentOrders(db: Db, passId: string, now: Date): Promise<Recent> {
  return (await row<Recent>(
    db,
    `SELECT COALESCE(sum(o.total) FILTER (WHERE (o.placed_at AT TIME ZONE 'Asia/Kolkata')::date = ($2::timestamptz AT TIME ZONE 'Asia/Kolkata')::date), 0)::int
       AS spent_today, max(o.placed_at) AS last_order_at
     FROM orders o JOIN confirmations c ON c.id = o.confirmation_id
     WHERE o.pass_id = $1 AND c.ask_reason IS NULL AND o.cancelled_at IS NULL AND o.placed_at > $2::timestamptz - interval '2 days'`,
    [passId, now],
  ))!;
}

/** Holds the pass while it decides, so that two orders at the same moment can't both fit under one limit. */
export async function askReason(db: Db, passId: string, user: User, total: number, now: Date): Promise<string | null> {
  const pass = await row<Pass>(db, "SELECT * FROM passes WHERE id = $1 FOR UPDATE", [passId]);
  if (!pass || pass.stopped_at) throw new DomainError("PASS_STOPPED", "The user disconnected this assistant, so it can't order.");
  return whyAsk(pass, { total, unchecked: user.unverified_allergens }, await recentOrders(db, passId, now), now);
}

/** An assistant's name comes from outside, so it is only ever shown as short, plain text. */
export const cleanName = (name = "") =>
  name
    .replace(/[^\p{L}\p{M}\p{N} .'()&-]/gu, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 40) || "My assistant";

/** Also asked on the sign-in page, so nobody hears about it only after they said yes. */
export async function roomForPass(userId: string) {
  const { n } = (await row<{ n: number }>(
    pool,
    "SELECT count(*)::int AS n FROM passes WHERE user_id = $1 AND stopped_at IS NULL",
    [userId],
  ))!;
  if (n >= MAX_PASSES)
    throw new DomainError(
      "TOO_MANY_PASSES",
      `You have ${MAX_PASSES} assistants connected. Stop one that you don't use, on the Connect page.`,
    );
}

export async function createPass(userId: string, name: string | undefined, maxOrder: number | null): Promise<string> {
  await roomForPass(userId);
  const id = `pas_${randomBytes(9).toString("base64url")}`;
  await pool.query("INSERT INTO passes (id, user_id, name, max_order) VALUES ($1,$2,$3,$4)", [
    id,
    userId,
    cleanName(name),
    maxOrder && Math.min(maxOrder, MOST_TRUST),
  ]);
  return id;
}

/** One more order the person approved exactly as the assistant asked for it. */
export const earnTrust = (db: Db, passId: string) => db.query("UPDATE passes SET streak = streak + 1 WHERE id = $1", [passId]);

/** Back to asking every time. The note tells the person why. */
export const loseTrust = (db: Db, passId: string, note: string) =>
  db.query("UPDATE passes SET max_order = NULL, streak = 0, note = $2 WHERE id = $1 AND stopped_at IS NULL", [passId, note]);

const LAST_TOTALS = `ARRAY(SELECT o.total FROM orders o WHERE o.pass_id = p.id AND o.cancelled_at IS NULL ORDER BY o.placed_at DESC LIMIT ${ORDERS_TO_EARN})`;

export type PassView = Awaited<ReturnType<typeof listPasses>>[number];
export async function listPasses(user: User, now = new Date()) {
  const list = await rows<Pass & { last_totals: number[]; orders: number; last_used: Date | null }>(
    pool,
    `SELECT p.*, ${LAST_TOTALS} AS last_totals, (SELECT count(*)::int FROM orders o WHERE o.pass_id = p.id) AS orders,
       (SELECT max(created_at) FROM tool_calls c WHERE c.pass_id = p.id) AS last_used
     FROM passes p WHERE p.user_id = $1 AND p.stopped_at IS NULL ORDER BY p.created_at DESC`,
    [user.id],
  );
  return Promise.all(
    list.map(async (p) => ({
      id: p.id,
      name: p.name,
      max_order: p.max_order,
      streak: Math.min(p.streak, ORDERS_TO_EARN),
      note: p.note,
      orders: p.orders,
      spent_today: (await recentOrders(pool, p.id, now)).spent_today,
      last_used: p.last_used?.toISOString() ?? null,
      offer: nextLimit(p, p.last_totals),
    })),
  );
}

export type PassAction = "stop" | "accept" | "later" | "ask";
/** The person's own taps on a pass. The new limit is worked out here, never taken from the request. */
export async function changePass(user: User, id: string, action: PassAction) {
  await tx(async (db) => {
    const pass = await row<Pass & { last_totals: number[] }>(
      db,
      `SELECT p.*, ${LAST_TOTALS} AS last_totals FROM passes p WHERE p.id = $1 AND p.user_id = $2 AND p.stopped_at IS NULL FOR UPDATE OF p`,
      [id, user.id],
    );
    if (!pass) throw new DomainError("PASS_NOT_FOUND", "That assistant isn't connected.");
    if (action === "stop") {
      await db.query("UPDATE passes SET stopped_at = now() WHERE id = $1", [id]);
      await db.query("DELETE FROM tokens WHERE pass_id = $1", [id]);
    } else if (action === "accept") {
      const next = nextLimit(pass, pass.last_totals);
      if (!next) throw new DomainError("NO_OFFER", "There is nothing to accept yet.");
      await db.query("UPDATE passes SET max_order = $2, streak = 0, note = NULL WHERE id = $1", [id, next]);
    } else if (action === "later") await db.query("UPDATE passes SET streak = 0 WHERE id = $1", [id]);
    else await db.query("UPDATE passes SET max_order = NULL, streak = 0, note = NULL WHERE id = $1", [id]);
  });
  return listPasses(user);
}
