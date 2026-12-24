// The smallest possible MCP client, for the pages that show what an outside assistant can and can't do.

/** Calls the public server with only a token, never with this browser's own sign-in. */
export async function sendAs(token: string, method: string, path: string, body: object): Promise<any> {
  const response = await fetch(path, {
    method,
    credentials: "omit",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(body),
  });
  return response.json();
}
export async function callAs(token: string, name: string, args: object = {}): Promise<any> {
  const { result, error } = await sendAs(token, "POST", "/mcp", {
    jsonrpc: "2.0",
    id: 1,
    method: "tools/call",
    params: { name, arguments: args },
  });
  return error ? { error } : JSON.parse(result.content[0].text);
}
