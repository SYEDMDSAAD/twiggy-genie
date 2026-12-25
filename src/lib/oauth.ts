// One-link sign-in for assistants: OAuth 2.1 with PKCE. An app registers itself, the person says yes on our page, and the app
// swaps a one-time code for tokens. Those are ordinary Twiggy tokens with a pass, so every rule for assistants applies to them.
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { hashToken, issueToken } from "./auth";
import { pool, row } from "./db";
import { cleanName, createPass, roomForPass } from "./domain/pass";
import type { User } from "./domain/types";

const ACCESS_DAYS = 1;
export const CORS = {
  "Access-Control-Allow-Origin": "*", // safe: nothing here reads a cookie
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, Mcp-Protocol-Version",
  "Cache-Control": "no-store",
};
export const preflight = () => new Response(null, { status: 204, headers: CORS });

/** An error in the shape that OAuth clients expect. */
export class OAuthError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}
export const oauthRoute =
  (work: (request: Request) => Promise<object>, status = 200) =>
  async (request: Request) => {
    try {
      return Response.json(await work(request), { status, headers: CORS });
    } catch (e) {
      if (e instanceof OAuthError)
        return Response.json({ error: e.code, error_description: e.message }, { status: 400, headers: CORS });
      console.error("OAuth failed", e);
      return Response.json({ error: "server_error" }, { status: 500, headers: CORS });
    }
  };

const isLoopback = (u: URL) => u.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname);
/** https, an app on the person's own computer, or an app's own scheme such as cursor://. Never one that a browser would run. */
export function allowedRedirect(uri: string): boolean {
  if (!URL.canParse(uri) || uri.length > 500) return false;
  const u = new URL(uri);
  if (u.hash || u.username) return false;
  if (u.protocol === "https:" || isLoopback(u)) return true;
  return !/^(http|javascript|data|vbscript|file|blob|about|view-source|ws|wss|ftp):$/.test(u.protocol);
}

/** Exactly a registered address. Only apps on the person's own computer may change the port, because they get a new one each time. */
export function matchesRedirect(registered: string[], uri: string): boolean {
  if (registered.includes(uri)) return true;
  if (!URL.canParse(uri) || !isLoopback(new URL(uri))) return false;
  const withoutPort = (x: string) => {
    const u = new URL(x);
    u.port = "";
    return u.href;
  };
  return registered.some((r) => isLoopback(new URL(r)) && withoutPort(r) === withoutPort(uri));
}

export interface Client {
  id: string;
  name: string;
  redirect_uris: string[];
}
export async function registerClient(input: { client_name?: unknown; redirect_uris?: unknown }) {
  const uris = input.redirect_uris;
  if (!Array.isArray(uris) || !uris.length || uris.length > 10 || !uris.every((u) => typeof u === "string" && allowedRedirect(u)))
    throw new OAuthError("invalid_redirect_uri", "Send one to ten redirect_uris that use https or a loopback address.");
  const name = cleanName(typeof input.client_name === "string" ? input.client_name : "");
  const id = `app_${randomBytes(12).toString("base64url")}`;
  await pool.query("INSERT INTO oauth_clients (id, name, redirect_uris) VALUES ($1,$2,$3)", [id, name, uris]);
  return {
    client_id: id,
    client_name: name,
    redirect_uris: uris,
    grant_types: ["authorization_code", "refresh_token"],
    response_types: ["code"],
    token_endpoint_auth_method: "none",
  };
}

export interface AuthorizeRequest {
  client_id: string;
  redirect_uri: string;
  code_challenge: string;
  state?: string;
}
/** Checks a sign-in request before anyone is sent anywhere. A wrong address must never receive a code. */
export async function checkRequest(
  q: Record<string, string | string[] | undefined>,
): Promise<AuthorizeRequest & { client: Client }> {
  const text = (key: string) => (typeof q[key] === "string" ? (q[key] as string) : "");
  const client = await row<Client>(pool, "SELECT * FROM oauth_clients WHERE id = $1", [text("client_id")]);
  if (!client) throw new OAuthError("invalid_client", "Twiggy doesn't know this app. Remove Twiggy from it and add it again.");
  if (!matchesRedirect(client.redirect_uris, text("redirect_uri")))
    throw new OAuthError("invalid_request", "This app asked to send you to an address it never registered.");
  if (text("response_type") !== "code" || text("code_challenge_method") !== "S256" || !/^[\w-]{43}$/.test(text("code_challenge")))
    throw new OAuthError("invalid_request", "This app's sign-in request isn't one that Twiggy supports (code with PKCE S256).");
  return {
    client,
    client_id: client.id,
    redirect_uri: text("redirect_uri"),
    code_challenge: text("code_challenge"),
    ...(text("state") && { state: text("state") }),
  };
}

