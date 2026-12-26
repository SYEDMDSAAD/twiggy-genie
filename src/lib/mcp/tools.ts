// The eight MCP tools. Each one is a name, two schemas and a handler; the rules live in ../domain.
import { z } from "zod";
import { getMenu, searchRestaurants } from "../domain/catalog";
import { addToCart, viewCart } from "../domain/cart";
import { giveNearest } from "../domain/delivery";
import { cancelOrder, otherOrders, placeOrder, previewOrder, trackOrder, unapprovedBill, type OrderView } from "../domain/orders";
import { RIDE_STEPS } from "../domain/ride";
import { fullMeals, pairWithCart } from "../domain/meal";
import { DomainError, type User } from "../domain/types";

const dish = z.object({
  id: z.string(),
  name: z.string(),
  price: z.number().describe("Rupees"),
  veg_type: z.enum(["veg", "egg", "nonveg"]),
  jain_friendly: z.boolean(),
  spice_level: z.number().describe("0 (none) to 5 (very hot)"),
  allergens: z.array(z.string()),
  prep_minutes: z.number(),
  rating: z.number(),
  eta_minutes: z.number().describe("Prep time plus travel time"),
});
const restaurant = z.object({
  id: z.string(),
  name: z.string(),
  city: z.string(),
  cuisine: z.string(),
  description: z.string(),
  description_withheld: z.boolean().describe("True if the restaurant's own text had unexpected content and was replaced"),
  rating: z.number(),
  price_band: z.number(),
  is_open: z.boolean().describe("If false, it can't take orders"),
  open_hours: z.string(),
  within_listed_hours: z.boolean(),
  distance_km: z.number(),
});
const alternative = z.object({
  kind: z.enum(["closest", "cheapest", "fastest"]),
  dish_id: z.string(),
  dish_name: z.string(),
  restaurant_id: z.string(),
  restaurant_name: z.string(),
  veg_type: z.enum(["veg", "egg", "nonveg"]),
  price: z.number(),
  spice_level: z.number(),
  eta_minutes: z.number(),
  trade_offs: z.array(z.string()).describe("How this differs from the request. Tell the user."),
});
const cart = z.object({
  restaurant: z.object({ id: z.string(), name: z.string(), is_open: z.boolean() }).nullable(),
  items: z.array(
    z.object({
      dish_id: z.string(),
      name: z.string(),
      quantity: z.number(),
      price: z.number(),
      line_total: z.number(),
      veg_type: z.string(),
      jain_friendly: z.boolean(),
      spice_level: z.number(),
      allergens: z.array(z.string()),
    }),
  ),
  item_count: z.number(),
  total: z.number().describe("Rupees"),
  eta_minutes: z.number().nullable(),
  default_budget: z.number(),
  over_budget_by: z.number(),
});
const check = z.object({ name: z.string(), status: z.enum(["pass", "warn"]), detail: z.string() });
const status = z.enum(["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED", "CANCELLED"]);
const order = z.object({
  order_id: z.string(),
  status,
  restaurant: z.object({ id: z.string(), name: z.string() }),
  items: z.array(z.object({ dish_id: z.string(), name: z.string(), price: z.number(), quantity: z.number() })),
  total: z.number(),
  eta_minutes: z.number(),
  deliver_to: z.string(),
  placed_at: z.string(),
  can_cancel: z.boolean(),
  timeline: z.array(z.object({ status, at: z.string() })),
  safety_receipt: z.array(check),
  table_id: z.string().nullable().describe("Set if this was a Family Order for a whole table"),
  cancelled_by: z.enum(["user", "kitchen"]).nullable(),
  rescued: z.boolean().describe("The kitchen cancelled, and the user already ordered a replacement"),
  rescue: z
    .object({
      key: z.string(),
      restaurant: z.object({ id: z.string(), name: z.string() }),
      items: z.array(
        z.object({
          dish_id: z.string(),
          name: z.string(),
          veg_type: z.string(),
          price: z.number(),
          quantity: z.number(),
          replaces: z.string(),
          same_dish: z.boolean(),
        }),
      ),
      total: z.number(),
      saves: z.number().describe("How much less it costs than the lost order"),
      eta_minutes: z.number(),
      ask_user: z.string(),
    })
    .nullable()
    .describe(
      "Set if the kitchen cancelled: the closest safe replacement that costs no more. Put ask_user to the user. After a yes, add its items to the cart (replace_cart for the first one) and call preview_order.",
    ),
  delivery: z
    .object({
      step: z.enum(RIDE_STEPS),
      message: z.string(),
      km_away: z.number().nullable(),
      rider: z.object({ name: z.string(), vehicle: z.string(), rating: z.number() }),
      why: z.string(),
    })
    .nullable()
    .optional()
    .describe(
      "Who brings the food, and where they are now. Tell the user what message says. Null until the kitchen has accepted.",
    ),
});

