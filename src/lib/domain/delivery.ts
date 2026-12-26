// Live delivery: who brings the food, and where they are now. The riders are invented, like the kitchens, but the roads are real.
// Everything here is arithmetic. The one thing it can't know, whether the food must stay hot or cold, comes from agent/dispatch.ts.
import { createHash } from "node:crypto";
import savedRoads from "../../../data/roads.json";
import { pool, row, rows } from "../db";
import { getCatalog } from "./catalog";
import { CITIES, type Point } from "./geo";
import { rideAt, type Ride } from "./ride";
import { cutRoad, decodeRoad, encodeRoad, roadMetres, type Spot } from "./roads";
import { rideStarts, statusAt, type Clocked } from "./simulator";
import type { Restaurant, User } from "./types";

export interface Rider {
  id: string;
  name: string;
  vehicle: "bike" | "scooter" | "cycle" | "auto";
  box: "hot" | "cold" | "none";
  /** How many plates fit in the bag. */
  bag: number;
  rating: number;
}
const NAMES: Record<string, string> = {
  Bengaluru: "Ravi Kavya Joseph Manjunath Farida Suresh Deepa Imran",
  Mumbai: "Ganesh Zoya Rahul Maria Santosh Pooja Salim Kiran",
  Delhi: "Gurpreet Neha Aslam Vikas Simran Ajay Rukhsar Mohit",
  Hyderabad: "Srinu Lakshmi Imran Ayesha Joseph Ramesh Sana Venkat",
  Chennai: "Karthik Priya Yusuf Selvi Anthony Murugan Divya Rafiq",
  Pune: "Omkar Shreya Nadeem Aarti Peter Sachin Tanvi Vishal",
};
/** Every city has the same mix, so that each has somebody for cold desserts and somebody for sixty plates. */
const KIT: [Rider["vehicle"], Rider["box"], bag: number, rating: number][] = [
  ["bike", "hot", 10, 4.8],
  ["scooter", "cold", 8, 4.6],
  ["scooter", "hot", 8, 4.9],
  ["cycle", "none", 4, 4.7],
  ["bike", "hot", 12, 4.5],
  ["scooter", "cold", 10, 4.7],
  ["auto", "hot", 60, 4.6],
  ["bike", "none", 10, 4.9],
];
export const RIDERS: Record<string, Rider[]> = Object.fromEntries(
  Object.entries(NAMES).map(([city, names]) => [
    city,
    names.split(" ").map((name, i) => {
      const [vehicle, box, bag, rating] = KIT[i];
      return { id: `${city}-${i + 1}`, name, vehicle, box, bag, rating };
    }),
  ]),
);
const KMH = { bike: 25, scooter: 25, auto: 20, cycle: 12 };

/** Looks random, but is always the same for the same words. */
const chance = (...words: string[]) => createHash("sha256").update(words.join()).digest().readUInt32BE() / 2 ** 32;

/** Everywhere we deliver to in a city: its areas, and the middle for people who only named their city. */
const placesIn = (city: string): [name: string, spot: Spot][] => [
  ...Object.entries(CITIES[city].areas),
  ["", [CITIES[city].lat, CITIES[city].lng]],
];
export function roadFrom(kitchen: Restaurant, to: Point): Spot[] {
  const near = (a: number, b: number) => Math.abs(a - b) < 1e-6;
  const place = placesIn(kitchen.city).find(([, [lat, lng]]) => near(lat, to.lat) && near(lng, to.lng));
  const saved = place && (savedRoads as Record<string, Record<string, string>>)[kitchen.id]?.[place[0]];
  // Without a saved road, a straight line is still better than no map.
  return saved
    ? decodeRoad(saved)
    : [
        [kitchen.lat, kitchen.lng],
        [to.lat, to.lng],
      ];
}

/** Riders wait up to 3.5 km from the kitchen, on one of the roads that lead to it. */
function roadToKitchen(rider: Rider, orderId: string, kitchen: Restaurant): Spot[] {
  const places = placesIn(kitchen.city);
  const [, [lat, lng]] = places[Math.floor(chance(orderId, rider.id, "road") * places.length)];
  const road = roadFrom(kitchen, { lat, lng }).toReversed();
  return cutRoad(road, roadMetres(road) - (300 + chance(orderId, rider.id, "far") * 3200));
}

export interface Candidate {
  rider: Rider;
  minutes: number;
  /** Orders this rider has had today. */
  today: number;
  road: Spot[];
}
export interface Job {
  order_id: string;
  food: string[];
  plates: number;
  cooking_minutes: number;
  /** Only riders who can do it, the nearest first. */
  riders: Candidate[];
  to_you: Spot[];
}

/** Free, with room for every plate, and there by the time the food gets cold. If nobody is, the rules give way one by one. */
export function whoCan<T extends Pick<Candidate, "rider" | "minutes">>(
  all: (T & { busy: boolean })[],
  plates: number,
  cookingMinutes: number,
): T[] {
  const free = all.filter((c) => !c.busy);
  const roomy = (free.length ? free : all).filter((c) => c.rider.bag >= plates);
  const inTime = roomy.filter((c) => c.minutes <= cookingMinutes + 5);
  const most = Math.max(...all.map((c) => c.rider.bag));
  const list = inTime.length ? inTime : roomy.length ? roomy : all.filter((c) => c.rider.bag === most);
  return list.toSorted((a, b) => a.minutes - b.minutes);
}

