"use client";
// An assistant's bill that waits for the person. It shows on every page, because the question can arrive at any time.
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { api, rupees } from "@/lib/client";
import type { OrderView, waitingApproval } from "@/lib/domain/orders";
import type { PassView } from "@/lib/domain/pass";
import { HIGH_VALUE_LIMIT } from "@/lib/domain/policy";
import { Checks, itemList, VegMark } from "./food";

type Waiting = NonNullable<Awaited<ReturnType<typeof waitingApproval>>>;

export function Approval({ page }: { page?: boolean }) {
  const [waiting, setWaiting] = useState<Waiting | null>();
  const [done, setDone] = useState<{ assistant: string; order: OrderView | null; pass?: PassView }>();
  const [hidden, setHidden] = useState(""); // "Decide later" hides one bill, not the next one
  const [once, setOnce] = useState(""); // the large bill they said yes to once. It needs a second yes.
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    if (document.hidden) return;
    api<{ waiting: Waiting | null }>("/api/approvals")
      .then((d) => setWaiting(d.waiting))
      .catch(() => {});
  }, []);
  useEffect(() => {
    load();
    const timer = setInterval(load, 3000);
    document.addEventListener("visibilitychange", load);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", load);
    };
  }, [load]);

  async function answer(approve: boolean) {
    if (!waiting) return;
    const large = waiting.total > HIGH_VALUE_LIMIT;
    if (approve && large && once !== waiting.confirmation_id) return setOnce(waiting.confirmation_id);
    setBusy(true);
    setError("");
    try {
      const { order } = await api<{ order: OrderView | null }>(`/api/approvals/${waiting.confirmation_id}`, {
        body: { approve, ...(approve && large && { confirm_high_value: true }) },
      });
      const { passes } = await api<{ passes: PassView[] }>("/api/passes");
      setDone({ assistant: waiting.assistant, order, pass: passes.find((p) => p.id === waiting.pass_id) });
      setWaiting(null);
      window.dispatchEvent(new Event("twiggy:passes")); // the Connect page shows the new state at once
    } catch (e) {
      setError((e as Error).message);
      load();
    }
    setBusy(false);
  }

  const frame = page
    ? "mx-auto my-8 w-full max-w-md px-4"
    : "fixed inset-x-0 bottom-0 z-30 mx-auto max-h-[85dvh] w-full max-w-md overflow-y-auto px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:left-auto sm:right-4 sm:mx-0";

  if (waiting && hidden !== waiting.confirmation_id)
    return (
      <section className={frame} aria-label="An assistant is asking" aria-live="polite">
        <div className="rounded-lg border-2 border-ink bg-paper p-5 shadow-xl">
          <h2 className="text-2xl font-bold">
            {waiting.changed ? `${waiting.assistant} changed the order` : `${waiting.assistant} wants to order this`}
          </h2>
          {waiting.changed ? (
            <>
              <p className="mt-2">
                The cart changed after it asked you, so this can't be approved any more. It has to ask again.
              </p>
              <button className="btn-quiet mt-4 w-full" onClick={() => setHidden(waiting.confirmation_id)}>
                Okay
              </button>
            </>
          ) : (
            <>
              <p className="mt-1 text-ink-2">{waiting.reason}</p>
              <div className="mt-3 rounded bg-steel px-4 py-3 font-bill text-[13px]">
                <p className="font-semibold">{waiting.restaurant!.name.toUpperCase()}</p>
                <ul className="mt-1.5 grid gap-1">
                  {waiting.items.map((i) => (
                    <li key={i.dish_id} className="bill-row">
                      <span className="flex gap-1.5">
                        <VegMark type={i.veg_type} />
                        {i.quantity} × {i.name}
                      </span>
                      <span>{rupees(i.line_total)}</span>
                    </li>
                  ))}
                </ul>
                <div className="bill-rule !my-2" />
                <p className="bill-row text-base font-semibold">
                  <span>Total</span>
                  <span>{rupees(waiting.total)}</span>
                </p>
                <p>
                  To {waiting.deliver_to}, about {waiting.eta_minutes} min
                </p>
              </div>
              <details className="mt-3">
                <summary className="min-h-8 font-semibold text-leaf">
                  {waiting.safety_receipt.filter((c) => c.status === "pass").length} safety checks passed
                </summary>
                <div className="mt-1 text-[15px]">
                  <Checks checks={waiting.safety_receipt} />
                </div>
              </details>
              {waiting.safety_receipt.some((c) => c.status === "warn") && (
                <ul className="mt-1 text-[15px] font-semibold text-amber">
                  {waiting.safety_receipt
                    .filter((c) => c.status === "warn")
                    .map((c) => (
                      <li key={c.name}>! {c.detail}</li>
                    ))}
                </ul>
              )}
              <div className="mt-4 grid grid-cols-[1fr_auto] gap-2">
                <button className="btn-main text-lg" disabled={busy} onClick={() => answer(true)}>
                  {once === waiting.confirmation_id ? "Are you sure? Order for" : "Approve"} {rupees(waiting.total)}
                </button>
                <button className="btn-quiet" disabled={busy} onClick={() => answer(false)}>
                  Not this one
                </button>
              </div>
              {!page && (
                <button
                  className="mt-1 min-h-11 w-full text-[15px] underline underline-offset-4"
                  onClick={() => setHidden(waiting.confirmation_id)}
                >
                  Decide later
                </button>
              )}
            </>
          )}
          {error && (
            <p role="alert" className="mt-2 font-semibold text-chilli">
              {error}
            </p>
          )}
        </div>
      </section>
    );

  if (done)
    return (
      <section className={frame} role="status">
        <div className="rounded-lg border-2 border-ink bg-paper p-5 shadow-xl">
          {done.order ? (
            <>
              <p className="text-center">
                <span className="stamp stamping inline-block text-xl text-leaf">ORDERED</span>
              </p>
              <p className="mt-3">
                {itemList(done.order.items)} from {done.order.restaurant.name}.{" "}
                <Link href="/orders" className="font-semibold underline underline-offset-4">
                  Follow it
                </Link>
              </p>
            </>
          ) : (
            <p>
              <span className="font-semibold">Not ordered.</span> {done.assistant} now asks you before every order.
            </p>
          )}
          {done.pass?.offer ? (
            <Offer pass={done.pass} onDone={() => setDone(undefined)} />
          ) : (
            <button className="btn-quiet mt-4 w-full" onClick={() => setDone(undefined)}>
              Close
            </button>
          )}
        </div>
      </section>
    );
  if (page && waiting === null)
    return (
      <div className={frame}>
        <h1 className="text-4xl font-bold">Nothing is waiting for you</h1>
        <p className="mt-2 text-ink-2">When an assistant needs your yes, its bill shows up here.</p>
        <Link href="/connect" className="btn-quiet mt-5">
          See your assistants
        </Link>
      </div>
    );
  return null;
}

/** The only way up for an assistant: the person says yes to this. */
export function Offer({ pass, onDone }: { pass: PassView; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const send = async (action: "accept" | "later") => {
    setBusy(true);
    await api(`/api/passes/${pass.id}`, { body: { do: action } }).catch(() => {});
    window.dispatchEvent(new Event("twiggy:passes"));
    onDone();
  };
  return (
    <div className="mt-4 rounded-lg bg-steel p-4">
      <p className="font-semibold">
        You approved {pass.name} three times in a row. Let it order up to {rupees(pass.offer!)} without asking?
      </p>
      <p className="mt-1 text-[15px] text-ink-2">
        It can spend at most {rupees(pass.offer! * 2)} a day this way. Your food rules always apply, and you can take this back
        any time.
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        <button className="btn-main" disabled={busy} onClick={() => send("accept")}>
          Yes, up to {rupees(pass.offer!)}
        </button>
        <button className="btn-quiet" disabled={busy} onClick={() => send("later")}>
          Keep asking me
        </button>
      </div>
    </div>
  );
}
