// Small helpers for the browser.
import type { FormEvent } from "react";

const OFFLINE = "Couldn't reach Twiggy. Check your connection and try again.";

/** fetch, but without a connection the error is one a person can read. */
const request = (path: string, init: RequestInit) =>
  fetch(path, init).catch(() => {
    throw new Error(OFFLINE);
  });

export async function api<T = any>(path: string, options: { method?: string; body?: unknown } = {}): Promise<T> {
  const response = await request(path, {
    method: options.method ?? (options.body ? "POST" : "GET"),
    ...(options.body !== undefined && { headers: { "Content-Type": "application/json" }, body: JSON.stringify(options.body) }),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error(data?.error?.message ?? OFFLINE);
  return data;
}

/**
 * `<form {...handledBy(send)}>`: this page sends the form, not the browser. On a slow phone the button is there seconds before
 * the page's code. React keeps such an early tap for `action`. Without it the browser would reload the page with the person's
 * allergies in its address. React also empties a form after an `action`. We say no to that, or a failed try would forget them.
 */
export const handledBy = (send: (data: FormData) => unknown) => ({
  action: (data: FormData) => void send(data),
  onReset: (e: FormEvent) => e.preventDefault(),
});

/** Reads a server-sent event stream from a POST request, which EventSource can't do. */
export async function streamEvents(path: string, body: unknown, onEvent: (event: any) => void) {
  const response = await request(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!response.ok || !response.body)
    throw new Error((await response.json().catch(() => null))?.error?.message ?? "Couldn't reach Genie. Try again.");
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  for (let buffer = ""; ;) {
    const { done, value } = await reader.read().catch(() => {
      throw new Error("The connection dropped. Reload the page to see the rest."); // the server finishes and saves the turn
    });
    if (done) return;
    buffer += value;
    const parts = buffer.split("\n\n");
    buffer = parts.pop()!;
    for (const part of parts) if (part.startsWith("data: ")) onEvent(JSON.parse(part.slice(6)));
  }
}

export const rupees = (n: number) => `₹${n.toLocaleString("en-IN")}`;

/**
 * Splits a reply into plain and bold parts, in turns. Genie is asked for plain sentences, but models like **bold** and lists,
 * and nobody should see raw asterisks.
 */
export const boldParts = (reply: string): string[] =>
  reply
    .replace(/^ *#+ +/gm, "")
    .replace(/^ *[*-] +/gm, "• ")
    .split(/\*\*(.+?)\*\*/g)
    .map((part, i) => (i % 2 ? part : part.replaceAll("*", "")));
