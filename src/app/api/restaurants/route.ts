import { requireUser } from "@/lib/auth";
import { searchRestaurants, type SearchInput } from "@/lib/domain/catalog";
import { DomainError } from "@/lib/domain/types";
import { route } from "@/lib/http";
import { TOOLS } from "@/lib/mcp/tools";

const schema = TOOLS.find((t) => t.name === "search_restaurants")!.input;
const NUMBERS = new Set(["max_price", "min_rating", "max_eta_minutes", "min_spice", "max_spice", "limit"]);

/** GET /api/restaurants?query=dosa&max_price=300&veg_only=true. Same filters as the MCP tool. */
export const GET = route(async (request) => {
  const { user } = await requireUser(request);
  const input = Object.fromEntries([...new URL(request.url).searchParams].map(([key, value]) => [key,
    NUMBERS.has(key) ? Number(value) : value === "true" ? true : value === "false" ? false : key === "exclude_allergens" ? value.split(",") : value]));
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw new DomainError("INVALID_REQUEST", "Check the search filters.", { issues: parsed.error.issues });
  return Response.json(await searchRestaurants(user, parsed.data as SearchInput));
});
