"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { api, rupees, streamEvents } from "@/lib/client";
import { Bill, Checks, Options, Tracker } from "./food";
import { Header } from "./header";
import { type Cities, type Profile, ProfileFields, readProfile } from "./profile-form";
import { useVoice } from "./voice";

interface Step { id: string; name: string; args: Record<string, unknown>; ok?: boolean; code?: string; ms?: number; summary?: string }
type Item = { kind: "user"; text: string }
  | { kind: "genie"; text: string; tools: Step[]; preview?: any; options?: any; order?: any; error?: string; busy?: boolean };

const EXAMPLES = ["Something spicy under ₹300 in 30 minutes", "Kuch halka sa lunch, jaldi", "Biryani for two"];

export function Genie({ user: initialUser, cities }: { user: Profile; cities: Cities }) {
  const [user, setUser] = useState(initialUser);
  const [items, setItems] = useState<Item[] | null>(null);
  const [cart, setCart] = useState<any>(null);
  const [receipt, setReceipt] = useState<any[]>();
  const [ideas, setIdeas] = useState<any>(null);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [billOpen, setBillOpen] = useState(false);
  const profileDialog = useRef<HTMLDialogElement>(null);
  const end = useRef<HTMLDivElement>(null);

  const refresh = useCallback(async () => {
    const [cartNow, suggestions] = await Promise.all([api("/api/cart"), api("/api/suggestions").catch(() => null)]);
    setCart(cartNow); setIdeas(suggestions);
  }, []);
  useEffect(() => {
    api("/api/chat").then((d) => setItems(d.timeline)).catch(() => setItems([]));
    refresh().catch(() => {});
  }, [refresh]);
  useEffect(() => { if (items?.length) end.current?.scrollIntoView({ block: "end" }); }, [items]);

  const patch = (change: (last: Extract<Item, { kind: "genie" }>) => Partial<Item>) =>
    setItems((list) => { const last = list!.at(-1) as Extract<Item, { kind: "genie" }>; return [...list!.slice(0, -1), { ...last, ...change(last) } as Item]; });

  async function send(message: string) {
    if (!message.trim() || busy) return;
    setBusy(true); setDraft(""); setBillOpen(false);
    setItems((list) => [...(list ?? []), { kind: "user", text: message.trim() }, { kind: "genie", text: "", tools: [], busy: true }]);
    let spoken = "";
    try {
      await streamEvents("/api/chat", { message }, (e) => {
        switch (e.type) {
          case "text": spoken += e.delta; return patch((l) => ({ text: l.text + e.delta }));
          case "tool": return patch((l) => ({ tools: [...l.tools, e] }));
          case "tool_done": return patch((l) => ({ tools: l.tools.map((t) => (t.id === e.id ? { ...t, ...e, type: undefined } : t)) }));
          case "cart": setReceipt(undefined); return setCart(e.cart);
          case "preview": setReceipt(e.preview.safety_receipt); return patch(() => ({ preview: e.preview, options: undefined }));
          case "options": return patch((l) => (l.preview ? {} : { options: e }));
          case "order": return patch(() => ({ order: e.order }));
          case "error": return patch(() => ({ error: e.message }));
        }
      });
      voice.say(spoken);
    } catch (e) {
      patch(() => ({ error: (e as Error).message }));
    }
    patch(() => ({ busy: false }));
    setBusy(false);
  }
  const voice = useVoice(send);

  async function changeQuantity(dish_id: string, quantity: number) {
    setBusy(true);
    try { setCart(await api("/api/cart", { body: { dish_id, quantity: Math.min(50, quantity), mode: "set" } })); setReceipt(undefined); } finally { setBusy(false); }
  }
  async function startAgain() {
    await api("/api/chat", { method: "DELETE" });
    setItems([]); setReceipt(undefined); refresh();
  }
  async function saveProfile(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setUser((await api("/api/me", { method: "PUT", body: { ...readProfile(e.currentTarget), name: user.name } })).user);
    setReceipt(undefined); profileDialog.current?.close(); refresh();
  }

  const lastIndex = (items?.length ?? 0) - 1;
  return (
    <div className="flex h-dvh flex-col">
      <Header active="order" signedIn>
        <button className="min-h-11 max-w-44 truncate rounded-lg bg-white/10 px-3 hover:bg-white/20" onClick={() => profileDialog.current?.showModal()}>{user.name}, {user.diet}</button>
      </Header>

      <div className="flex min-h-0 flex-1">
        <main className="flex min-w-0 flex-1 flex-col">
          <div className="flex-1 overflow-y-auto px-4 sm:px-6">
            <div className="mx-auto max-w-2xl py-6">
              {items?.length === 0 && <Start user={user} ideas={ideas} onPick={send} />}
              <ol className="grid gap-6" aria-live="polite" aria-busy={busy}>
                {items?.map((item, i) => item.kind === "user"
                  ? <li key={i} className="ml-auto max-w-[85%] rounded-2xl rounded-br-sm bg-ink px-4 py-2 text-white">{item.text}</li>
                  : <GenieReply key={i} item={item} live={i === lastIndex && !busy} onSend={send} />)}
              </ol>
              <div ref={end} className="h-2" />
            </div>
          </div>

          <div className="border-t border-line bg-steel px-4 py-3 sm:px-6">
            <div className="mx-auto max-w-2xl">
              {!!cart?.items.length && <button className="btn-quiet mb-2 w-full lg:hidden" aria-expanded={billOpen} onClick={() => setBillOpen(!billOpen)}>{billOpen ? "Hide bill" : `View bill: ${cart.item_count} ${cart.item_count === 1 ? "item" : "items"}, ${rupees(cart.total)}`}</button>}
              {billOpen && <div className="mb-3 max-h-[50dvh] overflow-y-auto drop-shadow-md lg:hidden"><Bill cart={cart} receipt={receipt} onChange={changeQuantity} busy={busy} />{!receipt && <button className="btn-main mt-3 w-full" disabled={busy} onClick={() => send("Check my cart so I can order")}>Check and order</button>}</div>}
              <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); send(draft); }}>
                {voice.canListen && <button type="button" onClick={voice.toggleListening} aria-pressed={voice.listening} aria-label={voice.listening ? "Stop listening" : "Speak your order"} className="btn-quiet w-12 px-0 aria-pressed:border-chilli aria-pressed:text-chilli">
                  <svg viewBox="0 0 24 24" className={`h-5 w-5 ${voice.listening ? "working" : ""}`} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" /></svg>
                </button>}
                <input className="field min-w-0 flex-1" value={draft} onChange={(e) => setDraft(e.target.value)} maxLength={1000} aria-label="Message Genie" placeholder={voice.listening ? "Listening…" : "Tell Genie what you want"} autoComplete="off" enterKeyHint="send" />
                <button className="btn-main" disabled={busy || !draft.trim()}>Send</button>
              </form>
              <div className="mt-1 flex gap-5 text-[15px] text-ink-2">
                {voice.canListen && <button className="min-h-9 underline underline-offset-4" aria-pressed={voice.speaking} onClick={voice.toggleSpeaking}>{voice.speaking ? "Stop reading replies aloud" : "Read replies aloud"}</button>}
                {!!items?.length && <button className="min-h-9 underline underline-offset-4" onClick={startAgain} disabled={busy}>Start a new chat</button>}
              </div>
            </div>
          </div>
        </main>
        <aside className="hidden w-[370px] shrink-0 overflow-y-auto border-l border-line bg-steel-2 p-5 lg:block" aria-label="Your bill">
          <div className="drop-shadow-md"><Bill cart={cart} receipt={receipt} onChange={changeQuantity} busy={busy} /></div>
          {!!cart?.items.length && !receipt && <button className="btn-main mt-4 w-full" disabled={busy} onClick={() => send("Check my cart so I can order")}>Check and order</button>}
        </aside>
      </div>

      <dialog ref={profileDialog} className="m-auto w-[min(560px,calc(100vw-2rem))] rounded-2xl bg-steel p-6 text-ink backdrop:bg-ink/50">
        <h2 className="mb-1 text-3xl font-bold">Your food profile</h2>
        <p className="mb-5 text-ink-2">Genie and any connected assistant follow these rules on every order.</p>
        <form onSubmit={saveProfile} key={JSON.stringify(user)}>
          <ProfileFields cities={cities} profile={user} />
          <div className="mt-6 flex flex-wrap gap-2">
            <button className="btn-main">Save profile</button>
            <button type="button" className="btn-quiet" onClick={() => profileDialog.current?.close()}>Close</button>
            <button type="button" className="btn ml-auto underline underline-offset-4" onClick={async () => { await api("/api/auth/logout", { method: "POST" }); location.reload(); }}>Log out</button>
          </div>
        </form>
      </dialog>
    </div>
  );
}

