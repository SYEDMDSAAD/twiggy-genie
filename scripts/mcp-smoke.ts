// Connects with the official MCP client and walks through one order. Usage: npm run mcp:smoke -- https://your-url
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const base = process.argv[2] ?? "http://localhost:3000";
const { token } = await (
  await fetch(`${base}/api/eval/token`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ diet: "veg", allergens: ["peanut"], city: "Bengaluru", budget: 500 }),
  })
).json();
const client = new Client({ name: "twiggy-smoke", version: "1.0.0" });
await client.connect(
  new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }),
);

const { tools } = await client.listTools(); // the client then checks every result against its output schema
const expected = [
  "search_restaurants",
  "get_menu",
  "add_to_cart",
  "view_cart",
  "preview_order",
  "place_order",
  "track_order",
  "cancel_order",
];
if (tools.map((t) => t.name).join() !== expected.join()) throw new Error(`Unexpected tools: ${tools.map((t) => t.name)}`);

async function call(name: string, args = {}, expectError?: string) {
  const started = performance.now();
  const result = await client.callTool({ name, arguments: args });
  const data = JSON.parse((result.content as { text: string }[])[0].text);
  const code = data.error?.code;
  if (code !== expectError)
    throw new Error(
      `${name}: expected ${expectError ?? "success"}, got ${code ?? "success"} ${JSON.stringify(data).slice(0, 300)}`,
    );
  console.log(`ok  ${name.padEnd(19)} ${String(Math.round(performance.now() - started)).padStart(4)} ms  ${code ?? ""}`);
  return data;
}
await call("search_restaurants", { min_spice: 3, max_price: 300, max_eta_minutes: 30 });
await call("get_menu", { restaurant_id: "R001" });
await call("add_to_cart", { dish_id: "D0002" }, "DIET_VIOLATION");
await call("add_to_cart", { dish_id: "D0001", quantity: 1 });
await call("view_cart");
await call("place_order", { confirmation_id: "cnf_made_up" }, "INVALID_CONFIRMATION");
const { confirmation_id } = await call("preview_order");
const { order_id } = await call("place_order", { confirmation_id });
await call("track_order", { order_id });
await call("cancel_order", { order_id });
await client.close();
console.log("All good.");
