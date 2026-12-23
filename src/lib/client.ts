// Small helpers for the browser.
export async function api<T = any>(path: string, options: { method?: string; body?: unknown } = {}): Promise<T> {
  const response = await fetch(path, {
    method: options.method ?? (options.body ? "POST" : "GET"),
    ...(options.body !== undefined && { headers: { "Content-Type": "application/json" }, body: JSON.stringify(options.body) }),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error(data?.error?.message ?? "Couldn't reach Twiggy. Check your connection and try again.");
  return data;
}

/** Reads a server-sent event stream from a POST request, which EventSource can't do. */
export async function streamEvents(path: string, body: unknown, onEvent: (event: any) => void) {
  const response = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!response.ok || !response.body)
    throw new Error((await response.json().catch(() => null))?.error?.message ?? "Couldn't reach Genie. Try again.");
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  for (let buffer = ""; ;) {
    const { done, value } = await reader.read();
    if (done) return;
    buffer += value;
    const parts = buffer.split("\n\n");
    buffer = parts.pop()!;
    for (const part of parts) if (part.startsWith("data: ")) onEvent(JSON.parse(part.slice(6)));
  }
}

export const rupees = (n: number) => `₹${n.toLocaleString("en-IN")}`;
