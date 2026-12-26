// Family Order: everyone adds food from one shared link, and it becomes one order with one bill.
// Nobody's rules are averaged or relaxed: each dish is checked against the person who eats it, not against the host.
import { createHash, randomBytes } from "node:crypto";
import { pool, row, rows, tx, type Db } from "../db";
import { getCatalog, type Catalog } from "./catalog";
import { deliveryView, type Delivery } from "./delivery";
import { etaMinutes, withinHours } from "./geo";
import { askAgain, mustAskAgain, saveConfirmation, saveOrder, takeConfirmation, type Check } from "./orders";
import { HIGH_VALUE_LIMIT, isSafe, MAX_QUANTITY } from "./policy";
import { baseName, NOT_A_MEAL } from "./pivot";
import { findRescue, rescueKey, rescueView, type Rescue } from "./rescue";
import { statusAt } from "./simulator";
import { DomainError, type Dish, type Restaurant, type User } from "./types";

const MAX_MEMBERS = 8;

export interface Plan {
  restaurant: Restaurant;
  picks: { user: User; dish: Dish }[];
  total: number;
  eta: number;
  choices: number;
}

/** What this person may eat from a menu and can afford, best first: a meal before a snack, and good value. */
function optionsFor(user: User, menu: Dish[]): Dish[] {
  const appeal = (d: Dish) =>
    d.rating +
    (user.diet === "nonveg" && d.veg_type === "nonveg" ? 0.5 : 0) -
    (NOT_A_MEAL.has(baseName(d.name)) ? 1.5 : 0) -
    d.price / 500;
  return menu.filter((d) => isSafe(d, user) && d.price <= user.budget).sort((a, b) => appeal(b) - appeal(a));
}

/** Pure, so it can be tested without a database. Best plan first. */
export function planTable(catalog: Catalog, members: User[]): Plan[] {
  const plans: Plan[] = [];
  for (const restaurant of catalog.restaurants.values()) {
    if (!restaurant.is_open || restaurant.city !== members[0].city) continue;
    const options = members.map((user) => optionsFor(user, catalog.menus.get(restaurant.id)!));
    if (options.some((list) => !list.length)) continue; // someone would go hungry
    const picks = members.map((user, i) => ({ user, dish: options[i][0] }));
    plans.push({
      restaurant,
      picks,
      total: picks.reduce((n, p) => n + p.dish.price, 0),
      eta: etaMinutes(Math.max(...picks.map((p) => p.dish.prep_minutes)), restaurant, members[0]),
      choices: Math.min(...options.map((list) => list.length)), // options left for the pickiest eater
    });
  }
  // The least happy person decides the ranking, then speed. An average would hide one bad meal.
  const score = (p: Plan) =>
    Math.min(...p.picks.map((x) => x.dish.rating)) +
    Math.min(p.choices, 5) * 0.1 -
    p.eta / 60 -
    (p.restaurant.cuisine === "Desserts" ? 2 : 0); // sweets aren't a shared meal unless nothing else works
  return plans.sort((a, b) => score(b) - score(a));
}

export async function createTable(host: User): Promise<string> {
  const id = randomBytes(9).toString("base64url");
  await pool.query("INSERT INTO tables (id, host_id) VALUES ($1, $2)", [id, host.id]);
  await pool.query("INSERT INTO table_members (table_id, user_id) VALUES ($1, $2)", [id, host.id]);
  return id;
}

export async function tableHost(id: string): Promise<User> {
  const host = await row<User>(pool, "SELECT u.* FROM tables t JOIN users u ON u.id = t.host_id WHERE t.id = $1", [id]);
  if (!host) throw new DomainError("TABLE_NOT_FOUND", "This table doesn't exist. Ask your friend for a new link.");
  return host;
}

