import { pool, row, rows, tx, type Db } from "../db";
import { getCatalog } from "./catalog";
import { etaMinutes } from "./geo";
import { MAX_QUANTITY, violations } from "./policy";
import { baseName, pivot } from "./pivot";
import { DomainError, type Dish, type Restaurant, type User } from "./types";

export interface CartLine {
  dish: Dish;
  quantity: number;
}
export interface Cart {
  restaurant: Restaurant | null;
  lines: CartLine[];
  total: number;
  eta_minutes: number | null;
}

/** Reads the cart from the database, not from the menu cache. */
export async function loadCart(db: Db, user: User): Promise<Cart> {
  const lines = await rows<Dish & { quantity: number }>(
    db,
    `SELECT d.*, ci.quantity FROM cart_items ci JOIN dishes d ON d.id = ci.dish_id
     WHERE ci.user_id = $1 ORDER BY ci.added_at, d.id`,
    [user.id],
  );
  if (!lines.length) return { restaurant: null, lines: [], total: 0, eta_minutes: null };
  const restaurant = (await row<Restaurant>(db, "SELECT * FROM restaurants WHERE id = $1", [lines[0].restaurant_id]))!;
  return {
    restaurant,
    lines: lines.map(({ quantity, ...dish }) => ({ dish, quantity })),
    total: lines.reduce((sum, line) => sum + line.price * line.quantity, 0),
    // The kitchen cooks in parallel, so the slowest dish sets the prep time.
    eta_minutes: etaMinutes(Math.max(...lines.map((l) => l.prep_minutes)), restaurant, user),
  };
}

export type CartView = ReturnType<typeof cartView>;
export function cartView(cart: Cart, user: User) {
  return {
    restaurant: cart.restaurant && { id: cart.restaurant.id, name: cart.restaurant.name, is_open: cart.restaurant.is_open },
    items: cart.lines.map(({ dish, quantity }) => ({
      dish_id: dish.id,
      name: dish.name,
      quantity,
      price: dish.price,
      line_total: dish.price * quantity,
      veg_type: dish.veg_type,
      jain_friendly: dish.jain_friendly,
      spice_level: dish.spice_level,
      allergens: dish.allergens,
    })),
    item_count: cart.lines.reduce((n, l) => n + l.quantity, 0),
    total: cart.total,
    eta_minutes: cart.eta_minutes,
    default_budget: user.budget,
    over_budget_by: Math.max(0, cart.total - user.budget),
  };
}

/** Takes the user's cart row and holds it, so two requests can't change one cart at the same time. */
export async function lockCart(db: Db, userId: string) {
  await db.query("INSERT INTO carts (user_id) VALUES ($1) ON CONFLICT DO NOTHING", [userId]);
  return (await row<{ restaurant_id: string | null }>(db, "SELECT restaurant_id FROM carts WHERE user_id = $1 FOR UPDATE", [
    userId,
  ]))!;
}

export interface AddInput {
  dish_id: string;
  quantity?: number;
  mode?: "add" | "set";
  replaces_dish_id?: string;
  replace_cart?: boolean;
}

/** A "no" to one dish. What to offer instead is worked out later, once the transaction has ended. */
class Refusal extends DomainError {
  constructor(
    readonly dish: Dish,
    code: string,
    message: string,
  ) {
    super(code, message);
  }
}

export const addToCart = (user: User, input: AddInput) => save(user, (db) => change(db, user, input));

/** Puts exactly these dishes in the cart, and adds up a dish that is listed twice. If one of them is refused, the cart stays as it was. */
export const fillCart = (user: User, lines: { dish_id: string; quantity: number }[]) =>
  save(user, async (db) => {
    await lockCart(db, user.id);
    await db.query("DELETE FROM cart_items WHERE user_id = $1", [user.id]);
    for (const { dish_id, quantity } of lines) await change(db, user, { dish_id, quantity });
  });

async function save(user: User, work: (db: Db) => Promise<void>) {
  await tx(work).catch(async (e) => {
    throw e instanceof Refusal ? await withAlternatives(user, e) : e;
  });
  return viewCart(user);
}

