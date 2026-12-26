import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { GET as notice } from "@/app/api/notice/route";
import { POST as followRoute } from "@/app/api/orders/[id]/follow/route";
import { POST as pushRoute } from "@/app/api/push/route";
import { PUT as saveRoute } from "@/app/api/orders/[id]/review/route";
import { POST as mcp } from "@/app/mcp/route";
import { dispatch } from "@/lib/agent/dispatch";
import { ideasFor } from "@/lib/agent/moment";
import { readReview } from "@/lib/agent/review";
import { connect, createUser, issueToken } from "@/lib/auth";
import { pool, row } from "@/lib/db";
import { fillCart } from "@/lib/domain/cart";
import { getCatalog, type Catalog } from "@/lib/domain/catalog";
import { chooseRider, giveNearest, openJob, RIDERS, roadFrom, whoCan, type Candidate, type Job } from "@/lib/domain/delivery";
import { CITIES, distanceKm } from "@/lib/domain/geo";
import { listOrders, placeOrder, previewOrder, trackOrder, usualOrder } from "@/lib/domain/orders";
import { saveReview } from "@/lib/domain/reviews";
import { inWords, rideAt, RIDE_STEPS } from "@/lib/domain/ride";
import { cutRoad, decodeRoad, encodeRoad, roadMetres, simplify, type Spot } from "@/lib/domain/roads";
import { rideStarts } from "@/lib/domain/simulator";
import type { User } from "@/lib/domain/types";
import { follow, isOurs } from "@/lib/follow";
import { subscribe } from "@/lib/push";

let catalog: Catalog;
const made: string[] = [];
beforeAll(async () => {
  catalog = await getCatalog();
});
afterAll(async () => {
  await pool.query("DELETE FROM users WHERE id = ANY($1)", [made]);
  await pool.end();
});

async function person(city = "Hyderabad"): Promise<User> {
  const user = await createUser({ diet: "nonveg", allergens: [], city, budget: 5000 }, undefined, false);
  made.push(user.id);
  return user;
}
const dishIn = (city: string, name = /./) =>
  [...catalog.dishes.values()].find((d) => {
    const r = catalog.restaurants.get(d.restaurant_id)!;
    return r.city === city && r.is_open && name.test(d.name);
  })!;
async function order(user: User, quantity = 1, dish = dishIn(user.city)) {
  await fillCart(user, [{ dish_id: dish.id, quantity }]);
  const { confirmation_id, total } = await previewOrder(user);
  if (total > 2000) await placeOrder(user, { confirmation_id }).catch(() => {});
  return placeOrder(user, { confirmation_id, confirm_high_value: total > 2000 || undefined });
}
/** As if the order had been placed this many seconds ago. */
const age = (orderId: string, seconds: number) =>
  pool.query("UPDATE orders SET placed_at = now() - make_interval(secs => $2) WHERE id = $1", [orderId, seconds]);
const says = (answer: unknown) => vi.fn(async () => answer) as never;

describe("roads", () => {
  const road: Spot[] = [
    [17.41258, 78.44819],
    [17.4129, 78.44825],
    [17.40211, 78.4611],
  ];
  it("survive being written as letters", () => expect(decodeRoad(encodeRoad(road))).toEqual(road));

  it("can be cut anywhere", () => {
    const all = roadMetres(road);
    expect(roadMetres(cutRoad(road, all / 2))).toBeCloseTo(all / 2, 0);
    expect(cutRoad(road, 0)).toEqual(road);
    expect(cutRoad(road, all * 2)).toEqual([road[2]]);
  });

  it("lose points that hardly matter, and keep the others", () => {
    const straight: Spot[] = [
      [17, 78],
      [17.00001, 78.005],
      [17, 78.01],
      [17.01, 78.01],
    ];
    expect(simplify(straight, 12)).toEqual([straight[0], straight[2], straight[3]]);
  });

  it("lead from every kitchen to every place we deliver to", () => {
    for (const kitchen of catalog.restaurants.values()) {
      const { lat, lng, areas } = CITIES[kitchen.city];
      for (const [a, b] of [[lat, lng], ...Object.values(areas)]) {
        const way = roadFrom(kitchen, { lat: a, lng: b });
        const [start, end] = [way[0], way.at(-1)!];
        // The contest data puts a few kitchens in Chennai into the sea. On our map they stand on the nearest street.
        expect(distanceKm({ lat: start[0], lng: start[1] }, kitchen)).toBeLessThan(6.5);
        expect(distanceKm({ lat: end[0], lng: end[1] }, { lat: a, lng: b })).toBeLessThan(0.5);
      }
    }
  });
});

