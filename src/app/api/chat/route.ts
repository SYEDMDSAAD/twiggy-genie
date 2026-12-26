import { z } from "zod";
import { clearConversation, loadConversation } from "@/lib/agent/conversation";
import { runTurn } from "@/lib/agent/turn";
import type { TurnEvent } from "@/lib/agent/types";
import { requireUser } from "@/lib/auth";
import { startFollowing } from "@/lib/follow";
import { body, rateLimit, route } from "@/lib/http";

export const GET = route(async (request) => {
  const { user } = await requireUser(request);
  return Response.json({ timeline: (await loadConversation(user.id)).timeline });
});
export const DELETE = route(async (request) => {
  await clearConversation((await requireUser(request)).user.id);
  return Response.json({ ok: true });
});

/** Runs one turn and streams it as server-sent events. */
export const POST = route(async (request) => {
  const { user, token } = await requireUser(request);
  rateLimit(request, "chat", 20, user.id); // each message costs money
  const { message, tap } = await body(
    request,
    z.object({
      message: z.string().trim().min(1).max(1000),
      tap: z.object({ dish_id: z.string().max(20).optional() }).optional(),
    }),
  );
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      let ordered = false;
      const emit = (event: TurnEvent) => {
        if (event.type === "order") {
          ordered = true;
          if (event.order.status === "PLACED") startFollowing(request, user, event.order.order_id);
        }
        try {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
        } catch {
          /* browser left; let the turn finish and save */
        }
      };
      try {
        await runTurn({ user, token, message, tap, emit });
      } catch (error) {
        console.error("Chat turn failed", error);
        emit({
          type: "error",
          message: ordered
            ? "Your order is in, but I lost my train of thought after it. Ask me to track it."
            : "I lost my train of thought. Please try again. If you had just said yes, ask me to track your order first.",
        });
      }
      try {
        controller.close();
      } catch {
        /* already closed */
      }
    },
  });
  return new Response(stream, {
    headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-cache, no-transform", "X-Accel-Buffering": "no" },
  });
});