async function change(db: Db, user: User, input: AddInput) {
  const dishId = input.dish_id.trim().toUpperCase();
  const quantity = input.quantity ?? 1;
  const mode = input.mode ?? "add";
  if (quantity > MAX_QUANTITY) throw new DomainError("INVALID_QUANTITY", `The limit is ${MAX_QUANTITY} of one dish.`);
  if (quantity === 0 && mode !== "set")
    throw new DomainError("INVALID_QUANTITY", 'Quantity 0 only works with mode "set", which removes the dish.');

  const cart = await lockCart(db, user.id);
  const dish = await row<Dish>(db, "SELECT * FROM dishes WHERE id = $1", [dishId]);
  if (!dish)
    throw new DomainError(
      "DISH_NOT_FOUND",
      `No dish has the id "${input.dish_id}". Use an id from search_restaurants or get_menu.`,
    );

  if (mode === "set" && quantity === 0) {
    await db.query("DELETE FROM cart_items WHERE user_id = $1 AND dish_id = $2", [user.id, dishId]);
    return;
  }

  const restaurant = (await row<Restaurant>(db, "SELECT * FROM restaurants WHERE id = $1", [dish.restaurant_id]))!;
  if (!restaurant.is_open) throw new Refusal(dish, "RESTAURANT_CLOSED", `${restaurant.name} is closed and can't take orders.`);
  const [broken] = violations(dish, user);
  if (broken) throw new Refusal(dish, broken.code, broken.message);

  // A swap happens in one transaction: if the new dish is refused above, the old one is still there.
  if (input.replaces_dish_id) {
    const gone = await db.query("DELETE FROM cart_items WHERE user_id = $1 AND dish_id = $2", [
      user.id,
      input.replaces_dish_id.trim().toUpperCase(),
    ]);
    if (!gone.rowCount)
      throw new DomainError("NOT_IN_CART", `${input.replaces_dish_id} is not in the cart, so it can't be swapped.`);
  }
  const others = await row<{ n: number }>(db, "SELECT count(*)::int AS n FROM cart_items WHERE user_id = $1", [user.id]);
  if (others!.n > 0 && cart.restaurant_id !== restaurant.id) {
    if (!input.replace_cart) {
      throw new DomainError(
        "DIFFERENT_RESTAURANT",
        `The cart has dishes from another restaurant. One order comes from one restaurant. Ask the user, then retry with replace_cart: true to start a new cart from ${restaurant.name}.`,
        { cart_restaurant_id: cart.restaurant_id },
      );
    }
    await db.query("DELETE FROM cart_items WHERE user_id = $1", [user.id]);
  }
  await db.query("UPDATE carts SET restaurant_id = $2, updated_at = now() WHERE user_id = $1", [user.id, restaurant.id]);
  await db.query(
    `INSERT INTO cart_items (user_id, dish_id, quantity) VALUES ($1, $2, $3::int)
     ON CONFLICT (user_id, dish_id) DO UPDATE
       SET quantity = LEAST(CASE WHEN $4 THEN $3::int ELSE cart_items.quantity + $3::int END, ${MAX_QUANTITY})`,
    [user.id, dishId, quantity, mode === "set"],
  );
}

export async function viewCart(user: User) {
  return cartView(await loadCart(pool, user), user);
}

/**
 * Adds dishes that would work to a refusal. It loads the menu, so it must run after the transaction: requests that each
 * hold a database connection while waiting for a second one can use up the pool, and then none of them can finish.
 */
async function withAlternatives(user: User, { dish, code, message }: Refusal): Promise<DomainError> {
  const tokens = baseName(dish.name)
    .toLowerCase()
    .split(" ")
    .filter((w) => w !== "veg");
  return new DomainError(code, message, {
    dish_id: dish.id,
    alternatives: pivot(await getCatalog(), user, user, { tokens, near: dish, restaurant_id: dish.restaurant_id }),
  });
}