/** Usually the AI has found a rider by now. If not, the nearest one goes, so an assistant's question never waits for an AI. */
async function withRider(user: User, order: OrderView) {
  if (order.delivery || !["ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY"].includes(order.status)) return order;
  await giveNearest(user, order.order_id);
  return trackOrder(user, order.order_id);
}

export interface Tool {
  name: string;
  title: string;
  description: string;
  input: z.ZodObject;
  output: z.ZodObject;
  annotations: { readOnlyHint: boolean; destructiveHint: boolean; idempotentHint: boolean; openWorldHint: boolean };
  /** `pass` is set when an outside assistant is calling. Only ordering and cancelling care about it. */
  /** Apps that can show cards show this result as one. */
  card?: boolean;
  run: (user: User, input: any, pass?: { id: string }) => Promise<object>;
}

function tool<I extends z.ZodObject, O extends z.ZodObject>(t: {
  name: string;
  title: string;
  description: string;
  input: I;
  output: O;
  writes?: boolean;
  destructive?: boolean;
  card?: boolean;
  run: (user: User, input: z.infer<I>, pass?: { id: string }) => Promise<z.infer<O>>;
}): Tool {
  const { writes = false, destructive = false, ...rest } = t;
  return {
    ...rest,
    annotations: { readOnlyHint: !writes, destructiveHint: destructive, idempotentHint: !writes, openWorldHint: false },
  };
}

const id = (what: string, example: string) => z.string().min(1).max(80).describe(`${what}, for example ${example}`);

