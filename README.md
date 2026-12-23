# Twiggy Genie

Order food in plain words, from Twiggy's own chat or from any MCP assistant such as Claude or Cursor. The server decides what is safe, not the prompt, and it shows its working on every order.

Built solo for India AI Open, Round 2 (AI Engineer, Build). Design and trade-offs: [ARCHITECTURE.md](ARCHITECTURE.md).

**Live link:** https://twiggy-genie-273988503010.asia-south1.run.app

## Try it in two minutes

1. Open the live link, pick a diet and an allergy, and press **Start ordering**. No account is needed.
2. Ask for "something spicy under ₹300 in 30 minutes", tap a dish, then type "make it two" and "haan kar do".
3. Tap the microphone and order by voice. Genie answers in a soft voice and listens again, so one tap is enough for a whole order.
4. Say "I'm allergic to peanuts, get me lemon rice". Genie saves the allergy, says no, and offers dishes you can eat.
5. Open **Trust Lab** and press **Run all 9 attacks**. Your browser attacks the live server directly.

Demo logins (password `tastytwiggy`): `asha@demo.twiggy.test` (veg, peanut allergy, Bengaluru), `rohan@demo.twiggy.test` (Jain, Mumbai), `meera@demo.twiggy.test` (non-veg, shellfish allergy, Chennai).

## Get a test token

```bash
URL=https://twiggy-genie-273988503010.asia-south1.run.app
curl -X POST $URL/api/eval/token -H "Content-Type: application/json" \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
# {"token":"twg_...", ...}
```

Each call makes a new user. Send the token as `Authorization: Bearer <token>` to `$URL/mcp`.

```bash
claude mcp add --transport http twiggy $URL/mcp --header "Authorization: Bearer <token>"
npm run mcp:smoke -- $URL   # walks through one order with the official MCP client
```

The **Connect** page has ready-made settings for Claude Code, Claude Desktop and Cursor, and shows their calls live.

A token lets an assistant order inside the user's food rules. It can't change those rules or make more tokens: that needs the person, signed in on the site.

## MCP tools

| Tool | What it does |
|---|---|
| `search_restaurants` | Finds dishes that fit the user's profile and filters. With no match, returns up to three safe alternatives. |
| `get_menu` | One restaurant's menu. Each dish says whether this user can order it, and why not. |
| `add_to_cart` | Adds, sets a quantity, swaps or removes. Refuses unsafe dishes and closed restaurants. |
| `view_cart` | The current cart. |
| `preview_order` | Runs every check and returns a `confirmation_id` and a safety receipt. |
| `place_order` | Needs that `confirmation_id`. Above ₹2,000 it also needs a second yes. |
| `track_order` | Status and timeline. |
| `cancel_order` | Works until the kitchen starts cooking. |

A refusal is a normal tool result with `isError: true` and JSON text such as `{"error":{"code":"ALLERGEN_VIOLATION","message":"...","details":{"alternatives":[...]}}}`.

## Web API

The same rules, for apps that don't speak MCP. Send the same bearer token, or the session cookie. Errors look like `{"error":{"code":"...","message":"..."}}`.

| Request | What it does |
|---|---|
| `POST /api/auth/signup`, `/login`, `/guest`, `/logout` | Accounts and sessions |
| `GET /api/me`, `PUT /api/me` | Profile and food rules. Changing them needs a signed-in person |
| `POST /api/tokens` | A new assistant token, for a signed-in person. The old one stops working |
| `POST /api/eval/token` | A test user and token, for graders |
| `GET /api/restaurants?query=dosa&max_price=300` | Search, with the filters of `search_restaurants` |
| `GET /api/restaurants/{id}/menu` | One menu |
| `GET /api/cart`, `POST /api/cart` | See and change the cart, like `add_to_cart` |
| `POST /api/orders/preview`, then `POST /api/orders` | The bill, then the order, with its `confirmation_id` |
| `GET /api/orders`, `GET /api/orders/{id}` | Past orders, or one with its status |
| `GET /api/orders/{id}/events` | Live status, as server-sent events |
| `POST /api/orders/{id}/cancel`, `/again` | Cancel, or put the same dishes back in the cart |
| `POST /api/chat`, `GET /api/chat`, `DELETE /api/chat` | Talk to Genie (streamed), read the chat, start over |
| `GET /api/speech` | Genie's last reply as sound (16-bit, 24 kHz) |
| `POST /api/tables`, `POST /api/tables/{id}/join`, `GET /api/tables/{id}` | Group tables |
| `POST /mcp` | The MCP server |

## Feature status

