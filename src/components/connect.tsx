"use client";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { api } from "@/lib/client";
import type { PassView } from "@/lib/domain/pass";
import { TrustChoice } from "./allow";
import { Notify } from "./notify";
import { Passes, Practice } from "./passes";

interface Call {
  id: number;
  source: string;
  assistant: string | null;
  tool: string;
  args: object;
  ok: boolean;
  error_code: string | null;
  latency_ms: number;
  created_at: string;
}

export function Connect({ signedIn }: { signedIn: boolean }) {
  const [origin, setOrigin] = useState("https://your-twiggy-url");
  const [token, setToken] = useState("");
  const [name, setName] = useState("");
  const [max, setMax] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [passes, setPasses] = useState<PassView[]>([]);
  const [calls, setCalls] = useState<Call[]>([]);
  const loadPasses = useCallback(() => {
    if (signedIn)
      api<{ passes: PassView[] }>("/api/passes")
        .then((d) => setPasses(d.passes))
        .catch(() => {});
  }, [signedIn]);
  useEffect(() => {
    loadPasses();
    window.addEventListener("twiggy:passes", loadPasses);
    return () => window.removeEventListener("twiggy:passes", loadPasses);
  }, [loadPasses, calls[0]?.id]); // a new call may be a new order
  useEffect(() => setOrigin(location.origin), []);
  useEffect(() => {
    if (!signedIn) return;
    const load = () => {
      if (!document.hidden)
        api("/api/activity")
          .then((d) => setCalls(d.calls))
          .catch(() => {});
    };
    load();
    const timer = setInterval(load, 2000);
    return () => clearInterval(timer);
  }, [signedIn]);

  const shown = token || "YOUR_TOKEN";
  const url = `${origin}/mcp`;
  return (
    <main className="mx-auto grid max-w-6xl gap-10 px-4 py-10 sm:px-6 lg:grid-cols-2">
      <div className="min-w-0">
        <h1 className="text-5xl font-bold">Order from your own assistant</h1>
        <p className="mt-3 max-w-[55ch] text-xl text-ink-2">
          Twiggy is an MCP server. Claude, Cursor or any MCP app can order for you, and your food rules still apply.
        </p>

        {passes.length > 0 && (
          <>
            <h2 className="mt-8 text-2xl font-bold">Your assistants</h2>
            <p className="mt-1 text-ink-2">
              Each one earns your trust by itself. Only you can give more, and you can stop it any time.
            </p>
            <Notify />
            <Passes passes={passes} onChange={loadPasses} />
          </>
        )}

        <h2 className="mt-8 text-2xl font-bold">Connect with one address</h2>
        <p className="mt-1 text-ink-2">
          In Claude, open Settings, then Connectors, add a custom connector and paste this. You sign in here and choose how much
          it may do alone.
        </p>
        <Snippet label="Twiggy's address" code={url} />

        {signedIn && <Practice passes={passes} onChange={loadPasses} />}

        <details className="mt-10" open={!!token || undefined}>
          <summary className="text-2xl font-bold">For apps that need a token</summary>
          {signedIn ? (
            <form
              className="mt-3 grid gap-4"
              onSubmit={async (e) => {
                e.preventDefault();
                setError("");
                try {
                  setToken((await api("/api/tokens", { body: { name, max_order: max } })).token);
                  loadPasses();
                } catch (problem) {
                  setError((problem as Error).message);
                }
              }}
            >
              <label>
                <span className="label">Which assistant is it for?</span>
                <input
                  className="field"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  maxLength={40}
                  placeholder="Cursor"
                  required
                />
              </label>
              <TrustChoice value={max} onChange={setMax} />
              <button className="btn-main justify-self-start">Make a token</button>
              {error && (
                <p role="alert" className="font-semibold text-chilli">
                  {error}
                </p>
              )}
            </form>
          ) : (
            <p className="mt-2">
              <Link href="/?next=/connect" className="font-semibold underline underline-offset-4">
                Log in, or start as a guest
              </Link>
              , to make one.
            </p>
          )}
          {token && <Snippet label="Your token (shown once)" code={token} />}
          <Snippet
            label="Claude Code"
            code={`claude mcp add --transport http twiggy ${url} --header "Authorization: Bearer ${shown}"`}
          />
          <Snippet
            label="Cursor (.cursor/mcp.json)"
            code={JSON.stringify({ mcpServers: { twiggy: { url, headers: { Authorization: `Bearer ${shown}` } } } }, null, 2)}
          />
          <Snippet
            label="Claude Desktop (claude_desktop_config.json)"
            code={JSON.stringify(
              {
                mcpServers: {
                  twiggy: {
                    command: "npx",
                    args: ["-y", "mcp-remote", url, "--header", `Authorization:\${TWIGGY_AUTH}`],
                    env: { TWIGGY_AUTH: `Bearer ${shown}` },
                  },
                },
              },
              null,
              2,
            )}
          />
          <Snippet
            label="Automated tests: a fresh user every time"
            code={`curl -X POST ${origin}/api/eval/token -H "Content-Type: application/json" \\\n  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'`}
          />
        </details>
      </div>

      <section className="min-w-0">
        <h2 className="text-2xl font-bold">Live activity</h2>
        <p className="mt-1 text-ink-2">Every call made with your account, from Genie or an outside assistant.</p>
        <div className="bill mt-4 min-h-60" role="log">
          {calls.length === 0 ? (
            <p className="text-ink-2">
              {signedIn ? "No calls yet. Connect an assistant and ask it for dinner." : "Log in to see your activity."}
            </p>
          ) : (
            <ul className="grid gap-2">
              {calls.map((c) => (
                <li key={c.id}>
                  <p className="bill-row flex-wrap gap-y-0">
                    <span className="whitespace-nowrap">
                      <span className={c.ok ? "text-leaf" : "text-chilli"}>{c.ok ? "✓" : "✕"}</span>{" "}
                      <span className="font-semibold">{c.tool}</span>
                    </span>
                    <span className="ml-auto">
                      {c.source === "genie" ? "Genie" : (c.assistant ?? "Outside")}, {c.latency_ms} ms
                    </span>
                  </p>
                  <p className="pl-5 text-ink-2 [overflow-wrap:anywhere]">
                    {c.error_code ?? (JSON.stringify(c.args) === "{}" ? "" : JSON.stringify(c.args))}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>
    </main>
  );
}

function Snippet({ label, code }: { label: string; code: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="mt-4">
      <div className="flex items-center justify-between">
        <p className="font-semibold">{label}</p>
        <button
          className="min-h-11 px-2 underline underline-offset-4"
          onClick={() =>
            navigator.clipboard.writeText(code).then(() => {
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            })
          }
        >
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
      <pre className="overflow-x-auto rounded-lg bg-ink p-4 font-bill text-[13px] text-white">{code}</pre>
    </div>
  );
}
