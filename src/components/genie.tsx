"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import type { TimelineItem } from "@/lib/agent/conversation";
import type { TurnEvent } from "@/lib/agent/types";
import { api, handledBy, rupees, streamEvents } from "@/lib/client";
import type { CartView } from "@/lib/domain/cart";
import type { Preview } from "@/lib/domain/orders";
import { type LiveReply, PLACE_ORDER, Reply } from "./chat";
import { Bill, VegMark } from "./food";
import { Header, HeaderButton } from "./header";
import { MicIcon, NewChatIcon, SendIcon, StopIcon, VoiceIcon } from "./icons";
import { type Cities, type Profile, ProfileFields, readProfile, rulesInWords } from "./profile-form";
import { Start } from "./start";
import { useVoice } from "./voice";

type Item = Extract<TimelineItem, { kind: "user" }> | LiveReply;

const sameFood = (a: CartView, b: CartView) => foodIn(a) === foodIn(b);
const foodIn = (cart: CartView) => JSON.stringify(cart.items.map((i) => [i.dish_id, i.quantity, i.price]));
const BILL_IS_OLD_MS = 9 * 60_000; // the server refuses a yes to a bill older than ten minutes

export function Genie({
  user: initialUser,
  cities,
  timeline,
  cart,
}: {
  user: Profile;
  cities: Cities;
  timeline: TimelineItem[];
  cart: CartView;
}) {
  const [user, setUser] = useState(initialUser);
  const [items, setItems] = useState<Item[]>(timeline);
  const [bill, setBill] = useState<CartView & Partial<Preview>>(cart); // with a confirmation id it is checked and ready to order
  const [problem, setProblem] = useState(""); // why the cart can't be ordered as it is
  const [rulesProblem, setRulesProblem] = useState(""); // why the food rules couldn't be saved
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [billOpen, setBillOpen] = useState(() => {
    const last = timeline.at(-1);
    return cart.items.length > 0 && !(last?.kind === "genie" && last.preview);
  }); // phones only
  const [ordered, setOrdered] = useState<typeof bill>(); // the last bill ordered, shown stamped until there is a new one
  const rules = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const { scroller, following } = useFollow(timeline.length > 0);
  const voice = useVoice({ onWords: setDraft, onHeard: (text) => send(text) });

  /** Changes the reply at the bottom of the chat. */
  const patch = (change: (last: LiveReply) => Partial<LiveReply>) =>
    setItems((list) => {
      const last = list.at(-1);
      return last?.kind === "genie" ? [...list.slice(0, -1), { ...last, ...change(last) }] : list;
    });

  /** After a change made outside the chat, the bill is checked and printed again, so it is always ready to order. */
  const checkBill = useCallback(async (next: CartView) => {
    setProblem("");
    setBill((old) => (sameFood(old, next) ? old : next)); // the same food keeps its order button while the bill prints
    if (!next.items.length) return;
    try {
      const preview = await api<Preview>("/api/bill", { method: "POST" });
      setBill(preview);
      // The bill in the chat gets the new id too, unless the food has changed. Then it stays as a record of what was said.
      patch((last) => (last.preview && sameFood(last.preview, preview) ? { preview } : {}));
    } catch (e) {
      setBill(next);
      setProblem((e as Error).message);
    }
  }, []);
  useEffect(() => {
    checkBill(cart);
  }, [cart, checkBill]);

  // On a page left open, the bill is printed again before it runs out. "Place order" then works on the first tap.
  const printed = useRef({ bill: "", at: 0 });
  useEffect(() => {
    if (!bill.confirmation_id || busy) return;
    if (printed.current.bill !== bill.confirmation_id) printed.current = { bill: bill.confirmation_id, at: Date.now() };
    const renew = async () => {
      if (document.visibilityState !== "visible" || Date.now() - printed.current.at < BILL_IS_OLD_MS) return;
      const now = await api<CartView>("/api/cart").catch(() => null); // no connection: try again in a moment
      if (now) checkBill(now); // another assistant may have changed it meanwhile
    };
    const timer = setInterval(renew, 20_000);
    document.addEventListener("visibilitychange", renew);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", renew);
    };
  }, [bill, busy, checkBill]);

  useEffect(() => {
    if (matchMedia("(pointer: fine)").matches) input.current?.focus();
  }, []); // on a phone this would open the keyboard

  async function send(message: string, tap?: { dish_id?: string }) {
    const text = message.trim();
    if (!text || busy) return;
    voice.stop();
    setBusy(true);
    setDraft("");
    setBillOpen(false);
    setProblem("");
    setItems((list) => [...list, { kind: "user", text }, { kind: "genie", text: "", tools: [], busy: true }]);
    following.current = true;
    let said = "";
    let finished = false; // ordered, and nothing left to answer
    try {
      await streamEvents("/api/chat", { message: text, tap }, (e: TurnEvent) => {
        switch (e.type) {
          case "text":
            said += e.delta;
            return patch((l) => ({ text: l.text + e.delta }));
          case "corrected":
            said = e.text;
            return patch(() => ({ text: e.text }));
          case "tool":
            return patch((l) => ({ tools: [...l.tools, e] }));
          case "tool_done":
            return patch((l) => ({ tools: l.tools.map((t) => (t.id === e.id ? { ...t, ...e } : t)) }));
          case "cart":
            return setBill(e.cart);
          case "preview":
            finished = false; // a bill for the second order
            setBill(e.preview);
            return patch(() => ({ preview: e.preview, options: undefined }));
          case "options":
            finished = false;
            return patch(() => ({ options: e }));
          case "order":
            if (e.order.status === "PLACED" && bill.items.length) {
              finished = true;
              setOrdered(bill);
            }
            return patch(() => ({ order: e.order, preview: undefined }));
          case "ask_again":
            return patch(() => ({ ask_again: e.total }));
          case "saved_rules":
            api("/api/me").then((d) => setUser(d.user));
            return patch(() => ({ saved_rules: e.rules }));
          case "error":
            return patch(() => ({ error: e.message }));
        }
      });
    } catch (e) {
      patch(() => ({ error: (e as Error).message }));
    }
    patch(() => ({ busy: false }));
    setBusy(false);
    voice.say(said, { listenAfter: !finished });
  }

  async function changeQuantity(dish_id: string, quantity: number) {
    setBusy(true);
    try {
      await checkBill(await api<CartView>("/api/cart", { body: { dish_id, quantity: Math.min(50, quantity), mode: "set" } }));
    } catch (e) {
      setProblem((e as Error).message);
    }
    setBusy(false);
  }
  async function newChat() {
    voice.stop();
    await api("/api/chat", { method: "DELETE" });
    following.current = false;
    scroller.current!.scrollTop = 0;
    setItems([]);
    setOrdered(undefined);
    checkBill(await api<CartView>("/api/cart"));
  }
  async function saveRules(form: FormData) {
    setRulesProblem("");
    try {
      setUser((await api("/api/me", { method: "PUT", body: { ...readProfile(form), name: user.name } })).user);
      rules.current?.close();
      checkBill(await api<CartView>("/api/cart")); // stricter rules may rule out something in the cart
    } catch (error) {
      setRulesProblem((error as Error).message);
    }
  }

  const last = items.at(-1);
  const ready = !!bill.confirmation_id;
  const cardShown = !billOpen && last?.kind === "genie" && last.preview?.confirmation_id === bill.confirmation_id;
  const billProps =
    ordered && !bill.items.length ? { cart: ordered, ordered: true } : { cart: bill, onChange: changeQuantity, busy };
  const trouble = problem && (
    <p role="alert" className="font-semibold text-chilli">
      {problem}
    </p>
  );
  const listening = voice.state === "listening";
  return (
    <div className="flex h-dvh flex-col">
      <Header active="order" signedIn>
        <HeaderButton
          icon={<VoiceIcon on={voice.aloud} />}
          label={voice.aloud ? "Voice on" : "Voice off"}
          name="Read replies aloud"
          aria-pressed={voice.aloud}
          onClick={voice.toggleAloud}
        />
        {items.length > 0 && <HeaderButton icon={<NewChatIcon />} label="New chat" disabled={busy} onClick={newChat} />}
        <HeaderButton
          icon={<VegMark type={user.diet === "nonveg" ? "nonveg" : user.diet === "eggetarian" ? "egg" : "veg"} />}
          label={rulesInWords(user)}
          name={`Your food rules: ${rulesInWords(user)}`}
          onClick={() => rules.current?.showModal()}
        />
      </Header>

      <div className="flex min-h-0 flex-1">
        <main className="flex min-w-0 flex-1 flex-col">
          <div ref={scroller} className="flex-1 overflow-y-auto px-4 [overflow-anchor:none] sm:px-6">
            <div className="mx-auto max-w-2xl py-6">
              {items.length === 0 && <Start user={user} onSend={send} onRules={() => rules.current?.showModal()} />}
              <ol className="grid gap-6" aria-live="polite" aria-busy={busy}>
                {items.map((item, i) =>
                  item.kind === "user" ? (
                    <li key={i} className="ml-auto max-w-[85%] rounded-2xl rounded-br-sm bg-ink px-4 py-2 text-white">
                      {item.text}
                    </li>
                  ) : (
                    <Reply
                      key={i}
                      reply={item}
                      live={i === items.length - 1 && !busy}
                      // Asking "where is my food?" shows the order again. Then the older card goes, so there is only one map.
                      tracked={i === items.findLastIndex((x) => x.kind !== "user" && x.order?.order_id === item.order?.order_id)}
                      asked={items[i - 1]?.text ?? ""}
                      billId={bill.confirmation_id}
                      onSend={send}
                    />
                  ),
                )}
              </ol>
            </div>
          </div>

          <div className="border-t border-line bg-steel px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-6">
            <div className="mx-auto grid max-w-2xl gap-2">
              {voice.problem && (
                <p role="alert" className="text-[15px] font-semibold text-chilli">
                  {voice.problem}
                </p>
              )}
              {voice.state === "speaking" && (
                <button
                  className="flex min-h-9 items-center gap-2 justify-self-start text-[15px] font-semibold text-leaf"
                  onClick={voice.hush}
                >
                  <StopIcon />
                  Genie is speaking. Tap to stop
                </button>
              )}
              {bill.items.length > 0 && (
                <div className="grid gap-2 lg:hidden">
                  {billOpen && (
                    <div className="max-h-[50dvh] overflow-y-auto drop-shadow-md">
                      <Bill {...billProps} />
                    </div>
                  )}
                  {trouble}
                  <div className="flex gap-2">
                    <button className="btn-quiet flex-1 px-3" aria-expanded={billOpen} onClick={() => setBillOpen(!billOpen)}>
                      {billOpen ? "Hide bill" : `View bill, ${rupees(bill.total)}`}
                    </button>
                    {ready && !cardShown && (
                      <button className="btn-main flex-1 px-3" disabled={busy} onClick={() => send(PLACE_ORDER, {})}>
                        Place order
                      </button>
                    )}
                  </div>
                </div>
              )}
              <form
                className="flex gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  send(draft);
                }}
              >
                {voice.canListen && (
                  <button
                    type="button"
                    onClick={voice.toggleListening}
                    disabled={busy}
                    aria-pressed={listening}
                    aria-label={listening ? "Stop listening" : "Speak your order"}
                    className={`btn-quiet w-12 shrink-0 px-0 ${listening ? "listening border-chilli bg-chilli text-white hover:bg-chilli" : ""}`}
                  >
                    {listening ? <StopIcon /> : <MicIcon />}
                  </button>
                )}
                <input
                  ref={input}
                  className="field min-w-0 flex-1"
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  maxLength={1000}
                  aria-label="Message Genie"
                  placeholder={listening ? "Listening, go ahead" : "Tell Genie what you want"}
                  autoComplete="off"
                  enterKeyHint="send"
                />
                <button className="btn-main w-12 shrink-0 px-0" aria-label="Send" disabled={busy || !draft.trim()}>
                  <SendIcon />
                </button>
              </form>
            </div>
          </div>
        </main>

        <aside
          className="hidden w-[370px] shrink-0 overflow-y-auto border-l border-line bg-steel-2 p-5 lg:block"
          aria-label="Your bill"
        >
          <div className="drop-shadow-md">
            <Bill {...billProps} />
          </div>
          <div className="mt-4 grid gap-3">
            {trouble}
            {ready && (
              <button className="btn-main w-full text-lg" disabled={busy} onClick={() => send(PLACE_ORDER, {})}>
                Place order, {rupees(bill.total)}
              </button>
            )}
          </div>
        </aside>
      </div>

      <dialog
        ref={rules}
        className="m-auto w-[min(560px,calc(100vw-2rem))] rounded-2xl bg-steel p-5 text-ink backdrop:bg-ink/50 sm:p-6"
      >
        <h2 className="mb-1 text-3xl font-bold">Your food rules</h2>
        <p className="mb-5 text-ink-2">
          Genie and every assistant you connect follow these. Only you can loosen them, and only here.
        </p>
        <form key={JSON.stringify(user)} {...handledBy(saveRules)}>
          <ProfileFields cities={cities} profile={user} />
          {rulesProblem && (
            <p role="alert" className="mt-4 font-semibold text-chilli">
              {rulesProblem}
            </p>
          )}
          <div className="mt-6 flex flex-wrap gap-2">
            <button className="btn-main">Save</button>
            <button type="button" className="btn-quiet" onClick={() => rules.current?.close()}>
              Close
            </button>
            <button
              type="button"
              className="btn ml-auto underline underline-offset-4"
              onClick={async () => {
                await api("/api/auth/logout", { method: "POST" });
                location.reload();
              }}
            >
              Log out
            </button>
          </div>
        </form>
      </dialog>
    </div>
  );
}

/** Keeps the newest words and cards in view while they arrive, unless the reader has scrolled up to look at something. */
function useFollow(fromTheStart: boolean) {
  const scroller = useRef<HTMLDivElement>(null);
  const following = useRef(fromTheStart);
  useEffect(() => {
    const box = scroller.current!;
    let top = 0;
    const onScroll = () => {
      if (box.scrollHeight - box.scrollTop - box.clientHeight < 60) following.current = true;
      else if (box.scrollTop < top) following.current = false; // moving up is always the reader. A card that just arrived isn't.
      top = box.scrollTop;
    };
    const sizes = new ResizeObserver(() => {
      if (following.current) box.scrollTop = box.scrollHeight;
    });
    box.addEventListener("scroll", onScroll, { passive: true });
    sizes.observe(box);
    sizes.observe(box.firstElementChild!);
    return () => {
      box.removeEventListener("scroll", onScroll);
      sizes.disconnect();
    };
  }, []);
  return { scroller, following };
}