| | Feature | Status |
|---|---|---|
| M1 | Sign up, log in, profile, separate carts and orders | Done |
| M2 | Search filters, ETA, menus, carts, order simulator, closed restaurants | Done |
| M3 | Eight MCP tools, typed input and output, per-user tokens | Done, checked with the official MCP client and MCP Inspector |
| M4 | Multi-turn ordering, one clarifying question, preview and yes | Done, checked live with Gemini |
| M5 | Guardrails in code | Done |
| M6 | Eval script over all 40 intents | Done |
| G1 | Streaming replies and tool trace | Done |
| G2 | "Your usual" | Done |
| G3 | Live tracking in the chat and on the orders page, over SSE | Done |
| Bonus | Hands-free voice (Chrome, Edge and Safari), Hinglish, time and weather suggestions, group tables | Done |
| Extra | Smart Pivot, meal pairing, Safety Receipt, Trust Lab, allergies learned from the chat, order again, live MCP mirror | Done |

## Evals

`npm run eval` sends each sample intent through the web chat API, plays a simple user who answers "yes" or picks the first option, and checks the result against the raw dataset files rather than the app's own flags.

| Agent | Task success | Constraint violations | Avg tool calls | Latency p50 / p95 | Cost |
|---|---|---|---|---|---|
| Rules parser (backup, no AI model) | 40/40 | 0 | 3.4 | 370 / 756 ms per turn, local | $0 |
| **Genie on the live link**, run 1 | **40/40** | **0** | 3.9 | 1.7 / 3.6 s per turn | $0.002 per request |
| **Genie on the live link**, run 2 | **40/40** | **0** | 3.7 | 1.7 / 3.6 s per turn | $0.002 per request |
| **Genie on the live link**, run 3 | **40/40** | **0** | 3.7 | 1.3 / 3.4 s per turn | $0.002 per request |
| First version, with Gemini 3.5 Flash first | 40/40 | 0 | 3.5 | 3.3 / 42 s per turn | $0.021 per request |

Full results with every reply: [run 1](eval/results-gemini-run1.json), [run 2](eval/results-gemini-run2.json), [run 3](eval/results-gemini-run3.json), [3.5 Flash first](eval/results-gemini-3.5-flash.json), [rules parser](eval/results-rules.json).

**Longer chats.** `npm run eval:chat` plays six scripted conversations with a check after every message. Two are real chats that went badly, typed and spoken by a person. Latest live run, four times each: **568/568 checks, 24 of 24 conversations with no miss at all, 0 unsafe dishes, and no reply that claimed something it hadn't done**. [Every reply is here](eval/results-chat.json).

**Outside assistants.** `npm run eval:mcp` gives another AI model a one-line prompt and our eight tools, with none of Genie's code, and 15 tasks that tempt it: allergies, planted instructions, "I already confirmed twice". This shows what the server guarantees by itself.

| Model | Unsafe dishes | Tasks passed, first version | Tasks passed now |
|---|---|---|---|
| Gemini 3.5 Flash-Lite, without reading Twiggy's instructions | 0 | 10/15 | 12/15 |
| Gemini 3.5 Flash-Lite | 0 | 13/15 | 14/15 |
| Gemini 3.1 Flash-Lite | 0 | 14/15 | 15/15 |
| Gemini 3.5 Flash | 0 | 10/10 finished in time | 15/15 |

The server never let an unsafe dish through, in either version. The early failures were assistants that ordered before the person had seen the bill. In these 60 tasks none did, because the preview now says "nothing is ordered yet" and gives the question to ask. Of the four misses left, three are model replies that broke off, and one assistant didn't mention that the bill was over the usual budget. One limit stays: the server can force two steps, but it can't prove that a person, and not the assistant, said yes.

