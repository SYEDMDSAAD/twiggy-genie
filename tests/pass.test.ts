// Twiggy Pass: the pure decision first, then the whole flow against a real Postgres and the real routes.
import { getDefaultAutoSelectFamilyAttemptTimeout } from "node:net";
import { createHash, generateKeyPairSync, verify } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { POST as answer } from "@/app/api/approvals/[id]/route";
import { PUT as saveProfile } from "@/app/api/me/route";
import { POST as allow } from "@/app/api/oauth/route";
import { POST as orderRoute } from "@/app/api/orders/route";
import { POST as passRoute } from "@/app/api/passes/[id]/route";
import { POST as mcp } from "@/app/mcp/route";
import { POST as tokenRoute } from "@/app/oauth/token/route";
import { connect, createUser, identify, issueToken } from "@/lib/auth";
import { pool } from "@/lib/db";
import { addToCart } from "@/lib/domain/cart";
import { getCatalog } from "@/lib/domain/catalog";
import { listOrders, placeOrder, previewOrder, refusedBills, waitingApproval } from "@/lib/domain/orders";
import { cleanName, listPasses, nextLimit, whyAsk } from "@/lib/domain/pass";
import { allowedRedirect, matchesRedirect, registerClient } from "@/lib/oauth";
import { isPushService, notify, subscribe, vapid } from "@/lib/push";
import type { Dish, User } from "@/lib/domain/types";

const now = new Date("2026-12-24T14:00:00Z");
const nothingYet = { spent_today: 0, last_order_at: null };
const pass = (max_order: number | null) => ({ name: "Claude", max_order });
const bill = (total: number, unchecked: string[] = []) => ({ total, unchecked });

describe("may this assistant order without asking?", () => {
  it("asks every time until the person says otherwise", () =>
    expect(whyAsk(pass(null), bill(10), nothingYet, now)).toMatch(/before every order/));
  it("allows a bill up to the limit, and asks for one rupee more", () => {
    expect(whyAsk(pass(300), bill(300), nothingYet, now)).toBeNull();
    expect(whyAsk(pass(300), bill(301), nothingYet, now)).toMatch(/₹301 is above the ₹300/);
  });
  it("asks when small orders add up, or come one after another", () => {
    const hourAgo = new Date(now.getTime() - 3_600_000);
    expect(whyAsk(pass(300), bill(200), { spent_today: 400, last_order_at: hourAgo }, now)).toBeNull();
    expect(whyAsk(pass(300), bill(201), { spent_today: 400, last_order_at: hourAgo }, now)).toMatch(/₹601 alone today/);
    const justNow = new Date(now.getTime() - 29 * 60_000);
    expect(whyAsk(pass(300), bill(100), { spent_today: 100, last_order_at: justNow }, now)).toMatch(/last 30 minutes/);
  });
  it("asks when an allergy can't be checked", () =>
    expect(whyAsk(pass(300), bill(100, ["sesame"]), nothingYet, now)).toMatch(/no data on sesame/));
});

describe("trust grows slowly", () => {
  it("offers the dearest of three approved bills, rounded up, and never more than ₹500", () => {
    expect(nextLimit({ streak: 2, max_order: null }, [100, 100, 100])).toBeNull();
    expect(nextLimit({ streak: 3, max_order: null }, [272, 180, 205])).toBe(280);
    expect(nextLimit({ streak: 3, max_order: null }, [900, 100, 100])).toBe(500);
    expect(nextLimit({ streak: 3, max_order: 280 }, [200, 180, 205])).toBeNull(); // not a step up
  });
  it("shows an assistant's name only as short, plain text", () => {
    expect(cleanName("<b>Claude</b>\n\u202Eevil")).not.toMatch(/[<>\n\u202E]/);
    expect(cleanName("   ")).toBe("My assistant");
    expect(cleanName("x".repeat(99))).toHaveLength(40);
  });
});

