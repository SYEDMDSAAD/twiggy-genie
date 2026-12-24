import { originOf } from "@/lib/http";
import { oauthRoute, preflight, resourceInfo } from "@/lib/oauth";

/** Tells an assistant how to sign in. Some ask at this address, others with "/mcp" added at the end. */
export const GET = oauthRoute(async (request) => resourceInfo(originOf(request)));
export const OPTIONS = preflight;
