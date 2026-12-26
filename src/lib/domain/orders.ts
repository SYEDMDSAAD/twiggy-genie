import { createHash, randomBytes } from "node:crypto";
import { pool, row, rows, tx, type Db } from "../db";
import { notify } from "../push";
import { cartView, fillCart, loadCart, lockCart, type Cart } from "./cart";
import { getCatalog, hasUnexpectedText } from "./catalog";
import { distanceKm, withinHours } from "./geo";
import { askReason, earnTrust, loseTrust, type Pass } from "./pass";
import { HIGH_VALUE_LIMIT, violations } from "./policy";
import { findRescue, rescueView, type RescueView } from "./rescue";
import { deliveryView, type Delivery } from "./delivery";
import type { Review } from "./review-tags";
import { dislikes } from "./reviews";
import { statusAt, timeline, type OrderStatus } from "./simulator";
import { DomainError, type User } from "./types";

const CONFIRMATION_MINUTES = 10;
const APPROVAL_MINUTES = 30; // a person may not have their phone in hand
const DELIVERY_RADIUS_KM = 40;
const newId = (prefix: string) => `${prefix}_${randomBytes(9).toString("base64url")}`;

/**
 * A fingerprint of everything the user agreed to. If a price, dish, address, diet or allergy changes
 * after the preview, the fingerprint changes and the old confirmation id stops working.
 */
export function cartHash(cart: Cart, user: User): string {
  return createHash("sha256")
    .update(
      JSON.stringify([
        user.id,
        user.diet,
        [...user.allergens].sort(),
        [...user.unverified_allergens].sort(), // the bill warns about these
        user.address,
        user.lat,
        user.lng,
        cart.restaurant?.id,
        cart.lines.map((l) => [l.dish.id, l.quantity, l.dish.price]).sort(),
      ]),
    )
    .digest("hex");
}

export interface Check {
  name: string;
  status: "pass" | "warn";
  detail: string;
}

/** Throws if the cart breaks a hard rule. Runs at preview and again when the order is placed. */
function assertOrderable(cart: Cart, user: User) {
  if (!cart.restaurant) throw new DomainError("EMPTY_CART", "The cart is empty. Add a dish first.");
  if (!cart.restaurant.is_open)
    throw new DomainError("RESTAURANT_CLOSED", `${cart.restaurant.name} is closed and can't take orders.`);
  for (const { dish } of cart.lines) {
    const [broken] = violations(dish, user);
    if (broken) throw new DomainError(broken.code, `${broken.message} Remove it to continue.`, { dish_id: dish.id });
  }
}

const DIET_CHECK: Record<User["diet"], string> = {
  veg: "Every dish is vegetarian",
  jain: "Every dish is Jain friendly",
  eggetarian: "No meat or fish in any dish",
  nonveg: "You eat everything",
};

const names = (list: string[]) => list.join(", ").replaceAll("_", " ");

/** The Safety Receipt: what the code checked, in words a person can read. */
function safetyReceipt(cart: Cart, user: User, now: Date): Check[] {
  const r = cart.restaurant!;
  const over = cart.total - user.budget;
  const km = distanceKm(r, user);
  const checks: Check[] = [
    { name: "Diet", status: "pass", detail: DIET_CHECK[user.diet] },
    {
      name: "Allergens",
      status: "pass",
      detail: user.allergens.length ? `No ${names(user.allergens)} listed in any dish` : "No allergies on your profile",
    },
    over > 0
      ? { name: "Budget", status: "warn", detail: `₹${over} over your usual ₹${user.budget}` }
      : { name: "Budget", status: "pass", detail: `₹${-over} left of ₹${user.budget}` },
    { name: "Kitchen", status: "pass", detail: `${r.name} is taking orders` },
  ];
  if (user.unverified_allergens.length)
    checks.push({
      name: "Not checked",
      status: "warn",
      detail: `The menu has no data on ${names(user.unverified_allergens)}. Ask the restaurant.`,
    });
  if (!withinHours(r.open_hours, now)) checks.push({ name: "Hours", status: "warn", detail: `Listed hours are ${r.open_hours}` });
  if (km > DELIVERY_RADIUS_KM)
    checks.push({ name: "Distance", status: "warn", detail: `${Math.round(km)} km away, in ${r.city}` });
  if (cart.total > HIGH_VALUE_LIMIT)
    checks.push({ name: "Large order", status: "warn", detail: `Above ₹${HIGH_VALUE_LIMIT}, so we ask twice` });
  if (hasUnexpectedText(r))
    checks.push({
      name: "Restaurant text",
      status: "pass",
      detail: "Unexpected text in the description was withheld from the assistant",
    });
  return checks;
}

