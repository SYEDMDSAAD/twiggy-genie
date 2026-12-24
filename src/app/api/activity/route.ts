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
      `SELECT c.id::int, c.source, p.name AS assistant, c.tool, c.args, c.ok, c.error_code, c.latency_ms, c.created_at
      FROM tool_calls c LEFT JOIN passes p ON p.id = c.pass_id WHERE c.user_id = $1 AND c.id > $2 ORDER BY c.id DESC LIMIT 40`,
      [user.id, after],
    ),
  });
});
