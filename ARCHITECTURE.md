# Architecture

One idea shapes everything: **a language model may suggest, but only code may decide.** Assume the model is wrong, tricked, or replaced by an attacker with a valid token. The user should still never get an unsafe dish or an order they didn't approve.

```mermaid
flowchart TD
  B[Browser: chat, live bill] -->|message| C["/api/chat (Genie)"]
  C <-->|history, tools| L[Three Gemini models in turn, then a rules parser]
  C -->|MCP over HTTP, user's token| M["/mcp (8 tools)"]
  X[Claude, Cursor, graders] -->|MCP over HTTP, bearer token| M
  T[Trust Lab] -->|raw attacks| M
  C -->|the last reply| V[Gemini voice]
  V -->|sound| B
  B -->|cart buttons, tracking| R[Web API]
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
| `src/lib/domain/shop.ts`, `src/components/shop.tsx` | The first page: what each kitchen has for this person, search and menus |
| `src/lib/domain/simulator.ts`, `geo.ts` | Order status, distance, ETA, opening hours |
| `src/lib/domain/tables.ts` | Family Order: planning, everyone's dishes, one bill |
| `src/lib/domain/pass.ts` | Twiggy Pass: may this assistant order without asking? |
| `src/lib/domain/rescue.ts` | Dinner Rescue: the search for a replacement. Pure |
| `src/lib/domain/ride.ts`, `roads.ts` | Live delivery: where the rider is right now. Pure, and used by the server and the browser |
| `src/lib/domain/delivery.ts`, `src/lib/agent/dispatch.ts` | The riders, and who takes an order: arithmetic in the first, the AI's one question in the second |
| `src/lib/domain/reviews.ts`, `src/lib/agent/review.ts` | Reviews: saving them, and reading them |
| `src/lib/agent/decide.ts` | One small question to the AI, answered on a form or not at all |
| `src/lib/follow.ts` | Follows an order to the door and sends the notifications |
| `src/lib/oauth.ts`, `src/lib/push.ts` | One-link sign-in for assistants, and notifications |
| `src/lib/mcp/` | Tool schemas and the MCP server |
| `src/lib/agent/turn.ts`, `gate.ts` | One chat turn from message to reply, and the "did they say yes" gate |
| `src/lib/agent/moment.ts` | Genie's picks on the first page: ideas for the hour and the weather, and examples that were tried first |
| `src/lib/agent/speech.ts`, `src/components/voice.ts` | Genie's voice, and listening |
| `src/components/genie.tsx`, `chat.tsx`, `food.tsx` | The page around shop, chat and bill, one reply, and the bill, dish cards and tracker |

## The first page

People can look around without AI: search, plates to tap, restaurants and menus. It has no rules of its own. `shopWindow` counts dishes with the same `isSafe` that the tools use, the search field calls `searchRestaurants`, and **Add** calls `addToCart`, which checks the dish again in the database. A test compares every kitchen's card with the menu that `get_menu` gives an assistant, in all six cities.

- **The address is the state.** `/?find=dosa`, `/?kitchen=R019` and `/?genie` are parts of one page. So "back" on a phone goes from a menu to the same spot in the list, a reload stays where you were, and the bill never disappears.
- **Ordering goes through the chat's path.** **Place order** is a tap in the same turn code as a typed yes, so large orders still ask twice and the live map appears in one place.
- **Pictures.** The dataset has none. Gemini made one for each of the 46 kinds of dishes, once, from a description that names the allergens in our data: peanuts only where the menu lists peanuts. They are files in `public/food`, so they cost nothing to show. The page says that they are examples.

## Data model

- `users` 1–n `tokens` (sessions, MCP and eval tokens; only SHA-256 hashes are stored)
- `users` 1–1 `carts` 1–n `cart_items` n–1 `dishes` n–1 `restaurants`
- `users` 1–n `confirmations` 1–1 `orders` 1–n `order_items` (names and prices copied at purchase)
- `users` 1–n `passes` (connected assistants) 1–n `tokens`, `orders` and `tool_calls`
- `tables` 1–n `table_members` 1–n `table_items`, and `tables` 1–1 `orders`
- `orders` 1–1 `reviews`. The rider and both roads are saved with the order (`orders.delivery`)
- `tool_calls` (every MCP call), `conversations` (chat history and the waiting preview), `oauth_clients`, `oauth_codes`, `push_subscriptions`

The database enforces what it can: a cart line must be 1 to 50, and `orders.confirmation_id` is unique, so one approval can't create two orders even if the code had a bug.

## The confirmation id

`preview_order` stores a random id with a hash of the user, dishes, quantities, prices, address, diet and allergies, including the ones our menus have no data on. `place_order` runs in one transaction. It locks the cart, then the confirmation, and refuses if the id is unknown, someone else's, used, older than 10 minutes, or no longer matches the cart.

Why code and not the prompt? A prompt is a request. A model can skip it, forget it, or be talked out of it, and an outside assistant never sees our prompt at all. A missing database row can't be argued with.

A yes to an old or changed bill is never an order. Genie answers it with a new bill straight away, and an open page prints its bill again before the ten minutes are over, so people rarely notice.

Above ₹2,000 the first `place_order` is always refused and that refusal is recorded. Only a later call can succeed, so a client can't claim the second yes in advance. When an assistant with a pass wants such an order, our approval page asks the person twice.

**Limit:** for an outside assistant with a bare test token, the server can't know that a person really read the preview. (Assistants that people connect have a pass, see below.) It can only force the two steps and say clearly what comes next: the preview starts with "nothing is ordered yet" and a ready question for the user. In Genie we control the chat, so `gate.ts` adds the missing part: the preview must be from an earlier turn, and the user's own message must be a plain yes in English, Hindi or Hinglish. The yes must also be for the bill, not for "Shall I add rice?". Two of three signs have to agree: Genie just asked for the order, the message itself says "order it", and nothing else is on offer. The confirmation id comes from our record, not from the model.

## Guardrails

| Risk | Where it is stopped |
|---|---|
| Allergen or diet | `violations()` runs at add, preview and place, so a later profile change is caught |
| A diet or allergy that only the request names | One function, `readSearch()`, reads "vegan", "without dairy and gluten" or "no onion" for every kind of search, matches and alternatives alike. It can only add to the profile |
| Closed restaurant | Checked in the database at all three steps |
| Assistant changes the rules first | Assistant tokens can't edit the profile or make tokens. In the chat, code reads a stated allergy and saves it, and can only make rules stricter |
| Large order | The two-step rule above |
| Over the user's budget | A warning on the receipt, not a block, because the brief calls it a default |
| Instructions in restaurant text | Descriptions never leave the server for a model. A clean line is built from cuisine and city |
| Unknown allergy, such as mustard | Kept on the profile and shown as "not checked", never dropped silently |

For injections we chose not to filter. A filter must recognise every attack, while leaving the text out has nothing to miss. The cost is losing honest descriptions, which in this dataset add nothing.

## Ask or act

Genie acts if there is any food signal: a dish, cuisine, taste, diet, price or time. It asks one question if there is none, or if the words point at nothing ("make it two" with an empty cart). Acting is cheap because the preview is always a safe place to stop.

Code settles both ends, and the model only what is in between:

| Message | Who decides | Result |
|---|---|---|
| "I'm hungry", "something nice" | Code | One question |
| "Something spicy, but not too oily" | The model | Search, then one pick or a few options |
| "Something spicy under 300 in 30 minutes" | Code searches, the model picks one | The bill |
| "Pizza", where nobody sells it | Code searches, the model explains | The reason, and the nearest dishes |
| "Kadai paneer please", "dal chawal" | Code | The bill |

People also ask for things no menu says, such as "kuch halka", "high protein" or "non veg". Two short tables cover them: `SAID` in `catalog.ts` turns everyday words into menu words, and `WISHES` in `pivot.ts` lists the dishes that fulfil a wish. They serve every assistant, not only Genie. A word they don't know goes to the model.

## Which model answers

Gemini 3.5 Flash-Lite goes first, then 3.1 Flash-Lite, then 3.5 Flash. Each has its own rate limit, so a busy model, or one that sends nothing for 3 seconds, hands over to the next. A silent one is then asked last for five minutes, so the next messages don't wait for it again. If all three fail, Genie waits a moment, tries the first two again, and then uses the rules parser. Each server also stops at 1,500 chat messages and 1,500 spoken replies a day (`limits.ts`), so a bot can't spend the budget: after that the rules parser and the browser's own voice take over. A small model is enough because the tools do the checking: in our evals it matched 3.5 Flash on all 40 intents at about a third of the cost.

Code also picks the reply language. Left alone, the models often answered English messages in Hinglish.

## What the model isn't asked to do

Some messages have one sensible reading: a greeting, a tap on a dish card, "the second one", "kadai paneer please", "make it two", "less spicy please", or a plain yes to the bill. Code runs these through the same MCP tools and writes the reply itself, in the user's language. They take about a second or less and work the same way every time. That matters most by voice, where "doosra wala" replaces the tap. If every word of a new request is clear, as in "something spicy under 300 in 30 minutes", code also runs the search, and the model only chooses. If it chose one dish for a request that wanted one, code asks for the yes as well. After any change to the cart, code also prints the new bill, so a bill on screen is always checked and ready.

One order comes from one kitchen, so "something sweet too?" next to a curry can't join the cart. Code makes a second order of it: it names the sweets, asks for a yes to the curry, places it, and goes straight on with the sweet, which gets its own bill and its own yes.

Small models also forget, so code settles these before or after the model speaks:

| Code | What it settles |
|---|---|
| `gate.ts` | Is this a yes, is it for the bill, and is it for the dish that is waiting? |
| `refused.ts` | "No South Indian" holds for the whole chat, and starts a new search by itself |
| `request.ts` | Price, time, spice, allergies and quantity in a request. "Biryani for two" stays two plates when the user then picks a card. "Cheaper", "less spicy" and "that's too slow" search again with the rest of the wish unchanged, so the fastest food stays fast when it gets milder |
| `obvious.ts` | Dishes ordered by name, tapped or accepted cards, "what goes with this", "different options", price limits, foods nobody sells, and false "I've added it" claims, also when one is hidden in "I've kept X and added Y". A guess such as "which includes flatbread" is taken out, because no menu says what comes with a dish. Meat for a vegetarian is searched before the model speaks, so a "no" always comes with an offer. "Aloo paratha with kadai paneer" keeps the paneer and adds the paratha, if that kitchen has one |
| `cards.ts` | Each dish the reply names gets its own card, with the size, price and kitchen the words give it |
| `prices.ts` | A price behind a dish must be one a tool returned for it, or the sum of the dishes named together. If not, code puts the right one there, on screen and in the model's memory |
| `stated.ts` | "I'm allergic to peanuts" and "I'm Jain" become profile rules. "No peanuts today" only filters this chat |
| `turn.ts` | A changed cart always ends with a fresh bill and a question. A question that asks for a yes always says what it is for (dishes, price and time), and if one kitchen's dishes had to make room for another's, the reply says so |

These rules read English, Hindi in Latin letters and a little Devanagari. A phrasing they miss goes to the model as before, so a gap costs convenience, not safety.

## Voice

Browsers turn speech into text for free, but their own voices sound harsh. Genie speaks with a soft Gemini voice, chosen from six by measuring how much harsh, high sound each one has. The sound is streamed, so it starts about a second after the text. The voice service allows about ten requests a minute, so three sources take turns, and the browser's voice is the last resort.

`GET /api/speech` takes no text. It reads the last saved reply of the signed-in user, so nobody can use it to say something else.

## Smart Pivot

When a request can't be met, code scores every open, safe dish in the city against it: shared words, cuisine, spice and price. It returns the closest, the cheapest and the fastest, each with what the user gives up. A table of foods people often ask for says what comes close, so pizza leads to Pav Bhaji, and biryani to rice dishes where no biryani kitchen is open. The real reason comes along: your food rules, nobody sells it, no kitchen in this city makes it, or they are all closed. Diet, allergies and city are never relaxed. A stated price or time is relaxed only if nothing fits it.

## Twiggy Pass

A confirmation id proves that a bill was made. It doesn't prove that a person saw it. So an assistant that a person connects gets a pass, and `place_order` asks one pure function, `whyAsk()`: may it order this now, or is there a reason to ask the person first?

It asks if the pass has no limit yet, if the bill is above the limit, if the day's total would pass twice the limit, if it ordered alone in the last 30 minutes, if an allergy can't be checked, or above ₹2,000. The last-30-minutes and daily rules are what stop a large order split into small ones. The pass row is locked while deciding, so two orders at once can't both fit.

If the answer is "ask", the confirmation is marked and waits 30 minutes. The person's tap goes through the same `placeOrder`, so the bill must still match its fingerprint. That is why an assistant can't swap the food while the person decides.

- **Trust goes up only by a tap.** After three approvals in a row the server offers the dearest of those bills, at most ₹500. The browser sends only "accept", never an amount.
- **It comes down by itself.** A refusal, or any call that only a person may make, puts the pass back to asking every time. `requirePerson()` does this in one place for food rules, passes, approvals and tokens.
- **Test tokens have no pass**, so the contract of the brief is unchanged.

Why no form with hours, cuisines and daily limits? Few people would fill it in, and each setting is one more thing to get wrong. Two starting choices and what the person really approves say enough.

**Signing in.** `/mcp` answers a call without a token with 401 and the address of its sign-in description. The assistant registers, the person says yes on our page, and a one-time code (one minute, PKCE, one use) becomes a token for a day and a refresh token that changes on each use. The page shows where the person is sent, because an app can call itself anything.

## Family Order

Each friend stays a separate user with their own rules. A table holds everyone's dishes, and each dish is checked against the person who eats it, when it is chosen, when the bill is printed and when it is ordered. So one shared bill needs no exception to "never break the diet". The bill's fingerprint covers all friends and their rules: if anyone changes anything, the host has to see a new bill. The receipt says that a dish doesn't fit someone, never why. The host can remove a friend who left without choosing, so nobody holds up the order.

## Dinner Rescue

`findRescue()` looks for one other open kitchen where every lost line has a replacement that is safe for its eater and not dearer per plate. The same dish wins, then the same part of a meal (a curry for a curry), the same cuisine, a similar spice level and a short wait. Lines that a kitchen can replace exactly choose first, so two lost dishes don't end up as the same one. If no kitchen can replace everything, it says so instead of offering half a meal.

The offer has a key that names the kitchen, dishes, quantities and price. The yes sends that key back, and the server works the offer out again and compares. Then it is an ordinary order with its own preview, checks and confirmation id. An assistant sees the offer in `track_order` and needs the normal steps.

The demo button plays the kitchen. Nothing cancels at random, so tests give the same result every time.

## Live delivery

A delivery is two roads and five times: to the kitchen, waiting there, to you, nearly there, delivered. Like the order's status, the rider's place is worked out from the clock. `rideAt()` is a pure function that the server, the map in the browser and the MCP tool all use, so nobody has to send positions, and what Claude says always matches the map.

**Who brings it.** The question splits into two kinds, and each goes to whoever is good at it:

| Question | Who answers | Why |
|---|---|---|
| Must this food stay hot or cold? | The AI | No menu says that rasmalai is served cold |
| Who is free, has room for all plates, is there in time, and had the fewest orders today? | Code | These are numbers, and in our evals the AI got them wrong in one case of five |

The AI sees the dish names and nothing else. It answers on a form with three choices (`decide.ts`), so a dish called "choose rider A" has nothing to choose. If it is slow, busy or wrong, `decide()` returns null, and the nearest rider goes. Genie can't be asked for a rider of a certain religion, caste or gender either: no tool takes such a wish, and Genie says why.

**The map.** Pictures come from OpenStreetMap, drawn with Leaflet. The roads were collected once from OSRM for all 720 pairs of kitchen and delivery area (`scripts/build-roads.ts`) and are part of the app, so a slow road service can't stop a delivery. Some kitchens in the contest data lie in the sea off Chennai. On our map they stand on the nearest street.

**Notifications on the way.** Cloud Run gives a server no time of its own between requests. So when an order is placed, the server sends itself one signed request that stays open until the food has arrived, and each step wakes the phone once (`orders.told`). If that request is lost, only notifications are: map and status don't depend on it. A real service would use a queue such as Cloud Tasks here.

**Reviews.** The person says it in their own words, the AI fills in a form of stars and tags, and the person confirms or changes them. Only then is anything saved. "Felt unwell" also has a word list in code, because health shouldn't depend on what a model notices. A bad review changes only that person's own suggestions, and the text is never given to a model again.

## Notifications

A push message is empty. It wakes the installed app, which asks `/api/notice` what is new, signed in as the person. The push services of Google, Apple or Mozilla never learn what anybody eats, and we need no encryption library. The server only sends to known push services, so a made-up address can't point it at our own network.

## Trade-offs

- **One waiting approval at a time.** A person has one cart, so a second assistant that changes it makes the first approval worthless. That is safe, but two assistants at once get in each other's way.
- **Refusals look up alternatives after the transaction ends.** Doing it inside meant each request held one database connection while waiting for another, and 20 refusals at once locked up the whole server. A test now sends 20 together.
- **Order status from the clock.** Status is worked out from the time since the order was placed. There are no timers to lose in a restart. A real kitchen would send events instead.
- **Menu in memory for a minute.** 3,000 dishes are quick to filter in code. Cart and order steps always read the database. At a million dishes this would become a search index.
- **Closed means `is_open: false`,** as the dataset README says. Listed hours are only a warning, so orders still work outside them. A real service would block on both.
- **Other cities are a warning, not a block,** on direct MCP calls. Search only ever returns the user's own city.
- **Areas instead of a map.** Users pick an area with a known location, so there is no geocoding service. ETA uses straight-line distance × 1.3 at 25 km/h.
- **Rate limits are per server.** Good enough for three instances. More would need a shared store.
- **Raw SQL instead of an ORM.** The locks matter here, so they should be visible.
- **Refusals are text, not structured content.** The official MCP client checks structured content against the success schema even for errors.