describe("the ride", () => {
  const placed_at = new Date("2026-12-26T09:00:00Z");
  const road: Spot[] = [
    [17.4, 78.4],
    [17.42, 78.4],
  ];
  const ride = {
    rider: "Lakshmi",
    kitchen: "Dosa Darbar 58",
    to_kitchen: encodeRoad(road.toReversed()),
    to_you: encodeRoad(road),
    starts: rideStarts({ placed_at, cancelled_at: null }),
  };
  const at = (seconds: number) => rideAt(ride, placed_at.getTime() + seconds * 1000);

  it("goes through every step, and only ever comes closer", () => {
    expect([25, 80, 95, 140, 160].map((s) => at(s).step)).toEqual([...RIDE_STEPS]);
    const metres = [90, 100, 110, 120, 130, 140, 149].map((s) => at(s).metres);
    expect(metres).toEqual(metres.toSorted((a, b) => b - a));
    expect(at(90).at).toEqual(road[0]);
    expect(at(150).at).toEqual(road[1]);
  });

  it("says where the rider is in words that code wrote", () => {
    expect(at(20).message).toBe("Lakshmi is on the way to Dosa Darbar 58, 2.2 km to go.");
    expect(at(80).message).toBe("Lakshmi is at Dosa Darbar 58, waiting for your food.");
    expect(at(90).message).toBe("Lakshmi has your food and is 2.2 km away.");
    expect(at(135).message).toBe("Almost there: Lakshmi is 250 m away.");
    expect([12, 940, 960].map(inWords)).toEqual(["50 m", "950 m", "1.0 km"]);
  });
});

describe("who can deliver it", () => {
  const riders = RIDERS.Hyderabad.map((rider, i) => ({ rider, minutes: i + 1, busy: false }));
  it("needs room for every plate, somebody free, and to be there in time", () => {
    expect(whoCan(riders, 11, 20).map((c) => c.rider.bag)).toEqual([12, 60]);
    expect(whoCan(riders, 1, 0)).toHaveLength(5); // six minutes for a dish that is ready at once is too late
    expect(whoCan(riders.with(0, { ...riders[0], busy: true }), 1, 30)).toHaveLength(7);
  });
  it("always finds somebody", () => {
    expect(whoCan(riders, 500, 20).map((c) => c.rider.bag)).toEqual([60]);
    expect(whoCan(riders.map((c) => ({ ...c, busy: true })), 1, 30)).toHaveLength(8); // prettier-ignore
    expect(whoCan(riders.map((c) => ({ ...c, minutes: 90 })), 1, 5)).toHaveLength(8); // prettier-ignore
  });
});

describe("choosing the rider", () => {
  const saved = async (id: string) =>
    (await row<{ delivery: any }>(pool, "SELECT delivery FROM orders WHERE id = $1", [id]))!.delivery;
  /** Riders 1 to 8: hot, cold, hot, none, hot, cold, hot, none. */
  const job = (change: (i: number) => Partial<Candidate>, more: Partial<Job> = {}): Job => ({
    order_id: "",
    food: [],
    plates: 1,
    cooking_minutes: 15,
    to_you: [],
    riders: RIDERS.Hyderabad.map((rider, i) => ({ rider, minutes: i + 1, today: 5, road: [], ...change(i) })),
    ...more,
  });
  const chosen = (...args: Parameters<typeof chooseRider>) => {
    const { rider, why } = chooseRider(...args);
    return [Number(rider.id.at(-1)), why];
  };

  it("takes the right box, then somebody in time, then the fewest orders today", () => {
    expect(
      chosen(
        job((i) => ({ today: i })),
        "cold",
      ),
    ).toEqual([2, "a cold box, so it stays cold"]);
    expect(
      chosen(
        job((i) => ({ today: 9 - i })),
        "cold",
      )[0],
    ).toBe(6);
    expect(
      chosen(
        job((i) => ({ today: 9 - i, minutes: i * 4 })),
        "hot",
      )[0],
    ).toBe(3); // 5 and 7 come after the food is ready
    expect(
      chosen(
        job((i) => ({ today: i === 7 ? 0 : 5 })),
        "any",
      ),
    ).toEqual([8, "fewest orders today, and still there in time"]);
  });
  it("still finds somebody when nobody has the right box", () => {
    const big = job(() => ({}), { plates: 40 });
    big.riders = big.riders.filter((c) => c.rider.bag >= 40);
    expect(chosen(big, "cold")).toEqual([7, "room for all 40 plates"]);
  });

  it("asks the AI about the food only, so no rider's or person's details can play a part", async () => {
    const user = await person();
    const { order_id, items } = await order(user);
    const ask = vi.fn(async () => ({ box: "hot" }));
    await dispatch(user, order_id, ask as never);
    expect(ask.mock.calls[0].at(1)).toEqual({ dishes: [`1 × ${items[0].name}`] });
    expect(await saved(order_id)).toMatchObject({ by: "ai", rider: { box: "hot" }, why: "a hot box, so it stays warm" });
  });

  it("goes on without the AI: then the nearest rider brings it", async () => {
    const user = await person();
    const { order_id } = await order(user);
    const nearest = (await openJob(user, order_id))!.riders[0].rider.id;
    await dispatch(user, order_id, says(null));
    expect(await saved(order_id)).toMatchObject({ by: "code", rider: { id: nearest } });
  });

  it("sends one rider, however many pages and servers ask", async () => {
    const user = await person();
    const { order_id } = await order(user);
    const ask = says({ box: "cold" });
    await Promise.all([dispatch(user, order_id, ask), dispatch(user, order_id, ask), giveNearest(user, order_id)]);
    const first = await saved(order_id);
    await dispatch(user, order_id, says({ box: "hot" }));
    expect(await saved(order_id)).toEqual(first);
    expect(ask).toHaveBeenCalledTimes(1);
  });
});

