import { loadConversation } from "@/lib/agent/conversation";
import { speak } from "@/lib/agent/speech";
import { requireUser } from "@/lib/auth";
import { rateLimit, route } from "@/lib/http";

/** Reads Genie's last reply aloud. The words come from our own saved chat, never from the request, so it can't be used to voice anything else. */
export const GET = route(async (request) => {
  const { user } = await requireUser(request);
  rateLimit(request, "speech", 20, user.id); // each reply costs money
  const reply = (await loadConversation(user.id)).timeline.findLast((t) => t.kind === "genie");
  if (!reply?.text) return new Response(null, { status: 204 });
  return new Response(await speak(reply.text), {
    headers: { "Content-Type": "audio/L16; rate=24000; channels=1", "Cache-Control": "no-store", "X-Accel-Buffering": "no" },
  });
});
