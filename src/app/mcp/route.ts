import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { bearer, identify } from "@/lib/auth";
import { startFollowing } from "@/lib/follow";
import { originOf } from "@/lib/http";
import { createMcpServer } from "@/lib/mcp/server";

export const dynamic = "force-dynamic";

const CORS = {
  "Access-Control-Allow-Origin": "*", // safe: auth is a bearer header, never a cookie
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Expose-Headers": "WWW-Authenticate",
  "Access-Control-Allow-Headers":
    "Authorization, Content-Type, Accept, Mcp-Session-Id, Mcp-Protocol-Version, Last-Event-ID, X-Twiggy-Client",
};

const rpcError = (status: number, code: number, message: string, headers: Record<string, string> = {}) =>
  Response.json({ jsonrpc: "2.0", id: null, error: { code, message } }, { status, headers: { ...CORS, ...headers } });

/** Stateless Streamable HTTP: every POST stands alone, so any server instance can answer it. */
export async function POST(request: Request) {
  const caller = await identify(bearer(request));
  if (!caller) {
    return rpcError(401, -32001, "Missing or invalid bearer token. Get a test token from POST /api/eval/token.", {
      "WWW-Authenticate": `Bearer realm="twiggy", resource_metadata="${originOf(request)}/.well-known/oauth-protected-resource/mcp"`,
    });
  }
  if (Number(request.headers.get("content-length") ?? 0) > 100_000) return rpcError(413, -32600, "Request too large.");

  // The SDK insists on both types in Accept. Simple scripts often send only one, so fill it in for them.
  const headers = new Headers(request.headers);
  headers.set("accept", "application/json, text/event-stream");
  const source = request.headers.get("x-twiggy-client") === "genie" ? "genie" : "external"; // a label for the activity log only

  const server = createMcpServer(caller.user, source, {
    pass: caller.pass,
    origin: originOf(request),
    // Genie reaches this from inside the server, without our public address. So for its orders the chat does this.
    ...(source === "external" && { onOrder: (orderId) => startFollowing(request, caller.user, orderId) }),
  });
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  await server.connect(transport);
  const response = await transport.handleRequest(
    new Request(request.url, { method: "POST", headers, body: await request.text() }),
  );
  const out = new Headers(response.headers);
  for (const [key, value] of Object.entries(CORS)) out.set(key, value);
  return new Response(response.body, { status: response.status, headers: out });
}

// No server-to-client stream and no sessions to end. The MCP spec allows 405 for both.
const notAllowed = () => rpcError(405, -32000, "Use POST.", { Allow: "POST, OPTIONS" });
export { notAllowed as GET, notAllowed as DELETE };
export const OPTIONS = () => new Response(null, { status: 204, headers: CORS });
