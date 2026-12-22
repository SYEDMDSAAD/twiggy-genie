import { z } from "zod";
import { clearConversation, loadConversation, runTurn } from "@/lib/agent/run";
import type { TurnEvent } from "@/lib/agent/types";
import { requireUser } from "@/lib/auth";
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
  const { message } = await body(request, z.object({ message: z.string().trim().min(1).max(1000) }));
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const emit = (event: TurnEvent) => { try { controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`)); } catch { /* browser left; let the turn finish and save */ } };
      try {
        await runTurn({ user, token, message, emit });
      } catch (error) {
        console.error("Chat turn failed", error);
        emit({ type: "error", message: "I lost my train of thought. Nothing was ordered. Please try again." });
      }
      try { controller.close(); } catch { /* already closed */ }
    },
  });
  return new Response(stream, { headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-cache, no-transform", "X-Accel-Buffering": "no" } });
});
