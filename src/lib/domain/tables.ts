// Group orders: find one kitchen where everyone at the table can eat something they're allowed, within budget.
// Nobody's rules are averaged or relaxed. Each friend then orders their own dish through the normal flow.
import { randomBytes } from "node:crypto";
import { pool, row, rows } from "../db";
import { getCatalog, type Catalog } from "./catalog";
import { etaMinutes } from "./geo";
import { isSafe } from "./policy";
import { DomainError, type Dish, type Restaurant, type User } from "./types";

const MAX_MEMBERS = 8;

export interface Plan {
  restaurant: Restaurant;
  picks: { user: User; dish: Dish }[];
  total: number;
  eta: number;
  choices: number;
}

/** Pure, so it can be tested without a database. Best plan first. */
export function planTable(catalog: Catalog, members: User[]): Plan[] {
  const plans: Plan[] = [];
  for (const restaurant of catalog.restaurants.values()) {
    if (!restaurant.is_open || restaurant.city !== members[0].city) continue;
    const menu = catalog.menus.get(restaurant.id)!;
    const options = members.map((user) => {
      const appeal = (d: Dish) => d.rating + (user.diet === "nonveg" && d.veg_type === "nonveg" ? 0.5 : 0);
      return menu.filter((d) => isSafe(d, user) && d.price <= user.budget).sort((a, b) => appeal(b) - appeal(a));
    });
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

export async function joinTable(id: string, user: User) {
  const host = await tableHost(id);
  if (host.city !== user.city)
    throw new DomainError(
      "WRONG_CITY",
      `This table is in ${host.city} and your profile is in ${user.city}. Change your city to join.`,
    );
  const { n } = (await row<{ n: number }>(
    pool,
    "SELECT count(*)::int AS n FROM table_members WHERE table_id = $1 AND user_id <> $2",
    [id, user.id],
  ))!;
  if (n >= MAX_MEMBERS) throw new DomainError("TABLE_FULL", `A table seats ${MAX_MEMBERS}.`);
  await pool.query("INSERT INTO table_members (table_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING", [id, user.id]);
}

/** What one member may see. Allergies are health information, so friends never see each other's. */
export async function viewTable(id: string, viewer: User) {
  const host = await tableHost(id);
  const members = await rows<User>(
    pool,
    "SELECT u.* FROM table_members m JOIN users u ON u.id = m.user_id WHERE m.table_id = $1 ORDER BY m.joined_at",
    [id],
  );
  if (!members.some((m) => m.id === viewer.id)) return { id, host: host.name, city: host.city, joined: false as const };
  const ordered = await rows<{ user_id: string }>(
    pool,
    "SELECT DISTINCT user_id FROM orders WHERE user_id = ANY($1) AND cancelled_at IS NULL AND placed_at > (SELECT created_at FROM tables WHERE id = $2)",
    [members.map((m) => m.id), id],
  );
  const plans = planTable(await getCatalog(), members);
  return {
    id,
    host: host.name,
    city: host.city,
    joined: true as const,
    members: members.map((m) => ({
      name: m.name,
      diet: m.diet,
      you: m.id === viewer.id,
      ordered: ordered.some((o) => o.user_id === m.id),
    })),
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
        dish_id: dish.id,
        dish: dish.name,
        veg_type: dish.veg_type,
        price: dish.price,
      })),
    })),
  };
}
