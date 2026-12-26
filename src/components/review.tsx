"use client";
// "How was it?" The person says it in their own words. Genie turns that into stars, and nothing is saved before they agree.
import { useId, useState } from "react";
import { api, handledBy } from "@/lib/client";
import type { OrderView } from "@/lib/domain/orders";
import { TAGS, type Review as Stars, type Tag } from "@/lib/domain/review-tags";

function StarRow({ label, value, onChange }: { label: string; value: number | null; onChange?: (n: number) => void }) {
  if (!onChange)
    return value ? (
      <span>
        {label} <span className="text-amber">{"★".repeat(value)}</span>
        <span className="sr-only">{value} of 5 stars</span>
      </span>
    ) : null;
  return (
    <fieldset className="flex flex-wrap items-center">
      <legend className="float-left w-20 font-semibold">{label}</legend>
      <div className="flex">
        {[1, 2, 3, 4, 5].map((n) => (
          <button
            key={n}
            type="button"
            aria-label={`${label}: ${n} of 5 stars`}
            aria-pressed={value === n}
            className={`grid h-11 w-9 place-items-center text-3xl leading-none ${value && n <= value ? "text-marigold-2" : "text-line"}`}
            onClick={() => onChange(n)}
          >
            ★
          </button>
        ))}
      </div>
    </fieldset>
  );
}

export function Review({ order, closed = false }: { order: OrderView; closed?: boolean }) {
  const id = useId();
  const [open, setOpen] = useState(!closed);
  const [saved, setSaved] = useState<Stars | null>((order.review as Stars | null) ?? null);
  const [draft, setDraft] = useState<Stars | null>(null);
  const [said, setSaid] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const url = `/api/orders/${order.order_id}/review`;
  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setError("");
    await work().catch((e) => setError((e as Error).message));
    setBusy(false);
  };

  if (saved)
    return (
      <div className="mt-3 text-[15px]" role="status">
        <p className="flex flex-wrap gap-x-4 font-semibold">
          <StarRow label="Food" value={saved.food} />
          <StarRow label="Delivery" value={saved.delivery} />
          {saved.tags.length > 0 && <span className="font-normal text-ink-2">{saved.tags.map((t) => TAGS[t]).join(", ")}</span>}
        </p>
        {saved.tags.includes("unwell") && (
          <p className="mt-1 font-semibold text-chilli">
            If you feel unwell or can't breathe well, call 112 now. Genie won't suggest {order.restaurant.name} to you again.
          </p>
        )}
        {saved.tags.includes("wrong_food") && (
          <p className="mt-1 text-chilli">That must not happen. Genie won't suggest {order.restaurant.name} to you again.</p>
        )}
        {(saved.food ?? 5) <= 2 && <p className="mt-1 text-ink-2">Genie won't suggest this food to you again.</p>}
      </div>
    );
  if (!open)
    return (
      <button className="min-h-11 text-[15px] underline underline-offset-4" onClick={() => setOpen(true)}>
        How was it?
      </button>
    );
  return (
    <div className="mt-4 rounded-lg bg-steel/60 p-4">
      {!draft ? (
        <form
          {...handledBy(() =>
            run(async () => {
              if (said.trim()) setDraft(await api<Stars>(url, { body: { said } }));
              else setDraft({ food: null, delivery: null, tags: [] });
            }),
          )}
        >
          <label htmlFor={id} className="font-display text-xl font-bold">
            How was it?
          </label>
          <p className="text-[15px] text-ink-2">Say it in your own words, in English or Hindi. Genie turns it into stars.</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <input
              id={id}
              className="field min-w-0 flex-1 basis-56"
              value={said}
              maxLength={500}
              onChange={(e) => setSaid(e.target.value)}
              placeholder="Tasty but cold, very kind rider"
              autoComplete="off"
            />
            <button className="btn-main" disabled={busy}>
              {busy ? "Reading…" : said.trim() ? "Send" : "Give stars"}
            </button>
          </div>
        </form>
      ) : (
        <>
          <p className="font-display text-xl font-bold">{said.trim() ? "Did Genie get that right?" : "How was it?"}</p>
          <p className="text-[15px] text-ink-2">Tap a star to change it.</p>
          <div className="mt-2 grid gap-1">
            <StarRow label="Food" value={draft.food} onChange={(food) => setDraft({ ...draft, food })} />
            <StarRow label="Delivery" value={draft.delivery} onChange={(delivery) => setDraft({ ...draft, delivery })} />
          </div>
          {draft.tags.length > 0 && (
            <ul className="mt-2 flex flex-wrap gap-2 text-[15px]">
              {draft.tags.map((t: Tag) => (
                <li key={t}>
                  <button
                    className="min-h-11 rounded-full border border-line bg-paper px-4"
                    aria-label={`Remove: ${TAGS[t]}`}
                    onClick={() => setDraft({ ...draft, tags: draft.tags.filter((x) => x !== t) })}
                  >
                    {TAGS[t]} <span aria-hidden>×</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              className="btn-main"
              disabled={busy || (!draft.food && !draft.delivery && !draft.tags.length)}
              onClick={() => run(async () => setSaved(await api<Stars>(url, { method: "PUT", body: { ...draft, said } })))}
            >
              Save
            </button>
            <button className="btn-quiet" disabled={busy} onClick={() => setDraft(null)}>
              Say it again
            </button>
          </div>
        </>
      )}
      {error && (
        <p role="alert" className="mt-2 text-chilli">
          {error}
        </p>
      )}
    </div>
  );
}