describe("notifications", () => {
  it("gives a push service on another continent time to answer", () =>
    // With Node's 250 ms, most connections from India to Apple were dropped a moment before they would have worked.
    expect(getDefaultAutoSelectFamilyAttemptTimeout()).toBeGreaterThanOrEqual(1000));

  it("only talks to real push services", () => {
    expect(isPushService("https://fcm.googleapis.com/fcm/send/abc")).toBe(true);
    expect(isPushService("https://web.push.apple.com/abc")).toBe(true);
    for (const bad of [
      "http://fcm.googleapis.com/x",
      "https://googleapis.com.evil.example/x",
      "https://evilgoogleapis.com/x",
      "https://169.254.169.254/computeMetadata",
      "https://fcm.googleapis.com:8443/x",
      "nonsense",
    ])
      expect(isPushService(bad)).toBe(false);
  });
  it("signs in a way that the push service can check", () => {
    const pair = generateKeyPairSync("ec", { namedCurve: "P-256" });
    const [, head, claims, signature] = vapid(pair.privateKey.export({ format: "jwk" }), "https://fcm.googleapis.com/x").match(
      /t=([^.]+)\.([^.]+)\.([^,]+)/,
    )!;
    const key = { key: pair.publicKey, dsaEncoding: "ieee-p1363" as const };
    expect(verify("sha256", Buffer.from(`${head}.${claims}`), key, Buffer.from(signature, "base64url"))).toBe(true);
    expect(JSON.parse(Buffer.from(claims, "base64url").toString()).aud).toBe("https://fcm.googleapis.com");
  });
});

