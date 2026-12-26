// Notifications for an installed Twiggy. The push itself is empty: it only wakes the browser, which then asks Twiggy what is new,
// signed in as the person. So the push services of Google, Apple or Mozilla never see anybody's food.
import { createPrivateKey, generateKeyPairSync, sign, type webcrypto } from "node:crypto";
import { setDefaultAutoSelectFamilyAttemptTimeout } from "node:net";
import { pool, row, rows } from "./db";
import { DomainError } from "./domain/types";

// Node gives each address of a server 250 ms and then tries the next one. From Mumbai, Apple's are about 285 ms away. So 15 of 16
// connections were dropped a moment before they would have worked, which took 4.6 seconds, and some notifications never left.
setDefaultAutoSelectFamilyAttemptTimeout(1000);

type JsonWebKey = webcrypto.JsonWebKey;
const KNOWN = /(^|\.)(googleapis\.com|push\.apple\.com|push\.services\.mozilla\.com|notify\.windows\.com)$/;
/** We send requests to this address, so it has to be a real push service and never something inside our own network. */
export const isPushService = (endpoint: string) =>
  URL.canParse(endpoint) &&
  new URL(endpoint).protocol === "https:" &&
  !new URL(endpoint).port &&
  KNOWN.test(new URL(endpoint).hostname);

const b64 = (data: string | Buffer) => Buffer.from(data).toString("base64url");
async function serverKey(): Promise<JsonWebKey> {
  const read = () => row<{ private_jwk: JsonWebKey }>(pool, "SELECT private_jwk FROM server_keys WHERE name = 'push'");
  const found = await read();
  if (found) return found.private_jwk;
  const jwk = generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey.export({ format: "jwk" });
  // Two servers can get here together. The first one wins, and both then read the same key.
  await pool.query("INSERT INTO server_keys VALUES ('push', $1) ON CONFLICT DO NOTHING", [JSON.stringify(jwk)]);
  return (await read())!.private_jwk;
}
const publicPart = (jwk: JsonWebKey) =>
  b64(Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x!, "base64url"), Buffer.from(jwk.y!, "base64url")]));
export const publicKey = async () => publicPart(await serverKey());
/** Known to all our servers and to nobody else, so a request signed with it came from us. */
export const ownSecret = async () => (await serverKey()).d!;

/** The signature that proves to a push service who is sending (VAPID, RFC 8292). */
export function vapid(jwk: JsonWebKey, endpoint: string, now = Date.now()): string {
  const head = b64(JSON.stringify({ typ: "JWT", alg: "ES256" }));
  const claims = b64(
    JSON.stringify({
      aud: new URL(endpoint).origin,
      exp: Math.floor(now / 1000) + 3600,
      sub: "https://twiggy-genie-273988503010.asia-south1.run.app",
    }),
  );
  const key = createPrivateKey({ key: jwk, format: "jwk" });
  const signature = sign("sha256", Buffer.from(`${head}.${claims}`), { key, dsaEncoding: "ieee-p1363" });
  return `vapid t=${head}.${claims}.${b64(signature)}, k=${publicPart(jwk)}`;
}

export async function subscribe(userId: string, endpoint: string) {
  if (!isPushService(endpoint)) throw new DomainError("INVALID_REQUEST", "This browser's notification service isn't supported.");
  await pool.query(
    "INSERT INTO push_subscriptions (endpoint, user_id) VALUES ($1,$2) ON CONFLICT (endpoint) DO UPDATE SET user_id = excluded.user_id",
    [endpoint, userId],
  );
}
export const unsubscribe = (userId: string, endpoint: string) =>
  pool.query("DELETE FROM push_subscriptions WHERE endpoint = $1 AND user_id = $2", [endpoint, userId]);

export const hasDevices = async (userId: string) =>
  !!(await row(pool, "SELECT 1 FROM push_subscriptions WHERE user_id = $1 LIMIT 1", [userId]));

/** Apple's server sometimes doesn't answer. A second try costs a moment, and a lost notification costs the person their dinner. */
async function push(endpoint: string, headers: Record<string, string>) {
  let response: Response | null = null;
  for (const wait of [2000, 3000, 3000]) {
    response = await fetch(endpoint, { method: "POST", headers, redirect: "error", signal: AbortSignal.timeout(wait) }).catch(
      () => null,
    );
    if (response && response.status < 500) break;
  }
  return response;
}

/** Wakes this person's devices. It never fails the order it is about. */
export async function notify(userId: string) {
  try {
    const devices = await rows<{ endpoint: string }>(
      pool,
      "SELECT endpoint FROM push_subscriptions WHERE user_id = $1 ORDER BY created_at DESC LIMIT 5",
      [userId],
    );
    if (!devices.length) return;
    const jwk = await serverKey();
    await Promise.all(
      devices.map(async ({ endpoint }) => {
        const response = await push(endpoint, { Authorization: vapid(jwk, endpoint), TTL: "1800", Urgency: "high" });
        if (response && [404, 410].includes(response.status)) return unsubscribe(userId, endpoint); // the app was removed
        // Only the name of the service: whoever has the whole address could send to this device.
        if (!response?.ok)
          console.error(
            `${new URL(endpoint).hostname} didn't take a notification:`,
            response?.status ?? "no answer",
            (await response?.text().catch(() => ""))?.slice(0, 200) ?? "",
          );
      }),
    );
  } catch (e) {
    console.error("Could not send a notification", e);
  }
}
