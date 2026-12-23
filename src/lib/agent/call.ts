import type { Client } from "@modelcontextprotocol/sdk/client/index.js";

/**
 * Runs one tool call and always comes back with an answer. Models sometimes misspell a tool ("add_top_cart").
 * That is a mistake the model can correct, so it gets the error as a result instead of ending the chat.
 */
export async function callTool(mcp: Pick<Client, "callTool">, names: string[], name: string, args: Record<string, any>): Promise<{ ok: boolean; data: any }> {
  if (!names.includes(name)) return { ok: false, data: { code: "UNKNOWN_TOOL", message: `There is no tool called "${name.slice(0, 60)}". Call one of these, spelled exactly: ${names.join(", ")}.` } };
  try {
    const result = await mcp.callTool({ name, arguments: args });
    const body = JSON.parse((result.content as { text: string }[])[0].text);
    return result.isError ? { ok: false, data: body.error } : { ok: true, data: body };
  } catch (error) {
    console.error(`Tool ${name} failed:`, error instanceof Error ? error.message.slice(0, 300) : error);
    // The request may have gone through before the answer was lost, so never say that nothing happened.
    return { ok: false, data: { code: "TOOL_FAILED", message: `${name} didn't answer. Check with view_cart or track_order before trying it again.` } };
  }
}
