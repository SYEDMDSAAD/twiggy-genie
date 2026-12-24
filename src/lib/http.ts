import { z } from "zod";
import { DomainError } from "./domain/types";

const STATUS: Record<string, number> = {
  UNAUTHORIZED: 401,
  BAD_LOGIN: 401,
  PERSON_REQUIRED: 403,
  VOICE_UNAVAILABLE: 503,
  RATE_LIMITED: 429,
  INVALID_REQUEST: 400,
  INVALID_DIET: 400,
  UNKNOWN_CITY: 400,
  DISH_NOT_FOUND: 404,
  RESTAURANT_NOT_FOUND: 404,
  ORDER_NOT_FOUND: 404,
  TABLE_NOT_FOUND: 404,
  PASS_NOT_FOUND: 404,
};

/** Wraps a route so rule failures become clean JSON and unexpected errors never leak details. */
export function route<A extends unknown[]>(handler: (request: Request, ...args: A) => Promise<Response>) {
  return async (request: Request, ...args: A): Promise<Response> => {
    try {
      return await handler(request, ...args);
    } catch (e) {
      if (e instanceof DomainError)
        return Response.json(
          { error: { code: e.code, message: e.message, details: e.details } },
          { status: STATUS[e.code] ?? 409 },
        );
      console.error(`${request.method} ${new URL(request.url).pathname}`, e);
      return Response.json(
        { error: { code: "INTERNAL_ERROR", message: "Something went wrong on our side. Try again." } },
        { status: 500 },
      );
    }
  };
}

export async function body<T extends z.ZodType>(request: Request, schema: T): Promise<z.infer<T>> {
  const parsed = schema.safeParse(await request.json().catch(() => undefined));
  if (!parsed.success) throw new DomainError("INVALID_REQUEST", z.prettifyError(parsed.error));
  return parsed.data;
}

/** The address people see. Behind Cloud Run the request itself only knows the address inside the container. */
export const originOf = (request: Request) =>
  `${request.headers.get("x-forwarded-proto")?.split(",")[0] ?? new URL(request.url).protocol.slice(0, -1)}://${request.headers.get("host")}`;

/** Cloud Run appends the real address last. Earlier entries can be faked by the caller. */
const clientIp = (request: Request) => request.headers.get("x-forwarded-for")?.split(",").at(-1)?.trim() ?? "local";

const hits = new Map<string, { n: number; reset: number }>();
/** A small per-instance limit. Enough to slow abuse; a shared store would be needed at real scale. */
export function rateLimit(request: Request, name: string, perMinute: number, who = clientIp(request)) {
  const key = `${name}:${who}`;
  const now = Date.now();
  if (hits.size > 5000) for (const [k, v] of hits) if (v.reset < now) hits.delete(k);
  const hit = hits.get(key);
  if (!hit || hit.reset < now) hits.set(key, { n: 1, reset: now + 60_000 });
  else if (++hit.n > perMinute) throw new DomainError("RATE_LIMITED", "Too many requests. Wait a minute and try again.");
}