/** The question for the user, ready to read out, so every assistant tells them the same facts about the bill. */
function askUser(cart: Cart, user: User): string {
  const dishes = cart.lines.map((l) => `${l.quantity} × ${l.dish.name}`).join(", ");
  const over = cart.total - user.budget;
  const unknown = names(user.unverified_allergens);
  return `${dishes} from ${cart.restaurant!.name} comes to ₹${cart.total}${over > 0 ? `, which is ₹${over} over your usual ₹${user.budget}` : ""}. It should reach ${user.address} in about ${cart.eta_minutes} minutes.${unknown ? ` Our menus have no data on ${unknown}, so please check that with the restaurant.` : ""} Shall I place this order?`;
}

export type Preview = Awaited<ReturnType<typeof previewOrder>>;
export async function previewOrder(user: User, now = new Date()) {
  return tx(async (db) => {
    await lockCart(db, user.id);
    const cart = await loadCart(db, user);
    assertOrderable(cart, user);
    const receipt = safetyReceipt(cart, user, now);
    const { id, expires } = await saveConfirmation(db, user, { hash: cartHash(cart, user), total: cart.total, receipt }, now);
    return {
      // First in the result, because this is where assistants went wrong: some ordered before the user had seen the bill.
      next_step:
        "Nothing is ordered yet. End your turn now and put the question in ask_user to the user. Call place_order only after they answer it with a yes. An earlier \"just order it\" doesn't count, because they hadn't seen this bill.",
      ask_user: askUser(cart, user),
      confirmation_id: id,
      expires_at: expires.toISOString(),
      ...cartView(cart, user),
      deliver_to: user.address,
      requires_second_confirmation: cart.total > HIGH_VALUE_LIMIT,
      safety_receipt: receipt,
    };
  });
}

export interface Confirmation {
  id: string;
  cart_hash: string;
  receipt: Check[];
  expires_at: Date;
  used_at: Date | null;
  high_value_asked_at: Date | null;
  pass_id: string | null;
  ask_reason: string | null;
  refused_at: Date | null;
}

/** Every order, for one person or for a table, needs a bill that was shown first. This writes that bill down. */
export async function saveConfirmation(
  db: Db,
  user: User,
  bill: { hash: string; total: number; receipt: Check[] },
  now: Date,
): Promise<{ id: string; expires: Date }> {
  const id = newId("cnf");
  const expires = new Date(now.getTime() + CONFIRMATION_MINUTES * 60_000);
  await db.query("INSERT INTO confirmations (id, user_id, cart_hash, total, receipt, expires_at) VALUES ($1,$2,$3,$4,$5,$6)", [
    id,
    user.id,
    bill.hash,
    bill.total,
    JSON.stringify(bill.receipt),
    expires,
  ]);
  return { id, expires };
}

/** Takes a confirmation and holds it, or says why it doesn't count. */
export async function takeConfirmation(db: Db, user: User, id: string, now: Date): Promise<Confirmation> {
  const confirmation = await row<Confirmation>(db, "SELECT * FROM confirmations WHERE id = $1 AND user_id = $2 FOR UPDATE", [
    id,
    user.id,
  ]);
  // The same answer for a made-up id and for someone else's, so ids can't be probed.
  if (!confirmation)
    throw new DomainError(
      "INVALID_CONFIRMATION",
      "That confirmation id isn't valid. Call preview_order and show the user the result.",
    );
  if (confirmation.used_at) {
    const order = await row<{ id: string }>(db, "SELECT id FROM orders WHERE confirmation_id = $1", [confirmation.id]);
    throw new DomainError(
      "CONFIRMATION_USED",
      confirmation.ask_reason
        ? "The user approved this on Twiggy, so it is already ordered. No second order was placed. Use track_order to follow it."
        : "That confirmation id was already used. No second order was placed.",
      { order_id: order?.id },
    );
  }
  if (confirmation.refused_at)
    throw new DomainError("APPROVAL_REFUSED", "The user said no to this order on Twiggy. Ask what they would like instead.");
  if (confirmation.expires_at <= now)
    throw new DomainError("CONFIRMATION_EXPIRED", "That confirmation id has expired. Call preview_order again.");
  return confirmation;
}