function Start({ user, ideas, onPick }: { user: Profile; ideas: any; onPick: (text: string) => void }) {
  const weather = ideas?.moment.weather ? `, ${ideas.moment.weather}` : "";
  return (
    <section className="py-4 sm:py-10">
      <h1 className="text-4xl font-bold sm:text-5xl">What are you hungry for{user.name !== "Guest" ? `, ${user.name.split(" ")[0]}` : ""}?</h1>
      <p className="mt-2 min-h-7 text-ink-2">{ideas && `${ideas.moment.time} in ${user.city}${weather}`}</p>
      {!!ideas?.ideas.length && <>
        <h2 className="mt-7 text-xl font-bold">Good right now, and safe for you</h2>
        <ul className="mt-2 grid gap-2 sm:grid-cols-3">
          {ideas.usual && <li className="sm:col-span-3"><button className="btn-quiet w-full justify-start border-ink" onClick={() => onPick("My usual, please")}>Your usual: {ideas.usual.name} from {ideas.usual.restaurant_name}, {rupees(ideas.usual.price)}</button></li>}
          {ideas.ideas.map((i: any) => (
            <li key={i.dish}><button onClick={() => onPick(i.prompt)} className="flex h-full w-full flex-col rounded-lg border border-line bg-paper p-3 text-left hover:border-ink">
              <span className="text-sm font-semibold text-leaf">{i.label}</span><span className="font-semibold leading-snug">{i.dish}</span><span className="text-[15px] text-ink-2">{i.restaurant}</span><span className="mt-1.5 text-[15px] tabular-nums">{rupees(i.price)}, {i.eta_minutes} min</span>
            </button></li>
          ))}
        </ul>
      </>}
      <h2 className="mt-7 text-xl font-bold">Or just ask</h2>
      <ul className="mt-2 grid justify-items-start gap-2">{EXAMPLES.map((e) => <li key={e}><button className="btn-quiet text-left" onClick={() => onPick(e)}>{e}</button></li>)}</ul>
      <h2 className="mt-7 text-xl font-bold">Eating with friends?</h2>
      <p className="mt-1 text-ink-2">Share a link and find one kitchen that suits every diet, allergy and budget.</p>
      <button className="btn-quiet mt-2" onClick={async () => { location.href = `/table/${(await api("/api/tables", { method: "POST" })).id}`; }}>Start a table</button>
    </section>
  );
}

