import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterAll, beforeAll, expect, it } from "vitest";
import { createUser } from "@/lib/auth";
import { pool } from "@/lib/db";
import type { User } from "@/lib/domain/types";
import { createMcpServer } from "@/lib/mcp/server";

let user: User;
const client = new Client({ name: "test", version: "1" });
beforeAll(async () => {
  user = await createUser({ diet: "veg", allergens: [], city: "Pune", budget: 400 }, undefined, true);
  const [ours, theirs] = InMemoryTransport.createLinkedPair();
  await createMcpServer(user, "external", { origin: "http://x" }).connect(ours);
  await client.connect(theirs);
});
afterAll(async () => {
  await client.close();
  await pool.query("DELETE FROM users WHERE id = $1", [user.id]);
  await pool.end();
});

it("offers shortcuts besides the eight tools, and none of them skips the yes", async () => {
  expect((await client.listTools()).tools).toHaveLength(8);
  const { prompts } = await client.listPrompts();
  expect(prompts.map((p) => p.name)).toEqual(["find_food", "order_my_usual", "where_is_my_food"]);
  const say = async (name: string, args = {}) =>
    ((await client.getPrompt({ name, arguments: args })).messages[0].content as { text: string }).text;
  expect(await say("find_food", { craving: "something spicy", max_price: "300" })).toMatch(
    /something spicy.*₹300.*after I say yes/,
  );
  expect(await say("find_food", { craving: "a dosa" })).not.toContain("₹");
  expect(await say("order_my_usual")).toContain("only after I say yes");
});
it("says what is wrong with a bad request", async () => {
  await expect(client.getPrompt({ name: "find_food" })).rejects.toThrow("Missing argument: craving");
  await expect(client.getPrompt({ name: "order_everything" })).rejects.toThrow("Unknown prompt");
});

it("brings a card for the bill and the order, which may load only our own pictures", async () => {
  const { tools } = await client.listTools();
  expect(tools.filter((t) => t._meta?.ui).map((t) => t.name)).toEqual(["preview_order", "place_order", "track_order"]);
  const uri = (tools.find((t) => t.name === "preview_order")!._meta!.ui as { resourceUri: string }).resourceUri;
  const [card] = (await client.readResource({ uri })).contents as { mimeType: string; text: string; _meta: object }[];
  expect(card.mimeType).toBe("text/html;profile=mcp-app");
  expect(card._meta).toEqual({ ui: { csp: { resourceDomains: ["http://x"], connectDomains: [] }, prefersBorder: false } });
  expect(card.text).not.toMatch(/innerHTML|insertAdjacentHTML|document\.write|eval\(/); // names come from restaurants
});