export const TOOLS: Tool[] = [
  tool({
    name: "search_restaurants",
    title: "Search restaurants",
    description:
      "Find restaurants and matching dishes in the user's city. The user's diet and allergies are always applied. If nothing matches, `alternatives` lists up to three safe substitutes with their trade-offs. For 'what goes with this?' set meal to for_cart. For a main together with rice or roti set meal to full.",
    input: z.object({
      query: z
        .string()
        .max(200)
        .optional()
        .describe(
          "Dish, cuisine or restaurant name, for example 'chicken biryani', or a wish: 'healthy', 'high protein', 'sweet'. Leave out words like 'dinner' or 'under 300'.",
        ),
      cuisine: z
        .string()
        .max(40)
        .optional()
        .describe("South Indian, North Indian, Chinese, Street Food, Healthy, Seafood, Biryani or Desserts"),
      veg_only: z.boolean().optional(),
      diet: z
        .string()
        .max(40)
        .optional()
        .describe(
          "A stricter diet than the profile for this search only, for example for a guest: 'veg', 'vegan', or 'jain' (no onion or garlic)",
        ),
      max_price: z.number().positive().optional().describe("Highest price of one dish, in rupees"),
      min_rating: z.number().min(0).max(5).optional().describe("Lowest restaurant rating"),
      max_eta_minutes: z.number().positive().optional().describe("Slowest acceptable delivery"),
      min_spice: z.number().min(0).max(5).optional().describe("3 or more is spicy"),
      max_spice: z.number().min(0).max(5).optional().describe("1 or less is mild"),
      exclude_allergens: z
        .array(z.string().max(40))
        .max(20)
        .optional()
        .describe("Extra ingredients to avoid, on top of the profile"),
      exclude_cuisines: z.array(z.string().max(40)).max(8).optional().describe("Cuisines the user said no to"),
      exclude_dishes: z
        .array(z.string().max(80))
        .max(60)
        .optional()
        .describe("Dish names the user has already seen. The results are then all different dishes."),
      meal: z
        .enum(["for_cart", "full"])
        .optional()
        .describe(
          "'for_cart': only dishes that complete the meal in the cart, from the same restaurant. 'full': a new main plus rice or bread, from one restaurant; max_price is then for both.",
        ),
      include_closed: z.boolean().optional().describe("Also list closed restaurants"),
      sort_by: z.enum(["relevance", "price", "rating", "eta", "spice"]).optional(),
      limit: z.number().int().min(1).max(20).optional().describe("Default 5"),
    }),
    output: z.object({
      city: z.string(),
      total_matches: z.number(),
      restaurants: z.array(restaurant.extend({ eta_minutes: z.number(), matching_dishes: z.array(dish) })),
      profile_applied: z.object({ diet: z.string(), allergens: z.array(z.string()), default_budget: z.number() }),
      alternatives: z.array(alternative),
      note: z.string().optional(),
    }),
    run: (user, input) =>
      input.meal === "for_cart"
        ? pairWithCart(user, input)
        : input.meal === "full"
          ? fullMeals(user, input)
          : searchRestaurants(user, input),
  }),
  tool({
    name: "get_menu",
    title: "Get menu",
    description: "Full menu of one restaurant. Each dish says whether this user can order it, and if not, why.",
    input: z.object({
      restaurant_id: id("Restaurant id, or its exact name", "R001"),
      only_safe: z.boolean().optional().describe("Leave out dishes this user can't have"),
    }),
    output: z.object({
      restaurant,
      dishes: z.array(dish.extend({ can_order: z.boolean(), blocked_because: z.array(z.string()) })),
    }),
    run: (user, input) => getMenu(user, input.restaurant_id, input.only_safe),
  }),
  tool({
    name: "add_to_cart",
    title: "Add to cart",
    description:
      "Add, change, swap or remove a dish. Refuses dishes that break the user's diet or allergies, and closed restaurants. To change a quantity use mode 'set'; quantity 0 removes the dish. To swap, pass the old dish as replaces_dish_id.",
    input: z.object({
      dish_id: id("Dish id", "D0001"),
      quantity: z.number().int().min(0).max(50).optional().describe("Default 1"),
      mode: z
        .enum(["add", "set"])
        .optional()
        .describe("'add' increases the quantity (default). 'set' makes it exactly this number."),
      replaces_dish_id: z.string().max(80).optional().describe("Dish to take out in the same step"),
      replace_cart: z
        .boolean()
        .optional()
        .describe(
          "Needed for a dish from another restaurant: it empties the cart first. Ask the user before using it. To exchange one dish, use replaces_dish_id.",
        ),
    }),
    output: cart,
    writes: true,
    run: addToCart,
  }),
  tool({
    name: "view_cart",
    title: "View cart",
    description: "What is in the cart now, with the total and delivery time.",
    input: z.object({}),
    output: cart,
    run: (user) => viewCart(user),
  }),
  tool({
    name: "preview_order",
    card: true,
    title: "Preview order",
    description:
      "Check the cart and get a confirmation_id, valid for 10 minutes and only for this exact cart. Nothing is ordered. Then end your turn: show the user the bill and wait for their yes.",
    input: z.object({}),
    output: cart.extend({
      confirmation_id: z.string(),
      expires_at: z.string(),
      deliver_to: z.string(),
      requires_second_confirmation: z.boolean(),
      safety_receipt: z.array(check),
      next_step: z.string(),
      ask_user: z.string().describe("The question to put to the user, word for word or in their language"),
    }),
    writes: true,
    run: (user) => previewOrder(user),
  }),
  tool({
    name: "place_order",
    card: true,
    title: "Place order",
    description:
      "Place the previewed order. Never call it in the same turn as preview_order: the user must see the bill and answer yes first, even if they already said to just order. Above ₹2,000 the first call is refused on purpose: end your turn, ask the user again, and retry with confirm_high_value: true only after a second yes. APPROVAL_NEEDED is not a failure: the user has to approve this bill on Twiggy, so give them approve_url.",
    input: z.object({
      confirmation_id: id("From preview_order", "cnf_..."),
      confirm_high_value: z.boolean().optional().describe("Set to true only after the user agreed a second time"),
    }),
    output: order,
    writes: true,
    destructive: true,
    run: (user, input, pass) => placeOrder(user, input, undefined, pass),
  }),
  tool({
    name: "track_order",
    card: true,
    title: "Track order",
    description:
      "Current status and timeline of an order, and where the rider is. Without an id, returns the latest order, and `other_orders` has up to five more with their ids, newest first. The user may not know an id, so look there instead of asking for one. If the kitchen cancelled the order, `rescue` has a safe replacement to offer.",
    input: z.object({ order_id: z.string().max(80).optional() }),
    output: order.extend({
      other_orders: z
        .array(
          z.object({
            order_id: z.string(),
            status,
            restaurant: z.string(),
            items: z.string(),
            total: z.number(),
            placed_at: z.string(),
          }),
        )
        .optional()
        .describe("Only without an order_id. Call track_order with one of these ids for its timeline."),
      unapproved_bill: z
        .object({ status: z.enum(["WAITING", "REFUSED", "EXPIRED"]), total: z.number(), message: z.string() })
        .optional()
        .describe(
          "Set if the last bill you asked the user to approve on Twiggy was not ordered. The order above is then an older one. Tell the user what message says.",
        ),
    }),
    run: async (user, input, pass) => {
      if (input.order_id) return withRider(user, await trackOrder(user, input.order_id));
      const unapproved_bill = pass && (await unapprovedBill(user, pass.id));
      const latest = await trackOrder(user)
        .then((order) => withRider(user, order))
        .catch((e) => {
          if (unapproved_bill && e instanceof DomainError) e.details.unapproved_bill = unapproved_bill;
          throw e;
        });
      return { ...latest, other_orders: await otherOrders(user, latest.order_id), ...(unapproved_bill && { unapproved_bill }) };
    },
  }),
  tool({
    name: "cancel_order",
    title: "Cancel order",
    description: "Cancel an order. Works only while it is PLACED or ACCEPTED.",
    input: z.object({ order_id: id("Order id", "ord_...") }),
    output: order,
    writes: true,
    destructive: true,
    run: (user, input, pass) => cancelOrder(user, input.order_id, undefined, pass),
  }),
];

// Clients and models vary the spelling of arguments. Map the common ones instead of failing the call.
const ARG_ALIASES: Record<string, string> = {
  restaurantId: "restaurant_id",
  dishId: "dish_id",
  item_id: "dish_id",
  qty: "quantity",
  confirmationId: "confirmation_id",
  orderId: "order_id",
  maxPrice: "max_price",
  price_max: "max_price",
  budget: "max_price",
  minRating: "min_rating",
  rating: "min_rating",
  veg: "veg_only",
  vegetarian: "veg_only",
  max_eta: "max_eta_minutes",
  allergens: "exclude_allergens",
  q: "query",
  dish: "query",
};

export function normaliseArgs(tool: Tool, args: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(args)) {
    if (value === null) continue; // some models send null for "not given"
    const name = key in tool.input.shape ? key : (ARG_ALIASES[key] ?? key);
    if (!(name in out)) out[name] = value;
  }
  return out;
}
