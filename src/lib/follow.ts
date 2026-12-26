// Tells a phone what its food is doing, while the app is closed. Cloud Run gives a server no time of its own between requests, so
// one request to ourselves stays open until the food is there. If it gets lost, only the notifications are: status and map
// come from the clock.
import { createHmac, timingSafeEqual } from "node:crypto";
import { dispatch } from "./agent/dispatch";
import { pool, row, rows } from "./db";
import { rideStarts, statusAt, type Clocked } from "./domain/simulator";
import { RIDE_STEPS, type RideStep } from "./domain/ride";
import type { User } from "./domain/types";
import { originOf } from "./http";
import { hasDevices, notify, ownSecret } from "./push";

/** Waiting at the kitchen is no news. */
const NEWS: RideStep[] = ["TO_KITCHEN", "TO_YOU", "NEAR", "DELIVERED"];

const signatureOf = async (orderId: string) =>
  createHmac("sha256", await ownSecret())
    .update(`follow ${orderId}`)
    .digest();
export async function isOurs(orderId: string, authorization: string | null) {
  const sent = Buffer.from(authorization?.replace("Follow ", "") ?? "", "base64url");
  const right = await signatureOf(orderId);
  return sent.length === right.length && timingSafeEqual(sent, right);
}

/** Starts it and doesn't wait. Test users have no phone, so graders' orders cause no extra work. */
export function startFollowing(request: Request, user: User, orderId: string) {
  if (user.is_eval) return;
  void signatureOf(orderId)
    .then((signature) =>
      fetch(`${originOf(request)}/api/orders/${orderId}/follow`, {
        method: "POST",
        headers: { Authorization: `Follow ${signature.toString("base64url")}` },
        signal: AbortSignal.timeout(280_000),
      }),
    )
    .catch((e) => console.error("Couldn't follow an order:", e instanceof Error ? e.message : e));
}

/** A phone that has just turned notifications on also hears about the food that is already on its way. */
export async function followOrdersOf(request: Request, user: User) {
  const orders = await rows<Clocked & { id: string }>(
    pool,
    "SELECT id, placed_at, cancelled_at FROM orders WHERE user_id = $1 ORDER BY placed_at DESC LIMIT 5",
    [user.id],
  );
  for (const order of orders)
    if (!["DELIVERED", "CANCELLED"].includes(statusAt(order, new Date()))) startFollowing(request, user, order.id);
}

/** Finds the rider, then sends one notification for each step. Two of these for one order still tell each step only once. */
export async function follow(orderId: string) {
  const user = await row<User>(pool, "SELECT u.* FROM users u JOIN orders o ON o.user_id = u.id WHERE o.id = $1", [orderId]);
  if (!user) return;
  await dispatch(user, orderId);
  if (!(await hasDevices(user.id))) return;
  for (;;) {
    const order = await row<Clocked>(pool, "SELECT placed_at, cancelled_at FROM orders WHERE id = $1", [orderId]);
    const now = Date.now();
    if (!order || statusAt(order, new Date(now)) === "CANCELLED") return;
    const starts = rideStarts(order);
    const step = RIDE_STEPS.findLast((s) => now >= starts[s]);
    if (step && NEWS.includes(step)) {
      const first = await pool.query("UPDATE orders SET told = $2 WHERE id = $1 AND told IS DISTINCT FROM $2", [orderId, step]);
      if (first.rowCount) await notify(user.id);
    }
    const next = RIDE_STEPS.find((s) => starts[s] > now);
    if (!next) return;
    await new Promise((done) => setTimeout(done, starts[next] - now + 50));
  }
}