interface Line {
  dish: Dish;
  quantity: number;
  chosen: boolean;
}
interface Seat {
  user: User;
  lines: Line[];
}
interface Table {
  id: string;
  host: User;
  restaurant: Restaurant | null;
  seats: Seat[];
  order: {
    id: string;
    total: number;
    eta_minutes: number;
    placed_at: Date;
    cancelled_at: Date | null;
    cancelled_by: string | null;
    delivery: Delivery | null;
  } | null;
}

/** Reads the whole table. With `hold`, nobody else can change it until the transaction ends. */
async function loadTable(db: Db, id: string, hold = false): Promise<Table> {
  const table = await row<{ host_id: string; restaurant_id: string | null; order_id: string | null }>(
    db,
    `SELECT * FROM tables WHERE id = $1 ${hold ? "FOR UPDATE" : ""}`,
    [id],
  );
  if (!table) throw new DomainError("TABLE_NOT_FOUND", "This table doesn't exist. Ask your friend for a new link.");
  const members = await rows<User>(
    db,
    "SELECT u.* FROM table_members m JOIN users u ON u.id = m.user_id WHERE m.table_id = $1 ORDER BY m.joined_at",
    [id],
  );
  const items = await rows<Dish & { eater_id: string; quantity: number; chosen: boolean }>(
    db,
    "SELECT d.*, i.user_id AS eater_id, i.quantity, i.chosen FROM table_items i JOIN dishes d ON d.id = i.dish_id WHERE i.table_id = $1 ORDER BY d.id",
    [id],
  );
  return {
    id,
    host: members.find((m) => m.id === table.host_id)!,
    restaurant:
      (table.restaurant_id && (await row<Restaurant>(db, "SELECT * FROM restaurants WHERE id = $1", [table.restaurant_id]))) ||
      null,
    seats: members.map((user) => ({
      user,
      lines: items
        .filter((i) => i.eater_id === user.id)
        .map(({ eater_id, quantity, chosen, ...dish }) => ({ dish, quantity, chosen })),
    })),
    order: (table.order_id && (await row(db, "SELECT * FROM orders WHERE id = $1", [table.order_id]))) || null,
  };
}

const shareOf = (seat: Seat) => seat.lines.reduce((n, l) => n + l.dish.price * l.quantity, 0);
const isHost = (table: Table, user: User) => table.host.id === user.id;

/** Holds the table for one change. Nothing can change once the food is ordered, unless that order was cancelled. */
async function changeTable<T>(id: string, user: User, work: (db: Db, table: Table) => Promise<T>): Promise<T> {
  return tx(async (db) => {
    const table = await loadTable(db, id, true);
    if (!table.seats.some((s) => s.user.id === user.id)) throw new DomainError("NOT_AT_TABLE", "Join the table first.");
    if (table.order && !table.order.cancelled_at) throw new DomainError("TABLE_ORDERED", "This table has already ordered.");
    return work(db, table);
  });
}
function hostOnly(table: Table, user: User) {
  if (!isHost(table, user)) throw new DomainError("HOST_ONLY", `Only ${table.host.name} can do this, because they pay the bill.`);
}

const addItem = (db: Db, id: string, userId: string, dishId: string, quantity: number, chosen: boolean) =>
  db.query(
    `INSERT INTO table_items VALUES ($1,$2,$3,$4,$5)
     ON CONFLICT (table_id, user_id, dish_id) DO UPDATE SET quantity = excluded.quantity, chosen = excluded.chosen`,
    [id, userId, dishId, quantity, chosen],
  );

export async function joinTable(id: string, user: User) {
  const catalog = await getCatalog();
  await tx(async (db) => {
    const { host, seats, restaurant, order } = await loadTable(db, id, true);
    if (seats.some((s) => s.user.id === user.id)) return;
    if (host.city !== user.city)
      throw new DomainError(
        "WRONG_CITY",
        `This table is in ${host.city} and your profile is in ${user.city}. Change your city to join.`,
      );
    if (seats.length >= MAX_MEMBERS) throw new DomainError("TABLE_FULL", `A table seats ${MAX_MEMBERS}.`);
    if (order && !order.cancelled_at) throw new DomainError("TABLE_ORDERED", "This table has already ordered.");
    await db.query("INSERT INTO table_members (table_id, user_id) VALUES ($1, $2)", [id, user.id]);
    const [dish] = restaurant ? optionsFor(user, catalog.menus.get(restaurant.id)!) : [];
    if (dish) await addItem(db, id, user.id, dish.id, 1, false);
  });
}