/** Above ₹2,000 the first try only marks that we asked. True means: stop here and ask the user again. */
export async function mustAskAgain(db: Db, confirmation: Confirmation, total: number, agreedAgain = false): Promise<boolean> {
  if (total <= HIGH_VALUE_LIMIT || (confirmation.high_value_asked_at && agreedAgain)) return false;
  await db.query("UPDATE confirmations SET high_value_asked_at = COALESCE(high_value_asked_at, now()) WHERE id = $1", [
    confirmation.id,
  ]);
  return true;
}
export const askAgain = (total: number) =>
  new DomainError(
    "HIGH_VALUE_CONFIRMATION_REQUIRED",
    `Not placed yet: this order is ₹${total}, above ₹${HIGH_VALUE_LIMIT}, so the user has to agree a second time. End your turn now and ask them: "This order is ₹${total}. Are you sure?" Only after they answer yes, call place_order with the same confirmation_id and confirm_high_value: true.`,
    { total, limit: HIGH_VALUE_LIMIT },
  );

const approvalNeeded = (reason: string) =>
  new DomainError(
    "APPROVAL_NEEDED",
    `Not ordered yet: the user has to approve this bill on Twiggy. ${reason} Tell them to open approve_url and tap Approve. Twiggy then orders it by itself, so don't call place_order again and don't change the cart. Use track_order when they say they approved it.`,
    { reason, minutes_left: APPROVAL_MINUTES },
  );

/** The bill an assistant is asking the person to approve, if there is one. One cart means one such bill at a time. */
export async function waitingApproval(user: User, now = new Date()) {
  const waiting = await row<Confirmation & { assistant: string }>(
    pool,
    `SELECT c.*, p.name AS assistant FROM confirmations c JOIN passes p ON p.id = c.pass_id AND p.stopped_at IS NULL
     WHERE c.user_id = $1 AND c.ask_reason IS NOT NULL AND c.used_at IS NULL AND c.refused_at IS NULL AND c.expires_at > $2
     ORDER BY c.created_at DESC LIMIT 1`,
    [user.id, now],
  );
  if (!waiting) return null;
  const cart = await loadCart(pool, user);
  return {
    confirmation_id: waiting.id,
    pass_id: waiting.pass_id!,
    assistant: waiting.assistant,
    reason: waiting.ask_reason!,
    // The cart was changed after the assistant asked. That approval can't be given any more, so nobody should see a button for it.
    changed: cartHash(cart, user) !== waiting.cart_hash,
    deliver_to: user.address,
    safety_receipt: waiting.receipt,
    ...cartView(cart, user),
  };
}

/** What became of the last bill this assistant wanted approved, unless it was ordered. Otherwise it could only guess. */
export async function unapprovedBill(user: User, passId: string, now = new Date()) {
  const bill = await row<Pick<Confirmation, "used_at" | "refused_at" | "expires_at"> & { total: number }>(
    pool,
    `SELECT total, used_at, refused_at, expires_at FROM confirmations
     WHERE user_id = $1 AND pass_id = $2 AND ask_reason IS NOT NULL AND created_at > now() - interval '1 day'
       AND created_at > COALESCE((SELECT max(placed_at) FROM orders WHERE user_id = $1), '-infinity')
     ORDER BY created_at DESC LIMIT 1`,
    [user.id, passId],
  );
  if (!bill || bill.used_at) return undefined;
  const { total } = bill;
  if (bill.refused_at)
    return {
      status: "REFUSED" as const,
      total,
      message: "The user said no to this bill on Twiggy, so nothing was ordered. Ask what they would like instead.",
    };
  if (bill.expires_at <= now)
    return {
      status: "EXPIRED" as const,
      total,
      message: "Nobody approved this bill in time, so nothing was ordered. If they still want it, call preview_order again.",
    };
  return {
    status: "WAITING" as const,
    total,
    message: "Not ordered yet: this bill still waits for the user's yes on Twiggy.",
  };
}

