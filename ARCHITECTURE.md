# Architecture

One idea shapes everything: **a language model may suggest, but only code may decide.** Assume the model is wrong, tricked, or replaced by an attacker with a valid token. The user should still never get an unsafe dish or an order they didn't approve.

```mermaid
flowchart TD
  B[Browser: chat, live bill] -->|message| C["/api/chat (Genie)"]
  C <-->|history, tools| L[Three Gemini models in turn, then a rules parser]
  C -->|MCP over HTTP, user's token| M["/mcp (8 tools)"]
  X[Claude, Cursor, graders] -->|MCP over HTTP, bearer token| M
  T[Trust Lab] -->|raw attacks| M
  B -->|cart buttons, tracking| R[REST API]
  M --> D[Domain rules: policy, cart, orders, search]
  R --> D
  D --> P[(Postgres)]
```

It is one Next.js app. Genie is a normal MCP client of our own server. It has no private route to the database, so testing `/mcp` tests Genie's limits too.

## Where things are

| Path | Job |
|---|---|
| `src/lib/domain/policy.ts` | Diet and allergy rules. Pure functions. |
| `src/lib/domain/cart.ts`, `orders.ts` | Cart changes, preview, confirmation, placing |
| `src/lib/domain/catalog.ts`, `pivot.ts` | Search and Smart Pivot |
| `src/lib/domain/simulator.ts`, `geo.ts` | Order status, distance, ETA, opening hours |
| `src/lib/domain/tables.ts` | Group planning |
| `src/lib/mcp/` | Tool schemas and the MCP server |
| `src/lib/agent/run.ts`, `gate.ts` | Genie's loop and the "did they say yes" gate |

## Data model

- `users` 1–n `tokens` (sessions, MCP and eval tokens; only SHA-256 hashes are stored)
- `users` 1–1 `carts` 1–n `cart_items` n–1 `dishes` n–1 `restaurants`
- `users` 1–n `confirmations` 1–1 `orders` 1–n `order_items` (names and prices copied at purchase)
- `tool_calls` (every MCP call), `conversations` (chat history and the waiting preview), `tables` and `table_members`

The database enforces what it can: a cart line must be 1 to 50, and `orders.confirmation_id` is unique, so one approval can't create two orders even if the code had a bug.

## The confirmation id

`preview_order` stores a random id with a hash of the user, dishes, quantities, prices, address, diet and allergies. `place_order` runs in one transaction. It locks the cart, then the confirmation, and refuses if the id is unknown, someone else's, used, older than 10 minutes, or no longer matches the cart.

Why code and not the prompt? A prompt is a request. A model can skip it, forget it, or be talked out of it, and an outside assistant never sees our prompt at all. A missing database row can't be argued with.

Above ₹2,000 the first `place_order` is always refused and that refusal is recorded. Only a later call can succeed, so a client can't claim the second yes in advance.

**Limit:** for an outside assistant, the server can't know that a person really read the preview. It can only force the two steps. In Genie we control the chat, so `gate.ts` adds the missing part: the preview must be from an earlier turn, and the user's own message must be a plain yes in English, Hindi or Hinglish. The confirmation id comes from our record, not from the model.

## Guardrails

| Risk | Where it is stopped |
|---|---|
| Allergen or diet | `violations()` runs at add, preview and place, so a later profile change is caught |
| Closed restaurant | Checked in the database at all three steps |
| Large order | The two-step rule above |
| Over the user's budget | A warning on the receipt, not a block, because the brief calls it a default |
| Instructions in restaurant text | Descriptions never leave the server for a model. A clean line is built from cuisine and city |
| Unknown allergy, such as mustard | Kept on the profile and shown as "not checked", never dropped silently |

For injections we chose not to filter. A filter must recognise every attack, while leaving the text out has nothing to miss. The cost is losing honest descriptions, which in this dataset add nothing.

## Ask or act

Genie acts if there is any food signal: a dish, cuisine, taste, diet, price or time. It asks one question if there is none ("something nice"), or if the words point at nothing ("make it two" with an empty cart). Acting is cheap because the preview is always a safe place to stop.

## Which model answers

Gemini 3.5 Flash-Lite goes first, then 3.1 Flash-Lite, then 3.5 Flash. Each has its own rate limit, so a busy model, or one that sends nothing for 6 seconds, hands over at once. If all three fail, Genie waits a moment, tries the first again, and then uses the rules parser. A small model is enough because the tools do the checking: in our evals it matched 3.5 Flash on all 40 intents at about a third of the cost.

Code also picks the reply language. Left alone, the models often answered English messages in Hinglish.

## What the model isn't asked to remember

Small models forget. Anything with one sensible reading is done in code, before or after the model speaks:

| Code | What it settles |
|---|---|
| `gate.ts` | Is this a yes, and is it for the dish that is waiting? |
| `refused.ts` | "No South Indian" holds for the whole chat |
| `obvious.ts` | Tapped or accepted cards, "what goes with this", "different options", price limits, foods nobody sells, and false "I've added it" claims |
| `cards.ts` | Cards show the dishes the reply names |
| `run.ts` | A changed cart always ends with a fresh preview |

These rules read English, Hindi in Latin letters and a little Devanagari. A phrasing they miss goes to the model as before, so a gap costs convenience, not safety.

## Smart Pivot

When a request can't be met, code scores every open, safe dish in the city against it: shared words, cuisine, spice and price. It returns the closest, the cheapest and the fastest, each with what the user gives up. Diet, allergies and city are never relaxed. A stated price or time is relaxed only if nothing fits it.

## Group tables

Each friend stays a separate user with their own rules, cart and yes. The planner only finds kitchens where everyone has a dish, ranked by the least happy person. A shared cart would need an exception to "never break the diet", so we avoided one. Friends never see each other's allergies.

## Trade-offs

- **Order status from the clock.** Status is worked out from the time since the order was placed. There are no timers to lose in a restart. A real kitchen would send events instead.
- **Menu in memory for a minute.** 3,000 dishes are quick to filter in code. Cart and order steps always read the database. At a million dishes this would become a search index.
- **Closed means `is_open: false`,** as the dataset README says. Listed hours are only a warning, so orders still work outside them. A real service would block on both.
- **Other cities are a warning, not a block,** on direct MCP calls. Search only ever returns the user's own city.
- **Areas instead of a map.** Users pick an area with a known location, so there is no geocoding service. ETA uses straight-line distance × 1.3 at 25 km/h.
- **Rate limits are per server.** Good enough for three instances. More would need a shared store.
- **Raw SQL instead of an ORM.** The locks matter here, so they should be visible.
- **Refusals are text, not structured content.** The official MCP client checks structured content against the success schema even for errors.