/** The host picks the kitchen. Everyone gets a safe suggestion at once, and can change it. */
export async function chooseKitchen(id: string, user: User, restaurantId: string) {
  const catalog = await getCatalog();
  await changeTable(id, user, async (db, table) => {
    hostOnly(table, user);
    const restaurant = catalog.restaurants.get(restaurantId);
    if (!restaurant || restaurant.city !== table.host.city)
      throw new DomainError("RESTAURANT_NOT_FOUND", "That kitchen isn't in this city.");
    if (!restaurant.is_open) throw new DomainError("RESTAURANT_CLOSED", `${restaurant.name} is closed and can't take orders.`);
    if (table.restaurant?.id === restaurant.id) return;
    await db.query("UPDATE tables SET restaurant_id = $2, order_id = NULL WHERE id = $1", [id, restaurant.id]);
    await db.query("DELETE FROM table_items WHERE table_id = $1", [id]);
    for (const { user: eater } of table.seats) {
      const [dish] = optionsFor(eater, catalog.menus.get(restaurant.id)!);
      if (dish) await addItem(db, id, eater.id, dish.id, 1, false);
    }
  });
}

/** The host takes somebody off the table, for example a friend who joined twice. Their food goes with them. */
export async function removeFriend(id: string, user: User, friendId: string) {
  await changeTable(id, user, async (db, table) => {
    hostOnly(table, user);
    if (friendId === user.id) throw new DomainError("HOST_STAYS", "You host this table, so you can't leave it.");
    await db.query("DELETE FROM table_members WHERE table_id = $1 AND user_id = $2", [id, friendId]);
  });
}

/** One friend changes their own food. Their own rules apply, whoever pays. */
export async function chooseDish(id: string, user: User, dishId: string, quantity: number) {
  await changeTable(id, user, async (db, table) => {
    const dish = await row<Dish>(db, "SELECT * FROM dishes WHERE id = $1", [dishId]);
    if (!dish || dish.restaurant_id !== table.restaurant?.id)
      throw new DomainError("DISH_NOT_FOUND", "That dish isn't on this kitchen's menu.");
    if (quantity > MAX_QUANTITY) throw new DomainError("INVALID_QUANTITY", `The limit is ${MAX_QUANTITY} of one dish.`);
    if (quantity > 0 && !isSafe(dish, user))
      throw new DomainError("ALLERGEN_VIOLATION", `${dish.name} breaks your own food rules, so it can't be added.`);
    // Touching the food makes it their own choice, so an untouched suggestion goes away.
    await db.query("DELETE FROM table_items WHERE table_id = $1 AND user_id = $2 AND (dish_id = $3 OR NOT chosen)", [
      id,
      user.id,
      dish.id,
    ]);
    if (quantity > 0) await addItem(db, id, user.id, dish.id, quantity, true);
  });
}
export const acceptSuggestion = (id: string, user: User) =>
  changeTable(id, user, (db) =>
    db.query("UPDATE table_items SET chosen = true WHERE table_id = $1 AND user_id = $2", [id, user.id]),
  );

/** A fingerprint of everything on the bill, and of everyone's food rules. Any change makes the old bill worthless. */
function tableHash({ id, host, restaurant, seats }: Table): string {
  return createHash("sha256")
    .update(
      JSON.stringify([
        "table",
        id,
        [host.address, host.lat, host.lng],
        restaurant?.id,
        seats.map(({ user, lines }) => [
          user.id,
          user.diet,
          [...user.allergens].sort(),
          [...user.unverified_allergens].sort(),
          lines.map((l) => [l.dish.id, l.quantity, l.dish.price, l.chosen]),
        ]),
      ]),
    )
    .digest("hex");
}