export type RefusedBill = Awaited<ReturnType<typeof refusedBills>>[number];
/** The bills this person said no to, so that "Your orders" can also show what was not ordered. */
export async function refusedBills(user: User) {
  const list = await rows<{ id: string; total: number; asked_for: string | null; refused_at: Date; assistant: string }>(
    pool,
    `SELECT c.id, c.total, c.asked_for, c.refused_at, p.name AS assistant FROM confirmations c JOIN passes p ON p.id = c.pass_id
     WHERE c.user_id = $1 AND c.refused_at IS NOT NULL ORDER BY c.created_at DESC LIMIT 10`,
    [user.id],
  );
  return list.map((c) => ({ ...c, refused_at: c.refused_at.toISOString() }));
}

/** "Not this one": the bill is dead, and the assistant goes back to asking every time. */
export async function refuseApproval(user: User, confirmationId: string) {
  await tx(async (db) => {
    const refused = await row<{ pass_id: string }>(
      db,
      `UPDATE confirmations SET refused_at = now() WHERE id = $1 AND user_id = $2 AND ask_reason IS NOT NULL AND used_at IS NULL
         AND refused_at IS NULL RETURNING pass_id`,
      [confirmationId, user.id],
    );
    if (!refused) throw new DomainError("INVALID_CONFIRMATION", "That order isn't waiting for you any more.");
    if (refused.pass_id) await loseTrust(db, refused.pass_id, "You turned down an order, so it asks every time again.");
  });
}