describe("what the person and their assistant see", () => {
  const call = async (token: string, name: string, args = {}) => {
    const response = await mcp(
      new Request("http://twiggy.test/mcp", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", host: "twiggy.test" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
      }),
    );
    return (await response.json()).result.structuredContent;
  };

  it("is nobody before the kitchen accepts, then a rider, then the food", async () => {
    const user = await person();
    const { order_id } = await order(user);
    const token = await connect(user, { name: "Claude", max_order: null });
    expect((await call(token, "track_order")).delivery).toBeNull();
    await age(order_id, 100);
    const seen = (await call(token, "track_order", { order_id })).delivery;
    expect(seen).toMatchObject({ step: "TO_YOU", km_away: expect.any(Number) });
    expect(seen.message).toBe(
      (await trackOrder(user, order_id)).delivery!.message.replace(/[\d.]+ k?m/, `${seen.message.match(/[\d.]+ k?m/)}`),
    );
    expect(seen).not.toHaveProperty("ride"); // roads are of no use to an assistant
    await age(order_id, 200);
    expect((await trackOrder(user, order_id)).delivery).toMatchObject({ step: "DELIVERED", ride: null });
  });

  it("shows no rider for an order that was cancelled", async () => {
    const user = await person();
    const { order_id } = await order(user);
    await giveNearest(user, order_id);
    await pool.query("UPDATE orders SET cancelled_at = now() WHERE id = $1", [order_id]);
    expect((await trackOrder(user, order_id)).delivery).toBeNull();
  });
});

describe("notifications on the way", () => {
  it("tell every step once, even when two servers follow the order", async () => {
    vi.stubEnv("SIM_SPEED", "150"); // two and a half minutes in one second
    const user = await person();
    await subscribe(user.id, `https://web.push.apple.com/${user.id}`);
    const sent = vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response(null, { status: 201 }));
    const { order_id } = await order(user);
    await Promise.all([follow(order_id), follow(order_id)]);
    expect(sent.mock.calls.filter(([url]) => String(url).includes("push.apple.com"))).toHaveLength(4);
    sent.mockRestore();
    vi.unstubAllEnvs();
  });

  it("also reach a phone that turns them on after ordering", async () => {
    const user = await person();
    const { order_id: before } = await order(user);
    await age(before, 200); // already eaten
    const { order_id } = await order(user);
    const sent = vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response(null, { status: 200 }));
    const response = await pushRoute(
      new Request("http://twiggy.test/api/push", {
        method: "POST",
        headers: { Cookie: `twiggy_session=${await issueToken(user.id, "session")}`, "Content-Type": "application/json" },
        body: JSON.stringify({ endpoint: `https://fcm.googleapis.com/fcm/send/${user.id}` }),
      }),
    );
    expect(response.status).toBe(200);
    await vi.waitFor(() => expect(sent).toHaveBeenCalled());
    expect(sent.mock.calls.map(([url]) => String(url))).toEqual([expect.stringContaining(`/api/orders/${order_id}/follow`)]);
    sent.mockRestore();
  });

  it("say what is new when the phone asks", async () => {
    const user = await person();
    const session = await issueToken(user.id, "session");
    const { order_id } = await order(user);
    await giveNearest(user, order_id);
    const read = async (seconds: number) => {
      await age(order_id, seconds);
      return (
        await notice(new Request("http://twiggy.test/api/notice", { headers: { Cookie: `twiggy_session=${session}` } }))
      ).json();
    };
    expect((await read(25)).title).toMatch(/accepted your order$/);
    expect((await read(95)).title).toBe("Your food is on the way");
    expect((await read(140)).title).toBe("Almost there");
    expect((await read(160)).body).toMatch(/how was it\?/);
  });

  it("can only be started by our own server", async () => {
    const user = await person();
    const { order_id } = await order(user);
    const response = await followRoute(
      new Request("http://twiggy.test/", { method: "POST", headers: { Authorization: "Follow abc" } }),
      {
        params: Promise.resolve({ id: order_id }),
      },
    );
    expect(response.status).toBe(401);
    expect(await isOurs(order_id, null)).toBe(false);
  });
});

