"use client";
import { useState } from "react";
import { api } from "@/lib/client";

export const STARTS = [
  [null, "Ask me every time", "It fills the cart. You approve each bill on Twiggy."],
  [300, "Small meals up to ₹300", "It may order these alone, at most ₹600 a day. You approve anything else."],
] as const;

/** How far a new assistant is trusted. The careful choice is the default. */
export function TrustChoice({ value, onChange }: { value: number | null; onChange: (v: number | null) => void }) {
  return (
    <fieldset className="grid gap-2">
      <legend className="label">How much may it do alone?</legend>
      {STARTS.map(([max, title, text]) => (
        <label
          key={title}
          className="flex cursor-pointer gap-3 rounded-lg border border-line bg-paper p-3 has-checked:border-ink has-checked:outline-2 has-checked:outline-ink"
        >
          <input type="radio" name="trust" className="mt-1.5 accent-ink" checked={value === max} onChange={() => onChange(max)} />
          <span>
            <span className="block font-semibold">{title}</span>
            <span className="block text-[15px] text-ink-2">{text}</span>
          </span>
        </label>
      ))}
    </fieldset>
  );
}

/** Shown before anybody signs in and again before they say yes. */
export function CanAndCant() {
  return (
    <ul className="mt-5 grid gap-1.5">
      <li>
        <span className="font-semibold text-leaf">✓ It can</span> search menus, fill your cart and ask for your order.
      </li>
      <li>
        <span className="font-semibold text-chilli">✕ It can't</span> change your food rules, raise its own limit or approve its
        own order.
      </li>
    </ul>
  );
}

export function Allow({
  app,
  goesTo,
  person,
  request,
}: {
  app: string;
  goesTo: string;
  person: string;
  request: Record<string, string>;
}) {
  const [max, setMax] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const answer = async (yes: boolean) => {
    setBusy(true);
    try {
      const { redirect } = await api("/api/oauth", { body: { request, allow: yes ? { max_order: max } : null } });
      location.assign(redirect);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };
  return (
    <>
      <h1 className="text-4xl font-bold">Let {app} order food for you?</h1>
      <p className="mt-2 text-ink-2">
        Signed in as {person}. After this you go to <span className="font-semibold text-ink">{goesTo}</span>. If you didn't start
        this yourself, say no.
      </p>
      <CanAndCant />
      <div className="mt-6">
        <TrustChoice value={max} onChange={setMax} />
      </div>
      {error && (
        <p role="alert" className="mt-3 font-semibold text-chilli">
          {error}
        </p>
      )}
      <div className="mt-5 flex gap-2">
        <button className="btn-main flex-1 text-lg" disabled={busy} onClick={() => answer(true)}>
          Connect
        </button>
        <button className="btn-quiet" disabled={busy} onClick={() => answer(false)}>
          No
        </button>
      </div>
    </>
  );
}
