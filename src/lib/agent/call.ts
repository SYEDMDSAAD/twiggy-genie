import type { Client } from "@modelcontextprotocol/sdk/client/index.js";

/** Models sometimes misspell a tool ("add_top_cart"). They can correct that, so they get told instead of ending the chat. */
export function misspelled(names: string[], name: string): { code: string; message: string } | undefined {
  if (names.includes(name)) return undefined;
  return {
    code: "UNKNOWN_TOOL",
    message: `There is no tool called "${name.slice(0, 60)}". Call one of these, spelled exactly: ${names.join(", ")}.`,
  };
}

/** Runs one tool call and always comes back with an answer. */
export async function callTool(
  mcp: Pick<Client, "callTool">,
  name: string,
  args: Record<string, unknown>,
): Promise<{ ok: boolean; data: any }> {
  try {
    const result = await mcp.callTool({ name, arguments: args });
    const body = JSON.parse((result.content as { text: string }[])[0].text);
    return result.isError ? { ok: false, data: body.error } : { ok: true, data: body };
  } catch (error) {
    console.error(`Tool ${name} failed:`, error instanceof Error ? error.message.slice(0, 300) : error);
    // The request may have gone through before the answer was lost, so never say that nothing happened.
    return {
      ok: false,
      data: {
        code: "TOOL_FAILED",
        message: `${name} didn't answer. Check with view_cart or track_order before trying it again.`,
      },
    };
  }
}
