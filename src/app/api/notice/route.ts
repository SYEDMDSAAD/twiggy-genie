import { requirePerson } from "@/lib/auth";
import { listOrders, waitingApproval } from "@/lib/domain/orders";
import { route } from "@/lib/http";

/** What an installed Twiggy shows when a push wakes it: the one thing that needs this person now. */
export const GET = route(async (request) => {
  const user = await requirePerson(request);
  const waiting = await waitingApproval(user);
  if (waiting && !waiting.changed)
    return Response.json({
      title: `${waiting.assistant} wants to order`,
      body: `${waiting.items.map((i) => i.name).join(", ")}, ₹${waiting.total}. Tap to check.`,
      url: "/approve",
    });
  const lost = (await listOrders(user)).find((o) => o.cancelled_by === "kitchen" && !o.rescued);
  if (lost)
    return Response.json({
      title: `${lost.restaurant.name} had to cancel`,
      body: lost.rescue
        ? `Genie found it again: ${lost.rescue.items.map((i) => i.name).join(", ")} from ${lost.rescue.restaurant.name}, ₹${lost.rescue.total}. Tap to say yes.`
        : "You pay nothing. Tap to see what else you can eat.",
      url: lost.table_id ? `/table/${lost.table_id}` : "/orders",
    });
  return Response.json({ title: "Twiggy Genie", body: "Tap to see what is new.", url: "/orders" });
});