/** Runs when the bill is printed and again when it is ordered, like the check on a normal cart. */
function assertTableOrderable({ restaurant, seats }: Table) {
  if (!restaurant || !seats.some((s) => s.lines.length))
    throw new DomainError("EMPTY_CART", "Nobody has food yet. Pick a kitchen first.");
  if (!restaurant.is_open) throw new DomainError("RESTAURANT_CLOSED", `${restaurant.name} is closed and can't take orders.`);
  for (const { user, lines } of seats)
    for (const { dish } of lines)
      // Says who and what, but never why: an allergy is that person's own business.
      if (!isSafe(dish, user))
        throw new DomainError(
          "FOOD_RULES",
          `${dish.name} no longer fits ${user.name}'s food rules. ${user.name} has to pick again.`,
        );
}

const inWords = (names: string[]) => names.join(", ").replace(/, ([^,]+)$/, " and $1");

/** Pure: what the code checked for the whole table, without giving away anyone's allergies. */
export function tableReceipt({ restaurant, seats }: Pick<Table, "restaurant" | "seats">, now: Date): Check[] {
  const total = seats.reduce((n, s) => n + shareOf(s), 0);
  const eating = seats.filter((s) => s.lines.length);
  const without = seats.filter((s) => !s.lines.length).map((s) => s.user.name);
  const unsure = eating.filter((s) => s.lines.some((l) => !l.chosen)).map((s) => s.user.name);
  const checks: Check[] = [
    {
      name: "Everyone's food",
      status: "pass",
      detail: `Each dish was checked against the diet and allergies of the person eating it, for ${eating.length} ${eating.length === 1 ? "person" : "people"}`,
    },
    { name: "Kitchen", status: "pass", detail: `${restaurant!.name} is taking orders` },
  ];
  if (without.length) checks.push({ name: "No food yet", status: "warn", detail: `Nothing on the bill for ${inWords(without)}` });
  if (unsure.length)
    checks.push({
      name: "Not confirmed",
      status: "warn",
      detail: `Still our suggestion for ${inWords(unsure)}. Ask them first.`,
    });
  if (eating.some((s) => s.user.unverified_allergens.length))
    checks.push({
      name: "Not checked",
      status: "warn",
      detail: "Someone listed an allergy that our menus have no data on. Ask the table before ordering.",
    });
  if (!withinHours(restaurant!.open_hours, now))
    checks.push({ name: "Hours", status: "warn", detail: `Listed hours are ${restaurant!.open_hours}` });
  if (total > HIGH_VALUE_LIMIT)
    checks.push({ name: "Large order", status: "warn", detail: `Above ₹${HIGH_VALUE_LIMIT}, so we ask twice` });
  return checks;
}

/** The whole table as one order. Two people with the same dish become one line with quantity 2. */
function asOneOrder({ host, restaurant, seats }: Table) {
  const lines = new Map<string, { dish: Dish; quantity: number }>();
  for (const { dish, quantity } of seats.flatMap((s) => s.lines))
    lines.set(dish.id, { dish, quantity: (lines.get(dish.id)?.quantity ?? 0) + quantity });
  const all = [...lines.values()];
  return {
    restaurant,
    lines: all,
    total: seats.reduce((n, s) => n + shareOf(s), 0),
    eta_minutes: etaMinutes(Math.max(...all.map((l) => l.dish.prep_minutes)), restaurant!, host),
  };
}

/** The host asks for the bill. Nothing is ordered yet. */
export async function previewTable(id: string, user: User, now = new Date()) {
  return changeTable(id, user, async (db, table) => {
    hostOnly(table, user);
    assertTableOrderable(table);
    const { total, eta_minutes } = asOneOrder(table);
    const receipt = tableReceipt(table, now);
    const { id: confirmation_id } = await saveConfirmation(db, user, { hash: tableHash(table), total, receipt }, now);
    return { confirmation_id, total, eta_minutes, deliver_to: user.address, safety_receipt: receipt };
  });
}

