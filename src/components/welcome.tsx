"use client";
import Link from "next/link";
import { useState } from "react";
import { api } from "@/lib/client";
import { Header } from "./header";
import { type Cities, ProfileFields, readProfile } from "./profile-form";

type Mode = "guest" | "signup" | "login";
const TITLES: Record<Mode, string> = { guest: "Try it now", signup: "Create your account", login: "Log in" };
const ACTIONS: Record<Mode, string> = { guest: "Start ordering", signup: "Create account", login: "Log in" };

export function Welcome({ cities }: { cities: Cities }) {
  const [mode, setMode] = useState<Mode>("guest");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const login = { email: String(new FormData(form).get("email") ?? ""), password: String(new FormData(form).get("password") ?? "") };
    setBusy(true); setError("");
    try {
      await api(`/api/auth/${mode}`, { body: mode === "login" ? login : mode === "signup" ? { ...readProfile(form), ...login } : readProfile(form) });
      location.reload();
    } catch (e) { setError((e as Error).message); setBusy(false); }
  }

  return (
    <>
      <Header signedIn={false} />
      <main className="mx-auto grid max-w-6xl gap-10 px-4 py-10 sm:px-6 lg:grid-cols-[1fr_minmax(0,460px)] lg:gap-16 lg:py-16">
        <section className="self-center">
          <h1 className="max-w-[13ch] text-5xl font-bold sm:text-6xl">Ask for food. Get it right.</h1>
          <p className="mt-5 max-w-[52ch] text-xl text-ink-2">Say what you want in English, Hindi or Hinglish. Genie finds it, checks it against your diet, allergies and budget, and orders only when you say yes.</p>
          <div className="mt-8 max-w-sm rotate-[-1.2deg] drop-shadow-lg" aria-hidden>
            <div className="bill printing">
              <p className="text-center font-semibold">TWIGGY</p>
              <p className="mt-2">“Kuch teekha, 300 ke andar, no peanuts”</p>
              <div className="bill-rule" />
              <p className="bill-row font-semibold"><span>1 Mysore Masala Dosa</span><span>₹272</span></p>
              <div className="bill-rule" />
              {[["Diet", "vegetarian"], ["Allergens", "no peanut"], ["Budget", "₹228 left"], ["Your yes", "waiting"]].map(([a, b]) => <p key={a} className="bill-row"><span>{a}</span><span className={b === "waiting" ? "text-amber" : "text-leaf"}>{b}</span></p>)}
            </div>
          </div>
          <p className="mt-8">Think you can trick it? <Link href="/trust" className="font-semibold underline underline-offset-4">Attack it in the Trust Lab</Link></p>
        </section>

        <section className="self-start rounded-2xl bg-white/60 p-5 sm:p-7">
          <h2 className="text-3xl font-bold">{TITLES[mode]}</h2>
          <form onSubmit={submit} className="mt-5 grid gap-4">
            {mode !== "guest" && <>
              {mode === "signup" && <label><span className="label">Name</span><input name="name" className="field" autoComplete="given-name" required maxLength={60} /></label>}
              <label><span className="label">Email</span><input name="email" type="email" className="field" autoComplete="email" required /></label>
              <label><span className="label">Password{mode === "signup" && " (8 characters or more)"}</span><input name="password" type="password" className="field" minLength={8} autoComplete={mode === "login" ? "current-password" : "new-password"} required /></label>
            </>}
            {mode !== "login" && <ProfileFields cities={cities} short={mode === "guest"} />}
            {error && <p role="alert" className="font-semibold text-chilli">{error}</p>}
            <button className="btn-main w-full text-lg" disabled={busy}>{busy ? "One moment…" : ACTIONS[mode]}</button>
          </form>
          <div className="mt-4 flex flex-wrap gap-x-5">
            {(["guest", "signup", "login"] as const).filter((m) => m !== mode).map((m) => <button key={m} onClick={() => { setMode(m); setError(""); }} className="min-h-11 underline underline-offset-4">{{ guest: "Try without an account", signup: "Create an account", login: "Log in" }[m]}</button>)}
          </div>
        </section>
      </main>
    </>
  );
}
