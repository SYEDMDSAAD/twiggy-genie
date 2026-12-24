import { createHash, randomBytes, scrypt as scryptCb, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { pool, row } from "./db";
import { CITIES, parseCity } from "./domain/geo";
import { createPass, loseTrust } from "./domain/pass";
import { isStricter, parseAllergens, parseDiet } from "./domain/policy";
import { DomainError, type Diet, type User } from "./domain/types";

const scrypt = promisify(scryptCb) as (password: string, salt: Buffer, length: number) => Promise<Buffer>;
export const SESSION_COOKIE = "twiggy_session";

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  return `${salt.toString("hex")}:${(await scrypt(password, salt, 32)).toString("hex")}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [salt, hash] = stored.split(":").map((part) => Buffer.from(part, "hex"));
  return timingSafeEqual(await scrypt(password, salt, 32), hash);
}

// Only the hash is saved. A leaked database would not contain a usable token.
export const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");
const TOKEN_DAYS = { session: 14, mcp: 60, eval: 60, refresh: 60 };
type TokenKind = keyof typeof TOKEN_DAYS;

export async function issueToken(
  userId: string,
  kind: TokenKind,
  passId: string | null = null,
  days = TOKEN_DAYS[kind],
): Promise<string> {
  const token = `twg_${randomBytes(32).toString("base64url")}`;
  await pool.query(
    "INSERT INTO tokens (token_hash, user_id, kind, pass_id, expires_at) VALUES ($1,$2,$3,$4, now() + make_interval(days => $5))",
    [hashToken(token), userId, kind, passId, days],
  );
  return token;
}

/** Connects one assistant: a new pass, and a token that carries it. */
export const connect = async (user: User, { name, max_order }: { name?: string; max_order: number | null }) =>
  issueToken(user.id, "mcp", await createPass(user.id, name, max_order));

export const revokeToken = (token: string) => pool.query("DELETE FROM tokens WHERE token_hash = $1", [hashToken(token)]);

export interface Caller {
  user: User;
  kind: TokenKind;
  /** Set for an outside assistant that a person connected. Test tokens and people have none. */
  pass?: { id: string };
}
export async function identify(token: string | undefined | null): Promise<Caller | undefined> {
  if (!token) return undefined;
  const found = await row<User & { kind: TokenKind; pass_id: string | null }>(
    pool,
    "SELECT u.*, t.kind, t.pass_id FROM tokens t JOIN users u ON u.id = t.user_id WHERE t.token_hash = $1 AND t.kind <> 'refresh' AND t.expires_at > now()",
    [hashToken(token)],
  );
  if (!found) return undefined;
  const { kind, pass_id, ...user } = found;
  if (kind === "mcp" && !pass_id) return undefined; // every connected assistant has a pass, so a token without one is a mistake
  return { user, kind, ...(pass_id && { pass: { id: pass_id } }) };
}
export const userForToken = async (token: string | undefined | null) => (await identify(token))?.user;

export function bearer(request: Request): string | undefined {
  return request.headers.get("authorization")?.match(/^Bearer\s+(\S+)$/i)?.[1];
}

export function tokenFrom(request: Request): string | undefined {
  const cookie = request.headers.get("cookie")?.match(new RegExp(`(?:^|;\\s*)${SESSION_COOKIE}=([^;]+)`))?.[1];
  return bearer(request) ?? cookie;
}

export async function requireUser(request: Request): Promise<Caller & { token: string }> {
  const token = tokenFrom(request);
  const found = await identify(token);
  if (!found) throw new DomainError("UNAUTHORIZED", "Sign in, or send a valid bearer token.");
  return { ...found, token: token! };
}

/**
 * For everything that protects the user: food rules, tokens, passes and approvals. An assistant's token is refused here, so an
 * assistant can never switch off an allergy, raise its own limit or approve its own order. Trying costs it the trust it had.
 */
export async function requirePerson(request: Request): Promise<User> {
  const { user, kind, pass } = await requireUser(request);
  if (pass) await loseTrust(pool, pass.id, "It tried to do something that only you may do, so it asks every time again.");
  if (kind !== "session")
    throw new DomainError(
      "PERSON_REQUIRED",
      "Only you can change this, signed in on the Twiggy site. An assistant's token can't.",
    );
  return user;
}

export interface ProfileInput {
  name?: string;
  diet: string;
  allergens?: string[];
  city: string;
  area?: string;
  address?: string;
  budget?: number;
}

export function parseProfile(input: ProfileInput) {
  const city = parseCity(input.city);
  const { known, unverified } = parseAllergens(input.allergens ?? []);
  const area = input.area && CITIES[city].areas[input.area];
  const [lat, lng] = area || [CITIES[city].lat, CITIES[city].lng];
  const address = [input.address?.trim(), area ? input.area : undefined, city].filter(Boolean).join(", ");
  return {
    name: input.name?.trim() || "Guest",
    diet: parseDiet(input.diet),
    allergens: known,
    unverified,
    city,
    address,
    lat,
    lng,
    budget: Math.round(input.budget ?? 500),
  };
}

export async function createUser(
  input: ProfileInput,
  login?: { email: string; password: string },
  isEval = false,
): Promise<User> {
  const p = parseProfile(input);
  const user = await row<User>(
    pool,
    `INSERT INTO users (email, password_hash, name, diet, allergens, unverified_allergens, city, address, lat, lng, budget, is_eval)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) ON CONFLICT (email) DO NOTHING RETURNING *`,
    [
      login?.email.trim().toLowerCase() ?? null,
      login ? await hashPassword(login.password) : null,
      p.name,
      p.diet,
      p.allergens,
      p.unverified,
      p.city,
      p.address,
      p.lat,
      p.lng,
      p.budget,
      isEval,
    ],
  );
  if (!user) throw new DomainError("EMAIL_TAKEN", "An account with that email already exists. Log in instead.");
  return user;
}

export async function updateProfile(user: User, input: ProfileInput): Promise<User> {
  const p = parseProfile(input);
  return (await row<User>(
    pool,
    `UPDATE users SET name=$2, diet=$3, allergens=$4, unverified_allergens=$5, city=$6, address=$7, lat=$8, lng=$9, budget=$10 WHERE id=$1 RETURNING *`,
    [user.id, p.name, p.diet, p.allergens, p.unverified, p.city, p.address, p.lat, p.lng, p.budget],
  ))!;
}

/** Adds food rules the user stated in chat. It can only make them stricter, so no message can switch a rule off. */
export async function tightenRules(
  user: User,
  stated: { diet?: Diet; allergens: string[]; unverified: string[] },
): Promise<{ user: User; added: string[] }> {
  const diet = stated.diet && isStricter(stated.diet, user.diet) ? stated.diet : undefined;
  const allergens = stated.allergens.filter((a) => !user.allergens.includes(a));
  const unverified = stated.unverified.filter((a) => !user.unverified_allergens.includes(a));
  const added = [
    ...(diet ? [`${diet} diet`] : []),
    ...[...allergens, ...unverified].map((a) => `${a.replaceAll("_", " ")} allergy`),
  ];
  if (!added.length) return { user, added };
  const updated = await row<User>(
    pool,
    "UPDATE users SET diet = $2, allergens = allergens || $3, unverified_allergens = unverified_allergens || $4 WHERE id = $1 RETURNING *",
    [user.id, diet ?? user.diet, allergens, unverified],
  );
  return { user: updated!, added };
}
