// Two short versions of a tool result: a line for the screen, and only the useful fields for the model.

// Our tools explain these refusals to an assistant. A person only needs to know what happened.
const IN_SHORT: Record<string, string> = {
  EMPTY_CART: "Cart is empty",
  CONFIRMATION_EXPIRED: "That bill was over 10 minutes old",
  CART_CHANGED: "Something changed after that bill",
  NO_CLEAR_YES: "Waiting for a clear yes",
  PREVIEW_NOT_SEEN: "Waiting for your yes to the bill",
};

export function summarise(name: string, ok: boolean, d: any): string {
  if (!ok) return IN_SHORT[d.code] ?? d.message;
  switch (name) {
    case "search_restaurants":
      if (!d.restaurants.length)
        return d.alternatives.length ? `No match, ${d.alternatives.length} safe alternatives` : "No match";
      return `${d.total_matches} ${d.total_matches === 1 ? "kitchen" : "kitchens"}`;
    case "get_menu":
      return `${d.dishes.filter((x: any) => x.can_order).length} of ${d.dishes.length} dishes are safe for you`;
    case "add_to_cart":
    case "view_cart":
      return d.item_count ? `${d.item_count} in cart, ₹${d.total}` : "Cart is empty";
    case "preview_order":
      return `${d.safety_receipt.filter((c: any) => c.status === "pass").length} checks passed, ₹${d.total}`;
    case "place_order":
      return `Order placed, ₹${d.total}`;
    default:
      return d.status?.replaceAll("_", " ").toLowerCase() ?? "Done";
  }
}

/** The model needs ids and facts, not every field. This cuts the tokens of a search by about half. */
export function forModel(name: string, ok: boolean, d: any): any {
  if (ok && name === "search_restaurants") {
    return {
      total_matches: d.total_matches,
      note: d.note,
      alternatives: d.alternatives,
      restaurants: d.restaurants.map((r: any) => ({
        id: r.id,
        name: r.name,
        cuisine: r.cuisine,
        rating: r.rating,
        is_open: r.is_open,
        matching_dishes: r.matching_dishes.map((x: any) => ({
          id: x.id,
          name: x.name,
          price: x.price,
          spice_level: x.spice_level,
          eta_minutes: x.eta_minutes,
          allergens: x.allergens,
        })),
      })),
    };
  }
  if (ok && name === "preview_order") {
    const { ask_user, next_step, ...bill } = d; // written for outside assistants; Genie has its own instructions
    return {
      ...bill,
      note: "This bill is now on the user's screen. If they asked for another dish as well, add it now. If not, ask whether to place the order.",
    };
  }
  return d;
}
