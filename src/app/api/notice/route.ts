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
  const orders = await listOrders(user);
  const order = orders.find((o) => (o.cancelled_by === "kitchen" && !o.rescued) || o.delivery); // the newest with any news
  const lost = order?.cancelled_by && order;
  if (lost)
    return Response.json({
      title: `${lost.restaurant.name} had to cancel`,
      body: lost.rescue
        ? `Genie found it again: ${lost.rescue.items.map((i) => i.name).join(", ")} from ${lost.rescue.restaurant.name}, ₹${lost.rescue.total}. Tap to say yes.`
        : "You pay nothing. Tap to see what else you can eat.",
      url: lost.table_id ? `/table/${lost.table_id}` : "/orders",
    });
  if (order) {
    const food = order.items.map((i) => i.name).join(", ");
    const [title, body] = {
      TO_KITCHEN: [`${order.restaurant.name} accepted your order`, order.delivery!.message],
      AT_KITCHEN: ["Your food is nearly ready", order.delivery!.message],
      TO_YOU: ["Your food is on the way", order.delivery!.message],
      NEAR: ["Almost there", order.delivery!.message.replace("Almost there: ", "")],
      DELIVERED: ["Your food is here. Enjoy!", `${food}: how was it? Tap and tell Genie.`],
    }[order.delivery!.step];
    return Response.json({ title, body, url: order.table_id ? `/table/${order.table_id}` : "/orders" });
  }
  return Response.json({ title: "Twiggy Genie", body: "Tap to see what is new.", url: "/orders" });
});