export async function placeTable(
  id: string,
  user: User,
  input: { confirmation_id: string; confirm_high_value?: boolean },
  now = new Date(),
) {
  const askedFor = await changeTable(id, user, async (db, table) => {
    hostOnly(table, user);
    const confirmation = await takeConfirmation(db, user, input.confirmation_id, now);
    assertTableOrderable(table);
    if (tableHash(table) !== confirmation.cart_hash)
      throw new DomainError("CART_CHANGED", "Someone changed their food after you saw the bill. Check the new bill first.");
    const order = asOneOrder(table);
    if (await mustAskAgain(db, confirmation, order.total, input.confirm_high_value)) return order.total;
    const orderId = await saveOrder(db, user, confirmation, order, now, { table: id });
    await db.query("UPDATE tables SET order_id = $2 WHERE id = $1", [id, orderId]);
  });
  if (askedFor) throw askAgain(askedFor);
}

/** The kitchen dropped out: one other kitchen where every friend gets a safe replacement, for no more than their own share. */
function rescueFor(catalog: Catalog, { host, seats, order }: Table): Rescue | null {
  if (order?.cancelled_by !== "kitchen") return null;
  const lost = seats.flatMap(({ user, lines }) =>
    lines.map((l) => ({ eater: user, dish: l.dish, quantity: l.quantity, price: l.dish.price })),
  );
  return findRescue(catalog, host, lost);
}

/** The host's one yes. Everyone's food moves to the new kitchen, and the new bill passes the same checks as the first one. */
export async function acceptTableRescue(id: string, user: User, input: { key: string; confirm_high_value?: boolean }) {
  const catalog = await getCatalog();
  const total = await changeTable(id, user, async (db, table) => {
    hostOnly(table, user);
    const rescue = rescueFor(catalog, table);
    if (!rescue || rescueKey(rescue) !== input.key)
      throw new DomainError("RESCUE_CHANGED", "That replacement isn't available any more. Look at the new one first.");
    if (rescue.total > HIGH_VALUE_LIMIT && !input.confirm_high_value) throw askAgain(rescue.total);
    await db.query("DELETE FROM table_items WHERE table_id = $1", [id]);
    const eaters = table.seats.flatMap((s) => s.lines.map((l) => ({ eater: s.user.id, chosen: l.chosen })));
    for (const [i, { dish, quantity, same }] of rescue.picks.entries())
      // Two lost dishes can have the same replacement. Then one line has both quantities.
      await db.query(
        `INSERT INTO table_items VALUES ($1,$2,$3,$4,$5) ON CONFLICT (table_id, user_id, dish_id)
           DO UPDATE SET quantity = LEAST(table_items.quantity + excluded.quantity, ${MAX_QUANTITY})`,
        [id, eaters[i].eater, dish.id, quantity, eaters[i].chosen && same],
      );
    await db.query("UPDATE tables SET restaurant_id = $2, order_id = NULL WHERE id = $1", [id, rescue.restaurant.id]);
    await db.query("UPDATE orders SET rescued_at = now() WHERE id = $1", [table.order!.id]);
    return rescue.total;
  });
  const bill = await previewTable(id, user);
  if (bill.total !== total) throw new DomainError("RESCUE_CHANGED", "Someone changed their food. Check the new bill first.");
  if (total > HIGH_VALUE_LIMIT) await placeTable(id, user, bill).catch(() => {}); // their first yes; the next is the second
  await placeTable(id, user, { ...bill, confirm_high_value: input.confirm_high_value });
}

