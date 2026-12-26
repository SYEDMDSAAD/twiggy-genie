"use client";
import Link from "next/link";
import { useState } from "react";
import { api, handledBy } from "@/lib/client";
import { Food } from "./food";
import { Header } from "./header";
import { type Cities, ProfileFields, readProfile } from "./profile-form";

const MODES = {
  guest: ["Try it now", "Start ordering"],
  signup: ["Sign up", "Create account"],
  login: ["Log in", "Log in"],
} as const;
export type Mode = keyof typeof MODES;

/** The form that lets somebody in. `next` is where they were going, such as an assistant's sign-in page. */
export function Enter({ cities, modes, next }: { cities: Cities; modes: Mode[]; next?: string }) {
  const [mode, setMode] = useState(modes[0]);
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
      const to = new URL(next ?? "/", location.origin); // only ever to a page of this site
      location.assign(to.origin === location.origin ? to.pathname + to.search : "/");
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  return (
    <div className="card p-4 sm:p-7">
      {modes.length > 1 && (
        <div
          className="mb-5 grid auto-cols-fr grid-flow-col gap-1 rounded-xl bg-steel-2 p-1"
          role="group"
          aria-label="How do you want to start?"
        >
          {modes.map((key) => (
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
              {key === "guest" && next ? "As a guest" : MODES[key][0]}
            </button>
          ))}
        </div>
      )}
      <form {...handledBy(enter)} className="grid gap-4">
        {mode === "guest" && next && (
          <p className="text-[15px] text-ink-2">
            A guest account stays in this browser. To approve orders on another device too, sign up.
          </p>
        )}
        {mode === "signup" && (
          <label>
            <span className="label">Name</span>
            <input name="name" className="field" autoComplete="given-name" required maxLength={60} />
          </label>
        )}
        {mode !== "guest" && (
          <>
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
          {busy ? "One moment…" : mode === "guest" && next ? "Continue as a guest" : MODES[mode][1]}
        </button>
      </form>
    </div>
  );
}

export function Welcome({ cities, next }: { cities: Cities; next?: string }) {
  return (
    <>
      <Header active="order" signedIn={false} />
      <div className="min-h-dvh bg-marigold">
        <main className="mx-auto grid max-w-6xl gap-6 overflow-x-clip px-4 py-6 sm:px-6 sm:py-10 lg:grid-cols-[1fr_minmax(0,460px)] lg:grid-rows-[auto_1fr] lg:gap-x-16 lg:gap-y-8 lg:py-16">
          <div className="relative">
            <Food
              name="Mysore Masala Dosa"
              className="absolute -top-4 -right-11 h-30 w-30 rounded-full shadow-xl sm:right-0 sm:h-44 sm:w-44 lg:hidden"
              sizes="176px"
              first
            />
            <h1 className="max-w-[13ch] text-[42px] font-bold sm:text-6xl">Ask for food. Get it right.</h1>
            <p className="mt-3 max-w-[52ch] sm:mt-5 sm:text-xl">
              Look around or just ask, in English, Hindi or Hinglish. Genie checks your diet, allergies and budget, and orders
              only when you say yes.
            </p>
          </div>

          {/* On a phone the form comes right after the headline, so starting needs no scrolling. */}
          <section className="self-start lg:row-span-2">
            <Enter cities={cities} modes={next ? ["login", "signup", "guest"] : ["guest", "signup", "login"]} next={next} />
          </section>

          <section className="relative">
            <Food
              name="Mysore Masala Dosa"
              className="absolute -top-10 left-72 hidden h-76 w-76 rounded-full shadow-xl lg:block"
              sizes="304px"
              first
            />
            <Food
              name="Gulab Jamun"
              className="absolute top-60 left-108 hidden h-36 w-36 rounded-full shadow-xl lg:block"
              sizes="144px"
            />
            <div className="relative max-w-sm rotate-[-1.2deg] drop-shadow-lg" aria-hidden>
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
      </div>
    </>
  );
}
