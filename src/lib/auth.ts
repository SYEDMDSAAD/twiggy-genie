import { createHash, randomBytes, scrypt as scryptCb, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { pool, row } from "./db";
import { CITIES, parseCity } from "./domain/geo";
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
const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");
const TOKEN_DAYS = { session: 14, mcp: 60, eval: 60 };
type TokenKind = keyof typeof TOKEN_DAYS;

export async function issueToken(userId: string, kind: TokenKind): Promise<string> {
  const token = `twg_${randomBytes(32).toString("base64url")}`;
  await pool.query(
    "INSERT INTO tokens (token_hash, user_id, kind, expires_at) VALUES ($1,$2,$3, now() + make_interval(days => $4))",
    [hashToken(token), userId, kind, TOKEN_DAYS[kind]],
  );
  return token;
}

export const revokeToken = (token: string) => pool.query("DELETE FROM tokens WHERE token_hash = $1", [hashToken(token)]);

async function identify(token: string | undefined | null): Promise<{ user: User; kind: TokenKind } | undefined> {
  if (!token) return undefined;
  const found = await row<User & { kind: TokenKind }>(
    pool,
    "SELECT u.*, t.kind FROM tokens t JOIN users u ON u.id = t.user_id WHERE t.token_hash = $1 AND t.expires_at > now()",
    [hashToken(token)],
  );
  if (!found) return undefined;
  const { kind, ...user } = found;
  return { user, kind };
}
export const userForToken = async (token: string | undefined | null) => (await identify(token))?.user;

export function bearer(request: Request): string | undefined {
  return request.headers.get("authorization")?.match(/^Bearer\s+(\S+)$/i)?.[1];
}

export function tokenFrom(request: Request): string | undefined {
  const cookie = request.headers.get("cookie")?.match(new RegExp(`(?:^|;\\s*)${SESSION_COOKIE}=([^;]+)`))?.[1];
  return bearer(request) ?? cookie;
}

export async function requireUser(request: Request): Promise<{ user: User; token: string; kind: TokenKind }> {
  const token = tokenFrom(request);
  const found = await identify(token);
  if (!found) throw new DomainError("UNAUTHORIZED", "Sign in, or send a valid bearer token.");
  return { ...found, token: token! };
}

/**
 * For the settings that protect the user: food rules and tokens. An assistant's token is refused here,
 * so an assistant can never switch off an allergy and then order the dish.
 */
export async function requirePerson(request: Request): Promise<User> {
  const { user, kind } = await requireUser(request);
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