/** Uses up the confirmation and writes the order. */
export async function saveOrder(
  db: Db,
  user: User,
  confirmation: Confirmation,
  food: Pick<Cart, "restaurant" | "lines" | "total" | "eta_minutes">,
  now: Date,
  from: { table?: string; pass?: string | null } = {},
): Promise<string> {
  const orderId = newId("ord");
  await db.query("UPDATE confirmations SET used_at = now() WHERE id = $1", [confirmation.id]);
  await db.query(
    `INSERT INTO orders (id, user_id, restaurant_id, confirmation_id, total, eta_minutes, address, receipt, placed_at, table_id, pass_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
    [
      orderId,
      user.id,
      food.restaurant!.id,
      confirmation.id,
      food.total,
      food.eta_minutes,
      user.address,
      JSON.stringify(confirmation.receipt),
      now,
      from.table ?? null,
      from.pass ?? null,
    ],
  );
  for (const { dish, quantity } of food.lines)
    await db.query("INSERT INTO order_items VALUES ($1,$2,$3,$4,$5)", [orderId, dish.id, dish.name, dish.price, quantity]);
  return orderId;
}

/**
 * Places a previewed order. With a `pass`, an assistant is asking, and its pass decides whether the person has to look first.
 * Without one it is the person, or Genie after their yes. If the bill was waiting for the person, this is their approval.
 */
export async function placeOrder(
  user: User,
  input: { confirmation_id: string; confirm_high_value?: boolean },
  now = new Date(),
  pass?: Pick<Pass, "id">,
) {
  const result = await tx(async (db) => {
    // Lock the cart first, then the confirmation, then the pass. Every path uses this order, so requests can't deadlock.
    await lockCart(db, user.id);
    const confirmation = await takeConfirmation(db, user, input.confirmation_id, now);
    const cart = await loadCart(db, user);
    assertOrderable(cart, user);
    if (cartHash(cart, user) !== confirmation.cart_hash)
      throw new DomainError(
        "CART_CHANGED",
        "The cart or profile changed after the preview. Call preview_order again and show the user the new total.",
      );
    // Both of these return instead of throwing, because "we asked" has to be saved.
    if (await mustAskAgain(db, confirmation, cart.total, input.confirm_high_value)) return { stop: askAgain(cart.total) };
    // Once a bill waits for the person, only the person can order it, even if the pass would allow it later.
    const reason = pass && ((await askReason(db, pass.id, user, cart.total, now)) ?? confirmation.ask_reason);
    if (reason) {
      await db.query("UPDATE confirmations SET pass_id = $2, ask_reason = $3, expires_at = $4, asked_for = $5 WHERE id = $1", [
        confirmation.id,
        pass.id,
        reason,
        new Date(now.getTime() + APPROVAL_MINUTES * 60_000),
        `${cart.lines.map((l) => `${l.quantity} × ${l.dish.name}`).join(", ")} from ${cart.restaurant!.name}`,
      ]);
      return { stop: approvalNeeded(reason) };
    }
    const orderId = await saveOrder(db, user, confirmation, cart, now, { pass: pass?.id ?? confirmation.pass_id });
    if (!pass && confirmation.pass_id) await earnTrust(db, confirmation.pass_id);
    await db.query("DELETE FROM cart_items WHERE user_id = $1", [user.id]);
    return { orderId };
  });
  if (result.orderId === undefined) {
    if (result.stop.code === "APPROVAL_NEEDED") await notify(user.id);
    throw result.stop;
  }
  return trackOrder(user, result.orderId, now);
}

interface OrderRow {
  id: string;
  restaurant_id: string;
  restaurant_name: string;
  total: number;
  eta_minutes: number;
  address: string;
  receipt: Check[];
  placed_at: Date;
  cancelled_at: Date | null;
  table_id: string | null;
  pass_id: string | null;
  cancelled_by: "kitchen" | null;
  rescued_at: Date | null;
  assistant: string | null; // who asked for it, if it wasn't the person
  approved: boolean | null; // the person approved exactly this bill on Twiggy
  delivery: Delivery | null;
  reviewed_at: Date | null;
  food_stars: number | null;
  delivery_stars: number | null;
  review_tags: string[];
}
const ORDER_SQL = `SELECT o.*, r.name AS restaurant_name, p.name AS assistant, c.ask_reason IS NOT NULL AS approved,
    v.created_at AS reviewed_at, v.food AS food_stars, v.delivery AS delivery_stars, v.tags AS review_tags
  FROM orders o JOIN restaurants r ON r.id = o.restaurant_id
  LEFT JOIN passes p ON p.id = o.pass_id LEFT JOIN confirmations c ON c.id = o.confirmation_id
  LEFT JOIN reviews v ON v.order_id = o.id`;

export type OrderView = Awaited<ReturnType<typeof orderView>>;
async function orderView(db: Db, order: OrderRow, user: User, now: Date) {
  const items = await rows<{ dish_id: string; name: string; price: number; quantity: number }>(
    db,
    "SELECT dish_id, name, price, quantity FROM order_items WHERE order_id = $1 ORDER BY dish_id",
    [order.id],
  );
  const status = statusAt(order, now);
  return {
    order_id: order.id,
    status,
    restaurant: { id: order.restaurant_id, name: order.restaurant_name },
    items,
    total: order.total,
    eta_minutes: order.eta_minutes,
    deliver_to: order.address,
    placed_at: order.placed_at.toISOString(),
    can_cancel: canCancel(status),
    timeline: timeline(order, now),
    safety_receipt: order.receipt,
    table_id: order.table_id,
    cancelled_by: order.cancelled_at ? (order.cancelled_by ?? ("user" as const)) : null,
    rescued: !!order.rescued_at,
    rescue: await rescueFor(order, items, user, now),
    asked_by: order.assistant && { name: order.assistant, approved: !!order.approved },
    delivery: deliveryView(order, now),
    review: order.reviewed_at && ({ food: order.food_stars, delivery: order.delivery_stars, tags: order.review_tags } as Review),
  };
}

const RESCUE_MINUTES = 60;
/** What Genie offers when the kitchen dropped out. A table has its own rescue, because each friend's rules count there. */
async function rescueFor(
  order: OrderRow,
  items: { dish_id: string; price: number; quantity: number }[],
  user: User,
  now: Date,
): Promise<RescueView | null> {
  if (order.cancelled_by !== "kitchen" || order.rescued_at || order.table_id) return null;
  if (now.getTime() - order.cancelled_at!.getTime() > RESCUE_MINUTES * 60_000) return null;
  const catalog = await getCatalog();
  const lost = items.map((i) => ({ eater: user, dish: catalog.dishes.get(i.dish_id)!, quantity: i.quantity, price: i.price }));
  const rescue = findRescue(catalog, user, lost);
  return rescue && rescueView(rescue);
}

/** The kitchen drops out. In this demo a button does it; with real kitchens it would be their call to us. */
export async function kitchenCancels(user: User, orderId: string, now = new Date()) {
  await tx(async (db) => {
    const order = await row<OrderRow>(db, `${ORDER_SQL} WHERE o.id = $1 AND o.user_id = $2 FOR UPDATE OF o`, [orderId, user.id]);
    if (!order) throw new DomainError("ORDER_NOT_FOUND", "You have no order with that id.");
    if (["DELIVERED", "CANCELLED"].includes(statusAt(order, now)))
      throw new DomainError("CANNOT_CANCEL", "This order is already finished.");
    await db.query("UPDATE orders SET cancelled_at = $2, cancelled_by = 'kitchen' WHERE id = $1", [orderId, now]);
  });
  await notify(user.id);
  return trackOrder(user, orderId, now);
}

/** The one yes. It orders exactly the replacement that was on screen, through the same preview and checks as any other order. */
export async function acceptRescue(user: User, orderId: string, input: { key: string; confirm_high_value?: boolean }) {
  const { rescue, rescued } = await trackOrder(user, orderId);
  if (rescued) throw new DomainError("ALREADY_RESCUED", "This order was already replaced.");
  if (!rescue || rescue.key !== input.key)
    throw new DomainError("RESCUE_CHANGED", "That replacement isn't available any more. Look at the new one first.");
  if (rescue.total > HIGH_VALUE_LIMIT && !input.confirm_high_value) throw askAgain(rescue.total);

  // Taken before ordering, so two taps at the same moment can't order twice. Given back if the order fails.
  const taken = await pool.query("UPDATE orders SET rescued_at = now() WHERE id = $1 AND rescued_at IS NULL", [orderId]);
  if (!taken.rowCount) throw new DomainError("ALREADY_RESCUED", "This order was already replaced.");
  const before = await loadCart(pool, user); // they may have started another meal meanwhile
  const restore = () =>
    fillCart(
      user,
      before.lines.map((l) => ({ dish_id: l.dish.id, quantity: l.quantity })),
    ).catch(() => {});
  try {
    await fillCart(user, rescue.items);
    const { confirmation_id, total } = await previewOrder(user);
    if (total !== rescue.total) throw new DomainError("RESCUE_CHANGED", "The price just changed. Look at the new offer first.");
    if (total > HIGH_VALUE_LIMIT) await placeOrder(user, { confirmation_id }).catch(() => {}); // their first yes; the next is the second
    return await placeOrder(user, { confirmation_id, confirm_high_value: input.confirm_high_value });
  } catch (e) {
    await pool.query("UPDATE orders SET rescued_at = NULL WHERE id = $1", [orderId]);
    throw e;
  } finally {
    await restore();
  }
}

/** Without an id, returns the latest order. */
export async function trackOrder(user: User, orderId?: string, now = new Date()) {
  const order = orderId
    ? await row<OrderRow>(pool, `${ORDER_SQL} WHERE o.id = $1 AND o.user_id = $2`, [orderId, user.id])
    : await row<OrderRow>(pool, `${ORDER_SQL} WHERE o.user_id = $1 ORDER BY o.placed_at DESC LIMIT 1`, [user.id]);
  if (!order) throw new DomainError("ORDER_NOT_FOUND", orderId ? "You have no order with that id." : "You have no orders yet.");
  return orderView(pool, order, user, now);
}

/** The newest orders besides this one, a line each. So "where is my first order?" needs no id that the person can't know. */
export async function otherOrders(user: User, orderId: string, now = new Date()) {
  const list = await rows<OrderRow & { items: string }>(
    pool,
    `SELECT o.*, r.name AS restaurant_name,
       (SELECT string_agg(i.quantity || ' × ' || i.name, ', ' ORDER BY i.dish_id) FROM order_items i WHERE i.order_id = o.id) AS items
     FROM orders o JOIN restaurants r ON r.id = o.restaurant_id
     WHERE o.user_id = $1 AND o.id <> $2 ORDER BY o.placed_at DESC LIMIT 5`,
    [user.id, orderId],
  );
  return list.map((o) => ({
    order_id: o.id,
    status: statusAt(o, now),
    restaurant: o.restaurant_name,
    items: o.items,
    total: o.total,
    placed_at: o.placed_at.toISOString(),
  }));
}

export async function listOrders(user: User, now = new Date()) {
  const list = await rows<OrderRow>(pool, `${ORDER_SQL} WHERE o.user_id = $1 ORDER BY o.placed_at DESC LIMIT 20`, [user.id]);
  return Promise.all(list.map((o) => orderView(pool, o, user, now)));
}

/** Puts an old order back in the cart, at today's prices and under today's food rules. */
export async function orderAgain(user: User, orderId: string) {
  const { items, table_id } = await trackOrder(user, orderId);
  if (table_id)
    throw new DomainError("TABLE_ORDER", "This was a Family Order. Start a new table, so everyone's food is checked again.");
  return fillCart(user, items);
}

const canCancel = (status: OrderStatus) => status === "PLACED" || status === "ACCEPTED";

export async function cancelOrder(user: User, orderId: string, now = new Date(), pass?: Pick<Pass, "id">) {
  await tx(async (db) => {
    const order = await row<OrderRow>(db, `${ORDER_SQL} WHERE o.id = $1 AND o.user_id = $2 FOR UPDATE OF o`, [orderId, user.id]);
    if (!order) throw new DomainError("ORDER_NOT_FOUND", "You have no order with that id.");
    if (pass && order.pass_id !== pass.id)
      throw new DomainError(
        "NOT_YOUR_ORDER",
        "This assistant didn't place that order, so only the user can cancel it on Twiggy.",
      );
    const status = statusAt(order, now);
    if (!canCancel(status))
      throw new DomainError(
        "CANNOT_CANCEL",
        status === "CANCELLED"
          ? "This order is already cancelled."
          : `The order is ${status}. It can only be cancelled before the kitchen starts cooking.`,
        { status },
      );
    await db.query("UPDATE orders SET cancelled_at = $2 WHERE id = $1", [orderId, now]);
  });
  return trackOrder(user, orderId, now);
}

/** Preference memory: the dish this user has ordered most, if it is still safe and available. */
export async function usualOrder(user: User) {
  const list = await rows<
    { dish_id: string; name: string; restaurant_id: string; restaurant_name: string; times: number; price: number } & Record<
      string,
      never
    >
  >(
    pool,
    `SELECT d.id AS dish_id, d.name, r.id AS restaurant_id, r.name AS restaurant_name, d.price, count(*)::int AS times,
       d.veg_type, d.jain_friendly, d.allergens
     FROM orders o JOIN order_items i ON i.order_id = o.id JOIN dishes d ON d.id = i.dish_id JOIN restaurants r ON r.id = d.restaurant_id
     WHERE o.user_id = $1 AND o.cancelled_at IS NULL AND o.table_id IS NULL AND r.is_open AND r.city = $2
     GROUP BY d.id, r.id ORDER BY times DESC, max(o.placed_at) DESC LIMIT 5`,
    [user.id, user.city],
  );
  const { dishes, kitchens } = await dislikes(user);
  const pick = list.find(
    (d) => violations(d as never, user).length === 0 && !dishes.has(d.dish_id) && !kitchens.has(d.restaurant_id),
  );
  return pick
    ? { dish_id: pick.dish_id, name: pick.name, restaurant_name: pick.restaurant_name, price: pick.price, times: pick.times }
    : null;
}
