"use client";
// Dinner Rescue on screen: what went wrong, what Genie found, and one button.
import { useState } from "react";
import { rupees } from "@/lib/client";
import { HIGH_VALUE_LIMIT } from "@/lib/domain/policy";
import type { RescueView } from "@/lib/domain/rescue";
import { VegMark } from "./food";

export function RescueCard({
  rescue,
  onYes,
  forWhom,
}: {
  rescue: RescueView;
  /** Orders exactly this offer. `sure` is the second yes for a large order. */
  onYes: (sure: boolean) => Promise<unknown>;
  /** Names for each line of a Family Order. */
  forWhom?: string[];
}) {
  const [asked, setAsked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const large = rescue.total > HIGH_VALUE_LIMIT;
  const yes = async () => {
    if (large && !asked) return setAsked(true);
    setBusy(true);
    setError("");
    await onYes(asked).catch((e) => setError(e.message));
    setBusy(false);
  };
  return (
    <div className="mt-3 rounded-lg border-2 border-leaf p-4">
      <h3 className="text-xl font-bold">Genie found your dinner again</h3>
      <p className="mt-0.5 text-[15px] text-ink-2">
        {rescue.items.every((i) => i.same_dish) ? "The same food" : "The closest food"} from {rescue.restaurant.name}, in about{" "}
        {rescue.eta_minutes} min. Checked again and safe{forWhom ? " for everyone" : " for you"}.
      </p>
      <ul className="mt-2 grid gap-1.5">
        {rescue.items.map((i, n) => (
          <li key={n} className="flex justify-between gap-3">
            <span className="flex gap-1.5">
              <VegMark type={i.veg_type} />
              <span>
                {forWhom && <span className="font-semibold">{forWhom[n]}: </span>}
                {i.quantity} × {i.name}
                {!i.same_dish && <span className="block text-[15px] text-amber">instead of {i.replaces}</span>}
              </span>
            </span>
            <span className="tabular-nums">{rupees(i.price * i.quantity)}</span>
          </li>
        ))}
      </ul>
      <p className="mt-2 flex justify-between border-t border-line pt-2 font-semibold tabular-nums">
        <span>{rescue.saves ? `Total, ${rupees(rescue.saves)} less than before` : "Total, the same as before"}</span>
        <span>{rupees(rescue.total)}</span>
      </p>
      <button className="btn-main mt-3 w-full" disabled={busy} onClick={yes}>
        {busy
          ? "Ordering…"
          : asked
            ? `Are you sure? Order for ${rupees(rescue.total)}`
            : `Yes, order this for ${rupees(rescue.total)}`}
      </button>
      {error && (
        <p role="alert" className="mt-2 font-semibold text-chilli">
          {error}
        </p>
      )}
    </div>
  );
}
