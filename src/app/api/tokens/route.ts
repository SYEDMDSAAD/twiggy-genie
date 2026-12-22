import { issueToken, requireUser } from "@/lib/auth";
import { pool } from "@/lib/db";
import { route } from "@/lib/http";

/** Makes a new MCP token for the signed-in user and turns off the old one. Shown once; only its hash is stored. */
export const POST = route(async (request) => {
  const { user } = await requireUser(request);
  await pool.query("DELETE FROM tokens WHERE user_id = $1 AND kind = 'mcp'", [user.id]);
  return Response.json({ token: await issueToken(user.id, "mcp") });
});