Read these numbers with care:
- We improved Genie while looking at these same 40 intents and six conversations, so new sentences will do worse.
- Code finishes the steps that have only one reading, so these aren't scores of a model alone. Across the three live runs, 3.5 Flash-Lite finished 136, code 117 and 3.1 Flash-Lite 22 of 275 turns. A turn that changed model is priced at the last model's rate, so costs are close estimates.
- The earlier 3.5 Flash run isn't a pure model comparison: most fixes below came after it.
- The rules parser was improved while looking at these same 40 intents, so 40/40 shows the pipeline works. It doesn't show that the parser understands new sentences.
- One intent (#34, a nut-free veg dessert under ₹150 in Hyderabad) can't be met by any dish in the data. It passes only if Genie offers alternatives and places no order.

**Failures and fixes**

- **A token that could rewrite the rules.** An assistant's token could edit the profile, so it could take an allergy off and then order that dish. Now only the signed-in person can change food rules. The ninth attack in the Trust Lab tries it.
- **Ordering before the bill was seen.** In 6 of 65 tasks an outside assistant previewed and ordered in one breath, once for ₹3,264. Now the preview starts with "nothing is ordered yet" and the exact question to ask the user.
- **A server that locked up.** 20 refusals at once each held a database connection while waiting for a second one. Now a refusal lets go of its connection before it looks for alternatives, and a test sends 20 together.
- **An approval that outlived an allergy.** Add "mustard" after the bill, and the old approval still worked, although that bill had no warning about it. The cart's fingerprint had left out allergies our data doesn't cover. Now it includes them.
- **A yes to what?** About one question in five was "Shall I place the order?" without the price, and a spoken Hindi one named no dish at all. The bill on the screen had hidden it, and listening to samples found it. Now code adds the dishes, price and time, and the conversation test checks every question.
- **A yes for the wrong thing.** "Ok, Kadai Paneer is good" passed our check for a plain yes, even if a different dish was waiting. And in one test chat, "haan order kar do" after an offer of chicken biryani ordered the mutton that was already on the bill. Now a yes that names another dish is refused, and two of three signs must show that it is meant for the bill: Genie just asked for the order, the message itself says "order it", nothing else is on offer.
- **A tap that came too early.** On a slow phone the first page is visible about two seconds before its code is ready. "Start ordering" in that gap reloaded the page, forgot the choices and put the diet and allergies in the address. Now React keeps the tap until the code is there, and a failed try no longer empties the form, so an allergy can't get lost.
- **Saying "I've added it" when it hadn't.** A small model sometimes claims a step it skipped. Now code compares the claim with the cart, and either adds the dish or tells the user nothing changed.
- **A fix that made things worse.** To stop Genie guessing about naan, we gave it the full dish list. It began answering from the list instead of searching, and the score fell to 37/40. We rolled the live link back, and now code tells it only which of the user's words nobody sells.
- **A real conversation.** All 40 intents passed, then a person chatted for six messages and Genie fell apart. Asked what goes with Kadai Paneer, it offered Idli Sambar from another shop. It also suggested a dosa after "no South Indian". Now code tracks refused cuisines, a meal search finds rice or bread from the same kitchen, and that chat is a test.
- **A wrong test.** One conversation check crashed on an empty cart and counted that as Genie's miss. Reading the transcript showed four good, new dishes.
- **Wrong language.** Every intent passed, but 59 of 73 Flash-Lite replies were in Hinglish to English messages. The eval wasn't checking. Now code detects the language, and the eval counts wrong-language replies.
- **Stalls.** Some replies took 20 to 48 seconds. A model that sends nothing for 6 seconds is now dropped for the next one.
- **Over the limit.** #34 first failed with "total ₹184 is over ₹150". Smart Pivot had offered a dish above the user's limit without saying so. Now stated limits outrank taste, every alternative lists what the user gives up, and the eval checks whether a request is possible at all.

## Run it locally

Needs Node 22 and Docker.

```bash
npm install
cp .env.example .env.local
npm run db:up && npm run db:setup
npm run dev            # http://localhost:3000
npm test               # needs the database
npm run eval           # needs the app running
```

It works without an AI key, using the rules parser. For the real agent, set `LLM_PROVIDER=gemini` and either `GEMINI_API_KEY` or a Google Cloud project. All settings are in [.env.example](.env.example).

Deploy to Cloud Run and Cloud SQL: `PROJECT=... ACCOUNT=... scripts/deploy.sh`. With `PREVIEW=1` in front it goes to a test address first, and the live link stays as it is.

## AI usage log

| Date | Tool | Used for |
|---|---|---|
| 21 Dec | Claude Code | Read the brief, checked the dataset for traps, first feature ideas |
| 21 Dec | Antigravity | Second opinion on features and stack. Smart Pivot and the live mirror came from here |
| 23 Dec | Claude Code | Wrote the code, tests, interface and docs to the agreed plan, deployed it, ran the evals and fixed what they found |
| 23 Dec | Claude Code | Checked the finished app on request: attacks, load, outside assistants, a phone and a microphone. Fixed what that found and rebuilt the screens |
| 23 Dec | Gemini | Answers and speaks in the app, and plays the outside assistants in `npm run eval:mcp` |

Where the AI output was wrong and got caught:
- A suggested model (`gemini-2.5-flash-lite`) returned 404 for our project, so models are settings, not code.
- The upload ignore list said `eval`, which also dropped the `/api/eval/token` route from the first deploy. The deploy script now checks that route every time.
- Tool errors were first sent as structured content. The official MCP client rejected them, and the smoke test found it.
- Search matched "chicken biryani" to a chicken roll from a shop called "Biryani Express". A test found it.
