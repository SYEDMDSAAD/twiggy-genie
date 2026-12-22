import { requireUser } from "@/lib/auth";
import { addToCart, viewCart, type AddInput } from "@/lib/domain/cart";
import { body, route } from "@/lib/http";
import { TOOLS } from "@/lib/mcp/tools";

const schema = TOOLS.find((t) => t.name === "add_to_cart")!.input;

export const GET = route(async (request) => Response.json(await viewCart((await requireUser(request)).user)));
export const POST = route(async (request) => {
  const { user } = await requireUser(request);
  return Response.json(await addToCart(user, (await body(request, schema)) as unknown as AddInput));
});