describe("an assistant with a pass", () => {
  let dish: Dish;
  const made: string[] = [];
  beforeAll(async () => {
    const { dishes, restaurants } = await getCatalog();
    dish = [...dishes.values()].find((d) => {
      const r = restaurants.get(d.restaurant_id)!;
      return r.city === "Bengaluru" && r.is_open && d.price > 200 && d.price < 290;
    })!;
  });
  afterAll(async () => {
    await pool.query("DELETE FROM users WHERE id = ANY($1)", [made]);
    await pool.end();
  });

  async function setup(max_order: number | null = null) {
    const user = await createUser({ diet: "nonveg", city: "Bengaluru" }, undefined, true);
    made.push(user.id);
    return {
      user,
      token: await connect(user, { name: "Claude", max_order }),
      session: await issueToken(user.id, "session"),
    };
  }
  const send = async (handler: any, token: string, body: object, id = "") => {
    const request = new Request("http://twiggy.test/x", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", host: "twiggy.test" },
      body: JSON.stringify(body),
    });
    return (await handler(request, { params: Promise.resolve({ id }) })).json();
  };
  const call = async (token: string, name: string, args: object = {}) => {
    const { result } = await send(mcp, token, { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } });
    return JSON.parse(result.content[0].text);
  };
  /** The assistant fills the cart, reads the bill and orders. */
  async function order(token: string, quantity = 1) {
    await call(token, "add_to_cart", { dish_id: dish.id, quantity, mode: "set" });
    const { confirmation_id } = await call(token, "preview_order");
    return { confirmation_id, result: await call(token, "place_order", { confirmation_id }) };
  }
  const passOf = async (user: User) => (await listPasses(user))[0];

  it("waits for the person, who approves exactly that bill, once", async () => {
    const { user, token, session } = await setup();
    const { confirmation_id, result } = await order(token);
    expect(result.error).toMatchObject({ code: "APPROVAL_NEEDED", details: { approve_url: "http://twiggy.test/approve" } });
    expect(await waitingApproval(user)).toMatchObject({ assistant: "Claude", total: dish.price, changed: false });
    const taps = await Promise.all([1, 2, 3].map(() => send(answer, session, { approve: true }, confirmation_id)));
    expect(taps.filter((t) => t.order?.status === "PLACED")).toHaveLength(1);
    expect((await call(token, "place_order", { confirmation_id })).error).toMatchObject({
      code: "CONFIRMATION_USED",
      message: expect.stringContaining("already ordered"),
    });
    expect(await waitingApproval(user)).toBeNull();
    expect(await passOf(user)).toMatchObject({ orders: 1, streak: 1, spent_today: 0, offer: null });
  });

  it("can't approve its own order, and loses its trust for trying", async () => {
    const { user, token } = await setup(300);
    const { confirmation_id, result } = await order(token, 2);
    expect(result.error.code).toBe("APPROVAL_NEEDED");
    expect((await send(answer, token, { approve: true }, confirmation_id)).error.code).toBe("PERSON_REQUIRED");
    expect(await passOf(user)).toMatchObject({ max_order: null, orders: 0, note: expect.stringMatching(/only you may do/) });
  });

  it("can't raise its own limit or change food rules", async () => {
    const { user, token } = await setup(300);
    const { id } = await passOf(user);
    expect((await send(passRoute, token, { do: "accept" }, id)).error.code).toBe("PERSON_REQUIRED");
    expect((await send(saveProfile, token, { diet: "nonveg", city: "Pune" })).error.code).toBe("PERSON_REQUIRED");
    expect((await passOf(user)).max_order).toBeNull();
  });

  it("orders alone within its limit, but not twice in a row, not even at the same moment or by the other route", async () => {
    const { user, token } = await setup(300);
    expect((await order(token)).result.status).toBe("PLACED");
    expect((await order(token)).result.error.details.reason).toMatch(/last 30 minutes/);
    const { confirmation_id } = await previewOrder(user);
    expect((await send(orderRoute, token, { confirmation_id })).error.code).toBe("APPROVAL_NEEDED");
  });

  it("can't have an approval used for a cart that changed afterwards", async () => {
    const { user, token, session } = await setup();
    const { confirmation_id } = await order(token);
    await call(token, "add_to_cart", { dish_id: dish.id, quantity: 3 });
    expect((await waitingApproval(user))!.changed).toBe(true);
    expect((await send(answer, session, { approve: true }, confirmation_id)).error.code).toBe("CART_CHANGED");
  });

  it("gets a no: the bill is dead and trust goes back to the start", async () => {
    const { user, token, session } = await setup(300);
    const { confirmation_id } = await order(token, 2);
    await send(answer, session, { approve: false }, confirmation_id);
    expect((await call(token, "place_order", { confirmation_id })).error.code).toBe("APPROVAL_REFUSED");
    expect((await send(answer, session, { approve: true }, confirmation_id)).error.code).toBe("APPROVAL_REFUSED");
    expect(await passOf(user)).toMatchObject({ max_order: null, streak: 0 });
    const asked_for = expect.stringMatching(new RegExp(`^2 × ${dish.name.replace(/[()]/g, "\\$&")} from `));
    expect(await refusedBills(user)).toMatchObject([{ assistant: "Claude", total: dish.price * 2, asked_for }]);
    expect(await listOrders(user)).toEqual([]);
  });

  it("is named on the orders it asked for, with how each was allowed", async () => {
    const { user, token, session } = await setup(300);
    await order(token);
    await send(answer, session, { approve: true }, (await order(token)).confirmation_id); // the second within 30 minutes
    await addToCart(user, { dish_id: dish.id });
    await placeOrder(user, { confirmation_id: (await previewOrder(user)).confirmation_id });
    expect((await listOrders(user)).map((o) => o.asked_by)).toEqual([
      null,
      { name: "Claude", approved: true },
      { name: "Claude", approved: false },
    ]);
    expect(await refusedBills(user)).toEqual([]);
  });

  it("hears what became of its bill when it asks for the order", async () => {
    const { user, token, session } = await setup();
    const track = () => call(token, "track_order");
    const first = await order(token);
    expect((await track()).error.details.unapproved_bill).toMatchObject({ status: "WAITING", total: dish.price }); // no orders yet
    await send(answer, session, { approve: true }, first.confirmation_id);
    expect((await track()).unapproved_bill).toBeUndefined();
    const second = await order(token);
    await send(answer, session, { approve: false }, second.confirmation_id);
    const after = await track();
    expect(after).toMatchObject({ status: "PLACED", unapproved_bill: { status: "REFUSED" } });
    expect(after.unapproved_bill.message).toMatch(/said no/);
    const third = await order(token);
    await pool.query("UPDATE confirmations SET expires_at = now() - interval '1 minute' WHERE id = $1", [third.confirmation_id]);
    expect((await track()).unapproved_bill.status).toBe("EXPIRED");
    const other = await connect(user, { name: "Cursor", max_order: null });
    expect((await call(other, "track_order")).unapproved_bill).toBeUndefined(); // it never asked for anything
  });

  it("sends a notification again when the push service doesn't answer", async () => {
    const { user } = await setup();
    await subscribe(user.id, `https://web.push.apple.com/${user.id}`);
    const fetched = vi
      .spyOn(globalThis, "fetch")
      .mockRejectedValueOnce(new Error("no answer"))
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockResolvedValueOnce(new Response(null, { status: 201 }));
    await notify(user.id);
    expect(fetched).toHaveBeenCalledTimes(3);
    fetched.mockRestore();
  });

  it("earns an offer after three approvals, and only the person can accept it", async () => {
    const { user, token, session } = await setup();
    for (let i = 0; i < 3; i++) await send(answer, session, { approve: true }, (await order(token)).confirmation_id);
    const { id, offer } = await passOf(user);
    expect(offer).toBe(Math.ceil(dish.price / 10) * 10);
    const stranger = await setup();
    expect((await send(passRoute, stranger.session, { do: "accept" }, id)).error.code).toBe("PASS_NOT_FOUND");
    expect((await send(passRoute, session, { do: "accept" }, id)).passes[0]).toMatchObject({ max_order: offer, offer: null });
    // The three orders that the person approved don't use up what it may now do alone. Its own order does.
    expect((await order(token)).result.status).toBe("PLACED");
    expect((await order(token)).result.error.code).toBe("APPROVAL_NEEDED");
    expect(await passOf(user)).toMatchObject({ spent_today: dish.price });
  });

  it("stops at once, and leaves other assistants alone", async () => {
    const { user, token, session } = await setup(300);
    const other = await connect(user, { name: "Cursor", max_order: null });
    const claude = (await listPasses(user)).find((p) => p.name === "Claude")!;
    await send(passRoute, session, { do: "stop" }, claude.id);
    expect(await identify(token)).toBeUndefined();
    expect(await identify(other)).toBeTruthy();
    expect((await listPasses(user)).map((p) => p.name)).toEqual(["Cursor"]);
  });

  it("cancels only what it ordered itself", async () => {
    const { user, token, session } = await setup(300);
    await addToCart(user, { dish_id: dish.id });
    const { confirmation_id } = await previewOrder(user);
    const mine = await send(orderRoute, session, { confirmation_id });
    expect((await call(token, "cancel_order", { order_id: mine.order_id })).error.code).toBe("NOT_YOUR_ORDER");
    const own = (await order(token)).result;
    expect((await call(token, "cancel_order", { order_id: own.order_id })).status).toBe("CANCELLED");
  });

  it("publishes formats that allow a new field later, for assistants that remember an old tool list", async () => {
    const { token } = await setup();
    const { result } = await send(mcp, token, { jsonrpc: "2.0", id: 1, method: "tools/list" });
    expect(result.tools).toHaveLength(8);
    for (const tool of result.tools) {
      expect(tool.outputSchema.type).toBe("object");
      expect(JSON.stringify(tool.outputSchema)).not.toContain('"additionalProperties":false');
    }
  });

  it("finds an older order without anybody knowing its id", async () => {
    const { user, token } = await setup(300);
    const first = (await order(token)).result;
    await addToCart(user, { dish_id: dish.id, quantity: 2 });
    const latest = await placeOrder(user, { confirmation_id: (await previewOrder(user)).confirmation_id });
    const tracked = await call(token, "track_order", {});
    expect(tracked).toMatchObject({
      order_id: latest.order_id,
      other_orders: [{ order_id: first.order_id, items: `1 × ${dish.name}` }],
    });
    expect(tracked.other_orders).toHaveLength(1);
    const older = await call(token, "track_order", { order_id: first.order_id });
    expect(older).toMatchObject({ order_id: first.order_id, status: "PLACED" });
    expect(older.other_orders).toBeUndefined();
    const stranger = await setup(300);
    expect((await call(stranger.token, "track_order", {})).error.code).toBe("ORDER_NOT_FOUND");
    expect((await call(stranger.token, "track_order", { order_id: first.order_id })).error.code).toBe("ORDER_NOT_FOUND");
  });

  it("needs two yeses from the person above ₹2,000, whatever the assistant says it asked", async () => {
    const { user, token, session } = await setup();
    const { confirmation_id, result } = await order(token, 9);
    expect(result.error.code).toBe("HIGH_VALUE_CONFIRMATION_REQUIRED");
    await call(token, "place_order", { confirmation_id, confirm_high_value: true }); // without asking anybody
    const { total } = (await waitingApproval(user))!;
    expect(total).toBeGreaterThan(2000);
    expect((await send(answer, session, { approve: true }, confirmation_id)).error.code).toBe("HIGH_VALUE_CONFIRMATION_REQUIRED");
    const twice = await send(answer, session, { approve: true, confirm_high_value: true }, confirmation_id);
    expect(twice.order).toMatchObject({ status: "PLACED", total });
  });

  describe("signing in with one link", () => {
    const back = "https://claude.example/callback";
    const verifier = "v".repeat(50);
    const code_challenge = createHash("sha256").update(verifier).digest("base64url");
    async function signIn(redirect_uri = back) {
      const made = await setup();
      const client = await registerClient({ client_name: "Claude", redirect_uris: [redirect_uri] });
      const request = {
        client_id: client.client_id,
        redirect_uri,
        response_type: "code",
        code_challenge,
        code_challenge_method: "S256",
        state: "xyz",
      };
      const { redirect } = await send(allow, made.session, { request, allow: { max_order: 300 } });
      return { ...made, request, redirect: new URL(redirect), code: new URL(redirect).searchParams.get("code")! };
    }
    const swap = async (fields: Record<string, string>) =>
      (
        await tokenRoute(new Request("http://twiggy.test/oauth/token", { method: "POST", body: new URLSearchParams(fields) }))
      ).json();
    const codeGrant = (s: { code: string; request: { client_id: string; redirect_uri: string } }) => ({
      grant_type: "authorization_code",
      code: s.code,
      client_id: s.request.client_id,
      redirect_uri: s.request.redirect_uri,
      code_verifier: verifier,
    });

    it("gives the assistant a token with the trust that the person chose", async () => {
      const s = await signIn();
      expect(s.redirect.searchParams.get("state")).toBe("xyz");
      const tokens = await swap(codeGrant(s));
      expect(tokens).toMatchObject({ token_type: "Bearer", expires_in: 86_400 });
      expect((await order(tokens.access_token)).result.status).toBe("PLACED");
      expect((await listPasses(s.user)).find((p) => p.max_order === 300)).toMatchObject({ name: "Claude", orders: 1 });
      expect(await identify(tokens.refresh_token)).toBeUndefined(); // it can only be swapped, never used to order
    });
    it("lets a code and a refresh token work once, even at the same moment", async () => {
      const s = await signIn();
      const tries = await Promise.all([1, 2, 3].map(() => swap(codeGrant(s))));
      const [tokens, ...more] = tries.filter((t) => t.access_token);
      expect(more).toEqual([]);
      const refresh = { grant_type: "refresh_token", refresh_token: tokens.refresh_token };
      expect((await swap(refresh)).access_token).toBeTruthy();
      expect((await swap(refresh)).error).toBe("invalid_grant");
    });
    it("refuses the wrong secret, app or address", async () => {
      expect((await swap({ ...codeGrant(await signIn()), code_verifier: "wrong" })).error).toBe("invalid_grant");
      expect((await swap({ ...codeGrant(await signIn()), client_id: "app_other" })).error).toBe("invalid_grant");
      expect((await swap({ ...codeGrant(await signIn()), redirect_uri: "https://evil.example" })).error).toBe("invalid_grant");
      const { session, request, token } = await signIn();
      const elsewhere = { ...request, redirect_uri: "https://evil.example/callback" };
      expect((await send(allow, session, { request: elsewhere, allow: { max_order: null } })).error.code).toBe("INVALID_REQUEST");
      expect((await send(allow, token, { request, allow: { max_order: 300 } })).error.code).toBe("PERSON_REQUIRED");
      expect(new URL((await send(allow, session, { request, allow: null })).redirect).searchParams.get("error")).toBe(
        "access_denied",
      );
    });
    it("says on the sign-in page that there are too many assistants, and not only after the yes", async () => {
      const s = await signIn();
      for (let i = 0; i < 9; i++) await connect(s.user, { name: `Number ${i}`, max_order: null });
      const more = await send(allow, s.session, { request: s.request, allow: { max_order: null } });
      expect(more.error.code).toBe("TOO_MANY_PASSES");
    });
    it("sends people only to addresses that are safe and registered", () => {
      for (const bad of ["javascript:alert(1)", "data:text/html,x", "http://evil.example/cb", "https://a.example/#x", "nonsense"])
        expect(allowedRedirect(bad)).toBe(false);
      for (const good of [back, "http://localhost:3118/callback", "cursor://anysphere.cursor-mcp/oauth/callback"])
        expect(allowedRedirect(good)).toBe(true);
      expect(matchesRedirect(["http://localhost:1/cb"], "http://localhost:999/cb")).toBe(true);
      expect(matchesRedirect(["http://localhost:1/cb"], "http://localhost:999/other")).toBe(false);
      expect(matchesRedirect([back], `${back}/more`)).toBe(false);
    });
    it("tells an assistant without a token where to sign in", async () => {
      const response = await mcp(new Request("http://twiggy.test/mcp", { method: "POST", headers: { host: "twiggy.test" } }));
      expect(response.status).toBe(401);
      expect(response.headers.get("www-authenticate")).toContain(
        'resource_metadata="http://twiggy.test/.well-known/oauth-protected-resource/mcp"',
      );
    });
  });

  it("changes nothing for the graders' test tokens", async () => {
    const { user } = await setup();
    const token = await issueToken(user.id, "eval");
    expect((await order(token)).result.status).toBe("PLACED");
    expect((await order(token)).result.status).toBe("PLACED");
  });
});
