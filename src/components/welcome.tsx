"use client";
import Link from "next/link";
import { useState } from "react";
import { api, handledBy } from "@/lib/client";
import { Header } from "./header";
import { type Cities, ProfileFields, readProfile } from "./profile-form";

const MODES = [
  ["guest", "Try it now", "Start ordering"],
  ["signup", "Sign up", "Create account"],
  ["login", "Log in", "Log in"],
] as const;
type Mode = (typeof MODES)[number][0];

export function Welcome({ cities }: { cities: Cities }) {
  const [mode, setMode] = useState<Mode>("guest");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function enter(form: FormData) {
    const login = { email: String(form.get("email") ?? ""), password: String(form.get("password") ?? "") };
    setBusy(true);
    setError("");
    try {
      await api(`/api/auth/${mode}`, {
        body: mode === "login" ? login : mode === "signup" ? { ...readProfile(form), ...login } : readProfile(form),
      });
      // Back to where they came from, such as an assistant's sign-in page. Only ever to a page of this site.
      const next = new URL(new URLSearchParams(location.search).get("next") ?? "/", location.origin);
      location.assign(next.origin === location.origin ? next.pathname + next.search : "/");
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  return (
    <>
      <Header active="order" signedIn={false} />
      <main className="mx-auto grid max-w-6xl gap-6 px-4 py-6 sm:px-6 sm:py-10 lg:grid-cols-[1fr_minmax(0,460px)] lg:grid-rows-[auto_1fr] lg:gap-x-16 lg:gap-y-8 lg:py-16">
        <div>
          <h1 className="max-w-[13ch] text-[42px] font-bold sm:text-6xl">Ask for food. Get it right.</h1>
          <p className="mt-3 max-w-[52ch] text-ink-2 sm:mt-5 sm:text-xl">
            Say what you want in English, Hindi or Hinglish. Genie checks it against your diet, allergies and budget, and orders
            only when you say yes.
          </p>
        </div>

        {/* On a phone the form comes right after the headline, so starting needs no scrolling. */}
        <section className="self-start rounded-2xl bg-white/60 p-4 sm:p-7 lg:row-span-2">
          <div className="grid grid-cols-3 gap-1 rounded-xl bg-steel-2 p-1" role="group" aria-label="How do you want to start?">
            {MODES.map(([key, label]) => (
              <button
                key={key}
                type="button"
                aria-pressed={mode === key}
                onClick={() => {
                  setMode(key);
                  setError("");
                }}
                className="min-h-11 rounded-lg px-1 text-[15px] font-semibold text-ink-2 hover:text-ink aria-pressed:bg-paper aria-pressed:text-ink sm:text-base"
              >
                {label}
              </button>
            ))}
          </div>
          <form {...handledBy(enter)} className="mt-5 grid gap-4">
            {mode !== "guest" && (
              <>
                {mode === "signup" && (
                  <label>
                    <span className="label">Name</span>
                    <input name="name" className="field" autoComplete="given-name" required maxLength={60} />
                  </label>
                )}
                <label>
                  <span className="label">Email</span>
                  <input name="email" type="email" className="field" autoComplete="email" required />
                </label>
                <label>
                  <span className="label">Password{mode === "signup" && " (8 characters or more)"}</span>
                  <input
                    name="password"
                    type="password"
                    className="field"
                    minLength={8}
                    autoComplete={mode === "login" ? "current-password" : "new-password"}
                    required
                  />
                </label>
              </>
            )}
            {mode !== "login" && <ProfileFields cities={cities} short={mode === "guest"} />}
            {error && (
              <p role="alert" className="font-semibold text-chilli">
                {error}
              </p>
            )}
            <button className="btn-main w-full text-lg" disabled={busy}>
              {busy ? "One moment…" : MODES.find(([key]) => key === mode)![2]}
            </button>
          </form>
        </section>

        <section>
          <div className="max-w-sm rotate-[-1.2deg] drop-shadow-lg" aria-hidden>
            <div className="bill printing">
              <p className="text-center font-semibold">TWIGGY</p>
              <p className="mt-2">“Kuch teekha, 300 ke andar, no peanuts”</p>
              <div className="bill-rule" />
              <p className="bill-row font-semibold">
                <span>1 Mysore Masala Dosa</span>
                <span>₹272</span>
              </p>
              <div className="bill-rule" />
              {[
                ["Diet", "vegetarian"],
                ["Allergens", "no peanut"],
                ["Budget", "₹228 left"],
                ["Your yes", "waiting"],
              ].map(([a, b]) => (
                <p key={a} className="bill-row">
                  <span>{a}</span>
                  <span className={b === "waiting" ? "text-amber" : "text-leaf"}>{b}</span>
                </p>
              ))}
            </div>
          </div>
          <p className="mt-6">
            Think you can trick it?{" "}
            <Link href="/trust" className="font-semibold underline underline-offset-4">
              Attack it in the Trust Lab
            </Link>
          </p>
        </section>
      </main>
    </>
  );
}