const DOING: Record<string, string> = {
  search_restaurants: "Searching", get_menu: "Reading the menu", add_to_cart: "Updating the cart", view_cart: "Checking the cart",
  preview_order: "Running safety checks", place_order: "Placing the order", track_order: "Checking the order", cancel_order: "Cancelling",
};

function GenieReply({ item, live, onSend }: { item: Extract<Item, { kind: "genie" }>; live: boolean; onSend: (text: string) => void }) {
  const waiting = item.busy && !item.text && item.tools.every((t) => t.ok !== undefined);
  return (
    <li className="min-w-0">
      {item.tools.length > 0 && (
        <ul className="mb-2 grid border-l-2 border-line pl-3 text-[15px]" aria-label="What Genie did">
          {item.tools.map((t) => (
            <li key={t.id}>
              <details>
                <summary className="flex min-h-8 flex-wrap items-baseline gap-x-2 list-none">
                  <code className="font-bill text-[13px]">{t.name}</code>
                  {t.ok === undefined ? <span className="working text-ink-2">{DOING[t.name]}…</span>
                    : <span className={t.ok || t.code === "EMPTY_CART" ? "text-ink-2" : "text-chilli"}>{t.ok || t.code === "EMPTY_CART" ? t.summary : `Blocked: ${t.summary}`}</span>}
                </summary>
                <pre className="mb-2 overflow-x-auto rounded bg-paper p-2 font-bill text-xs">{JSON.stringify(t.args, null, 1)}{t.ms !== undefined && `\n${t.ms} ms${t.code ? `, ${t.code}` : ""}`}</pre>
              </details>
            </li>
          ))}
        </ul>
      )}
      {waiting && <p className="working text-ink-2">Thinking…</p>}
      {item.text && <p className="whitespace-pre-wrap text-lg">{item.text}</p>}
      {item.error && <p role="alert" className="font-semibold text-chilli">{item.error}</p>}
      {item.options && !item.preview && !item.busy && <Options options={item.options} disabled={!live} onPick={onSend} />}
      {item.preview && (
        <section className="mt-3 rounded-lg border border-line bg-paper p-4" aria-label="Order preview">
          <p className="font-semibold">{item.preview.items.map((i: any) => `${i.quantity} × ${i.name}`).join(", ")}</p>
          <p className="text-[15px] text-ink-2">{item.preview.restaurant.name} to {item.preview.deliver_to}</p>
          <details className="mt-2 font-bill text-[13px]">
            <summary className="min-h-8 font-semibold text-leaf">{item.preview.safety_receipt.filter((c: any) => c.status === "pass").length} safety checks passed{item.preview.safety_receipt.some((c: any) => c.status === "warn") && <span className="text-amber">, {item.preview.safety_receipt.filter((c: any) => c.status === "warn").length} to note</span>}</summary>
            <Checks checks={item.preview.safety_receipt} />
          </details>
          {live && <div className="mt-3 flex flex-wrap gap-2">
            <button className="btn-main" onClick={() => onSend("Yes, place the order")}>Place order, {rupees(item.preview.total)}</button>
            {item.preview.item_count === 1 && <button className="btn-quiet" onClick={() => onSend("Make it two")}>Make it two</button>}
          </div>}
        </section>
      )}
      {item.order && <Tracker order={item.order} />}
    </li>
  );
}