/** What one member may see. Allergies are health information, so friends never see each other's. */
export async function viewTable(id: string, viewer: User, now = new Date()) {
  const table = await loadTable(pool, id);
  const { host, seats, restaurant, order } = table;
  if (!seats.some((s) => s.user.id === viewer.id)) return { id, host: host.name, city: host.city, joined: false as const };
  const live = order && !order.cancelled_at;
  const catalog = await getCatalog();
  const rescue = rescueFor(catalog, table);
  const plans = live
    ? []
    : planTable(
        catalog,
        seats.map((s) => s.user),
      );
  // Read without a lock, so a kitchen chosen this very moment can have dishes here already and no name yet.
  const food = restaurant && seats.some((s) => s.lines.length) ? asOneOrder(table) : null;
  return {
    id,
    host: host.name,
    city: host.city,
    joined: true as const,
    you_host: isHost(table, viewer),
    members: seats.map((seat) => ({
      name: seat.user.name,
      diet: seat.user.diet,
      you: seat.user.id === viewer.id,
      host: isHost(table, seat.user),
      chosen: seat.lines.length > 0 && seat.lines.every((l) => l.chosen),
      share: shareOf(seat),
      ...(isHost(table, viewer) && !isHost(table, seat.user) && { id: seat.user.id }), // so the host can take them off the table
      items: seat.lines.map(({ dish, quantity }) => ({
        dish_id: dish.id,
        name: dish.name,
        veg_type: dish.veg_type,
        price: dish.price,
        quantity,
      })),
    })),
    kitchen: restaurant && { id: restaurant.id, name: restaurant.name },
    total: food?.total ?? 0,
    eta_minutes: food?.eta_minutes ?? null,
    order: order && {
      id: order.id,
      total: order.total,
      status: statusAt(order, now),
      cancelled_by: order.cancelled_by,
      delivery: deliveryView({ ...order, restaurant_name: restaurant!.name }, now),
    },
    /** For the host's one yes. `for_whom` names the eater of each line. */
    rescue: rescue && {
      ...rescueView(rescue),
      for_whom: seats.flatMap((s) => s.lines.map(() => (s.user.id === viewer.id ? "You" : s.user.name))),
    },
    kitchens_that_work: plans.length,
    plans: plans.slice(0, 3).map((p) => ({
      restaurant_id: p.restaurant.id,
      restaurant: p.restaurant.name,
      cuisine: p.restaurant.cuisine,
      total: p.total,
      eta_minutes: p.eta,
      picks: p.picks.map(({ user, dish }) => ({
        name: user.name,
        you: user.id === viewer.id,
        dish: dish.name,
        veg_type: dish.veg_type,
        price: dish.price,
      })),
    })),
  };
}

export type SharedOrder = Awaited<ReturnType<typeof ordersByFriends>>[number];
/** Food that a friend ordered for this person at a table. Only their own part: the rest of the bill belongs to the others. */
export async function ordersByFriends(user: User, now = new Date()) {
  const orders = await rows<{
    order_id: string;
    table_id: string;
    host: string;
    restaurant: string;
    placed_at: Date;
    cancelled_at: Date | null;
    items: { name: string; quantity: number }[];
    share: number;
  }>(
    pool,
    // Joined with what was ordered, so a later change to a menu or a table doesn't rewrite history.
    `SELECT o.id AS order_id, t.id AS table_id, h.name AS host, r.name AS restaurant, o.placed_at, o.cancelled_at,
       json_agg(json_build_object('name', i.name, 'quantity', mine.quantity) ORDER BY i.dish_id) AS items,
       sum(i.price * mine.quantity)::int AS share
     FROM table_items mine
     JOIN tables t ON t.id = mine.table_id
     JOIN orders o ON o.id = t.order_id
     JOIN order_items i ON i.order_id = o.id AND i.dish_id = mine.dish_id
     JOIN users h ON h.id = t.host_id
     JOIN restaurants r ON r.id = o.restaurant_id
     WHERE mine.user_id = $1 AND t.host_id <> $1
     GROUP BY o.id, t.id, h.name, r.name ORDER BY o.placed_at DESC LIMIT 20`,
    [user.id],
  );
  return orders.map(({ cancelled_at, placed_at, ...order }) => ({
    ...order,
    placed_at: placed_at.toISOString(),
    status: statusAt({ placed_at, cancelled_at }, now),
  }));
}
