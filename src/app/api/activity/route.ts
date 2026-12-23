import { requireUser } from "@/lib/auth";
import { pool, rows } from "@/lib/db";
import { route } from "@/lib/http";

/** The live mirror: this user's recent MCP calls, from Genie or from any outside client. */
export const GET = route(async (request) => {
  const { user } = await requireUser(request);
  const after = Number(new URL(request.url).searchParams.get("after") ?? 0) || 0;
  return Response.json({
    calls: await rows(
      pool,
      `SELECT id::int, source, tool, args, ok, error_code, latency_ms, created_at FROM tool_calls
      WHERE user_id = $1 AND id > $2 ORDER BY id DESC LIMIT 40`,
      [user.id, after],
    ),
  });
});