const DAY = 86_400_000;
const INDIA = 5.5 * 3_600_000;
interface OrderToDeliver extends Clocked {
  id: string;
  restaurant_id: string;
  delivery: Delivery | null;
}
/** An order that still needs a rider, with everybody who could take it. Null if there is nothing to do. */
export async function openJob(user: User, orderId: string, now = new Date()): Promise<Job | null> {
  const order = await row<OrderToDeliver>(pool, "SELECT * FROM orders WHERE id = $1 AND user_id = $2", [orderId, user.id]);
  if (!order || order.delivery || ["DELIVERED", "CANCELLED"].includes(statusAt(order, now))) return null;
  const today = new Date(Math.floor((now.getTime() + INDIA) / DAY) * DAY - INDIA);
  const [items, work, { restaurants, dishes }] = await Promise.all([
    rows<{ dish_id: string; name: string; quantity: number }>(
      pool,
      "SELECT dish_id, name, quantity FROM order_items WHERE order_id = $1 ORDER BY dish_id",
      [orderId],
    ),
    rows<Clocked & { rider: string }>(
      pool,
      "SELECT delivery->'rider'->>'id' AS rider, placed_at, cancelled_at FROM orders WHERE delivery IS NOT NULL AND placed_at > $1",
      [today],
    ),
    getCatalog(),
  ]);
  const kitchen = restaurants.get(order.restaurant_id)!;
  const plates = items.reduce((sum, i) => sum + i.quantity, 0);
  const cooking = Math.max(...items.map((i) => dishes.get(i.dish_id)?.prep_minutes ?? 0));
  const everyone = RIDERS[kitchen.city].map((rider) => {
    const road = roadToKitchen(rider, orderId, kitchen);
    const mine = work.filter((o) => o.rider === rider.id && !o.cancelled_at);
    return {
      rider,
      road,
      minutes: Math.max(1, Math.round((roadMetres(road) / 1000 / KMH[rider.vehicle]) * 60)),
      // Our riders are invented, so most of their day is as well. Orders on Twiggy count on top.
      today: Math.floor(chance(rider.id, today.toISOString()) * 8) + mine.length,
      busy: mine.some((o) => statusAt(o, now) !== "DELIVERED"),
    };
  });
  return {
    order_id: orderId,
    food: items.map((i) => `${i.quantity} × ${i.name}`),
    plates,
    cooking_minutes: cooking,
    riders: whoCan(everyone, plates, cooking),
    to_you: roadFrom(kitchen, user),
  };
}

export interface Choice {
  rider: Rider;
  road: Spot[];
  /** Whether the AI's answer decided it. */
  by: "ai" | "code";
  why: string;
}
/**
 * Among the riders who can do it: those with the right box, then those who are there before the food is ready, then the one with the
 * fewest orders today, so that work is shared fairly. Without an answer from the AI, simply the nearest.
 */
export function chooseRider({ riders, cooking_minutes, plates }: Job, box: Rider["box"] | "any" | null): Choice {
  const [nearest] = riders;
  if (!box) return { rider: nearest.rider, road: nearest.road, by: "code", why: "closest to the kitchen" };
  const boxed = riders.filter((c) => c.rider.box === box);
  const suited = boxed.length ? boxed : riders;
  const early = suited.filter((c) => c.minutes <= cooking_minutes);
  const [best] = (early.length ? early : suited).toSorted((a, b) => a.today - b.today || a.minutes - b.minutes);
  const reasons = [
    boxed.length && (box === "cold" ? "a cold box, so it stays cold" : "a hot box, so it stays warm"),
    plates >= 6 && `room for all ${plates} plates`,
  ].filter(Boolean);
  const why = reasons.join(", and ") || "fewest orders today, and still there in time";
  return { rider: best.rider, road: best.road, by: "ai", why };
}

export interface Delivery {
  rider: Rider;
  by: Choice["by"];
  why: string;
  riders: number;
  to_kitchen: string;
  to_you: string;
}
/** The first choice that is saved counts, so two servers can't send two riders. */
export async function giveRider(job: Job, { rider, road, by, why }: Choice) {
  const delivery: Delivery = {
    rider,
    by,
    why,
    riders: job.riders.length,
    to_kitchen: encodeRoad(road),
    to_you: encodeRoad(job.to_you),
  };
  await pool.query("UPDATE orders SET delivery = $2 WHERE id = $1 AND delivery IS NULL", [
    job.order_id,
    JSON.stringify(delivery),
  ]);
}
/** Without asking the AI. */
export async function giveNearest(user: User, orderId: string) {
  const job = await openJob(user, orderId);
  if (job) await giveRider(job, chooseRider(job, null));
}

export type DeliveryView = NonNullable<ReturnType<typeof deliveryView>>;
/** What the person sees. There is no rider before the kitchen has accepted, and no map once the food is there. */
export function deliveryView(order: Clocked & { delivery: Delivery | null; restaurant_name: string }, now: Date) {
  const status = statusAt(order, now);
  if (!order.delivery || status === "PLACED" || status === "CANCELLED") return null;
  const { rider, by, why, riders, to_kitchen, to_you } = order.delivery;
  const ride: Ride = { rider: rider.name, kitchen: order.restaurant_name, to_kitchen, to_you, starts: rideStarts(order) };
  const { step, collecting, metres, message } = rideAt(ride, now.getTime());
  return {
    step,
    message,
    km_away: collecting || step === "DELIVERED" ? null : Math.round(metres / 100) / 10,
    rider: { name: rider.name, vehicle: rider.vehicle, rating: rider.rating },
    why: `${by === "ai" ? "Genie" : "Twiggy"} chose ${rider.name}${riders > 1 ? ` from ${riders} riders` : ""}: ${why}.`,
    now: now.toISOString(),
    ride: step === "DELIVERED" ? null : ride,
  };
}
