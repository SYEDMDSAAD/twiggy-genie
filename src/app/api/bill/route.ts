import { setPending } from "@/lib/agent/conversation";
import { requireUser } from "@/lib/auth";
import { previewOrder } from "@/lib/domain/orders";
import { route } from "@/lib/http";

/**
 * Prints the bill again after a change made by hand, such as a tap on "+", and tells the chat about it. The bill on screen
 * is then always checked and ready, and a "yes", typed, spoken or tapped, orders exactly what it shows.
 */
export const POST = route(async (request) => {
  const { user } = await requireUser(request);
  const preview = await previewOrder(user);
  await setPending(user.id, { confirmation_id: preview.confirmation_id, total: preview.total, stage: "first" });
  return Response.json(preview);
});
