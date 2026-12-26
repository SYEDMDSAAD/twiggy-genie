import { dispatch } from "@/lib/agent/dispatch";
import { requireUser } from "@/lib/auth";
import { trackOrder } from "@/lib/domain/orders";
import { route } from "@/lib/http";

/** Live tracking over SSE. Sends the order when its status changes or a rider is found, and closes when it is finished. */
export const GET = route(async (request, { params }: { params: Promise<{ id: string }> }) => {
  const { user } = await requireUser(request);
  const { id } = await params;
  const first = await trackOrder(user, id);
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      try {
        let last = "";
        for (let order = first; !request.signal.aborted; order = await trackOrder(user, id)) {
          const news = `${order.status} ${!!order.delivery}`;
          controller.enqueue(encoder.encode(news !== last ? `data: ${JSON.stringify(order)}\n\n` : ": still here\n\n"));
          last = news;
          if (order.status === "DELIVERED" || order.status === "CANCELLED") break;
          await dispatch(user, id); // does nothing if there is a rider already
          await new Promise((resolve) => setTimeout(resolve, 2000));
        }
        controller.close();
      } catch {
        /* the browser went away; EventSource reconnects by itself */
      }
    },
  });
  return new Response(stream, {
    headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-cache, no-transform", "X-Accel-Buffering": "no" },
  });
});
