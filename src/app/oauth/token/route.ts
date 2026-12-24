import { exchange, oauthRoute, preflight } from "@/lib/oauth";

export const POST = oauthRoute(async (request) => exchange(new URLSearchParams(await request.text())));
export const OPTIONS = preflight;
