// What a person thought of an order. It changes only what Twiggy suggests to that same person, and nobody else ever reads it.
import { pool, row, rows } from "../db";
import { getCatalog } from "./catalog";
import type { Review, Tag } from "./review-tags";
import { statusAt, type Clocked } from "./simulator";
import { DomainError, type User } from "./types";

/** These two are about safety, so one is enough to stop suggesting that kitchen. */
const SERIOUS: Tag[] = ["wrong_food", "unwell"];

/** Only for food that has arrived, and only for one's own order. */
export async function reviewable(user: User, orderId: string, now = new Date()) {
  const order = await row<Clocked>(pool, "SELECT placed_at, cancelled_at FROM orders WHERE id = $1 AND user_id = $2", [
    orderId,
    user.id,
  ]);
  if (!order) throw new DomainError("ORDER_NOT_FOUND", "You have no order with that id.");
  if (statusAt(order, now) !== "DELIVERED")
    throw new DomainError("NOT_DELIVERED", "You can say how it was once the food has arrived.");
}

/** Saves what the person confirmed on screen. Saving again replaces it. */
export async function saveReview(user: User, orderId: string, review: Review & { said: string }) {
  await reviewable(user, orderId);
  await pool.query(
    `INSERT INTO reviews (order_id, user_id, food, delivery, tags, said) VALUES ($1,$2,$3,$4,$5,$6)
     ON CONFLICT (order_id) DO UPDATE SET food = $3, delivery = $4, tags = $5, said = $6, created_at = now()`,
    [orderId, user.id, review.food, review.delivery, [...new Set(review.tags)], review.said],
  );
}

/** What not to suggest to this person any more. Their newest review of a dish counts, so a better one brings it back. */
export async function dislikes(user: User): Promise<{ dishes: Set<string>; kitchens: Set<string> }> {
  const list = await rows<{ dish_id: string; restaurant_id: string; food: number | null; tags: Tag[] }>(
    pool,
    `SELECT DISTINCT ON (i.dish_id) i.dish_id, o.restaurant_id, v.food, v.tags
     FROM reviews v JOIN orders o ON o.id = v.order_id JOIN order_items i ON i.order_id = o.id
     WHERE v.user_id = $1 ORDER BY i.dish_id, v.created_at DESC`,
    [user.id],
  );
  const serious = list.filter((r) => r.tags.some((t) => SERIOUS.includes(t)));
  return {
    dishes: new Set([...serious, ...list.filter((r) => r.food !== null && r.food <= 2)].map((r) => r.dish_id)),
    kitchens: new Set(serious.map((r) => r.restaurant_id)),
  };
}

export async function dislikedDishes(user: User): Promise<string[]> {
  const [{ dishes }, catalog] = await Promise.all([dislikes(user), getCatalog()]);
  return [...dishes].map((id) => catalog.dishes.get(id)!.name);
}
