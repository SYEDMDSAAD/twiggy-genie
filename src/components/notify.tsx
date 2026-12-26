"use client";
// Turns on notifications for this device, and explains the extra step that an iPhone needs.
import { useEffect, useState } from "react";
import { api } from "@/lib/client";

type State = "loading" | "off" | "on" | "blocked" | "install" | "unsupported";

/**
 * With `only` it stays away unless there is something to turn on: in the installed app, or wherever one tap is enough. That is
 * Android and a computer, but on an iPhone only the installed app.
 */
export function Notify({ only }: { only?: "installed" | "possible" }) {
  const [state, setState] = useState<State>("loading");
  const [error, setError] = useState("");
  const [pressed, setPressed] = useState(false); // then they want to see how it went
  useEffect(() => {
    const installed = matchMedia("(display-mode: standalone)").matches || ("standalone" in navigator && !!navigator.standalone);
    if (only === "installed" && !installed) return;
    const ios = /iPhone|iPad/.test(navigator.userAgent);
    if (!("serviceWorker" in navigator) || !("PushManager" in window)) return setState(ios ? "install" : "unsupported");
    if (Notification.permission === "denied") return setState("blocked");
    navigator.serviceWorker
      .register("/sw.js")
      .then((r) => r.pushManager.getSubscription())
      .then((s) => setState(s ? "on" : "off"))
      .catch(() => setState("unsupported"));
  }, [only]);

  const turnOn = async () => {
    setError("");
    setPressed(true);
    try {
      if ((await Notification.requestPermission()) !== "granted") return setState("blocked");
      const { key } = await api<{ key: string }>("/api/push");
      const { pushManager } = await navigator.serviceWorker.ready;
      const { endpoint } = await pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
      await api("/api/push", { body: { endpoint } });
      setState("on");
    } catch (e) {
      setError(`Couldn't turn them on: ${(e as Error).message}`);
    }
  };
  const turnOff = async () => {
    const subscription = await (await navigator.serviceWorker.ready).pushManager.getSubscription();
    if (subscription) {
      await api("/api/push", { method: "DELETE", body: { endpoint: subscription.endpoint } }).catch(() => {});
      await subscription.unsubscribe();
    }
    setState("off");
  };

  if (state === "loading" || state === "unsupported" || (only && state !== "off" && !pressed)) return null;
  return (
    <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 text-[15px]">
      {state === "off" && (
        <>
          <button className="btn-quiet" onClick={turnOn}>
            Notify me on this device
          </button>
          <p className="min-w-0 flex-1 basis-52 text-ink-2">
            While your food is on its way, and when an assistant needs your yes.
          </p>
        </>
      )}
      {state === "on" && (
        <p>
          <span className="font-semibold text-leaf">✓ Notifications are on for this device.</span>{" "}
          <button className="min-h-11 underline underline-offset-4" onClick={turnOff}>
            Turn off
          </button>
        </p>
      )}
      {state === "blocked" && (
        <p className="text-ink-2">
          Notifications are blocked. You can allow them for Twiggy in{" "}
          {/iPhone|iPad/.test(navigator.userAgent) ? "Settings, under Notifications" : "your browser's settings"}.
        </p>
      )}
      {state === "install" && (
        <p className="text-ink-2">
          For notifications on an iPhone, open this page in Safari, tap Share, then Add to Home Screen, and open Twiggy from its
          new icon. No Share button? It is in the menu (≡ or ⋯) next to the address.
        </p>
      )}
      {error && (
        <p role="alert" className="text-chilli">
          {error}
        </p>
      )}
    </div>
  );
}
