"use client";
// One Genie reply: what it did, what it said, and the bill, dishes or order that goes with it.
import type { GenieReply, Step } from "@/lib/agent/types";
import { boldParts, rupees } from "@/lib/client";
import type { Preview } from "@/lib/domain/orders";
import { CheckLine, DishCards, itemList, type Send, Tracker } from "./food";

export type LiveReply = GenieReply & { error?: string; busy?: boolean };
export const PLACE_ORDER = "Yes, place the order";

const DOING: Record<string, string> = {
  search_restaurants: "searching the kitchens",
  get_menu: "reading the menu",
  add_to_cart: "updating the cart",
  view_cart: "checking the cart",
  preview_order: "running safety checks",
  place_order: "placing the order",
  track_order: "checking the order",
  cancel_order: "cancelling",
};

/** Every tool call in one line, so the work is visible without pushing the answer off the screen. Opens to show the details. */
function Trace({ steps }: { steps: Step[] }) {
  return (
    <details className="mb-2 text-[13px] text-ink-2">
      <summary className="flex min-h-8 list-none flex-wrap items-center gap-x-4 gap-y-0.5" title="See what Genie sent to Twiggy">
        {steps.map((t) => {
          const failed = t.ok === false && t.code !== "EMPTY_CART";
          return (
            <span key={t.id} className={failed ? "text-chilli" : ""}>
              <span aria-hidden className={t.ok === undefined ? "working" : failed ? "" : "text-leaf"}>
                {t.ok === undefined ? "●" : failed ? "✕" : "✓"}
              </span>{" "}
              <code className="font-bill">{t.name}</code> {t.ok === undefined ? `${DOING[t.name] ?? "working"}…` : t.summary}
            </span>
          );
        })}
      </summary>
      <ol className="mb-2 grid gap-1 overflow-x-auto rounded bg-paper p-3 font-bill text-xs">
        {steps.map((t) => (
          <li key={t.id}>
            {t.name}({JSON.stringify(t.args)}) {t.ok === false ? t.code : "ok"}
            {t.ms !== undefined && `, ${t.ms} ms`}
          </li>
        ))}
      </ol>
    </details>
  );
}

function BillCard({ bill, live, onSend }: { bill: Preview; live: boolean; onSend: Send }) {
  return (
    <section className="mt-3 rounded-lg border border-line bg-paper p-4" aria-label="Your bill">
      <div className="flex justify-between gap-4 font-semibold">
        <p>{itemList(bill.items)}</p>
        <p>{rupees(bill.total)}</p>
      </div>
      <p className="mb-2 text-[15px] text-ink-2">
        {bill.restaurant!.name} to {bill.deliver_to}, about {bill.eta_minutes} min
      </p>
      <CheckLine checks={bill.safety_receipt} />
      {live && (
        <div className="mt-3 flex flex-wrap gap-2">
          <button className="btn-main" onClick={() => onSend(PLACE_ORDER, {})}>
            Place order, {rupees(bill.total)}
          </button>
          {bill.item_count === 1 && (
            <button className="btn-quiet" onClick={() => onSend("Make it two", {})}>
              Make it two
            </button>
          )}
        </div>
      )}
    </section>
  );
}

/**
 * `live` is true for the newest reply, whose buttons still mean something. `tracked` is true for the newest reply about its order.
 * `asked` is the message it answers.
 */
export function Reply({
  reply,
  live,
  tracked,
  asked,
  billId,
  onSend,
}: {
  reply: LiveReply;
  live: boolean;
  tracked: boolean;
  asked: string;
  billId?: string;
  onSend: Send;
}) {
  const waiting = reply.busy && !reply.text && reply.tools.every((t) => t.ok !== undefined);
  return (
    <li className="min-w-0">
      {reply.saved_rules && (
        <p className="mb-2 text-[15px] font-semibold text-leaf">✓ Added to your food rules: {reply.saved_rules.join(", ")}</p>
      )}
      {reply.tools.length > 0 && <Trace steps={reply.tools} />}
      {waiting && !reply.order && !reply.preview && <p className="working text-ink-2">Thinking…</p>}
      {reply.text && (
        <p className="whitespace-pre-wrap text-lg">
          {boldParts(reply.text).map((part, i) => (i % 2 ? <strong key={i}>{part}</strong> : part))}
        </p>
      )}
      {reply.error && (
        <div role="alert">
          <p className="font-semibold text-chilli">{reply.error}</p>
          {live && (
            <button className="btn-quiet mt-2" onClick={() => onSend(asked)}>
              Try again
            </button>
          )}
        </div>
      )}
      {reply.order && tracked && (
        <div className="mt-3">
          <Tracker order={reply.order} fresh={live || reply.busy} />
        </div>
      )}
      {/* The button belongs to one bill. If the cart has changed since, this card is only a record. */}
      {reply.preview && <BillCard bill={reply.preview} live={live && reply.preview.confirmation_id === billId} onSend={onSend} />}
      {reply.ask_again && live && (
        <div className="mt-3 flex flex-wrap gap-2">
          <button className="btn-main" onClick={() => onSend(`${PLACE_ORDER} for ${rupees(reply.ask_again!)}`, {})}>
            Yes, order for {rupees(reply.ask_again)}
          </button>
          <button className="btn-quiet" onClick={() => onSend("No, don't place it", {})}>
            No, wait
          </button>
        </div>
      )}
      {reply.options && !reply.busy && <DishCards options={reply.options} disabled={!live} onSend={onSend} />}
    </li>
  );
}