describe("reviews", () => {
  const good = { food: 5, delivery: 5, tags: [], said: "" } as never;
  const bad = { food: 1, delivery: null, tags: ["too_spicy"], said: "way too spicy" } as never;

  it("wait until the food is there, and belong to the person who ordered", async () => {
    const [user, other] = await Promise.all([person(), person()]);
    const { order_id } = await order(user);
    await expect(saveReview(user, order_id, good)).rejects.toMatchObject({ code: "NOT_DELIVERED" });
    await age(order_id, 200);
    await expect(saveReview(other, order_id, good)).rejects.toMatchObject({ code: "ORDER_NOT_FOUND" });
    await saveReview(user, order_id, good);
    expect((await listOrders(user))[0].review).toEqual({ food: 5, delivery: 5, tags: [] });
  });

  it("can't be written by an assistant", async () => {
    const user = await person();
    const { order_id } = await order(user);
    await age(order_id, 200);
    const token = await connect(user, { name: "Claude", max_order: null });
    const response = await saveRoute(
      new Request("http://twiggy.test/", {
        method: "PUT",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify(good),
      }),
      { params: Promise.resolve({ id: order_id }) },
    );
    expect(response.status).toBe(403);
  });

  it("take a bad dish out of the suggestions, and a better review brings it back", async () => {
    const user = await person();
    const moment = { part_of_day: "dinner", weather: null };
    const [idea] = await ideasFor(user, moment);
    const { order_id } = await order(user, 1, catalog.dishes.get(idea.dish_id));
    await age(order_id, 200);
    expect((await usualOrder(user))!.dish_id).toBe(idea.dish_id);
    await saveReview(user, order_id, bad);
    expect(await usualOrder(user)).toBeNull();
    expect((await ideasFor(user, moment)).map((i) => i.dish_id)).not.toContain(idea.dish_id);
    await saveReview(user, order_id, good);
    expect((await usualOrder(user))!.dish_id).toBe(idea.dish_id);
  });

  it("about wrong food or illness take the whole kitchen out", async () => {
    const user = await person();
    const moment = { part_of_day: "dinner", weather: null };
    const [idea] = await ideasFor(user, moment);
    const { order_id } = await order(user, 1, catalog.dishes.get(idea.dish_id));
    await age(order_id, 200);
    await saveReview(user, order_id, { food: 4, delivery: null, tags: ["wrong_food"], said: "" });
    const kitchen = catalog.dishes.get(idea.dish_id)!.restaurant_id;
    const kitchens = (await ideasFor(user, moment)).map((i) => catalog.dishes.get(i.dish_id)!.restaurant_id);
    expect(kitchens).not.toContain(kitchen);
  });

  it("are read by the AI, but illness never depends on it", async () => {
    expect(await readReview("dosa was cold", says({ food: 2, delivery: 3, tags: ["cold"] }))).toEqual({
      food: 2,
      delivery: 3,
      tags: ["cold"],
    });
    expect(await readReview("I got a rash after eating it", says(null))).toEqual({
      food: null,
      delivery: null,
      tags: ["unwell"],
    });
    expect((await readReview("खाने के बाद उल्टी हुई", says(null))).tags).toEqual(["unwell"]);
    expect((await readReview("tasty, and I didn't get sick this time", says(null))).tags).toEqual([]);
  });
});
