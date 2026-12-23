import { requireUser } from "@/lib/auth";
import { DomainError } from "@/lib/domain/types";
import { route } from "@/lib/http";
import { TOOLS } from "@/lib/mcp/tools";

const search = TOOLS.find((t) => t.name === "search_restaurants")!;
const NUMBERS = new Set(["max_price", "min_rating", "max_eta_minutes", "min_spice", "max_spice", "limit"]);

/** Everything in a URL is text, so turn each filter back into what the tool expects. */
function fromText(key: string, value: string) {
  if (NUMBERS.has(key)) return Number(value);
  if (key.startsWith("exclude_")) return value.split(",");
  return value === "true" ? true : value === "false" ? false : value;
}

/** GET /api/restaurants?query=dosa&max_price=300&veg_only=true. The same filters and the same code as the MCP tool. */
export const GET = route(async (request) => {
  const { user } = await requireUser(request);
  const parsed = search.input.safeParse(
    Object.fromEntries([...new URL(request.url).searchParams].map(([key, value]) => [key, fromText(key, value)])),
  );
  if (!parsed.success) throw new DomainError("INVALID_REQUEST", "Check the search filters.", { issues: parsed.error.issues });
  return Response.json(await search.run(user, parsed.data));
});