/** The person said yes or no. Returns where their browser goes next. */
export async function answerRequest(
  user: User,
  request: AuthorizeRequest,
  issuer: string,
  allow: { max_order: number | null } | null,
) {
  const back = new URL(request.redirect_uri);
  if (allow) {
    await roomForPass(user.id);
    const code = randomBytes(32).toString("base64url");
    await pool.query("DELETE FROM oauth_codes WHERE expires_at < now()");
    await pool.query(
      "INSERT INTO oauth_codes (code_hash, client_id, user_id, redirect_uri, challenge, max_order, expires_at) VALUES ($1,$2,$3,$4,$5,$6, now() + interval '1 minute')",
      [hashToken(code), request.client_id, user.id, request.redirect_uri, request.code_challenge, allow.max_order],
    );
    back.searchParams.set("code", code);
  } else back.searchParams.set("error", "access_denied");
  if (request.state) back.searchParams.set("state", request.state);
  back.searchParams.set("iss", issuer);
  return back.href;
}

const invalid = () => new OAuthError("invalid_grant", "This code or token is used, expired or not for this app. Sign in again.");
/** Swaps a code, or a refresh token, for new tokens. Deleting it first means that it can never work twice, even at the same moment. */
export async function exchange(form: URLSearchParams) {
  const get = (key: string) => form.get(key) ?? "";
  if (get("grant_type") === "authorization_code") {
    const grant = await row<{
      client_id: string;
      user_id: string;
      redirect_uri: string;
      challenge: string;
      max_order: number | null;
      expires_at: Date;
      name: string;
    }>(
      pool,
      "DELETE FROM oauth_codes c USING oauth_clients a WHERE c.code_hash = $1 AND a.id = c.client_id RETURNING c.*, a.name",
      [hashToken(get("code"))],
    );
    const proof = createHash("sha256").update(get("code_verifier")).digest();
    if (
      !grant ||
      grant.expires_at < new Date() ||
      grant.client_id !== get("client_id") ||
      grant.redirect_uri !== get("redirect_uri") ||
      !timingSafeEqual(proof, Buffer.from(grant.challenge, "base64url"))
    )
      throw invalid();
    return tokens(grant.user_id, await createPass(grant.user_id, grant.name, grant.max_order));
  }
  if (get("grant_type") === "refresh_token") {
    const old = await row<{ user_id: string; pass_id: string }>(
      pool,
      "DELETE FROM tokens WHERE token_hash = $1 AND kind = 'refresh' AND expires_at > now() RETURNING user_id, pass_id",
      [hashToken(get("refresh_token"))],
    );
    if (!old) throw invalid();
    return tokens(old.user_id, old.pass_id);
  }
  throw new OAuthError("unsupported_grant_type", "Use authorization_code or refresh_token.");
}

async function tokens(userId: string, passId: string) {
  return {
    access_token: await issueToken(userId, "mcp", passId, ACCESS_DAYS),
    refresh_token: await issueToken(userId, "refresh", passId),
    token_type: "Bearer",
    expires_in: ACCESS_DAYS * 86_400,
    scope: "order",
  };
}

export const resourceInfo = (origin: string) => ({
  resource: `${origin}/mcp`,
  authorization_servers: [origin],
  scopes_supported: ["order"],
  bearer_methods_supported: ["header"],
  resource_name: "Twiggy food delivery",
});
export const serverInfo = (origin: string) => ({
  issuer: origin,
  authorization_endpoint: `${origin}/oauth/authorize`,
  token_endpoint: `${origin}/oauth/token`,
  registration_endpoint: `${origin}/oauth/register`,
  response_types_supported: ["code"],
  grant_types_supported: ["authorization_code", "refresh_token"],
  code_challenge_methods_supported: ["S256"],
  token_endpoint_auth_methods_supported: ["none"],
  scopes_supported: ["order"],
  authorization_response_iss_parameter_supported: true,
});
